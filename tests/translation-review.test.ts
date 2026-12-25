import { describe, expect, it, vi } from "vitest";
import { assemble, planDocument, selectionEvidence } from "../src/translation/document";
import { prepareReview, readDraft, remember, resultFor, ruleFor } from "../src/translation/review";
import { translateSegment, translationMessages, validTranslation } from "../src/translation/protocol";
import { parseGlossary } from "../src/translation/terms";

const mixed = "The token authenticates the user, but the model predicts a token.";
const repeated = [mixed, mixed, "A new paragraph."].join("\n\n");
const options = { context: "语言模型" };
describe("local term corrections and checkpoints", () => {
  it("recovers old word preferences as sense rules and never reuses a machine result across genres", () => {
    const key = "legacy-selection-draft";
    const source = "Input tokens count.\n\nThe model predicts a token.\n\nA new paragraph.";
    const first = prepareReview(source, options, []).entries[1].part;
    const correction = ruleFor(first, first.locks[0], "人工词元", "one");
    localStorage.setItem(key, JSON.stringify({
      options: { ...options, tokenStyle: "词元" }, corrections: [correction], progress: {},
    }));
    const draft = readDraft(key);
    expect(draft.options).not.toHaveProperty("tokenStyle");
    const review = (articleType: string) => prepareReview(source, { ...draft.options, articleType }, draft.corrections).entries;
    const original = review("研究论文");
    expect(original.map(e => e.part.locks[0]?.target)).toEqual(["输入词元", "人工词元", undefined]);
    const results = Object.fromEntries(original.map((e, i) => [e.key, remember(e,
      { text: "译文" + i, manual: i === 1, review: false })]));
    const changed = review("专利说明书");
    expect(changed[0].part.task?.articleType).toBe("专利说明书");
    expect(changed.map(e => resultFor(e, results)?.text)).toEqual([undefined, "译文1", undefined]);
    expect(resultFor(original[2], results)?.text).toBe("译文2");
  });
  it("retains prior checkpoints when only new built-in phrases were added, but honors explicit changes", () => {
    const source = "Each attention head processes input tokens.";
    const current = prepareReview(source, {}, []).entries[0];
    const saved = remember(current, {text:"每个注意力头处理输入 token。", review:false});
    saved.version = JSON.stringify(["", [{id:"⟦0⟧",source:"input tokens",sense:"语言模型",target:"输入 token"}],[false]]);
    const progress = { [current.key]: saved };
    expect(resultFor(current,progress)).toMatchObject({text:saved.text,review:true});
    const changed = prepareReview(source,{glossary:[{source:"attention head",target:"注意头"}]},[]).entries[0];
    expect(resultFor(changed,progress)).toBeUndefined();
  });

  it("distinguishes occurrences, paper senses and domain rules", () => {
    const { entries } = prepareReview(repeated, options, []);
    const first = entries[0].part;
    expect(first.locks.map(l => l.target)).toEqual(["令牌", "token"]);
    const single = ruleFor(first, first.locks[1], "单处", "one");
    const paper = ruleFor(first, first.locks[1], "词元", "paper");
    const domain = ruleFor(first, first.locks[1], "标记", "domain", "语言模型");
    const view = prepareReview(repeated, options, [domain, paper, single]);
    expect(view.entries.map(e => e.part.locks.map(l => l.target))).toEqual([["令牌", "单处"], ["令牌", "词元"], []]);
    expect(prepareReview(mixed, options, [domain]).entries[0].part.locks[1].target).toBe("标记");
    expect(prepareReview(mixed, { context: "另一学科" }, [domain]).entries[0].part.locks[1].target).toBe("token");
  });
  it("invalidates only changed terms, preserves manual edits, and matches moved paragraphs", () => {
    const { entries } = prepareReview(repeated, options, []);
    const results = Object.fromEntries(entries.map((e, i) => [e.key, remember(e, { text: "译文" + i, review: false, manual: i === 1 })]));
    const paper = ruleFor(entries[0].part, entries[0].part.locks[1], "词元", "paper");
    const view = prepareReview("Extra paragraph.\n\n" + repeated, options, [paper]);
    expect(view.entries.map(e => resultFor(e, results)?.text)).toEqual([undefined, undefined, "译文1", "译文2"]);
    expect(resultFor(prepareReview("Changed paragraph.", options, []).entries[0], results)).toBeUndefined();
  });
  it("uses title, adjacent paragraphs, and local definitions without sharing the source document", () => {
    const source = "The token was masked.";
    const doc = "# Masked language modeling\n\n## Service authentication\n\n" + source + "\n\n## Pretraining\n\n" + source;
    const evidence = selectionEvidence(doc, doc.indexOf(source), source.length);
    const { entries } = prepareReview(source, {}, [], evidence);
    expect(entries[0].part.locks[0].target).toBe("令牌");
    expect(JSON.stringify(translationMessages(entries[0].part.task!, false))).not.toMatch(/Service authentication|Masked language/);
    const prev = planDocument("Our OAuth login authenticates a client.\n\n" + source);
    expect(prev.flatMap(p => p.locks.map(l => l.target))).toEqual(["令牌"]);
    const defined = planDocument("# Language models\n\nHere, token refers to an authentication credential.\n\n" + source);
    expect(defined.flatMap(p => p.locks.map(l => l.target))).toEqual(["令牌", "令牌"]);
  });
  it("recognizes non-model senses without a blanket token rule", () => {
    const [part] = planDocument("A token from the lexer differs from a token traded on a blockchain.");
    expect(part.locks.map(l => l.target)).toEqual(["词法单元", "代币"]);
    const glossary = parseGlossary("source,target,sense\ntoken,凭证,身份认证\ntoken,词元,语言模型");
    expect(planDocument(mixed, { glossary })[0].locks.map(l => l.target)).toEqual(["凭证", "词元"]);
  });
  it("does not lose any text or send data URIs when chunking papers, tables or long lines", () => {
    const md = "# Paper\r\n\r\n| Test | Example |\r\n| -- | -- |\r\n| value | $x$ |\r\n\r\n" +
      "A longer paragraph. ".repeat(1800) + "![plot](data:image/png;base64," + "A".repeat(150000) + ")\r\n" +
      "`x` ".repeat(550) + "More prose.\n\n### End";
    const parts = planDocument(md);
    expect(assemble(parts, {})).toBe(md);
    const requests = parts.flatMap(p => p.task ? [p.task] : []);
    expect(requests.at(-1)?.text).toBe("End");
    expect(requests.length).toBeGreaterThan(10);
    expect(requests.every(r => r.text.length < 6000)).toBe(true);
    expect(JSON.stringify(requests)).not.toContain("data:image");
  });
  it("keeps an 8 MiB data URI in the document but out of checkpoints and prompts", () => {
    const md = "Here is ![plot](data:image/png;base64," + "A".repeat(8 * 1024 * 1024 + 1) + ") with a caption.";
    const review = prepareReview(md, {}, []);
    expect(assemble(review.parts, {})).toBe(md);
    expect(review.entries.map(e => e.part.source)).toEqual(["Here is", "with a caption."]);
    expect(JSON.stringify(review.entries)).not.toMatch(/base64/);
  });
  it("keeps ambiguous terms locally reviewable, and flags unmarked duplicate translations", async () => {
    const [term] = planDocument("token");
    const request = vi.fn();
    expect(await translateSegment(term, request, new AbortController().signal)).toEqual({ text: "token", review: true });
    expect(request).not.toHaveBeenCalled();
    const task = planDocument("Use an access token.")[0].task!;
    expect(validTranslation(task, "使用访问令牌⟦0⟧。")).toBe(false);
    expect(validTranslation(task, "使用⟦0⟧。")).toBe(true);
  });
});
