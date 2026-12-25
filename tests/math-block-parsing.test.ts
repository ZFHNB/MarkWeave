// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { schema } from "../src/editor/schema";
import { markdownToDoc, docToMarkdown } from "../src/editor/serializer/markdown";
import type { Node as PMNode } from "prosemirror-model";

/**
 * 回归：块级公式 `$$...$$` 与转义竖线 `\|` 的解析必须尊重 Markdown 结构。
 *
 * 历史问题：markdownToDoc 用一条盲正则 `/\\$\\$([\\s\\S]*?)\\$/g` 在 markdown-it
 * 之前对整段源码做替换，导致代码块 / 行内代码 / HTML / 引用前缀里的 `$$` 被改写，
 * 且任意两个 `$$` 会跨块惰性配对、吞掉中间所有内容（静默数据损坏）。
 * 同时 `\|` → 占位符的整篇替换也误伤了代码、行内公式与链接属性。
 *
 * 现在改为 markdown-it 块级规则（typora-block-rules 的 mathBlockRule），
 * 并移除 `\|` 占位符（markdown-it 原生 escapedSplit 已正确）。
 */

const BS = "\\";

function topTypes(doc: PMNode): string[] {
  const out: string[] = [];
  doc.forEach((n) => out.push(n.type.name));
  return out;
}

function mathFormulas(doc: PMNode): string[] {
  const out: string[] = [];
  doc.descendants((n) => {
    if (n.type.name === "math_block") out.push(n.attrs.formula);
  });
  return out;
}

function codeTexts(doc: PMNode): string[] {
  const out: string[] = [];
  doc.descendants((n) => {
    if (n.type.name === "code_block") out.push(n.textContent);
  });
  return out;
}

function inlineCodeTexts(doc: PMNode): string[] {
  const out: string[] = [];
  doc.descendants((n) => {
    if (!n.isText) return;
    if (n.marks.some((m) => m.type.name === "code")) out.push(n.text || "");
  });
  return out;
}

function parse(md: string): PMNode {
  return markdownToDoc(md, schema);
}

describe("块级公式不误伤代码与行内代码", () => {
  it("围栏代码块内的 $$ 逐字保留", () => {
    const md = '```js\nconst x = "$$notmath$$";\n```';
    const doc = parse(md);
    expect(topTypes(doc)).toEqual(["code_block"]);
    expect(codeTexts(doc)).toEqual(['const x = "$$notmath$$";']);
    expect(mathFormulas(doc)).toEqual([]);
  });

  it("围栏代码块内独立成行的 $$...$$ 逐字保留", () => {
    const md = "```\nbefore\n$$\nx = 1\n$$\nafter\n```";
    const doc = parse(md);
    expect(mathFormulas(doc)).toEqual([]);
    expect(codeTexts(doc)).toEqual(["before\n$$\nx = 1\n$$\nafter"]);
  });

  it("波浪线围栏 ~~~ 内的 $$ 同样逐字保留", () => {
    const md = "~~~js\nconst x = '$$notmath$$';\n~~~";
    expect(codeTexts(parse(md))).toEqual(["const x = '$$notmath$$';"]);
  });

  it("缩进代码块内的 $$ 逐字保留", () => {
    const md = '    const x = "$$notmath$$";';
    expect(codeTexts(parse(md))).toEqual(['const x = "$$notmath$$";']);
  });

  it("行内代码里的 $$ 逐字保留", () => {
    const md = "文字 `$$notmath$$` 文字";
    const doc = parse(md);
    expect(inlineCodeTexts(doc)).toEqual(["$$notmath$$"]);
    expect(docToMarkdown(doc)).toContain("`$$notmath$$`");
  });
});

describe("块级公式与代码/表格共存", () => {
  it("代码块里的 $$ 不会与后面的真实公式跨块配对", () => {
    const md = '```js\nconst s = "$$";\n```\n\n$$\ny=2\n$$';
    const doc = parse(md);
    expect(codeTexts(doc)).toEqual(['const s = "$$";']);
    expect(mathFormulas(doc)).toEqual(["y=2"]);
  });

  it("表格行内代码里的 $$ 与后续真实公式共存，表格结构不变", () => {
    const md = "| a | `$$` |\n| --- | --- |\n| 1 | 2 |\n\n$$\nx=1\n$$";
    const doc = parse(md);
    expect(topTypes(doc)).toEqual(["table", "math_block"]);
    expect(mathFormulas(doc)).toEqual(["x=1"]);
  });

  it("真实公式紧邻表格两侧都保留", () => {
    const md = "$$\na=1\n$$\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n$$\nb=2\n$$";
    const doc = parse(md);
    expect(mathFormulas(doc)).toEqual(["a=1", "b=2"]);
  });
});

describe("块级公式的正常场景", () => {
  it("多行公式", () => {
    expect(mathFormulas(parse("$$\nE = mc^2\n$$"))).toEqual(["E = mc^2"]);
  });

  it("单行公式规范化为多行", () => {
    const doc = parse("$$E=mc^2$$");
    expect(mathFormulas(doc)).toEqual(["E=mc^2"]);
    expect(docToMarkdown(doc)).toBe("$$\nE=mc^2\n$$");
  });

  it("引用块内的公式不混入 > 前缀", () => {
    const doc = parse("> $$\n> x=1\n> $$");
    expect(mathFormulas(doc)).toEqual(["x=1"]);
  });

  it("列表项内的公式", () => {
    const doc = parse("- item\n\n  $$\n  x=1\n  $$\n\n- item2");
    expect(mathFormulas(doc)).toEqual(["x=1"]);
  });

  it("未闭合的 $$ 退回普通段落，不吞掉后文", () => {
    const doc = parse("$$\nnever closes\n\ntail");
    expect(mathFormulas(doc)).toEqual([]);
    expect(doc.textContent).toContain("never closes");
    expect(doc.textContent).toContain("tail");
  });

  it("行内公式 $x$ 与块级公式混合", () => {
    const doc = parse("before $a+b$ here\n\n$$\nc\n$$");
    expect(mathFormulas(doc)).toEqual(["c"]);
  });
});

describe("转义美元符号往返稳定", () => {
  it("\\$\\$ 转义在保存重开后仍是文本而非公式", () => {
    const src = `${BS}$${BS}$notmath${BS}$${BS}$`;
    const once = parse(src);
    expect(mathFormulas(once)).toEqual([]);
    const out = docToMarkdown(once);
    const twice = parse(out);
    expect(mathFormulas(twice)).toEqual([]);
    expect(docToMarkdown(twice)).toBe(out);
  });

  it("正文里的字面 $$ 往返后仍是文本", () => {
    const src = `文本 ${BS}$${BS}$${BS}$${BS}$ 结束`;
    const once = docToMarkdown(parse(src));
    expect(docToMarkdown(parse(once))).toBe(once);
    expect(mathFormulas(parse(once))).toEqual([]);
  });

  it("金额写法 $5 与 $10 不被当作公式", () => {
    const md = "价格 $5 和 $10";
    expect(docToMarkdown(parse(md))).toBe(md);
  });
});

describe("转义竖线 \\| 逐字保真", () => {
  it("代码块里的 \\| 不被吞掉", () => {
    const md = '```js\nconst re = /a\\|b/;\n```';
    expect(codeTexts(parse(md))).toEqual(["const re = /a\\|b/;"]);
  });

  it("行内代码里的 \\| 不被吞掉", () => {
    const md = "Use `a\\|b` here.";
    expect(inlineCodeTexts(parse(md))).toEqual(["a\\|b"]);
  });

  it("表格单元格的 \\| 仍能正确转义且不拆列", () => {
    const md = "| A | B |\n| :--- | :--- |\n| a \\| b | c |";
    const doc = parse(md);
    expect(topTypes(doc)).toEqual(["table"]);
    expect(docToMarkdown(doc)).toBe(md);
  });
});
