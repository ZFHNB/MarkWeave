import { describe, it, expect, beforeEach } from "vitest";
import { createEmptyDocument, createNode, type UMLDocument } from "../src/diagram/uml/model";
import { UMLEditorState, cloneDocument, resetIdCounter } from "../src/diagram/uml/editor-state";
import {
  distanceToSegment,
  hitTest,
  nearestPort,
  nodesInRect,
  pointInNode,
  snapToGrid,
} from "../src/diagram/uml/hit-test";

function docWithTwoNodes(): UMLDocument {
  const doc = createEmptyDocument(600, 400);
  doc.nodes.push(
    createNode({ id: "a", kind: "rectangle", x: 50, y: 50, width: 100, height: 60 }),
    createNode({ id: "b", kind: "rectangle", x: 300, y: 250, width: 100, height: 60 })
  );
  return doc;
}

describe("UMLEditorState", () => {
  let state: UMLEditorState;

  beforeEach(() => {
    state = new UMLEditorState(docWithTwoNodes());
  });

  it("starts clean with no history", () => {
    expect(state.isDirty()).toBe(false);
    expect(state.canUndo()).toBe(false);
    expect(state.canRedo()).toBe(false);
  });

  it("adds a node and marks dirty", () => {
    const node = state.addNode({ kind: "ellipse", x: 10, y: 10 });
    expect(state.getNode(node.id)).toBeTruthy();
    expect(state.isDirty()).toBe(true);
    expect(state.canUndo()).toBe(true);
    expect(state.undoLabel()).toContain("椭圆");
  });

  it("undoes and redoes an addition", () => {
    const before = state.getDocument().nodes.length;
    state.addNode({ kind: "circle", x: 0, y: 0 });
    expect(state.getDocument().nodes.length).toBe(before + 1);

    expect(state.undo()).toBe(true);
    expect(state.getDocument().nodes.length).toBe(before);
    expect(state.canRedo()).toBe(true);

    expect(state.redo()).toBe(true);
    expect(state.getDocument().nodes.length).toBe(before + 1);
  });

  it("clears the redo stack after a new operation", () => {
    state.addNode({ kind: "circle", x: 0, y: 0 });
    state.undo();
    expect(state.canRedo()).toBe(true);
    state.addNode({ kind: "star", x: 5, y: 5 });
    expect(state.canRedo()).toBe(false);
  });

  it("keeps only one history entry per batch", () => {
    const historyBefore = state.canUndo();
    state.batch("拖动图形", () => {
      state.updateNodeTransient("a", { x: 100 });
      state.updateNodeTransient("a", { x: 120 });
      state.updateNodeTransient("a", { x: 140 });
    });
    const finalX = state.getNode("a")!.x;
    expect(finalX).toBe(140);

    // 一次 undo 就回到拖动前
    expect(state.undo()).toBe(true);
    expect(state.getNode("a")!.x).toBe(50);
    expect(state.canUndo()).toBe(historyBefore);
  });

  it("removes edges attached to a deleted node", () => {
    state.addEdge({
      from: { type: "node", nodeId: "a" },
      to: { type: "node", nodeId: "b" },
    });
    expect(state.getDocument().edges).toHaveLength(1);

    state.removeNode("a");
    expect(state.getDocument().edges).toHaveLength(0);
  });

  it("updates node fields without dropping others", () => {
    state.addNode({ id: "c", kind: "rectangle", x: 1, y: 2, text: "原文字" });
    state.updateNode("c", { text: "新文字" });
    const node = state.getNode("c")!;
    expect(node.text).toBe("新文字");
    expect(node.x).toBe(1);
    expect(node.y).toBe(2);
  });

  it("notifies subscribers on every change", () => {
    let calls = 0;
    const s = new UMLEditorState(createEmptyDocument(), { onChange: () => calls++ });
    s.addNode({ kind: "rectangle" });
    s.updateNode(s.getDocument().nodes[0].id, { x: 10 });
    expect(calls).toBe(2);
  });

  it("respects the history limit", () => {
    const s = new UMLEditorState(createEmptyDocument(), { maxHistory: 3 });
    for (let i = 0; i < 10; i++) s.addNode({ kind: "circle", x: i, y: i });
    // 最多回退 3 步
    let undos = 0;
    while (s.undo()) undos++;
    expect(undos).toBe(3);
  });

  it("markSaved clears the dirty flag", () => {
    state.addNode({ kind: "circle" });
    expect(state.isDirty()).toBe(true);
    state.markSaved();
    expect(state.isDirty()).toBe(false);
  });

  it("clones documents deeply", () => {
    const original = docWithTwoNodes();
    const copy = cloneDocument(original);
    copy.nodes[0].x = 999;
    copy.nodes[0].text = "changed";
    expect(original.nodes[0].x).toBe(50);
    expect(original.nodes[0].text).toBeUndefined();
  });

  it("does not mutate the initial document passed in", () => {
    const initial = docWithTwoNodes();
    const s = new UMLEditorState(initial);
    s.addNode({ kind: "circle" });
    expect(initial.nodes).toHaveLength(2);
  });

  it("clears all content", () => {
    state.clear();
    expect(state.getDocument().nodes).toHaveLength(0);
    expect(state.getDocument().edges).toHaveLength(0);
  });
});

describe("hit testing", () => {
  const doc = docWithTwoNodes();

  it("finds a node under the cursor", () => {
    const hit = hitTest({ x: 80, y: 80 }, doc);
    expect(hit?.kind).toBe("node");
    expect(hit?.id).toBe("a");
  });

  it("returns null on empty canvas", () => {
    expect(hitTest({ x: 550, y: 380 }, doc)).toBeNull();
  });

  it("prefers an edge over the node beneath it", () => {
    const withEdge: UMLDocument = {
      ...doc,
      edges: [
        {
          id: "e1",
          from: { type: "point", x: 0, y: 200 },
          to: { type: "point", x: 600, y: 200 },
          style: "solid",
          startHead: "none",
          endHead: "arrow",
          curve: "straight",
        },
      ],
    };
    const hit = hitTest({ x: 300, y: 202 }, withEdge, { edgeTolerance: 6 });
    expect(hit?.kind).toBe("edge");
    expect(hit?.id).toBe("e1");
  });

  it("respects edge tolerance", () => {
    const withEdge: UMLDocument = {
      ...doc,
      edges: [
        {
          id: "e1",
          from: { type: "point", x: 0, y: 200 },
          to: { type: "point", x: 600, y: 200 },
          style: "solid",
          startHead: "none",
          endHead: "arrow",
          curve: "straight",
        },
      ],
    };
    // 距离 10px，超出 6px 容差
    expect(hitTest({ x: 300, y: 210 }, withEdge, { edgeTolerance: 6 })?.kind).not.toBe("edge");
    expect(hitTest({ x: 300, y: 210 }, withEdge, { edgeTolerance: 12 })?.kind).toBe("edge");
  });

  it("computes point-to-segment distance", () => {
    expect(distanceToSegment({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(5);
    expect(distanceToSegment({ x: 15, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(5);
    expect(distanceToSegment({ x: 5, y: 0 }, { x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(0);
  });

  it("detects points inside a node", () => {
    const node = createNode({ kind: "rectangle", x: 10, y: 20, width: 100, height: 50 });
    expect(pointInNode({ x: 10, y: 20 }, node)).toBe(true);
    expect(pointInNode({ x: 110, y: 70 }, node)).toBe(true);
    expect(pointInNode({ x: 9, y: 20 }, node)).toBe(false);
    expect(pointInNode({ x: 111, y: 20 }, node)).toBe(false);
  });

  it("selects nodes fully inside a rectangle", () => {
    expect(nodesInRect(doc, 0, 0, 200, 200)).toEqual(["a"]);
    expect(nodesInRect(doc, 0, 0, 500, 400).sort()).toEqual(["a", "b"]);
    expect(nodesInRect(doc, 0, 0, 100, 60)).toEqual([]); // 只是部分重叠
  });

  it("snaps to the grid", () => {
    expect(snapToGrid(23, 20)).toBe(20);
    expect(snapToGrid(31, 20)).toBe(40);
    expect(snapToGrid(37.4, 0)).toBe(37.4); // grid=0 表示不吸附
  });

  it("finds the nearest port", () => {
    const node = createNode({ kind: "rectangle", x: 100, y: 100, width: 100, height: 60 });
    expect(nearestPort({ x: 150, y: 95 }, node)).toBe("top");
    expect(nearestPort({ x: 150, y: 165 }, node)).toBe("bottom");
    expect(nearestPort({ x: 95, y: 130 }, node)).toBe("left");
    expect(nearestPort({ x: 205, y: 130 }, node)).toBe("right");
    // 内部按方位判断
    expect(nearestPort({ x: 190, y: 130 }, node)).toBe("right");
  });
});
