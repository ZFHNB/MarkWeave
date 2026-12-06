// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { history, redo, undo } from "prosemirror-history";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { schema } from "../src/editor/schema";
import { markdownToDoc } from "../src/editor/serializer/markdown";
import { computeDropPos, createBlockDragPlugin } from "../src/editor/plugins/block-drag";

type Rect = { top: number; bottom: number; left?: number; right?: number };

/**
 * 用几何桩驱动插件：为每个顶层块提供可控的视口矩形，
 * 避免在 jsdom 中依赖真实布局。
 */
function makeView(markdown: string, rects: Rect[]) {
  const doc = markdownToDoc(markdown, schema);
  let state = EditorState.create({ doc, plugins: [history()] });

  const dom = document.createElement("div");
  dom.className = "ProseMirror";
  document.body.appendChild(dom);

  const nodeDoms: HTMLElement[] = [];
  const domByPos = new Map<number, HTMLElement>();
  const setRect = (pos: number, r: Rect) => {
    const el = document.createElement("div");
    const left = r.left ?? 100;
    const right = r.right ?? 700;
    el.getBoundingClientRect = () => new DOMRect(left, r.top, right - left, r.bottom - r.top);
    dom.appendChild(el);
    domByPos.set(pos, el);
    return el;
  };
  doc.forEach((node, offset, i) => {
    nodeDoms.push(setRect(offset, rects[i] ?? { top: 0, bottom: 0, left: 0, right: 0 }));
  });

  const view = {
    get state() {
      return state;
    },
    dispatch(tr: never) {
      state = state.apply(tr);
    },
    dom,
    nodeDOM(pos: number) {
      return domByPos.get(pos) ?? null;
    },
    posAtCoords() {
      return null;
    },
    coordsAtPos() {
      return { top: 0, bottom: 0, left: 0, right: 0 };
    },
  } as unknown as EditorView;

  return { view, dom, nodeDoms, setRect };
}

const THREE_BLOCKS = "第一段\n\n第二段\n\n第三段";

/** 从文档中取出各顶层块的真实起始偏移 */
function offsets(doc: { childCount: number; child: (i: number) => { nodeSize: number } }) {
  const out: number[] = [];
  let offset = 0;
  for (let i = 0; i < doc.childCount; i++) {
    out.push(offset);
    offset += doc.child(i).nodeSize;
  }
  return out;
}

describe("computeDropPos", () => {
  it("snaps to the gap before a block when over its top half", () => {
    const { view } = makeView(THREE_BLOCKS, [
      { top: 0, bottom: 40 },
      { top: 50, bottom: 90 },
      { top: 100, bottom: 140 },
    ]);
    const [first, second] = offsets(view.state.doc);
    // 第二块上半部分 → 插到第二块之前
    expect(computeDropPos(view, 60)).toBe(second);
    expect(second).toBeGreaterThan(first);
  });

  it("snaps to the gap after a block when over its bottom half", () => {
    const { view } = makeView(THREE_BLOCKS, [
      { top: 0, bottom: 40 },
      { top: 50, bottom: 90 },
      { top: 100, bottom: 140 },
    ]);
    const [, second] = offsets(view.state.doc);
    const secondNode = view.state.doc.child(1);
    // 第二块下半部分 → 插到第二块之后
    expect(computeDropPos(view, 85)).toBe(second + secondNode.nodeSize);
  });

  it("returns the end position below all blocks", () => {
    const { view } = makeView(THREE_BLOCKS, [
      { top: 0, bottom: 40 },
      { top: 50, bottom: 90 },
      { top: 100, bottom: 140 },
    ]);
    expect(computeDropPos(view, 400)).toBe(view.state.doc.content.size);
  });

  it("returns null when there are no measurable blocks", () => {
    const { view, nodeDoms } = makeView(THREE_BLOCKS, [
      { top: 0, bottom: 0 },
      { top: 0, bottom: 0 },
      { top: 0, bottom: 0 },
    ]);
    // 明确把所有块都视为"无几何信息"
    nodeDoms.forEach((el) => {
      el.getBoundingClientRect = () =>
        ({ top: 0, bottom: 0, left: 0, right: 0, height: 0, width: 0, x: 0, y: 0, toJSON() {} }) as DOMRect;
    });
    expect(computeDropPos(view, 10)).toBeNull();
  });
});

describe("block drag handle", () => {
  let cleanup: (() => void) | null = null;

  beforeEach(() => {
    document.body.innerHTML = "";
  });

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    document.body.innerHTML = "";
  });

  it("mounts a handle on the document body", () => {
    const { view } = makeView(THREE_BLOCKS, [
      { top: 0, bottom: 20 },
      { top: 30, bottom: 50 },
      { top: 60, bottom: 80 },
    ]);
    const plugin = createBlockDragPlugin();
    const api = plugin.spec.view!(view);
    cleanup = () => api!.destroy?.();

    const handle = document.querySelector(".md-block-handle");
    expect(handle).toBeTruthy();
    expect(handle!.parentElement).toBe(document.body);
  });

  it("hides the handle when the pointer is far from any block", () => {
    const { view } = makeView(THREE_BLOCKS, [
      { top: 0, bottom: 20 },
      { top: 30, bottom: 50 },
      { top: 60, bottom: 80 },
    ]);
    const plugin = createBlockDragPlugin();
    const api = plugin.spec.view!(view);
    cleanup = () => api!.destroy?.();

    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 2000, clientY: 2000 }));
    const handle = document.querySelector(".md-block-handle")!;
    expect(handle.classList.contains("is-visible")).toBe(false);
  });

  it("draws an indented line in the gutter and moves the entire numbered item", () => {
    const { view, setRect } = makeView("4. One\n5. Two\n6. Three\n   - Child", [
      { top: 35, bottom: 145 },
    ]);
    const list = view.state.doc.child(0);
    const positions = offsets(list).map((offset) => offset + 1);
    setRect(positions[0], { top: 35, bottom: 59, left: 124 });
    setRect(positions[1], { top: 68, bottom: 92, left: 124 });
    setRect(positions[2], { top: 102, bottom: 145, left: 124 });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, positions[2] + 4)));
    const api = createBlockDragPlugin().spec.view!(view);
    cleanup = () => api!.destroy?.();

    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 98, clientY: 125 }));
    const handle = document.querySelector<HTMLElement>(".md-block-handle")!;
    expect(handle.dataset.blockPos).toBe(String(positions[2]));
    handle.dispatchEvent(new MouseEvent("mousedown", { clientX: 98, clientY: 125 }));
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 98, clientY: 70 }));
    const indicator = document.querySelector<HTMLElement>(".md-drop-indicator")!;
    expect(indicator.style.top).toBe("64px");
    expect(indicator.style.left).toBe("124px");
    document.dispatchEvent(new MouseEvent("mouseup"));

    const moved = view.state.doc.child(0);
    expect(moved.attrs.order).toBe(4);
    expect(moved.child(1).child(0).textContent).toBe("Three");
    expect(moved.child(1).child(1).type.name).toBe("bullet_list");
    expect(moved.child(1).child(1).textContent).toBe("Child");
    expect(moved.child(2).textContent).toBe("Two");
    expect(view.state.selection.$head.parent.textContent).toBe("Three");
    expect(document.querySelector(".md-drop-indicator")).toBeNull();
    expect(undo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.child(0).eq(list)).toBe(true);
    expect(redo(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.child(0).eq(moved)).toBe(true);
  });

  it("inserts a paragraph into a numbered list as a sibling item", () => {
    const { view, setRect } = makeView("Text to move\n\n1. One\n2. Two", [
      { top: 10, bottom: 35 },
      { top: 50, bottom: 110 },
    ]);
    const [, listPos] = offsets(view.state.doc);
    const [first, second] = offsets(view.state.doc.child(1)).map((offset) => listPos + 1 + offset);
    setRect(first, { top: 50, bottom: 76, left: 124 });
    setRect(second, { top: 83, bottom: 110, left: 124 });
    const api = createBlockDragPlugin().spec.view!(view);
    cleanup = () => api!.destroy?.();

    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 87, clientY: 25 }));
    const handle = document.querySelector<HTMLElement>(".md-block-handle")!;
    handle.dispatchEvent(new MouseEvent("mousedown", { clientX: 87, clientY: 25 }));
    document.dispatchEvent(new MouseEvent("mousemove", { clientX: 98, clientY: 82 }));
    expect(document.querySelector(".md-drop-indicator")).toBeTruthy();
    document.dispatchEvent(new MouseEvent("mouseup"));
    expect(view.state.doc.childCount).toBe(1);
    expect(view.state.doc.child(0).child(1).textContent).toBe("Text to move");
  });
});
