// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import {
  UML_SCHEMA_VERSION,
  createEdge,
  createEmptyDocument,
  createNode,
} from "../src/diagram/uml/model";
import {
  looksLikeUMLDocument,
  parseUMLDocument,
  serializeUMLDocument,
} from "../src/diagram/uml/serializer";
import { renderUMLToSVG, wrapText, resolveEndpoint, edgePath } from "../src/diagram/uml/render";

describe("UML data model", () => {
  it("creates an empty document with a version", () => {
    const doc = createEmptyDocument();
    expect(doc.version).toBe(UML_SCHEMA_VERSION);
    expect(doc.nodes).toEqual([]);
    expect(doc.edges).toEqual([]);
  });

  it("fills sensible defaults for nodes and edges", () => {
    const node = createNode({ kind: "rectangle" });
    expect(node.width).toBeGreaterThan(0);
    expect(node.height).toBeGreaterThan(0);
    expect(node.textAlign).toBe("center");

    const edge = createEdge({
      from: { type: "node", nodeId: "a" },
      to: { type: "node", nodeId: "b" },
    });
    expect(edge.endHead).toBe("arrow");
    expect(edge.curve).toBe("straight");
    expect(edge.style).toBe("solid");
  });

  it("generates unique ids", () => {
    const a = createNode({ kind: "circle" });
    const b = createNode({ kind: "circle" });
    expect(a.id).not.toBe(b.id);
  });
});

describe("UML serialization", () => {
  it("round-trips a document without loss", () => {
    const doc = createEmptyDocument(800, 600);
    doc.nodes.push(
      createNode({ id: "a", kind: "rectangle", x: 10, y: 20, width: 120, height: 60, text: "开始" }),
      createNode({ id: "b", kind: "diamond", x: 300, y: 200, width: 100, height: 80, text: "判断" })
    );
    doc.edges.push(
      createEdge({
        id: "e1",
        from: { type: "node", nodeId: "a", port: "right" },
        to: { type: "node", nodeId: "b", port: "top" },
        label: "是",
        style: "dashed",
        curve: "orthogonal",
      })
    );

    const json = serializeUMLDocument(doc);
    const { document, warnings } = parseUMLDocument(json);

    expect(warnings).toEqual([]);
    expect(document.width).toBe(800);
    expect(document.height).toBe(600);
    expect(document.nodes).toHaveLength(2);
    expect(document.edges).toHaveLength(1);
    expect(document.edges[0].label).toBe("是");
    expect(document.edges[0].style).toBe("dashed");
  });

  it("writes readable JSON (2-space indent, no nulls)", () => {
    const doc = createEmptyDocument();
    doc.nodes.push(createNode({ id: "a", kind: "rectangle" }));
    const json = serializeUMLDocument(doc);
    expect(json).toContain("\n  ");
    expect(json).not.toContain("null");
  });

  it("recovers from malformed input instead of throwing", () => {
    const { document, warnings } = parseUMLDocument("{ not json");
    expect(document.nodes).toEqual([]);
    expect(warnings.length).toBeGreaterThan(0);
  });

  it("drops edges pointing at missing nodes", () => {
    const { document, warnings } = parseUMLDocument(
      JSON.stringify({
        version: 1,
        width: 100,
        height: 100,
        nodes: [{ id: "a", kind: "rectangle", x: 0, y: 0, width: 50, height: 50 }],
        edges: [
          { id: "e1", from: { type: "node", nodeId: "a" }, to: { type: "node", nodeId: "ghost" } },
          { id: "e2", from: { type: "node", nodeId: "a" }, to: { type: "node", nodeId: "a" } },
        ],
      })
    );
    expect(document.edges).toHaveLength(1);
    expect(document.edges[0].id).toBe("e2");
    expect(warnings.join()).toContain("无效连线");
  });

  it("falls back to rectangle for unknown shape kinds", () => {
    const { document } = parseUMLDocument(
      JSON.stringify({
        version: 1,
        nodes: [{ id: "a", kind: "spaceship", x: 0, y: 0, width: 10, height: 10 }],
        edges: [],
      })
    );
    expect(document.nodes[0].kind).toBe("rectangle");
  });

  it("detects UML documents", () => {
    expect(looksLikeUMLDocument('{"nodes":[]}')).toBe(true);
    expect(looksLikeUMLDocument('{"foo":1}')).toBe(false);
    expect(looksLikeUMLDocument("plain text")).toBe(false);
  });
});

describe("UML rendering", () => {
  it("emits a well-formed svg with a viewBox matching the document", () => {
    const doc = createEmptyDocument(400, 300);
    const svg = renderUMLToSVG(doc);
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain('viewBox="0 0 400 300"');
    expect(svg).toContain("</svg>");
  });

  it("renders each shape kind without throwing", () => {
    const kinds = [
      "rectangle", "rounded", "ellipse", "circle", "diamond",
      "triangle", "parallelogram", "hexagon", "star", "note",
    ] as const;
    for (const kind of kinds) {
      const doc = createEmptyDocument(200, 200);
      doc.nodes.push(createNode({ id: "n1", kind, x: 20, y: 20, width: 100, height: 60 }));
      const svg = renderUMLToSVG(doc);
      expect(svg, kind).toContain('data-node-id="n1"');
    }
  });

  it("escapes text to avoid breaking the SVG", () => {
    const doc = createEmptyDocument(200, 120);
    doc.nodes.push(
      createNode({ id: "a", kind: "rectangle", x: 10, y: 10, width: 180, height: 80, text: "<script>&\"'" })
    );
    const svg = renderUMLToSVG(doc);
    expect(svg).not.toContain("<script>");
    expect(svg).toContain("&lt;script&gt;");
  });

  it("draws edges below nodes so lines never cover shapes", () => {
    const doc = createEmptyDocument(400, 300);
    doc.nodes.push(
      createNode({ id: "a", kind: "rectangle", x: 0, y: 0, width: 80, height: 40 }),
      createNode({ id: "b", kind: "rectangle", x: 200, y: 200, width: 80, height: 40 })
    );
    doc.edges.push(
      createEdge({ from: { type: "node", nodeId: "a" }, to: { type: "node", nodeId: "b" } })
    );
    const svg = renderUMLToSVG(doc);
    expect(svg.indexOf('class="uml-edges"')).toBeLessThan(svg.indexOf('class="uml-nodes"'));
  });

  it("resolves node endpoints by port", () => {
    const doc = createEmptyDocument();
    const node = createNode({ id: "a", kind: "rectangle", x: 100, y: 100, width: 100, height: 50 });
    const nodes = new Map([["a", node]]);
    expect(resolveEndpoint({ type: "node", nodeId: "a", port: "top" }, nodes)).toEqual({ x: 150, y: 100 });
    expect(resolveEndpoint({ type: "node", nodeId: "a", port: "bottom" }, nodes)).toEqual({ x: 150, y: 150 });
    expect(resolveEndpoint({ type: "point", x: 5, y: 9 }, nodes)).toEqual({ x: 5, y: 9 });
  });

  it("produces different path shapes per curve style", () => {
    const from = { x: 0, y: 0 };
    const to = { x: 100, y: 100 };
    const base = createEdge({
      from: { type: "point", x: 0, y: 0 },
      to: { type: "point", x: 100, y: 100 },
    });
    const straight = edgePath({ ...base, curve: "straight" }, from, to);
    const ortho = edgePath({ ...base, curve: "orthogonal" }, from, to);
    const curve = edgePath({ ...base, curve: "curve" }, from, to);
    expect(straight).toContain("L");
    expect(ortho.split("L").length).toBeGreaterThan(2);
    expect(curve).toContain("C");
  });

  it("honours explicit waypoints when provided", () => {
    const edge = createEdge({
      from: { type: "point", x: 0, y: 0 },
      to: { type: "point", x: 100, y: 0 },
      points: [{ x: 50, y: 50 }],
    });
    const path = edgePath(edge, { x: 0, y: 0 }, { x: 100, y: 0 });
    expect(path).toContain("50 50");
  });

  it("uses the dark palette when requested", () => {
    const doc = createEmptyDocument(100, 100);
    const light = renderUMLToSVG(doc, { dark: false });
    const dark = renderUMLToSVG(doc, { dark: true });
    expect(light).not.toBe(dark);
    expect(dark).toContain("#1e2228");
  });
});

describe("text wrapping", () => {
  it("breaks long CJK text to fit the width", () => {
    const lines = wrapText("这是一段比较长的中文说明文字", 70, 14);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(line.length).toBeLessThanOrEqual(5);
  });

  it("breaks on explicit newlines", () => {
    expect(wrapText("第一行\n第二行", 200, 14)).toEqual(["第一行", "第二行"]);
  });

  it("keeps short text on one line", () => {
    expect(wrapText("短", 200, 14)).toEqual(["短"]);
  });
});

describe("node style attributes", () => {
  it("round-trips style fields through serialization", () => {
    const doc = createEmptyDocument(600, 400);
    doc.nodes.push(
      createNode({
        id: "a",
        kind: "rectangle",
        x: 10,
        y: 10,
        width: 100,
        height: 60,
        text: "样式",
        fontSize: 18,
        textColor: "#dc2626",
        strokeWidth: 3,
        strokeStyle: "dashed",
        fill: "#dbeafe",
      })
    );
    const { document } = parseUMLDocument(serializeUMLDocument(doc));
    const n = document.nodes[0];
    expect(n.fontSize).toBe(18);
    expect(n.textColor).toBe("#dc2626");
    expect(n.strokeWidth).toBe(3);
    expect(n.strokeStyle).toBe("dashed");
    expect(n.fill).toBe("#dbeafe");
  });

  it("omits default-valued style fields to keep files small", () => {
    const doc = createEmptyDocument();
    doc.nodes.push(createNode({ id: "a", kind: "rectangle", width: 100, height: 60 }));
    const json = serializeUMLDocument(doc);
    expect(json).not.toContain("fontSize");
    expect(json).not.toContain("strokeWidth");
    expect(json).not.toContain("strokeStyle");
  });

  it("renders custom font size and colours", () => {
    const doc = createEmptyDocument(300, 200);
    doc.nodes.push(
      createNode({
        id: "a",
        kind: "rectangle",
        x: 10,
        y: 10,
        width: 200,
        height: 100,
        text: "文字",
        fontSize: 24,
        textColor: "#ff0000",
        strokeWidth: 4,
        strokeStyle: "dotted",
      })
    );
    const svg = renderUMLToSVG(doc);
    expect(svg).toContain('font-size="24"');
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('stroke-width="4"');
    expect(svg).toContain('stroke-dasharray="2 4"');
  });
});
