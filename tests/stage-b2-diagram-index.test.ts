// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import {
  detectDiagramDrift,
  extractMarkdownHeadings,
  parseMermaidNodeLinks,
  stripMermaidNodeLinks,
  writeMermaidNodeLinks,
} from "../src/diagram/diagram-index";
import { createEmptyDocument, createNode } from "../src/diagram/uml/model";
import { parseUMLDocument, serializeUMLDocument } from "../src/diagram/uml/serializer";
import { renderUMLToSVG } from "../src/diagram/uml/render";
import type { NoteLinkCandidate } from "../src/workspace/backlinks";

describe("Stage B-2: Diagram-as-Index & Drift Check", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  const notes: NoteLinkCandidate[] = [
    {
      id: "n-arch",
      title: "系统架构设计规范",
      path: "D:\\kb\\arch.md",
      relativePath: "arch.md",
      content: "# 系统架构设计规范\n\n## 缓存策略\n\nLRU + Redis。\n\n### 降级机制\n\n本地兜底。",
    },
    {
      id: "n-api",
      title: "网关接口",
      path: "D:\\kb\\api.md",
      relativePath: "api.md",
      content: "# 网关接口\n\n```md\n## 不应提取的代码块标题\n```\n\n## 鉴权流程\n\nToken 校验。",
    },
  ];

  it("reads, writes, and strips markweave_links annotations cleanly without losing positions", () => {
    const base = `%% {markweave_positions: {"A":{"x":10,"y":20}}} %%\nflowchart LR\n  A[网关] --> B[缓存]`;
    const withLinks = writeMermaidNodeLinks(base, {
      A: "api.md#鉴权流程",
      B: "arch.md#缓存策略",
    });

    expect(withLinks).toContain("%% {markweave_positions:");
    expect(withLinks).toContain("%% {markweave_links:");
    expect(parseMermaidNodeLinks(withLinks)).toEqual({
      A: "api.md#鉴权流程",
      B: "arch.md#缓存策略",
    });

    const cleared = writeMermaidNodeLinks(withLinks, {});
    expect(parseMermaidNodeLinks(cleared)).toEqual({});
    expect(stripMermaidNodeLinks(withLinks)).not.toContain("markweave_links");
    expect(stripMermaidNodeLinks(withLinks)).toContain("flowchart LR");
  });

  it("extracts headings while ignoring fenced code and detects ok / missing-heading / missing-note drift", () => {
    expect(extractMarkdownHeadings(notes[1].content)).toEqual(["网关接口", "鉴权流程"]);

    const drift = detectDiagramDrift(
      [
        { nodeId: "A", label: "网关", linkTarget: "./api.md#鉴权流程" },
        { nodeId: "B", label: "缓存", linkTarget: "./arch.md#不存在的章节" },
        { nodeId: "C", label: "支付", linkTarget: "./missing-payment.md" },
      ],
      "D:\\kb\\index.md",
      notes
    );

    expect(drift.map((d) => d.status)).toEqual(["ok", "missing-heading", "missing-note"]);
    expect(drift[0].resolvedNoteTitle).toBe("网关接口");
    expect(drift[1].resolvedNoteTitle).toBe("系统架构设计规范");
  });

  it("round-trips UMLNode.linkTarget and renders data-link-target badge in SVG across shapes", () => {
    const doc = createEmptyDocument(800, 600);
    doc.nodes.push(
      createNode({
        id: "n1",
        kind: "uml_class",
        x: 40,
        y: 40,
        width: 180,
        height: 110,
        text: "CacheService",
        linkTarget: "arch.md#缓存策略",
      }),
      createNode({
        id: "n2",
        kind: "uml_database",
        x: 300,
        y: 40,
        width: 140,
        height: 100,
        text: "Redis",
      })
    );

    const json = serializeUMLDocument(doc);
    const { document: reparsed } = parseUMLDocument(json);
    expect(reparsed.nodes[0].linkTarget).toBe("arch.md#缓存策略");
    expect(reparsed.nodes[1].linkTarget).toBeUndefined();

    const svg = renderUMLToSVG(reparsed, { cropToContent: true });
    expect(svg).toContain('data-link-target="arch.md#缓存策略"');
    expect(svg).toContain("uml-node-linked");
    expect(svg).toContain("uml-link-badge");
  });
});
