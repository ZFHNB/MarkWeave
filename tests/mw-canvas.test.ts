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
});
