import { describe, expect, it } from "vitest";
import { EditorState } from "prosemirror-state";
import { schema } from "../src/editor/schema";
import { markdownToDoc } from "../src/editor/serializer/markdown";
import { createDocumentInkPlugin } from "../src/editor/plugins/document-ink";
import {
  getDocumentInk,
  inkBlockSignature,
  type MwDocumentInk,
} from "../src/drawing/document-ink";

const prose = "第一段。\n\n第二段。\n\n第三段。";

function makeInk(doc = markdownToDoc(prose, schema)): MwDocumentInk {
  return {
    version: 1,
    strokes: [{
      id: "s1",
      segments: [{
        block: 1,
        signature: inkBlockSignature(doc.child(1)),
        points: [{ x: 1, y: 1, pressure: 0.5 }, { x: 9, y: 9, pressure: 0.5 }],
      }],
      style: { color: "#e84d59", width: 3, opacity: 1, cap: "round" },
    }],
  };
}

describe("document ink plugin: IME composition safety", () => {
  it("does not append a DocAttrStep while a composition transaction is in flight", () => {
    const base = markdownToDoc(prose, schema);
    const ink = makeInk(base);
    let state = EditorState.create({
      doc: base.type.create({ ...base.attrs, mwInk: ink }, base.content),
      plugins: [createDocumentInkPlugin()],
    });

    // Insert text at the start, tagged as a composition change.
    const tr = state.tr.insertText("阿", 1).setMeta("composition", 1);
    const next = state.apply(tr);
    state = next;

    // The block shifted, so the anchor is now stale — but the plugin must NOT
    // rewrite the attribute mid-composition (that would rebuild the DOM and
    // corrupt the in-progress pinyin input).
    const segments = getDocumentInk(state.doc)?.strokes[0].segments ?? [];
    expect(segments[0].block).toBe(1);
  });

  it("keeps re-anchoring ordinary (non-composition) edits", () => {
    const base = markdownToDoc(prose, schema);
    const ink = makeInk(base);
    let state = EditorState.create({
      doc: base.type.create({ ...base.attrs, mwInk: ink }, base.content),
      plugins: [createDocumentInkPlugin()],
    });

    // Insert a whole new paragraph before the anchored one.
    state = state.apply(state.tr.insert(0, schema.node("paragraph", null, schema.text("新段落"))));

    const segment = getDocumentInk(state.doc)?.strokes[0].segments[0];
    // 第二段 moved from index 1 to 2
    expect(segment?.block).toBe(2);
    expect(state.doc.child(2).textContent).toBe("第二段。");
  });
});
