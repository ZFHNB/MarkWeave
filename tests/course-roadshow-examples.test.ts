import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { schema } from "../src/editor/schema";
import { docToMarkdown, markdownToDoc } from "../src/editor/serializer/markdown";
import { indexCrossReferences } from "../src/editor/cross-references";
import { parseMermaidNodeLinks, detectDiagramDrift } from "../src/diagram/diagram-index";
import { parseUMLDocument } from "../src/diagram/uml/serializer";
import { computeBacklinks, resolveNoteLinkTarget, type NoteLinkCandidate } from "../src/workspace/backlinks";
import { buildKnowledgeGraph } from "../src/ai/qoder/ai/knowledgeGraph";
import { parseFrontMatter } from "../src/export/front-matter";
import { splitMarkdownIntoSlides } from "../src/export/slides-and-templates";

const root = process.cwd();
const dir = join(root, "examples", "course-roadshow");
const sdlcDir = join(root, "docs", "sdlc");
const sample = (name: string) => readFileSync(join(dir, name), "utf8");

const DEMO_FILES = [
  "01-所见即所得与学术排版.md",
  "02-可视化图表与知识索引.md",
  "03-文献精读与语义知识库.md",
  "04-离线演示稿与多格式导出.md",
] as const;

const REP_SDLC_FILE = "04-概要设计说明书.md";

function buildDemoCandidates(): NoteLinkCandidate[] {
  return DEMO_FILES.map((file) => ({
    id: file,
    title: file.replace(/\.md$/, ""),
    path: join(dir, file),
    relativePath: file,
    content: sample(file),
  }));
}

function buildAllRepoCandidates(): NoteLinkCandidate[] {
  return [
    ...buildDemoCandidates(),
    {
      id: `sdlc/${REP_SDLC_FILE}`,
      title: REP_SDLC_FILE.replace(/\.md$/, ""),
      path: join(sdlcDir, REP_SDLC_FILE),
      relativePath: `docs/sdlc/${REP_SDLC_FILE}`,
      content: readFileSync(join(sdlcDir, REP_SDLC_FILE), "utf8"),
    },
  ];
}

describe("course roadshow examples", () => {
  it("preserves syntax and resolves all academic cross-references in 01 across round trips", () => {
    const raw = sample("01-所见即所得与学术排版.md");
    const doc = markdownToDoc(raw, schema);
    const saved = docToMarkdown(doc);

    expect(saved).toContain("title: MarkWeave 排版与交互总览");
    expect(saved).toContain("[toc]");
    expect(saved).toContain("==高亮==");
    expect(saved).toContain("10^3^");
    expect(saved).toContain("H~2~O");
    expect(saved).toContain("[^1]");

    for (const current of [doc, markdownToDoc(saved, schema)]) {
      const { targets, links } = indexCrossReferences(current);
      for (const key of ["table:1", "equation:1", "section:2", "citation:1", "citation:2"]) {
        expect(targets.has(key), `missing target ${key}`).toBe(true);
        expect(links.some((l) => l.key === key), `missing link ${key}`).toBe(true);
      }
    }
  });

  it("validates Mermaid diagrams, representative node links without drift, and UML asset in 02", async () => {
    const raw = sample("02-可视化图表与知识索引.md");
    const saved = docToMarkdown(markdownToDoc(raw, schema));
    const mermaidBlocks = [...saved.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1]);
    expect(mermaidBlocks).toHaveLength(2);

    const { default: mermaid } = await import("mermaid");
    for (const chart of mermaidBlocks) {
      expect(await mermaid.parse(chart)).toBeTruthy();
    }

    const nodeLinks = parseMermaidNodeLinks(mermaidBlocks[0]);
    expect(Object.keys(nodeLinks).sort()).toEqual(["Arch", "Editor", "Export", "Knowledge"]);

    const candidates = buildAllRepoCandidates();
    const sourcePath = join(dir, "02-可视化图表与知识索引.md");
    const mermaidDrift = detectDiagramDrift(
      Object.entries(nodeLinks).map(([nodeId, linkTarget]) => ({
        nodeId,
        label: nodeId,
        linkTarget,
      })),
      sourcePath,
      candidates,
    );
    expect(mermaidDrift.every((item) => item.status === "ok"), JSON.stringify(mermaidDrift)).toBe(true);

    const umlRef = saved.match(/!\[.*?\]\((assets\/.*?\.uml\.json)\)/)?.[1];
    expect(umlRef).toBe("assets/architecture.uml.json");
    const { document: umlDoc, warnings } = parseUMLDocument(sample(umlRef!));
    expect(warnings).toEqual([]);
    expect(umlDoc.nodes).toHaveLength(4);
    expect(umlDoc.edges).toHaveLength(4);

    const umlDrift = detectDiagramDrift(
      umlDoc.nodes
        .filter((n) => Boolean(n.linkTarget))
        .map((n) => ({ nodeId: n.id, label: n.text || n.id, linkTarget: n.linkTarget! })),
      sourcePath,
      candidates,
    );
    expect(umlDrift).toHaveLength(4);
    expect(umlDrift.every((item) => item.status === "ok"), JSON.stringify(umlDrift)).toBe(true);
  }, 30000);

  it("connects demo and representative docs via backlinks, knowledge graph, and wikilinks", () => {
    const raw03 = sample("03-文献精读与语义知识库.md");
    const doc03 = markdownToDoc(raw03, schema);
    const { targets, links } = indexCrossReferences(doc03);
    expect(targets.has("table:1")).toBe(true);
    expect(links.some((l) => l.key === "table:1")).toBe(true);

    const candidates = buildDemoCandidates();
    for (const target of candidates) {
      const incoming = computeBacklinks(
        { id: target.id, title: target.title, path: target.path },
        candidates,
      );
      expect(incoming.length, `${target.id} should have backlinks`).toBeGreaterThanOrEqual(2);
    }

    const graph = buildKnowledgeGraph(
      buildAllRepoCandidates().map((c, index) => ({
        id: c.id,
        title: c.title,
        path: c.path ?? undefined,
        content: c.content,
        tags: [],
        archived: false,
        pinned: false,
        updatedAt: 1000 + index,
        revision: 1,
      })),
    );
    expect(graph.nodes).toHaveLength(5);
    expect(graph.counts.reference).toBeGreaterThanOrEqual(6);

    const mockWorkspaceNotes: NoteLinkCandidate[] = [
      { id: "n1", title: "NeurIPS-2025-heterogeneous-graph-transformers-for-simultaneous-mobile-multi-robot-task-allocation-and-scheduling-under-temporal-constraints-Paper-Conference-译文.md", path: null, relativePath: "NeurIPS-译文.md", content: "" },
      { id: "m1", title: "新建 Markdown.md", path: null, relativePath: "新建 Markdown.md", content: "" },
      { id: "s1", title: "综合研报-多文档知识综合研报.md", path: null, relativePath: "综合研报.md", content: "" },
    ];
    expect(resolveNoteLinkTarget("wikilink://NeurIPS-2025-heterogeneous-graph-transformers-for-simultaneous-mobile-multi-robot-task-allocation-and-scheduling-under-temporal-constraints-Paper-Conference-译文", null, mockWorkspaceNotes)?.id).toBe("n1");
    expect(resolveNoteLinkTarget("wikilink://新建%20Markdown", null, mockWorkspaceNotes)?.id).toBe("m1");
    expect(resolveNoteLinkTarget("wikilink://综合研报-多文档知识综合研报", null, mockWorkspaceNotes)?.id).toBe("s1");
  });

  it("parses front matter and splits 04 cleanly into a 4-slide offline deck", async () => {
    const raw = sample("04-离线演示稿与多格式导出.md");
    const fmBlock = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? "";
    const fm = parseFrontMatter(fmBlock);
    expect(fm.title).toBe("MarkWeave 课程期末路演");
    expect(fm.papersize).toBe("a4");

    const deck = splitMarkdownIntoSlides(raw);
    expect(deck.title).toBe("MarkWeave 课程期末路演");
    expect(deck.slides).toHaveLength(4);

    const saved = docToMarkdown(markdownToDoc(raw, schema));
    const chart = saved.match(/```mermaid\n([\s\S]*?)```/)?.[1] ?? "";
    const { default: mermaid } = await import("mermaid");
    expect(await mermaid.parse(chart)).toBeTruthy();
  }, 30000);
});
