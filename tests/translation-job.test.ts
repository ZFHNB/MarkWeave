import { expect, it, vi } from "vitest";
import { runTranslation, translationOutput } from "../src/translation/job";
import { blankDraft, prepareReview, remember, resultFor } from "../src/translation/review";
import { translationMessages, validTranslation } from "../src/translation/protocol";
import { suspiciousTableLines } from "../src/translation/document";

it("finishes a 183/185 legacy draft offline without resending or changing the other paragraphs", async () => {
  const identifiers = ["USENIX", "ISBN 978-1-939133-47-2"];
  const rows = [...identifiers, ...Array.from({ length: 183 }, (_, i) => "Observation " + i + ".")];
  const review = prepareReview(rows.join("\r\n\r\n"), { articleType: "研究论文", context: "GPU 与 NIC 调度" }, []);
  expect(review.entries).toHaveLength(185);
  const draft = blankDraft();
  review.entries.forEach((entry, i) => {
    draft.progress[entry.key] = remember(entry, i < 2
      ? { text: entry.part.source, failed: true, review: true }
      : { text: "观察 " + (i - 2) + "。", manual: i === 2, review: false });
  });
  const expected = rows.map((line, i) => i < 2 ? line : "观察 " + (i - 2) + "。").join("\r\n\r\n");
  expect(translationOutput(review, draft.progress)).toBe(expected);
  const request = Object.assign(vi.fn(), { batch: vi.fn() });
  await runTranslation({ review, draft, request, signal: new AbortController().signal, onProgress: vi.fn() });
  expect(request).not.toHaveBeenCalled();
  expect(request.batch).not.toHaveBeenCalled();
  expect(translationOutput(review, draft.progress)).toBe(expected);
  const entry = review.entries[0];
  draft.progress[entry.key] = remember(entry, { text: "人工指定名称", manual: true, review: false });
  expect(resultFor(entry, draft.progress)?.text).toBe("人工指定名称");
});

it("only keeps standalone identifiers, retaining formatting, term overrides and normal prose checks", async () => {
  const ids = ["**USENIX**", "IEEE", "ACM", "GPU", "OSDI", "ISBN 978-1-939133-47-2",
    "ISBN-10: 0-306-40615-2", "ISSN 0378-5955", "e-ISSN: 2434-561X", "DOI: 10.1145/12345.67890"];
  const source = ids.join("\n") + "\n\n| USENIX | ISBN 978-1-939133-47-2 |";
  const review = prepareReview(source, {}, []);
  expect(translationOutput(review, {})).toBe(source);
  const prose = ["## ABSTRACT", "RESULTS", "THE ADVANCED COMPUTING SYSTEMS ASSOCIATION",
    "USENIX publishes this work.", "ISBN 978-1-939133-47-2 is listed here.", "This is ordinary prose."];
  const mixed = prepareReview([...ids, ...prose].join("\n"), {}, []);
  const request = Object.assign(vi.fn().mockResolvedValue("invalid"), {
    batch: vi.fn().mockResolvedValue(prose.map(() => "")),
  });
  const draft = blankDraft();
  await runTranslation({ review: mixed, draft, request, signal: new AbortController().signal, onProgress: vi.fn() });
  expect(request.batch.mock.calls[0][0].map(t => t.text)).toEqual(prose.map(s => s.replace(/^## /, "")
    .replace("978-1-939133-47-2", "⟦0⟧-⟦1⟧-⟦2⟧-⟦3⟧-⟦4⟧")));
  expect(translationOutput(mixed, draft.progress)).toBeUndefined();
  const custom = prepareReview("USENIX", { glossary: [{ source: "USENIX", target: "指定译名" }] }, []);
  await runTranslation({ review: custom, draft, request, signal: new AbortController().signal, onProgress: vi.fn() });
  expect(translationOutput(custom, draft.progress)).toBe("指定译名");
});

it("preserves PDF bullet prefixes and distinguishes speedups from model names without exposing measurements", () => {
  const source = "• GPU latency drops by 1.04–2.73× on Mixtral 8×7B.\n① Latency improves by 1.3×.";
  const review = prepareReview(source, {}, []);
  const [first, second] = review.entries.map(e => e.part.task!);
  expect(first.text).toBe("GPU latency drops by ⟦0⟧ on Mixtral ⟦1⟧⟦2⟧.");
  expect(first.multipliers).toEqual(["⟦0⟧"]);
  expect(second.text).toBe("Latency improves by ⟦0⟧.");
  expect(second.multipliers).toEqual(["⟦0⟧"]);
  const messages = translationMessages(first, false, [first, second]);
  expect(messages[0].content).toContain("加速比");
  expect(messages[1].content).not.toMatch(/2\.73|1\.3×/);
  expect(validTranslation(second, "延迟降低了⟦0⟧。")).toBe(false);
  expect(validTranslation(second, "加速比为⟦0⟧倍。")).toBe(false);
  expect(validTranslation(second, "加速比为⟦0⟧。")).toBe(true);
  const draft = blankDraft();
  for (const e of review.entries) draft.progress[e.key] = remember(e, { text: "结果", review: false });
  expect(translationOutput(review, draft.progress)).toBe("• 结果\n① 结果");
});

it("provides the original marker and device order only for retries and keeps validation strict", () => {
  const task = { text: "Figure ⟦0⟧: W0 uses ⟦1⟧ when W1 is idle. W0 sends from GPU1 to GPU0.", context: "", terms: [] };
  expect(JSON.parse(translationMessages(task, false)[1].content)).toEqual(task);
  expect(JSON.parse(translationMessages(task, true)[1].content).requiredOrder)
    .toEqual(["⟦0⟧", "W0", "⟦1⟧", "W1", "W0", "GPU1", "GPU0"]);
  expect(validTranslation(task, "图⟦0⟧：当 W1 空闲时，W0 使用⟦1⟧。W0 从 GPU1 发送到 GPU0。")).toBe(false);
  expect(validTranslation(task, "图⟦0⟧：W0 在 W1 空闲时使用⟦1⟧。W0 从 GPU1 发送到 GPU0。")).toBe(true);
});

it("flags suspected merged measurement cells by source line, ignoring normal columns and code", () => {
  const table = "| Setup | P50 | P99 |\n| --- | --- | --- |\n| A | 2 ms | 3 ms |\n| B C | 5 ms 6 ms | 7 ms 8 ms |";
  expect(suspiciousTableLines(table + "\n\n~~~\n" + table + "\n~~~\n\nLatency | 4 ms 5 ms")).toEqual([4]);
  expect(suspiciousTableLines(table.replace("5 ms 6 ms", "5 ms").replace("7 ms 8 ms", "7 ms"))).toEqual([]);
});

it("keeps table comparison symbols local and prevents invented counters at escaped separators", () => {
  const row = "| ✗ \\| unequal traffic | ✓ | 12.3 ms |";
  const review = prepareReview(row, {}, []);
  expect(review.entries.map(e => e.part.task!.text)).toEqual(["unequal traffic"]);
  const draft = blankDraft();
  const [entry] = review.entries;
  draft.progress[entry.key] = remember(entry, { text: "流量不均", review: false });
  expect(translationOutput(review, draft.progress)).toBe(row.replace("unequal traffic", "流量不均"));
});

it("keeps numbered bibliography entries and continuations local, without skipping the appendix", () => {
  const body = "## 2.3 Results\n\nMeasured 212GBps and 400Gbps in 98.09 ms, up 1.04-2.73×.\n\n## References\n\n";
  const refs = "[1] A. Author. Title.\n    More details\nAnother line.\n\n[2] C. Author. Book.\n";
  const paper = body + refs + "\n## Appendix\n\nOther measurements.";
  const review = prepareReview(paper, {}, []);
  const { entries } = review;
  expect(entries.map(e => e.part.task!.text)).toEqual([
    "Results", "Measured ⟦0⟧ and ⟦1⟧ in ⟦2⟧, up ⟦3⟧.", "References", "Appendix", "Other measurements.",
  ]);
  expect(entries[1].part.locks.map(l => l.target)).toEqual(["212GBps","400Gbps","98.09 ms","1.04-2.73×"]);
  const draft = blankDraft();
  entries.forEach(e => draft.progress[e.key] = remember(e, { text: "正文", review: false }));
  expect(translationOutput(review, draft.progress)).toContain(refs);
  expect(prepareReview(paper, { translateReferences: true }, []).entries.some(e => e.part.source.includes("Book."))).toBe(true);
  expect(prepareReview("## References\nSee the diagram.", {}, []).entries).toHaveLength(2);
  expect(prepareReview("| 98.09 ms | 12.4% | 400Gbps |", {}, []).entries).toHaveLength(0);
});

it("limits long direct translations to a bounded number of outstanding calls and stops scheduling after failure", async () => {
  const review = prepareReview(Array.from({ length: 14 }, (_, i) => "Result " + i).join("\n\n"), {}, []);
  const draft = blankDraft();
  let inFlight = 0, peak = 0, sent = 0;
  const request = Object.assign(async () => {
    const n = ++sent;
    peak = Math.max(peak, ++inFlight);
    await new Promise(resolve => setTimeout(resolve, n === 1 ? 1 : 8));
    inFlight--;
    if (n === 1) throw Error("offline");
    return "结果⟦0⟧";
  }, { parallelism: 3 });
  const run = () => runTranslation({ review, draft, request, signal: new AbortController().signal, onProgress: vi.fn() });
  await expect(run()).rejects.toThrow("offline");
  expect([sent, peak, inFlight]).toEqual([3, 3, 0]);
  expect(Object.keys(draft.progress)).toHaveLength(2);
  await run();
  expect(sent).toBe(15);
  expect(translationOutput(review, draft.progress)).toBe(Array.from({length:14},(_,i)=>"结果"+i).join("\n\n"));
});

it("never sends quoted code blocks, reference images, inline credentials or table delimiters", async () => {
  const source = "> ```ts\r\n> privateCode()\r\n> ```\r\n\r\n![privateImage][plot]\r\n[plot]: ./private.png\r\n\r\n| Name | Price |\r\n| --- | --- |\r\n| Widget | 10 |\r\n\r\nUse sk-privateSecretValue.";
  const review = prepareReview(source, {}, []);
  const tasks = review.entries.map(e => e.part.task!.text);
  expect(tasks).toEqual(["Name", "Price", "Widget", "Use ⟦0⟧."]);
  const draft = blankDraft();
  const request = vi.fn().mockResolvedValueOnce("名称").mockResolvedValueOnce("价格")
    .mockResolvedValueOnce("部件").mockResolvedValue("使用⟦0⟧。");
  await runTranslation({ review, draft, request, signal: new AbortController().signal, onProgress: vi.fn() });
  expect(translationOutput(review, draft.progress)).toBe(source.replace("Name", "名称").replace("Price", "价格")
    .replace("Widget", "部件").replace("Use sk-privateSecretValue.", "使用sk-privateSecretValue。"));
});

it("retains manual text and valid batch results, retries just failed segments, never exports a partial paper", async () => {
  const review = prepareReview("A first line.\n\nSome more.\n\nLast word.\n\n![x](img/plot.png)", {}, []);
  const { entries } = review;
  const draft = blankDraft();
  draft.progress[entries[0].key] = remember(entries[0], { text: "已校订。", review: false, manual: true });
  const request = Object.assign(vi.fn().mockResolvedValue("invalid"), {
    batch: vi.fn().mockResolvedValue(["第二段。", ""]),
  });
  const signal = new AbortController().signal;
  const onProgress = vi.fn();
  await runTranslation({ review, draft, request, signal, onProgress });
  expect(request.batch.mock.calls[0][0].map((t: any) => t.text)).toEqual(["Some more.", "Last word."]);
  expect(request.mock.calls).toEqual([[entries[2].part.task, true, signal]]);
  expect(translationOutput(review, draft.progress)).toBeUndefined();
  request.mockResolvedValue("末段。");
  await runTranslation({ review, draft, request, signal, onProgress });
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.batch).toHaveBeenCalledTimes(1);
  expect(translationOutput(review, draft.progress)).toBe("已校订。\n\n第二段。\n\n末段。\n\n![x](img/plot.png)");
});

it("recovers after cancellation or disconnection without accepting a late response or resending finished paragraphs", async () => {
  const review = prepareReview("First line.\n\nAnother line.", {}, []);
  const draft = blankDraft();
  const stop = new AbortController();
  const request = vi.fn().mockResolvedValueOnce("第一行。").mockRejectedValueOnce(new Error("offline"))
    .mockImplementationOnce(async () => { stop.abort(); return "过期。"; }).mockResolvedValue("另一行。");
  const run = (signal = stop.signal) => runTranslation({ review, draft, request, signal, onProgress: vi.fn() });
  await expect(run()).rejects.toThrow("offline");
  await expect(run()).rejects.toThrow();
  expect(translationOutput(review, draft.progress)).toBeUndefined();
  await run(new AbortController().signal);
  expect(translationOutput(review, draft.progress)).toBe("第一行。\n\n另一行。");
  expect(request.mock.calls.map(([t]) => t.text)).toEqual(["First line.", "Another line.", "Another line.", "Another line."]);
});

it("preserves a complete translation if an explicit retry loses protected values", async () => {
  const review = prepareReview("We tested 24 devices.", {}, []);
  const entry = review.entries[0];
  const draft = blankDraft();
  draft.progress[entry.key] = remember(entry, { text: "共测试 24 台设备。", review: true, issues: ["请复核"] });
  const saved = JSON.stringify(draft);
  await expect(runTranslation({ review, draft, only: entry, request: vi.fn().mockResolvedValue("设备。"),
    signal: new AbortController().signal, onProgress: vi.fn() })).rejects.toThrow("已保留原译文");
  expect(JSON.stringify(draft)).toBe(saved);
});

it("resumes a blank legacy manual checkpoint without replacing nonempty manual work", async () => {
  const review = prepareReview("First line.\n\nAnother line.", {}, []);
  const [a,b] = review.entries;
  const draft = blankDraft();
  draft.progress[a.key] = remember(a, {text:" ",manual:true,review:false});
  draft.progress[b.key] = remember(b, {text:"已确认。",manual:true,review:false});
  const request = vi.fn().mockResolvedValue("第一行。");
  await runTranslation({review,draft,request,signal:new AbortController().signal,onProgress:vi.fn()});
  expect(request).toHaveBeenCalledOnce();
  expect(translationOutput(review, draft.progress)).toBe("第一行。\n\n已确认。");
});
