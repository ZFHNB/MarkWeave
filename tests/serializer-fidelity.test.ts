// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { blockSpans, blockSpanText, markdownToDoc, docToMarkdown } from "../src/editor/serializer/markdown";
import { schema } from "../src/editor/schema";
import { computeStats } from "../src/editor/stats";

function roundTrip(markdown: string): string {
  return docToMarkdown(markdownToDoc(markdown, schema));
}

function normalize(markdown: string): string {
  return markdown.replace(/\r\n/g, "\n").trim();
}

describe("Markdown round-trip fidelity", () => {
  it("preserves nested bullet list indentation", () => {
    const md = "- parent\n  - child\n    - grandchild";
    expect(normalize(roundTrip(md))).toBe(md);
  });

  it("preserves ordered list start numbers", () => {
    const md = "3. three\n4. four";
    expect(normalize(roundTrip(md))).toBe(md);
  });

  it("preserves link titles", () => {
    const md = '[text](https://example.com "Title")';
    expect(normalize(roundTrip(md))).toBe(md);
  });

  it("preserves image titles", () => {
    const md = '![alt](image.png "Pic")';
    expect(normalize(roundTrip(md))).toBe(md);
  });

  it("preserves inline marks", () => {
    const md = "**bold** *em* ~~strike~~ `code`";
    expect(normalize(roundTrip(md))).toBe(md);
  });

  it("preserves headings and blockquotes", () => {
    const md = "# Title\n\n> quoted text";
    expect(normalize(roundTrip(md))).toBe(md);
  });
});

describe("serialized Markdown block offsets", () => {
  it("keeps internal blank lines inside a fenced block and aligns subsequent blocks", () => {
    const blocks = ["# 开始", "```js\nconst first = 123456789;\n\nnext();\n```", "目标段落", "结尾"];
    const doc = markdownToDoc(blocks.join("\n\n"), schema);
    const markdown = docToMarkdown(doc);
    expect(markdown).toBe(blocks.join("\n\n"));
    expect(blockSpans(doc).map(({ start, end }) => markdown.slice(start, end))).toEqual(blocks);
    expect(blockSpanText(doc, 2)).toBe("目标段落");
  });

  it("preserves whitespace blocks in a nonempty document and collapses an empty document", () => {
    const blank = schema.node("paragraph", null, schema.text("   "));
    const empty = schema.node("paragraph");
    const doc = schema.node("doc", null, [blank, empty, schema.node("paragraph", null, schema.text("end"))]);
    expect(blockSpans(doc)).toEqual([{ start: 0, end: 3 }, { start: 5, end: 5 }, { start: 7, end: 10 }]);
    expect(blockSpans(schema.node("doc", null, [blank, empty]))).toEqual([{ start: 0, end: 0 }, { start: 0, end: 0 }]);
  });
});

describe("computeStats", () => {
  it("counts serialized lines", () => {
    expect(computeStats("a\n\nb").lines).toBe(3);
    expect(computeStats("").lines).toBe(1);
  });

  it("counts CJK characters and latin words", () => {
    const stats = computeStats("你好 world");
    expect(stats.words).toBe(3);
    expect(stats.chars).toBe(8);
  });
});

describe("M0 required styles", () => {
  const css = fs.readFileSync(
    path.resolve(process.cwd(), "src/styles/typora-theme.css"),
    "utf8"
  );

  it("contains print rules", () => {
    expect(css).toMatch(/@media\s+print/);
  });

  it("constrains images to the content width", () => {
    expect(css).toMatch(/\.md-image\s*\{[^}]*max-width:\s*100%/s);
  });
});
