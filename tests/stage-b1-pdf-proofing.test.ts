// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  PdfProofingStudio,
  buildBibTeXSnippet,
  buildPdfCitationFootnote,
  extractProofingAnchors,
  extractSourcePdfFromMarkdown,
  injectPdfAcademicMetadata,
  toLocalAppUrl,
} from "../src/workspace/pdf-proofing";

describe("Stage B-1: MinerU PDF Dual-Column Proofing & Academic Citation Studio", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("extracts formula, table, and heading anchors and flags suspicious OCR artifacts", () => {
    const md = [
      "---",
      "title: \"Transformer Notes\"",
      "---",
      "# 1. Attention Mechanism",
      "Inline math bug $\\left(\\frac{a}{b}$ without right delim.",
      "",
      "$$",
      "E = mc^2",
      "$$",
      "",
      "| Layer | Dim |",
      "| --- | --- |",
      "| Attn | 512 |",
      "| BrokenRowOnlyOneCol |",
    ].join("\n");

    const anchors = extractProofingAnchors(md);
    expect(anchors.some((a) => a.kind === "heading" && a.preview.includes("Attention"))).toBe(true);
    const badFormula = anchors.find((a) => a.kind === "formula" && a.suspicious);
    expect(badFormula).toBeDefined();
    expect(badFormula!.reason).toMatch(/\\left|闭合/);

    const cleanBlockFormula = anchors.find((a) => a.kind === "formula" && !a.suspicious);
    expect(cleanBlockFormula).toBeDefined();

    const badTable = anchors.find((a) => a.kind === "table");
    expect(badTable).toBeDefined();
    expect(badTable!.suspicious).toBe(true);
  });

  it("injects academic Front Matter metadata idempotently and extracts source_pdf", () => {
    const plain = "# Paper Title\n\nBody paragraph.";
    const withMeta = injectPdfAcademicMetadata(plain, {
      sourcePdf: "D:\\papers\\attention_is_all_you_need.pdf",
      title: "Attention Is All You Need",
      parsedAt: "2026-12-03",
    });
    expect(withMeta).toContain('source_pdf: "D:\\\\papers\\\\attention_is_all_you_need.pdf"');
    expect(withMeta).toContain('parsed_at: "2026-12-03"');
    expect(extractSourcePdfFromMarkdown(withMeta)).toBe("D:\\papers\\attention_is_all_you_need.pdf");

    // Merging again updates values without duplicating keys or clobbering custom keys
    const customFm = "---\ntags: [nlp, transformer]\n---\n\n# Body";
    const merged = injectPdfAcademicMetadata(customFm, {
      sourcePdf: "/docs/paper.pdf",
      parsedAt: "2026-12-04",
    });
    expect(merged).toContain("tags: [nlp, transformer]");
    expect(merged.match(/^source_pdf:/gm)).toHaveLength(1);
    expect(extractSourcePdfFromMarkdown(merged)).toBe("/docs/paper.pdf");
  });

  it("builds unique page citation footnotes, BibTeX snippets, and local app:// URLs", () => {
    const first = buildPdfCitationFootnote("D:\\papers\\demo.pdf", 4, "intro");
    expect(first.ref).toBe("[^p4]");
    expect(first.def).toContain("《demo.pdf》第 4 页");

    const second = buildPdfCitationFootnote("D:\\papers\\demo.pdf", 4, first.def);
    expect(second.ref).toBe("[^p4-2]");

    const bib = buildBibTeXSnippet("Sparse Attention Survey", "D:\\papers\\sparse.pdf", 2026);
    expect(bib).toContain("@misc{");
    expect(bib).toContain("year = {2026}");
    expect(bib).toContain("Parsed from sparse.pdf via MarkWeave MinerU");

    expect(toLocalAppUrl("D:\\papers\\test doc.pdf")).toBe(
      "app://markweave/__local/D:/papers/test%20doc.pdf"
    );
  });

  it("drives PdfProofingStudio split panel UI for audit filtering and jump actions", () => {
    const container = document.createElement("aside");
    container.hidden = true;
    document.body.appendChild(container);

    const jumped: number[] = [];
    const studio = new PdfProofingStudio({
      container,
      isDesktop: () => true,
      getMarkdown: () => "# Section\n\n$$\nx = \\frac{1\n$$\n",
      getDocTitle: () => "Demo",
      onJumpToLine: (line) => jumped.push(line),
      onInsertCitationFootnote: vi.fn(),
      onInjectMetadata: vi.fn(),
      onCopyBibtex: vi.fn(),
      onPickPdf: async () => null,
    });

    studio.open("D:\\papers\\demo.pdf");
    expect(container.hidden).toBe(false);
    expect(container.querySelector<HTMLIFrameElement>(".ty-pdf-frame")?.src).toContain("#page=1");

    container.querySelector<HTMLButtonElement>('[data-pdf-tab="audit"]')?.click();
    const auditBtn = container.querySelector<HTMLButtonElement>(".ty-pdf-audit-card.is-suspicious");
    expect(auditBtn).not.toBeNull();
    auditBtn!.click();
    expect(jumped.length).toBe(1);

    studio.close();
    expect(container.hidden).toBe(true);
  });

  it("enables .pdf LOCAL_MIME and Chromium PDF plugins in electron/main.cjs", () => {
    const mainCjs = fs.readFileSync(path.resolve(process.cwd(), "electron/main.cjs"), "utf8");
    expect(mainCjs).toContain('".pdf": "application/pdf"');
    expect(mainCjs).toContain("plugins: true");
  });
});
