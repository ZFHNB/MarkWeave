import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { indexCrossReferences } from "../src/editor/cross-references";
import { schema } from "../src/editor/schema";
import { docToMarkdown, markdownToDoc } from "../src/editor/serializer/markdown";
import { parseUMLDocument } from "../src/diagram/uml/serializer";
import { getDocumentInk, inkBlockSignature } from "../src/drawing/document-ink";
import { parseMwCanvas } from "../src/drawing/mw-canvas";
import { parseGlossary } from "../src/translation/terms";
import { planDocument } from "../src/translation/document";
import { alignPages } from "../src/translation/page-layout";
import { readPairs, searchPairs } from "../src/translation/reading-state";

const dir = join(process.cwd(), "examples", "three-minute");
const sample = (name: string) => readFileSync(join(dir, name), "utf8");

describe("three-minute warehouse demo", () => {
  it("resolves the visible numbers, including the formula after a Markdown round trip", () => {
    const doc = markdownToDoc(sample("01-研究笔记.md"), schema);
    for (const current of [doc, markdownToDoc(docToMarkdown(doc), schema)]) {
      const { links, targets } = indexCrossReferences(current);
      for (const key of ["table:1", "equation:1", "section:3", "citation:1"]) {
        expect(targets.has(key), key).toBe(true);
        expect(links.some(l => l.key === key), key).toBe(true);
      }
    }
  });

  it("uses the included glossary to distinguish the two tokens in the demo sentence", () => {
    const glossary = parseGlossary(sample("assets/terms.csv"));
    const sentence = sample("03-调度设计.md").split(/\r?\n/).find(l => l.startsWith("The API"))!;
    const locks = planDocument(sentence, { glossary }).flatMap(part => part.locks);
    expect(locks.map(l => l.target)).toEqual(expect.arrayContaining(["访问令牌", "输入词元"]));
  });

  it("loads the editable diagram and retains the flowchart when saving", async () => {
    const md = sample("03-调度设计.md");
    const name = md.match(/!\[.*?\]\((assets\/.*?\.uml\.json)\)/)![1];
    const { document, warnings } = parseUMLDocument(sample(name));
    expect(warnings).toEqual([]);
    expect(document.nodes).toHaveLength(3);
    expect(document.edges).toHaveLength(2);
    const saved = docToMarkdown(markdownToDoc(md, schema));
    const chart = saved.split("```mermaid")[1].split("```")[0];
    const { default: mermaid } = await import("mermaid");
    expect(await mermaid.parse(chart)).toBeTruthy();
    expect(saved).toContain(name);
  }, 30000);

  it("keeps both the editable route map and the handwritten mark anchored to the title", () => {
    const options = { allowMwCanvas: true };
    const doc = markdownToDoc(sample("04-路线批注.mw"), schema, options);
    const saved = docToMarkdown(doc, { includeDocumentInk: true });
    const board = parseMwCanvas(saved.split("```mw-canvas")[1].split("```")[0]);
    expect(board?.objects.some(obj => obj.type === "text" && obj.text.includes("100 m"))).toBe(true);
    const opened = markdownToDoc(saved, schema, options);
    expect(getDocumentInk(opened)?.strokes[0].segments[0]).toMatchObject({
      block: 0, signature: inkBlockSignature(opened.child(0)),
    });
  });

  it("pairs every translated passage with the actual PDF text layer and finds both languages", async () => {
    const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const pairs = readPairs(sample("02-原译段落.json"));
    const source = sample("02-英文原稿.md");
    for (const { original } of pairs) expect(source).toContain(original);
    const data = new Uint8Array(readFileSync(join(dir, "02-路口实验.pdf")));
    const task = getDocument({ data, useSystemFonts: true });
    try {
      const pdf = await task.promise;
      expect(pdf.numPages).toBe(1);
      const page = await pdf.getPage(1);
      const viewport = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent();
      const runs = items.flatMap(item => {
        if (!("str" in item) || !item.str.trim()) return [];
        const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
        return [{ text: item.str, x, y, height: item.height, width: item.width }];
      });
      const { pages, mapped } = alignPages([runs], pairs);
      expect(mapped.size).toBe(10);
      expect(mapped.size).toBe(pairs.length);
      expect(searchPairs(pages, pairs, "40%")).toEqual([{ index: 0, pair: 1 }]);
      expect(searchPairs(pages, pairs, "电量消耗")).toEqual([{ index: 0, pair: 9 }]);
      expect(searchPairs(pages, pairs, "battery use")).toEqual([{ index: 0, pair: 9 }]);
    } finally {
      await task.destroy();
    }
  }, 30000);
});
