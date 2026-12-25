// @vitest-environment jsdom
import katex from "katex";
import { describe, expect, it, vi } from "vitest";
import { schema } from "../src/editor/schema";
import { markdownToDoc, docToMarkdown } from "../src/editor/serializer/markdown";
import { MathBlockView } from "../src/editor/nodeviews/math-block";
import type { EditorView } from "prosemirror-view";
import { translateSegment } from "../src/translation/protocol";
import { blankDraft, prepareReview, remember, resultFor, retainedEnglish } from "../src/translation/review";
import { copiedEnglish, validTranslation } from "../src/translation/validation";
import { splitRequests } from "../src/translation/fragments";
import { runTranslation, translationOutput } from "../src/translation/job";

const signal = new AbortController().signal;
function formulas(md: string) {
  const doc = markdownToDoc(md, schema);
  const items: string[] = [];
  doc.descendants(n => {
    for (const mark of n.marks) if (mark.type === schema.marks.inline_math) {
      katex.renderToString(n.textContent, { throwOnError: true });
      items.push(n.textContent);
    }
  });
  return { items, saved: docToMarkdown(doc) };
}

describe("math in translated papers", () => {
  it("reads old adjacent expressions without swallowing later formulas or code", () => {
    const md = "过程$<$$S, A, \\gamma >$，时间$t_{ms} .$$t_{ddl}$。状态$S$，重复$x$$x$。`$a$$b$`";
    const expected = ["<", "S, A, \\gamma >", "t_{ms} .", "t_{ddl}", "S", "x", "x"];
    const { items, saved } = formulas(md);
    expect(items).toEqual(expected);
    expect(formulas(saved).items).toEqual(expected);
    expect(saved).toContain("`$a$$b$`");
    expect(formulas("价格 $3 至 $8，代价 $x$。").items).toEqual(["x"]);
  });

  it("separates adjacent math markers on restoration only", async () => {
    const [e] = prepareReview("The state $a$ $b$ costs 10% more.", {}, []).entries;
    const result = await translateSegment(e.part, async () => "状态⟦0⟧⟦1⟧的成本高⟦2⟧。", signal);
    expect(result.text).toBe("状态$a$ $b$的成本高10%。");
    expect(formulas(result.text).items).toEqual(["a", "b"]);
  });

  it("fits a tagged display after resizing and keeps a readable minimum for very long equations", () => {
    let refresh!: () => void;
    let fit!: () => void;
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => { fit = cb; return 1; });
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(fn: () => void) { refresh = fn; }
      observe() {}
      disconnect = disconnect;
    });
    try {
      const node = schema.nodes.math_block.create({ formula: "f(x)=\\frac{a}{b}\\tag{6}" });
      const view = new MathBlockView(node, {} as EditorView, () => 1);
      const preview = view.dom.querySelector<HTMLElement>(".md-math-preview")!;
      const display = preview.querySelector<HTMLElement>(".katex-display")!;
      expect(display.querySelector(".katex-tag")?.textContent).toContain("(6)");
      let width = 741;
      Object.defineProperty(preview, "clientWidth", { get: () => width });
      Object.defineProperty(display, "scrollWidth", { get: () => 850 });
      refresh();
      fit();
      expect(Number(display.style.zoom)).toBeCloseTo(739/850);
      width = 320;
      refresh();
      fit();
      expect(Number(display.style.zoom)).toBe(0.75);
      width = 1024;
      refresh();
      fit();
      expect(display.style.zoom).toBe("");
      view.destroy();
      expect(disconnect).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("detect copied English in machine results", () => {
  const tail = "Our strategy produces many more valid schedules across different problem sizes.";
  const source = "We compare several plans. " + tail;

  it("retries an untranslated sentence even when the first half contains Chinese", async () => {
    const [entry] = prepareReview(source, {}, []).entries;
    const request = vi.fn().mockResolvedValueOnce("我们比较了几种方案。" + tail)
      .mockResolvedValueOnce("我们比较了几种方案。该策略在不同规模的问题上生成了更多有效调度。");
    const result = await translateSegment(entry.part, request, signal);
    expect(request).toHaveBeenCalledTimes(2);
    expect(result.failed).toBeFalsy();
    expect(result.text).not.toContain("schedules");
    const failure = await translateSegment(entry.part, async () => "几种方案。" + tail, signal);
    expect(failure.failed).toBe(true);
    expect(failure.suggestion).toBeUndefined();
    expect(failure.issues?.join()).toContain("英文原句");
  });

  it("does not count protected prose in code, proper names or a glossary as English leftovers", () => {
    const title = "International Conference on Machine Learning and Applications";
    const [entry] = prepareReview("We cite " + title + " and `" + tail + "`.", {}, []).entries;
    expect(copiedEnglish(entry.part.task, "参见 " + title + " 和 `" + tail + "`。")).toBe(false);
    const glossary = [{ source: tail, target: tail }];
    const [technical] = prepareReview(source, { glossary }, []).entries;
    expect(copiedEnglish(technical.part.task, "比较多种方案。" + tail)).toBe(false);
  });

  it("reopens stale automatic results but never silently submits confirmed text", async () => {
    const review = prepareReview(source + "\n\n" + tail, {}, []);
    const [machine, manual] = review.entries;
    const draft = blankDraft();
    draft.progress[machine.key] = remember(machine, { text: "已比较。" + tail, review: false });
    draft.progress[manual.key] = remember(manual, { text: tail, review: false, manual: true });
    expect(translationOutput(review, draft.progress)).toBeUndefined();
    expect(resultFor(machine, draft.progress)?.failed).toBe(true);
    expect(draft.progress[machine.key].failed).toBeUndefined();
    expect(retainedEnglish(manual, resultFor(manual, draft.progress))).toHaveLength(1);
    const request = vi.fn().mockResolvedValue("比较多种方案。我们的策略生成了更多有效调度。");
    await runTranslation({ review, draft, request, signal, onProgress: vi.fn() });
    expect(request).toHaveBeenCalledOnce();
    expect(translationOutput(review, draft.progress)).toContain("\n\n" + tail);
  });

  it("reuses intact fragments but retranslates a stale copied fragment", async () => {
    const [e] = prepareReview("We describe scheduling tasks for several robots. ".repeat(20) + tail, {}, []).entries;
    const pieces = splitRequests(e.part)!;
    const last = pieces.at(-1)!;
    const fragments = Object.fromEntries(pieces.map(p => [p.start - e.part.start,
      { source: p.source, text: p === last ? "译文。" + p.source : "前文。", review: false }]));
    const request = vi.fn().mockResolvedValue("我们描述了多台机器人的任务调度问题。".repeat(
      last.source.match(/We describe/g)?.length ?? 0) + "当前方法在不同规模下产生了更多有效调度。");
    const result = await translateSegment(e.part, request, signal, undefined, {text:"", review:true, failed:true, fragments});
    expect(request).toHaveBeenCalledOnce();
    expect(request.mock.calls[0][0]).toEqual(last.task);
    expect(result.text).toMatch(/^前文。.*产生了更多有效调度。$/);
  });

  it("binds each time share to its own gain in parallel comparisons", () => {
    const [e] = prepareReview("We complete 60% more tasks in 5% of the time, outperforming another solver by 80% in 4% of the time.", {}, []).entries;
    const task = e.part.task!;
    const good = "用⟦1⟧的时间多完成⟦0⟧的任务。与另一求解器相比，用⟦3⟧的时间多完成⟦2⟧的任务。";
    expect(validTranslation(task, good)).toBe(true);
    expect(validTranslation(task, good.replace("⟦3⟧", "⟦2⟧").replace("⟦2⟧的任务", "⟦3⟧的任务"))).toBe(false);
    expect(validTranslation(task, good.replace("⟦3⟧", "⟦1⟧").replace("用⟦1⟧", "用⟦3⟧"))).toBe(false);
  });
});
