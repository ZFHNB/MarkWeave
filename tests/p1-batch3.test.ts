// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { openMenu, closeAllMenus } from "../src/ui/components";
import { enhanceMermaidSvgReadability } from "../src/editor/diagram/mermaid-interactor";
import { smartConnectPorts } from "../src/diagram/uml/hit-test";
import { createEmptyDocument, createNode, createEdge } from "../src/diagram/uml/model";
import { computeContentBounds, renderUMLToSVG } from "../src/diagram/uml/render";
import { parseUMLDocument, serializeUMLDocument } from "../src/diagram/uml/serializer";
import { UMLEditorState } from "../src/diagram/uml/editor-state";
import { UMLCanvas } from "../src/diagram/uml/canvas";
import { buildLocalFallbackAnswer } from "../src/ai/qoder/ai/rag";
import { buildKnowledgeGraph } from "../src/ai/qoder/ai/knowledgeGraph";
import { shouldMountParentFolder } from "../src/workspace/folder-workspace";
import type { Note } from "../src/ai/qoder/types";

describe("P1 Batch 3 fixes", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    closeAllMenus();
  });

  it("[P1-6] opening submenu keeps parent menu mounted and clicking leaf closes full stack", () => {
    const anchor = document.createElement("button");
    document.body.appendChild(anchor);
    let exported = false;

    openMenu(anchor, [
      { label: "新建文件", onClick: () => {} },
      {
        label: "导出",
        submenu: [{ label: "PDF", onClick: () => { exported = true; } }],
      },
    ]);

    const level0 = document.querySelector('.ty-menu-popup[data-menu-level="0"]');
    expect(level0).not.toBeNull();

    const exportRow = Array.from(level0!.querySelectorAll<HTMLButtonElement>(".ty-menu-item")).find(
      (b) => b.textContent?.includes("导出")
    )!;
    exportRow.click();

    expect(document.querySelector('.ty-menu-popup[data-menu-level="0"]')).not.toBeNull();
    const level1 = document.querySelector('.ty-menu-popup[data-menu-level="1"]');
    expect(level1).not.toBeNull();

    const pdfBtn = Array.from(level1!.querySelectorAll<HTMLButtonElement>(".ty-menu-item")).find(
      (b) => b.textContent?.includes("PDF")
    )!;
    pdfBtn.click();

    expect(exported).toBe(true);
    expect(document.querySelectorAll(".ty-menu-popup").length).toBe(0);
  });

  it("[P1-7] keeps Mermaid label and node geometry when raising edge labels", () => {
    const svgNS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(svgNS, "svg");
    const root = document.createElementNS(svgNS, "g");
    const edgeLabels = document.createElementNS(svgNS, "g");
    edgeLabels.setAttribute("class", "edgeLabels");
    const nodes = document.createElementNS(svgNS, "g");
    nodes.setAttribute("class", "nodes");

    const node = document.createElementNS(svgNS, "g");
    node.setAttribute("class", "node");
    const rect = document.createElementNS(svgNS, "rect");
    rect.setAttribute("class", "basic label-container");
    rect.setAttribute("x", "-45");
    rect.setAttribute("y", "-20");
    rect.setAttribute("width", "90");
    rect.setAttribute("height", "40");
    const fo = document.createElementNS(svgNS, "foreignObject");
    fo.setAttribute("x", "-35");
    fo.setAttribute("y", "-12");
    fo.setAttribute("width", "70");
    fo.setAttribute("height", "24");
    const span = document.createElement("span");
    span.className = "nodeLabel";
    span.textContent = "ProseMirror 文档树";
    fo.appendChild(span);
    node.appendChild(rect);
    node.appendChild(fo);
    nodes.appendChild(node);

    // Intentionally place edgeLabels BEFORE nodes initially
    root.appendChild(edgeLabels);
    root.appendChild(nodes);
    svg.appendChild(root);

    enhanceMermaidSvgReadability(svg);

    expect(fo.getAttribute("width")).toBe("70");
    expect(rect.getAttribute("width")).toBe("90");
    expect(span.style.whiteSpace).toBe("");
    // edgeLabels must now come AFTER nodes in SVG paint order
    expect(root.lastElementChild).toBe(edgeLabels);
  });

  it("[P1-8] snaps horizontal UML nodes right->left, supports UML shapes & crops preview viewBox", () => {
    const left = createNode({ kind: "uml_class", x: 100, y: 120, width: 180, height: 120, text: "User\n---\n+ id: string\n---\n+ login()" });
    const right = createNode({ kind: "uml_database", x: 380, y: 130, width: 140, height: 100, text: "DB" });
    const below = createNode({ kind: "uml_actor", x: 120, y: 340, width: 90, height: 120, text: "Guest" });

    expect(smartConnectPorts(left, right)).toEqual({ fromPort: "right", toPort: "left" });
    expect(smartConnectPorts(right, left)).toEqual({ fromPort: "left", toPort: "right" });
    expect(smartConnectPorts(left, below)).toEqual({ fromPort: "bottom", toPort: "top" });

    const doc = createEmptyDocument(1200, 800);
    doc.nodes.push(left, right);
    doc.edges.push(
      createEdge({
        from: { type: "node", nodeId: left.id, port: "right" },
        to: { type: "node", nodeId: right.id, port: "left" },
        label: "reads",
      })
    );

    const parsed = parseUMLDocument(serializeUMLDocument(doc));
    expect(parsed.warnings).toHaveLength(0);
    expect(parsed.document.nodes.map((n) => n.kind)).toEqual(["uml_class", "uml_database"]);

    const bounds = computeContentBounds(doc, 20);
    expect(bounds.width).toBeLessThan(600);
    expect(bounds.height).toBeLessThan(300);

    const croppedSvg = renderUMLToSVG(doc, { cropToContent: true, padding: 20 });
    expect(croppedSvg).toContain(`viewBox="${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}"`);
    expect(croppedSvg).toContain("ellipse");
  });

  it("[P1-8] UML canvas dblclick opens isolated inline textarea editor", () => {
    const doc = createEmptyDocument(800, 600);
    const n1 = createNode({ kind: "rectangle", x: 100, y: 100, width: 160, height: 80, text: "Init" });
    doc.nodes.push(n1);
    const state = new UMLEditorState(doc);
    const canvas = new UMLCanvas({ state });
    document.body.appendChild(canvas.dom);

    (canvas as unknown as { editNodeText: (id: string) => void }).editNodeText(n1.id);
    const editor = canvas.dom.querySelector<HTMLTextAreaElement>(".uml-node-editor");
    expect(editor).not.toBeNull();
    expect(editor!.value).toBe("Init");

    editor!.value = "Updated";
    editor!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(state.getNode(n1.id)?.text).toBe("Updated");
  });

  it("[P1-9] local mode summary prompt bridges extractive summary + citations and keeps graph padding", () => {
    const notes: Note[] = [
      {
        id: "n1",
        title: "架构设计",
        path: "/tmp/arch.md",
        content: "# 架构设计\n\nMarkWeave 采用 ProseMirror 内核与本地向量检索。\n\n## 核心模块\n\n包含 Mermaid 图表拖拽与 UML 矢量画布。",
        tags: ["架构"],
        updatedAt: Date.now(),
        createdAt: Date.now(),
        revision: 1,
        archived: false,
      },
      {
        id: "n2",
        title: "研发计划",
        path: "/tmp/plan.md",
        content: "# 研发计划\n\n参考 架构设计 进行下一阶段功能迭代与性能优化。",
        tags: ["架构"],
        updatedAt: Date.now(),
        createdAt: Date.now(),
        revision: 1,
        archived: false,
      },
    ];

    const summary = buildLocalFallbackAnswer("总结这篇笔记的内容", [notes[0]], []);
    expect(summary).not.toBeNull();
    expect(summary!.content).toContain("架构设计");
    expect(summary!.citations.length).toBeGreaterThan(0);

    const graph = buildKnowledgeGraph(notes);
    for (const node of graph.nodes) {
      expect(node.x).toBeGreaterThanOrEqual(0.14);
      expect(node.x).toBeLessThanOrEqual(0.86);
      expect(node.y).toBeGreaterThanOrEqual(0.13);
      expect(node.y).toBeLessThanOrEqual(0.87);
    }
  });

  it("[P1-10] shouldMountParentFolder detects unmounted workspace directories cleanly", () => {
    expect(shouldMountParentFolder(null, "D:\\notes\\demo\\a.md")).toBe("D:\\notes\\demo");
    expect(shouldMountParentFolder("D:\\other", "D:\\notes\\demo\\a.md")).toBe("D:\\notes\\demo");
    expect(shouldMountParentFolder("D:\\notes", "D:\\notes\\demo\\a.md")).toBeNull();
    expect(shouldMountParentFolder("d:/notes/demo/", "D:\\notes\\demo\\a.md")).toBeNull();
  });
});
