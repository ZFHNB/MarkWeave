import { closeHistory, history, redo, undo } from "prosemirror-history";
import { EditorState, type Transaction } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import {
  getDocumentInk,
  inkBlockSignature,
  parseMwDocumentInk,
  serializeMwDocumentInk,
  type MwDocumentInk,
} from "../src/drawing/document-ink";
import { inkPathHitsPoint, inkPathIntersectsRect, projectInkStroke } from "../src/drawing/document-ink-geometry";
import { createDocumentInkPlugin } from "../src/editor/plugins/document-ink";
import { schema } from "../src/editor/schema";
import { docToMarkdown, markdownToDoc, splitDocumentInk, withDocumentInk } from "../src/editor/serializer/markdown";

const mw = { allowMwCanvas: true };
const prose = "页首正文\n\n墨迹盖在这行可编辑的文字上。\n\n后续正文";
const proseDoc = markdownToDoc(prose, schema);
const ink: MwDocumentInk = {
  version: 1,
  strokes: [{
    id: "ink-1",
    segments: [{
      block: 1,
      signature: inkBlockSignature(proseDoc.child(1)),
      points: [{ x: 0.3, y: 0.4, pressure: 0.2 }, { x: 0.5, y: 0.6, pressure: 0.8 }],
    }],
  }],
};

function fence(language: string, payload: string): string {
  return ["```" + language, payload, "```"].join("\n");
}

describe("document ink metadata", () => {
  it("round-trips stroke coordinates, pressure and anchoring outside the editable body", () => {
    const payload = serializeMwDocumentInk(ink);
    expect(parseMwDocumentInk(payload)).toEqual(ink);
    const doc = markdownToDoc([prose, fence("mw-ink", payload)].join("\n\n"), schema, mw);
    expect(doc.childCount).toBe(proseDoc.childCount);
    expect(doc.textContent).toBe(proseDoc.textContent);
    expect(getDocumentInk(doc)).toEqual(ink);
    expect(markdownToDoc(docToMarkdown(doc), schema, mw).eq(doc)).toBe(true);
  });

  it("keeps existing editable canvas blocks alongside document-level ink", () => {
    const drawing = { version: 1, id: "old-canvas", objects: [] };
    const input = [
      prose,
      fence("mw-canvas", JSON.stringify(drawing)),
      fence("mw-ink", serializeMwDocumentInk(ink)),
    ].join("\n\n");
    const doc = markdownToDoc(input, schema, mw);
    expect(doc.childCount).toBe(proseDoc.childCount + 1);
    expect(doc.lastChild?.type.name).toBe("mw_canvas");
    expect(doc.lastChild?.attrs.scene).toEqual(drawing);
    expect(getDocumentInk(doc)).toEqual(ink);
    expect(markdownToDoc(docToMarkdown(doc), schema, mw).eq(doc)).toBe(true);
  });

  it("leaves an exact drawing example literal in .md and after adding ink to the .mw copy", () => {
    const example = JSON.stringify({ version: 1, strokes: [] });
    const mdDoc = markdownToDoc([prose, fence("mw-ink", example)].join("\n\n"), schema);
    expect(mdDoc.lastChild?.type.name).toBe("code_block");
    expect(mdDoc.lastChild?.textContent).toBe(example);
    expect(getDocumentInk(mdDoc)?.strokes ?? []).toEqual([]);
    const state = EditorState.create({ doc: mdDoc });
    const converted = state.tr.setDocAttribute("mwInk", ink).doc;
    const reopened = markdownToDoc(docToMarkdown(converted), schema, mw);
    expect(reopened.lastChild?.type.name).toBe("code_block");
    expect(reopened.lastChild?.textContent).toBe(example);
    expect(getDocumentInk(reopened)).toEqual(ink);
  });

  it("preserves a future version verbatim even alongside supported ink", () => {
    const future = JSON.stringify({ ...ink, version: 2, notes: "保留 $$公式$$ 和 \\|" });
    const input = [prose, fence("mw-ink", serializeMwDocumentInk(ink)), fence("mw-ink", future)].join("\n\n");
    const doc = markdownToDoc(input, schema, mw);
    expect(parseMwDocumentInk(future)).toBeNull();
    expect(getDocumentInk(doc)).toEqual(ink);
    expect(doc.lastChild?.type.name).toBe("code_block");
    expect(doc.lastChild?.textContent).toBe(future);
    expect(docToMarkdown(doc)).toContain(fence("mw-ink", future));
  });

  it("splits only the last supported top-level fence and retains mixed source line endings", () => {
    const literal = fence("mw-ink", serializeMwDocumentInk({ version: 1, strokes: [] })).replace(/\n/g, "\r\n");
    const active = fence("mw-ink", serializeMwDocumentInk(ink)).replace(/\n/g, "\r");
    const future = fence("mw-ink", '{"version":2,"strokes":[]}');
    const quoted = literal.split("\r\n").map((line) => "> " + line).join("\r\n");
    const before = "# 原稿\r\n\r\n" + literal + "\r\n\n";
    const after = "\r\n" + quoted + "\r\n\r\n" + future + "\n";
    expect(splitDocumentInk(before + active + "\r" + after)).toEqual({ markdown: before + after, ink });
    expect(splitDocumentInk(before + active)).toEqual({ markdown: before, ink });
    expect(splitDocumentInk(future + "\n\n" + quoted)).toEqual({ markdown: future + "\n\n" + quoted, ink: null });
  });

  it("keeps a literal fence when a linked document's last saved stroke is undone", () => {
    const literal = fence("mw-ink", serializeMwDocumentInk(ink));
    const original = markdownToDoc(prose + "\n\n" + literal, schema);
    const source = docToMarkdown(original, { keepEmptyDocumentInk: true });
    const { markdown, ink: cleared } = splitDocumentInk(source);
    expect(cleared).toEqual({ version: 1, strokes: [] });
    expect(markdown.trimEnd()).toBe(docToMarkdown(original));
    const reopened = markdownToDoc(withDocumentInk(markdown, cleared!), schema, mw);
    expect(reopened.lastChild?.type.name).toBe("code_block");
    expect(reopened.lastChild?.textContent).toBe(serializeMwDocumentInk(ink));
    expect(getDocumentInk(reopened)).toEqual(cleared);
  });

  it("round-trips pen settings and accepts stroke data written before styles were added", () => {
    const style = { color: "#ed304d", width: 8, opacity: 0.45, cap: "square" as const };
    const styled = { ...ink, strokes: [ink.strokes[0], { ...ink.strokes[0], id: "styled", style }] };
    expect(parseMwDocumentInk(serializeMwDocumentInk(styled))).toEqual(styled);
  });
});

describe("projecting a continuous ink gesture", () => {
  const a = { block: 0, signature: "a", points: [{ x: 1, y: 2, pressure: 0 }, { x: 2, y: 3, pressure: 0.5 }] };
  const b = { block: 1, signature: "b", points: [{ x: 4, y: 5, pressure: 0.6 }] };

  it("retains one continuous path and zero pressure when the anchors shift by different amounts", () => {
    const stroke = { segments: [a, b] };
    const before = projectInkStroke(stroke, ({ block }) => block === 0 ? { x: 10, y: 20 } : { x: 100, y: 200 });
    const after = projectInkStroke(stroke, ({ block }) => block === 0 ? { x: 15, y: 25 } : { x: 90, y: 180 });
    expect(before.map((path) => path.length)).toEqual([3]);
    expect(after).toEqual([[
      { x: 16, y: 27, pressure: 0 },
      { x: 17, y: 28, pressure: 0.5 },
      { x: 94, y: 185, pressure: 0.6 },
    ]]);
    expect(inkPathHitsPoint(after[0], 55.5, 106.5, 0.1)).toBe(true);
    expect(inkPathIntersectsRect(after[0], { left: 55, top: 106, right: 56, bottom: 107 })).toBe(true);
  });

  it("leaves a gap when an anchor is missing", () => {
    const stroke = { segments: [a, b, { ...a, block: 2 }] };
    const paths = projectInkStroke(stroke, ({ block }) => block === 1 ? null : { x: 0, y: block * 60 });
    expect(paths).toEqual([a.points, [{ x: 1, y: 122, pressure: 0 }, { x: 2, y: 123, pressure: 0.5 }]]);
  });
});

describe("document ink block anchors", () => {
  it("finds the original paragraph after a source edit changes its ordinal", () => {
    const original = markdownToDoc([prose, fence("mw-ink", serializeMwDocumentInk(ink))].join("\n\n"), schema, mw);
    const changedSource = ["源代码中插入的正文", docToMarkdown(original)].join("\n\n");
    const reopened = markdownToDoc(changedSource, schema, mw);
    const segment = getDocumentInk(reopened)?.strokes[0].segments[0];
    expect(segment).toEqual({ ...ink.strokes[0].segments[0], block: 2 });
    expect(reopened.child(segment!.block).textContent).toBe(proseDoc.child(1).textContent);
  });

  it("follows a paragraph through block insertion, undo, and redo", () => {
    let state = EditorState.create({ doc: proseDoc, plugins: [history(), createDocumentInkPlugin()] });
    const dispatch = (transaction: Transaction) => {
      state = state.apply(transaction);
    };
    dispatch(closeHistory(state.tr).setDocAttribute("mwInk", ink));
    dispatch(closeHistory(state.tr).insert(0, schema.node("paragraph", null, schema.text("新插入的正文"))));
    expect(state.doc.child(2).textContent).toBe(proseDoc.child(1).textContent);
    expect(getDocumentInk(state.doc)?.strokes[0].segments[0]).toEqual({ ...ink.strokes[0].segments[0], block: 2 });
    expect(undo(state, dispatch)).toBe(true);
    expect(state.doc.child(1).textContent).toBe(proseDoc.child(1).textContent);
    expect(getDocumentInk(state.doc)).toEqual(ink);
    expect(undo(state, dispatch)).toBe(true);
    expect(getDocumentInk(state.doc)?.strokes ?? []).toEqual([]);
    expect(state.doc.textContent).toBe(proseDoc.textContent);
    expect(redo(state, dispatch)).toBe(true);
    expect(getDocumentInk(state.doc)).toEqual(ink);
  });
});
