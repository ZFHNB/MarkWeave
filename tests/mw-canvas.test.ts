import { describe, expect, it } from "vitest";
import { parseMwCanvas, serializeMwCanvas, type MwCanvas } from "../src/drawing/mw-canvas";
import { schema } from "../src/editor/schema";
import { docToMarkdown, markdownToDoc } from "../src/editor/serializer/markdown";

const scene: MwCanvas = {
  version: 1,
  id: "drawing-1",
  objects: [
    {
      id: "pen-1",
      type: "stroke",
      points: [{ x: 13.25, y: 26, pressure: 0.2 }, { x: 28, y: 42.5, pressure: 0.75 }],
    },
    {
      id: "label-1",
      type: "text",
      x: 20,
      y: 64,
      text: '你好，画布 🎨 "双引号" \\ 路径 \\| & <图形> $$公式$$\n```\n第二行',
    },
  ],
};

const allowMwCanvas = { allowMwCanvas: true };
const invalidStroke = { id: "invalid", type: "stroke", points: [{ x: 1, y: 2, pressure: "high" }] };

function documentWithFence(payload: string): string {
  return `# 标题\n\n\`\`\`mw-canvas\n${payload}\n\`\`\`\n\n后续正文`;
}

describe("MarkWeave drawing payload", () => {
  it("round-trips positions, pressure, and Chinese text with Markdown punctuation", () => {
    expect(parseMwCanvas(serializeMwCanvas(scene))).toEqual(scene);
  });

  it.each([
    ["malformed JSON", '{ "version": 1, "id": "$$尚未闭合$$'],
    ["unknown version", JSON.stringify({ ...scene, version: 2 })],
    ["invalid pressure", JSON.stringify({ ...scene, objects: [invalidStroke] })],
  ])("preserves a fence with %s as code", (_description, payload) => {
    expect(parseMwCanvas(payload)).toBeNull();
    const doc = markdownToDoc(documentWithFence(payload), schema, allowMwCanvas);
    expect(doc.child(1).type.name).toBe("code_block");
    expect(doc.child(1).textContent).toBe(payload);
    expect(docToMarkdown(doc)).toContain(`\`\`\`mw-canvas\n${payload}\n\`\`\``);
  });
});

describe("MarkWeave drawing fences", () => {
  it("round-trips a drawing with Markdown blocks on both sides", () => {
    const doc = markdownToDoc(documentWithFence(serializeMwCanvas(scene)), schema, allowMwCanvas);
    expect(doc.childCount).toBe(3);
    expect(doc.child(0).type.name).toBe("heading");
    expect(doc.child(0).textContent).toBe("标题");
    expect(doc.child(1).type.name).toBe("mw_canvas");
    expect(doc.child(1).attrs.scene).toEqual(scene);
    expect(doc.child(2).textContent).toBe("后续正文");
    expect(markdownToDoc(docToMarkdown(doc), schema, allowMwCanvas).eq(doc)).toBe(true);
  });

  it("leaves an identical payload literal unless drawing parsing is enabled", () => {
    const payload = serializeMwCanvas(scene);
    const doc = markdownToDoc(documentWithFence(payload), schema);
    expect(doc.child(1).type.name).toBe("code_block");
    expect(doc.child(1).textContent).toBe(payload);
    expect(docToMarkdown(doc)).toContain(`\`\`\`mw-canvas\n${payload}\n\`\`\``);
  });

  it("round-trips P2 free-canvas camera, negative coords, styled objects, and shapes", () => {
    const freeScene: MwCanvas = {
      version: 1,
      id: "free-canvas-1",
      camera: { x: -320.5, y: -140, zoom: 1.75 },
      objects: [
        {
          id: "s-1",
          type: "stroke",
          points: [
            { x: -200, y: -60, pressure: 0.25 },
            { x: 1450, y: 920.5, pressure: 0.85 },
          ],
          color: "#2599ed",
          width: 4,
          opacity: 0.9,
        },
        {
          id: "t-1",
          type: "text",
          x: -120,
          y: 440,
          text: "负坐标文本对象",
          color: "#e84d59",
          fontSize: 16,
        },
        {
          id: "sh-1",
          type: "shape",
          kind: "arrow",
          x1: -50,
          y1: 20,
          x2: 240,
          y2: 180,
          color: "#16a34a",
          width: 3,
        },
      ],
    };
    const serialized = serializeMwCanvas(freeScene);
    expect(parseMwCanvas(serialized)).toEqual(freeScene);
    const doc = markdownToDoc(documentWithFence(serialized), schema, allowMwCanvas);
    expect(doc.child(1).type.name).toBe("mw_canvas");
    expect(doc.child(1).attrs.scene).toEqual(freeScene);
    expect(markdownToDoc(docToMarkdown(doc), schema, allowMwCanvas).eq(doc)).toBe(true);
  });

  it.each([
    ["camera zoom out of range", JSON.stringify({ ...scene, camera: { x: 0, y: 0, zoom: 99 } })],
    ["invalid stroke color", JSON.stringify({ ...scene, objects: [{ id: "s1", type: "stroke", points: [{ x: 0, y: 0, pressure: 0.5 }], color: "red" }] })],
    ["unknown shape kind", JSON.stringify({ ...scene, objects: [{ id: "sh1", type: "shape", kind: "polygon", x1: 0, y1: 0, x2: 10, y2: 10 }] })],
  ])("preserves P2 fence with %s as literal code block", (_desc, payload) => {
    expect(parseMwCanvas(payload)).toBeNull();
    const doc = markdownToDoc(documentWithFence(payload), schema, allowMwCanvas);
    expect(doc.child(1).type.name).toBe("code_block");
  });
});
