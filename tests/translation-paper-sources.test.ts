import { expect, it, vi } from "vitest";
import { schema } from "../src/editor/schema";
import { markdownToDoc, docToMarkdown } from "../src/editor/serializer/markdown";
import { ensureTrailingParagraphNode } from "../src/editor/table/commands";
import { applyDocumentSwitch } from "../src/workspace/session";
import { createDocument, createWorkspace, parseWorkspace, serializeWorkspace } from "../src/workspace/store";
import { PaperSources } from "../src/translation/paper-sources";
import { prepareReview, blankDraft, resultFor, remember } from "../src/translation/review";
import { runTranslation, translated, translationDraft, translationOutput } from "../src/translation/job";

const display = (md: string) => docToMarkdown(ensureTrailingParagraphNode(markdownToDoc(md, schema)));

it("preserves old candidates and manual corrections through real Markdown serialization and tab switches", async () => {
  const original = [
    ...Array.from({length: 14}, (_, i) => "Author\\* Example Institute author" + i + "@example.org"),
    ...Array(416).fill("The robot returned to its station."),
    ...Array(6).fill("If the authors answer No, they should explain why."),
    "ISBN 978-1-939133-47-2",
    ...Array(14).fill("More evidence is required."),
  ].join("\n\n");
  const draft = blankDraft();
  const review = prepareReview(original, draft.options, []);
  expect(review.entries).toHaveLength(451);
  for (const [i, entry] of review.entries.entries()) {
    draft.progress[entry.key] = remember(entry, i < 430
      ? { text: i === 0 ? "人工已确认。" : "已译。", review: false, manual: i === 0 }
      : { text: entry.part.source, failed: true, review: true,
          ...(i < 436 ? {suggestion: "如果作者回答“否”，则应解释原因。"} : {}) });
  }
  const before = JSON.stringify(draft);
  const sources = new PaperSources();
  let paper = createDocument("sample.md", original, 0, "sample.md");
  const other = createDocument("another.md", "Another paper.", 0, "another.md");
  let rendered = display(original);
  expect(rendered).toContain("mailto:");
  const count = (source: string) => prepareReview(source, draft.options, []).entries
    .filter(e => translated(e, draft.progress)).length;
  expect(count(rendered)).toBe(423);
  sources.loaded(paper, original, rendered);
  paper.savedContent = rendered;
  for (let turn = 0; turn < 3; turn++) {
    const away = applyDocumentSwitch({documents: [paper, other], activeDocId: paper.id, nextDocId: other.id,
      isSourceMode: false, sourceBuffer: null, editorMarkdown: rendered});
    const back = applyDocumentSwitch({documents: away.documents, activeDocId: other.id, nextDocId: paper.id,
      isSourceMode: false, sourceBuffer: null, editorMarkdown: display(other.content)});
    paper = back.documents[0];
    expect(paper.dirty).toBe(false);
    rendered = display(back.contentForNextDoc);
    sources.redisplayed(paper, back.contentForNextDoc, rendered);
    paper.savedContent = rendered;
    expect(count(sources.read(paper, rendered, false))).toBe(437);
    expect(sources.read(paper, rendered, true)).toBe(rendered);
  }
  expect(JSON.stringify(draft)).toBe(before);
  const recovered = prepareReview(sources.read(paper, rendered, false), draft.options, []);
  expect(recovered.entries.filter(e => resultFor(e, draft.progress)?.recovered)).toHaveLength(7);
  expect(translationDraft(recovered, draft.progress).match(/^- \[ \] 第 /gm)).toHaveLength(14);
  expect(translationOutput(recovered, draft.progress)).toBeUndefined();
  const request = vi.fn(async (_task: {text: string}) => "需要更多证据。");
  await runTranslation({review: recovered, draft, request, signal: new AbortController().signal, onProgress: vi.fn()});
  expect(request).toHaveBeenCalledTimes(14);
  expect(request.mock.calls.every(([task]) => task.text === "More evidence is required.")).toBe(true);
  expect(translationOutput(recovered, draft.progress)).toMatch(/^人工已确认。/);
});

it("keeps unchanged paper text on session restore and never replaces an edit or a selected range", () => {
  const raw = "Author\\* contact@example.org\n\nText from the original.";
  const shown = display(raw);
  expect(shown).not.toEqual(raw);
  const source = new PaperSources();
  const doc = createDocument("paper.md", shown, 0, "paper.md");
  source.loaded(doc, raw, shown);
  const saved = serializeWorkspace(createWorkspace(source.forSession([doc]), doc.id));
  const restored = parseWorkspace(saved)!.documents[0];
  expect(doc.content).toBe(shown);
  expect(restored.content).toBe(raw);
  const restarted = new PaperSources();
  const next = display(restored.content);
  restarted.redisplayed(restored, restored.content, next);
  expect(restarted.read(restored, next, false)).toBe(raw);
  expect(restarted.read(restored, next, true)).toBe(next);
  expect(restarted.read(restored, next + "!", false)).toBe(next + "!");
  for (const update of [{dirty:true}, {content: shown + "!"}, {savedContent:"earlier"}, {filePath:"different.md"}, {format:"mw" as const}]) {
    const edited = {...doc, ...update};
    expect(source.forSession([edited])[0]).toBe(edited);
  }
});

it("reads matched display checkpoints offline and restores original links, stars and formula spacing", async () => {
  const original = [
    "Author\\* Example Institute author@example.org",
    "Read the details at https://example.org/paper",
    "Measure the width $a  + b$ before registration.",
    "Measure the width $a  + b$ before registration.",
  ].join("\n\n");
  const rendered = [
    "Author* Example Institute [author@example.org](mailto:author@example.org)",
    "Read the details at [https://example.org/paper](https://example.org/paper)",
    "Measure the width $a + b$ before registration.",
    "Measure the width $a + b$ before registration.",
  ].join("\n\n");
  const options = { articleType: "研究论文", context: "学术写作" };
  const draft = blankDraft();
  const saved = prepareReview(rendered, options, []);
  const targets = [
    "作者* 示例学院 [author@example.org](mailto:author@example.org)",
    "详情见 [https://example.org/paper](https://example.org/paper)",
    "登记前测量宽度 $a + b$。", "先测量 $a + b$ 的宽度。",
  ];
  for (const [i, entry] of saved.entries.entries()) {
    draft.progress[entry.key] = remember(entry, { text: targets[i], review: false });
  }
  const review = prepareReview(original, options, [], [], rendered);
  // An older raw-text checkpoint from a different genre cannot hide an
  // exact match from the display of this paper.
  draft.progress[review.entries[0].key] = remember(prepareReview(original, {}, []).entries[0],
    { text: "不应复用", review: false });
  const before = JSON.stringify(draft);
  const request = vi.fn();
  await runTranslation({ review, draft, request, signal: new AbortController().signal, onProgress: vi.fn() });
  expect(request).not.toHaveBeenCalled();
  expect(translationOutput(review, draft.progress)).toBe(
    "作者\\* 示例学院 author@example.org\n\n详情见 https://example.org/paper\n\n登记前测量宽度 $a  + b$。\n\n先测量 $a  + b$ 的宽度。");
  expect(JSON.stringify(draft)).toBe(before);
  for (const source of [original.replace("Author", "Editor"), original.replace("example.org", "different.org"),
    original.replace("a  + b", "a  - b"), original.replace("details", "notes")]) {
    expect(translationOutput(prepareReview(source, options, [], [], rendered), draft.progress)).toBeUndefined();
  }
  expect(translationOutput(prepareReview(original, { ...options, context: "新领域" }, [], [], rendered), draft.progress)).toBeUndefined();
  const item = draft.progress[saved.entries[2].key];
  item.text = "测量 $a + c$。";
  expect(resultFor(review.entries[2], draft.progress)).toBeUndefined();
  item.text = targets[2];
  item.failed = true;
  expect(resultFor(review.entries[2], draft.progress)).toBeUndefined();
});

it("keeps the first display as a checkpoint only across unchanged redisplays", () => {
  const sources = new PaperSources();
  const doc = { id: "one", filePath: "sample.md" };
  const original = "Read https://example.org/paper";
  const first = "Read [https://example.org/paper](https://example.org/paper)";
  const second = first + "\n";
  sources.loaded(doc, original, first);
  sources.redisplayed(doc, first, second);
  expect(sources.read(doc, second, false)).toBe(original);
  expect(sources.firstDisplay(doc, second)).toBe(first);
  expect(sources.firstDisplay(doc, first)).toBeUndefined();
  expect(sources.firstDisplay({ ...doc, filePath: "another.md" }, second)).toBeUndefined();
  expect(sources.firstDisplay(doc, second + "edited")).toBeUndefined();
  sources.redisplayed(doc, second + "edited", second + "edited");
  expect(sources.firstDisplay(doc, second + "edited")).toBeUndefined();
  expect(sources.read(doc, second + "edited", false)).toBe(second + "edited");
});
