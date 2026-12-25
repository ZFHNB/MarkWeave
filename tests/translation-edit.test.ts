import { expect, it } from "vitest";
import { createEditRequest, saveAlignment, parseEdits } from "../src/translation/edit";
import { blankDraft, prepareReview, remember } from "../src/translation/review";

const instruction = "把讲模型输出的第二段里的‘令牌’改成‘词元’，保留身份认证段的译法";
const markdown = "模型输出的令牌用于预测。\n\n模型输出的令牌表示一个词。\n\n身份认证段的令牌需要保密。";
const path = "D:/private/example.md";

it("matches quoted measurements with or without the unit while masking the whole value", () => {
  const body = "带宽达到212GBps。\n\n带宽达到1212GBps。\n\n带宽达到212Gbps。";
  for (const [anchor, count] of [["212GBps", 1], ["212", 2]] as const) {
    const plan = createEditRequest({ markdown: body }, `把含有“${anchor}”的段落里的“带宽”改为“吞吐量”`);
    expect(plan.candidates).toHaveLength(count);
    expect(plan.candidates[0].part.start).toBe(0);
    expect(plan.messages[1].content).not.toMatch(/212|GBps|Gbps/);
  }
});

it("uses a quoted number to locate a phrase without mistaking it for the replacement or sending the value", () => {
  const markdown = "中位数为42.7秒，后来的中位数为39.2秒。\n\n另一组的中位数为23.4秒。";
  const request = createEditRequest({ markdown }, "只把含有“42.7”的结果段里的“中位数”改为“中位值”，保留其他段落的译法。");
  expect(request.replace).toEqual({ before: "中位数", after: "中位值" });
  const { paragraphs, instruction } = JSON.parse(request.messages[1].content);
  expect(paragraphs).toHaveLength(1);
  expect(request.messages[1].content).not.toMatch(/42\.7|39\.2|23\.4|另一组/);
  expect(paragraphs[0].text).toContain(instruction.match(/“(.+?)”/)[1]);
  const response = (before: string, after: string) => JSON.stringify({ edits: [{
    paragraphId: paragraphs[0].paragraphId, before, after, scope: "phrase",
  }] });
  const suggestions = parseEdits(request, response("中位数", "中位值"));
  expect(suggestions).toHaveLength(2);
  expect(suggestions[0]).toMatchObject({ start: 2, before: "数", after: "值" });
  expect(() => parseEdits(request, response("42.7", "42.8"))).toThrow();
  expect(() => parseEdits(request, response("中位数", "平均数"))).toThrow();
});

it("reports body paragraph numbers separately from headings and protected content and can preview sentence rewrites", () => {
  const request = createEditRequest({ markdown: "# 语言模型\n\n![image](private.png)\n\n" + markdown }, "重写模型输出的第二段");
  const rows = JSON.parse(request.messages[1].content).paragraphs;
  expect(rows.find((row: any) => row.text.includes("表示")).number).toBe(2);
  const target = rows.find((row: any) => row.number === 2);
  const [change] = parseEdits(request, JSON.stringify({ edits: [{
    paragraphId: target.paragraphId, before: target.text, after: "该模型每次输出的词元都对应一个词。", scope: "sentence",
  }] }));
  expect(change.number).toBe(2);
  expect(change.after).toContain("每次输出的词元");
});

it("matches moved and corrected paragraphs on reopening and sends only masked candidates, never paths or unrelated data", () => {
  const review = prepareReview("The token predicts.\n\nA generated token represents one word.\n\nThe auth token is private.", {}, []);
  const draft = blankDraft();
  const targets = markdown.split("\n\n");
  review.entries.forEach((e, i) => draft.progress[e.key] = remember(e, { text: targets[i], review: false }));
  saveAlignment(path, { review, draft });
  const text = "---\nsource_file: D:/private/a.pdf\n---\n\n" + targets[2] + "\n\n" + targets[0] +
    "\n\n模型输出的令牌表示一个单词。\n\n无关笔记。\n\n```mermaid\n令牌\n```";
  const request = createEditRequest({ markdown: text, path }, instruction);
  const wire = JSON.stringify(request.messages);
  expect(wire).not.toMatch(/D:|source_file|无关笔记|mermaid|example\.md/);
  const { paragraphs } = JSON.parse(request.messages[1].content);
  const target = paragraphs.find((row: any) => row.text.includes("单词"));
  expect(target.original).toContain("represents one word");
  const [change] = parseEdits(request, JSON.stringify({ edits: [{ paragraphId: target.paragraphId, before: "令牌", after: "词元", scope: "phrase" }] }));
  expect(text.slice(0, change.start) + change.after + text.slice(change.start + change.before.length))
    .toBe(text.replace("令牌表示", "词元表示"));
});

it("shows distinct alternatives for duplicate paragraphs, confines selections and rejects invented content, markup and excessive scope", () => {
  const text = "同一个令牌。\n\n同一个令牌。\n\n另有 `令牌` 和 $令牌$。";
  const instruction = "将‘令牌’替换成‘词元’";
  const request = createEditRequest({ markdown: text }, instruction);
  const { paragraphs } = JSON.parse(request.messages[1].content);
  expect(paragraphs).toHaveLength(2);
  const edit = { paragraphId: paragraphs[0].paragraphId, before: "令牌", after: "词元", scope: "phrase" };
  const response = (body: object) => JSON.stringify({ edits: [body] });
  expect(parseEdits(request, response(edit)).map(c => c.start)).toEqual([3, 11]);
  const start = text.indexOf("令牌", 7);
  const selected = createEditRequest({ markdown: text, selection: { start, end: start + 2 } }, instruction);
  const row = JSON.parse(selected.messages[1].content).paragraphs[0];
  expect(parseEdits(selected, response({ ...edit, paragraphId: row.paragraphId })).map(c => c.start)).toEqual([start]);
  for (const invalid of [{ before: "不存在" }, { paragraphId: "unknown" }, { after: "![x](bad)" },
    { after: "词元\n# 段落" }, { before: "同一个令牌。", after: "不同。", scope: "paragraph" }, { path: "note.md" }]) {
    expect(() => parseEdits(request, response({ ...edit, ...invalid }))).toThrow();
  }
  expect(() => parseEdits(request, "bad response")).toThrow();
});
