// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UmlEditorDialog } from "../src/diagram/uml/editor-dialog";
import { createEdge, createEmptyDocument, createNode, type UMLDocument } from "../src/diagram/uml/model";
import { parseUMLDocument, serializeUMLDocument } from "../src/diagram/uml/serializer";
import { runNativeEditHistory } from "../src/ui/edit-history";

let dialog: UmlEditorDialog | undefined;

function openDialog(doc?: UMLDocument, onSave: (json: string) => boolean = () => true) {
  dialog = new UmlEditorDialog({ initialJson: doc && serializeUMLDocument(doc), onSave });
  const canvas = dialog.getCanvas();
  canvas.dom.getBoundingClientRect = () => new DOMRect(100, 60, 600, 500);
  return { dialog, canvas, state: dialog.getState() };
}

function button(selector: string) {
  return dialog!.dom.querySelector<HTMLButtonElement>(selector)!;
}

function pointer(target: EventTarget, type: string, x: number, y: number, pointerId = 1) {
  target.dispatchEvent(new PointerEvent(type, {
    pointerId, button: 0, bubbles: true, cancelable: true, clientX: 100 + x, clientY: 60 + y,
  }));
}

function clickCanvas(target: HTMLElement, x: number, y: number) {
  pointer(target, "pointerdown", x, y);
  pointer(window, "pointerup", x, y);
}

function doubleClickCanvas(target: HTMLElement, x: number, y: number) {
  clickCanvas(target, x, y);
  clickCanvas(target, x, y);
  target.dispatchEvent(new MouseEvent("dblclick", {
    bubbles: true, cancelable: true, clientX: 100 + x, clientY: 60 + y,
  }));
}

function paintFrame(): Promise<number> {
  return new Promise((resolve) => requestAnimationFrame(resolve));
}

function key(target: EventTarget, key: string, modifiers: KeyboardEventInit = {}) {
  target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...modifiers }));
}

beforeEach(() => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
});

afterEach(() => {
  if (dialog?.dom.isConnected) button("#uml-cancel").click();
  dialog = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("UML editor interactions", () => {
  it("routes native history to the open diagram and keeps a later dialog isolated", () => {
    const { canvas, state } = openDialog();
    button('[data-uml-tool="rectangle"]').click();
    pointer(canvas.dom, "pointerdown", 150, 110);
    pointer(window, "pointerup", 150, 110);
    expect(state.getDocument().nodes).toHaveLength(1);

    const input = dialog!.dom.querySelector<HTMLInputElement>("#uml-prop-text")!;
    input.focus();
    key(input, "z", { ctrlKey: true });
    expect(state.getDocument().nodes).toHaveLength(1);
    canvas.dom.focus();

    const applyDocumentHistory = vi.fn();
    runNativeEditHistory("undo", applyDocumentHistory);
    expect(state.getDocument().nodes).toHaveLength(0);
    runNativeEditHistory("redo", applyDocumentHistory);
    expect(state.getDocument().nodes).toHaveLength(1);

    const modal = document.body.appendChild(document.createElement("div"));
    modal.className = "ty-modal-overlay";
    const modalButton = modal.appendChild(document.createElement("button"));
    modalButton.focus();
    key(modalButton, "z", { ctrlKey: true });
    runNativeEditHistory("undo", applyDocumentHistory);
    expect(state.getDocument().nodes).toHaveLength(1);
    expect(applyDocumentHistory).not.toHaveBeenCalled();
  });

  it("arms and cancels placement, keeps the connector exclusive, then places once at the zoomed point", () => {
    const { dialog, canvas, state } = openDialog();
    const rectangle = button('[data-uml-tool="rectangle"]');
    const connector = button("#uml-tool-connect");

    connector.click();
    expect(connector.getAttribute("aria-pressed")).toBe("true");
    rectangle.click();
    expect(rectangle.getAttribute("aria-pressed")).toBe("true");
    expect(connector.getAttribute("aria-pressed")).toBe("false");
    expect(state.getDocument().nodes).toHaveLength(0);
    expect(state.canUndo()).toBe(false);

    key(rectangle, "Escape");
    expect(dialog.dom.isConnected).toBe(true);
    expect(rectangle.getAttribute("aria-pressed")).toBe("false");
    expect(canvas.getTool()).toBe("select");
    expect(state.getDocument().nodes).toHaveLength(0);

    rectangle.click();
    canvas.setZoom(2);
    pointer(canvas.dom, "pointerdown", 242, 157);
    expect(state.getDocument().nodes).toHaveLength(0);
    pointer(window, "pointerup", 242, 157);
    const [node] = state.getDocument().nodes;
    expect(node).toMatchObject({ kind: "rectangle", x: 120, y: 80, width: 160, height: 80 });
    expect(canvas.getTool()).toBe("select");
    expect(canvas.getSelection()).toEqual([node.id]);
    expect(dialog.dom.querySelector("#uml-prop-text")).toBeTruthy();

    pointer(canvas.dom, "pointerdown", 440, 260);
    pointer(window, "pointerup", 440, 260);
    expect(state.getDocument().nodes).toHaveLength(1);
  });

  it("draws from a held pointer to the last position with snapping, even backwards under zoom and pan", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { canvas, state } = openDialog();
    Reflect.set(canvas, "panX", 35);
    Reflect.set(canvas, "panY", -15);
    canvas.setZoom(2);
    const at = (x: number, y: number) => [35 + x * 2, -15 + y * 2] as const;

    button('[data-uml-tool="rectangle"]').click();
    pointer(canvas.dom, "pointerdown", ...at(208, 188));
    vi.setSystemTime(new Date(Date.now() + 550));
    expect(canvas.dom.querySelector(".uml-shape-preview")).toBeNull();
    pointer(window, "pointermove", ...at(121, 102));
    await paintFrame();

    const preview = canvas.dom.querySelector(".uml-shape-preview rect")!;
    expect(["x", "y", "width", "height"].map((attr) => preview.getAttribute(attr))).toEqual(["120", "100", "80", "80"]);
    expect(state.getDocument().nodes).toHaveLength(0);
    expect(state.isDirty()).toBe(false);
    expect(button("#uml-undo").disabled).toBe(true);
    pointer(window, "pointerup", ...at(86, 69), 2);
    expect(state.getDocument().nodes).toHaveLength(0);
    pointer(window, "pointerup", ...at(86, 69));

    const [node] = state.getDocument().nodes;
    expect(node).toMatchObject({ kind: "rectangle", x: 80, y: 60, width: 120, height: 120 });
    expect(canvas.dom.querySelector(".uml-shape-preview")).toBeNull();
    expect(canvas.getSelection()).toEqual([node.id]);
    expect(canvas.getTool()).toBe("select");
    key(canvas.dom, "z", { ctrlKey: true });
    expect(state.getDocument().nodes).toHaveLength(0);
    expect(state.canUndo()).toBe(false);
    key(canvas.dom, "z", { ctrlKey: true, shiftKey: true });
    expect(state.getDocument().nodes).toEqual([node]);
  });

  it("discards a cancelled placement preview and still allows a short click with slight movement", async () => {
    const { canvas, state } = openDialog();
    button('[data-uml-tool="uml_class"]').click();
    pointer(canvas.dom, "pointerdown", 100, 100);
    pointer(window, "pointermove", 160, 180);
    await paintFrame();
    expect(canvas.dom.querySelector(".uml-shape-preview")?.textContent).toContain("ClassName");
    pointer(window, "pointercancel", 160, 180);
    pointer(window, "pointerup", 160, 180);
    expect(canvas.dom.querySelector(".uml-shape-preview")).toBeNull();
    expect(state.canUndo()).toBe(false);
    expect(canvas.getTool()).toBe("uml_class");

    pointer(canvas.dom, "pointerdown", 100, 100);
    pointer(window, "pointerup", 103, 102);
    expect(state.getDocument().nodes).toEqual([expect.objectContaining({
      kind: "uml_class", x: 100, y: 100, width: 180, height: 120,
    })]);
  });

  it("commits drag movement once, skips cancelled moves, and synchronizes toolbar and properties", () => {
    const doc = createEmptyDocument();
    doc.nodes.push(createNode({ id: "rectangle", kind: "rectangle", x: 60, y: 60, text: "Original" }));
    const { dialog, canvas, state } = openDialog(doc);
    const undo = button("#uml-undo");
    const redo = button("#uml-redo");

    pointer(canvas.dom, "pointerdown", 85, 85);
    pointer(window, "pointermove", 173, 127);
    expect(state.getNode("rectangle")).toMatchObject({ x: 60, y: 60 });
    expect(state.isDirty()).toBe(false);
    pointer(window, "pointercancel", 173, 127);
    expect(undo.disabled).toBe(true);
    expect(state.getNode("rectangle")).toMatchObject({ x: 60, y: 60 });

    pointer(canvas.dom, "pointerdown", 85, 85);
    pointer(window, "pointermove", 130, 115);
    pointer(window, "pointerup", 173, 127);
    expect(state.getNode("rectangle")).toMatchObject({ x: 140, y: 100 });
    expect(undo.disabled).toBe(false);
    undo.click();
    expect(state.getNode("rectangle")).toMatchObject({ x: 60, y: 60 });
    expect(undo.disabled).toBe(true);
    expect(redo.disabled).toBe(false);
    key(redo, "y", { ctrlKey: true });
    expect(state.getNode("rectangle")).toMatchObject({ x: 140, y: 100 });
    expect(redo.disabled).toBe(true);

    const width = () => dialog.dom.querySelector<HTMLInputElement>("#uml-prop-width")!;
    width().value = "222";
    width().dispatchEvent(new Event("change", { bubbles: true }));
    expect(state.getNode("rectangle")?.width).toBe(222);
    key(canvas.dom, "z", { ctrlKey: true });
    expect(width().value).toBe("160");
    redo.click();
    expect(width().value).toBe("222");
  });

  it("restores the original line without a bend and redoes the bend as one operation", () => {
    const doc = createEmptyDocument();
    doc.edges.push(createEdge({
      id: "edge",
      from: { type: "point", x: 40, y: 200 },
      to: { type: "point", x: 440, y: 200 },
    }));
    const { canvas, state } = openDialog(doc);

    pointer(canvas.dom, "pointerdown", 140, 200);
    expect(canvas.getSelection()).toEqual(["edge"]);
    pointer(canvas.dom, "pointerdown", 240, 200);
    pointer(window, "pointerup", 240, 200);
    expect(state.canUndo()).toBe(false);
    pointer(canvas.dom, "pointerdown", 240, 200);
    pointer(window, "pointermove", 267, 239);
    expect(state.getEdge("edge")?.points).toBeUndefined();
    pointer(window, "pointerup", 285, 258);
    expect(state.getEdge("edge")?.points).toEqual([{ x: 280, y: 260 }]);

    key(canvas.dom, "z", { ctrlKey: true });
    expect(state.getEdge("edge")?.points).toBeUndefined();
    expect(state.canUndo()).toBe(false);
    expect(canvas.getSelection()).toEqual(["edge"]);
    expect(canvas.dom.querySelector<HTMLElement>(".uml-edge-handle")?.style.top).toBe("200px");
    key(canvas.dom, "z", { ctrlKey: true, shiftKey: true });
    expect(state.getEdge("edge")?.points).toEqual([{ x: 280, y: 260 }]);
    expect(canvas.dom.querySelector<HTMLElement>(".uml-edge-handle")?.style.top).toBe("260px");
  });

  it("previews a handle resize with attached edges and dimensions, then commits only the final position", async () => {
    const doc = createEmptyDocument();
    doc.nodes.push(createNode({ id: "rectangle", kind: "rectangle", x: 60, y: 60 }));
    doc.edges.push(createEdge({
      id: "edge",
      from: { type: "node", nodeId: "rectangle", port: "right" },
      to: { type: "point", x: 480, y: 100 },
    }));
    const { canvas, state, dialog } = openDialog(doc);
    canvas.setZoom(1.5);
    clickCanvas(canvas.dom, 180, 150);
    expect(canvas.dom.querySelectorAll(".uml-resize-handle")).toHaveLength(8);
    const dimensions = () => ["#uml-prop-width", "#uml-prop-height"].map((selector) =>
      dialog.dom.querySelector<HTMLInputElement>(selector)?.value
    );
    const path = () => canvas.dom.querySelector('[data-edge-id="edge"] path')?.getAttribute("d");

    pointer(canvas.dom, "pointerdown", 333, 212);
    pointer(window, "pointermove", 420, 285);
    await paintFrame();
    expect(state.getNode("rectangle")).toMatchObject({ x: 60, y: 60, width: 160, height: 80 });
    expect(state.isDirty()).toBe(false);
    expect(state.canUndo()).toBe(false);
    expect(canvas.dom.querySelector('[data-node-id="rectangle"] rect')?.getAttribute("width")).toBe("220");
    expect(path()).toBe("M 280 120 L 480 100");
    expect(dimensions()).toEqual(["220", "120"]);
    pointer(window, "pointercancel", 420, 285);
    expect(path()).toBe("M 220 100 L 480 100");
    expect(dimensions()).toEqual(["160", "80"]);

    pointer(canvas.dom, "pointerdown", 333, 212);
    pointer(window, "pointermove", 420, 285);
    pointer(window, "pointerup", 459, 332);
    expect(state.getNode("rectangle")).toMatchObject({ x: 60, y: 60, width: 240, height: 160 });
    expect(path()).toBe("M 300 140 L 480 100");
    expect(dimensions()).toEqual(["240", "160"]);
    button("#uml-undo").click();
    expect(state.canUndo()).toBe(false);
    expect(path()).toBe("M 220 100 L 480 100");
    expect(dimensions()).toEqual(["160", "80"]);
    button("#uml-redo").click();
    expect(dimensions()).toEqual(["240", "160"]);
    expect(canvas.getSelection()).toEqual(["rectangle"]);
  });

  it("anchors the opposite corner at minimum size and resizes a legacy circle from its visible edge", () => {
    const doc = createEmptyDocument();
    doc.nodes.push(
      createNode({ id: "rectangle", kind: "rectangle", x: 60, y: 60 }),
      createNode({ id: "circle", kind: "circle", x: 300, y: 100, width: 160, height: 80 }),
    );
    const { canvas, state } = openDialog(doc);
    clickCanvas(canvas.dom, 100, 100);
    pointer(canvas.dom, "pointerdown", 60, 60);
    pointer(window, "pointerup", 260, 180);
    expect(state.getNode("rectangle")).toMatchObject({ x: 200, y: 120, width: 20, height: 20 });
    key(canvas.dom, "z", { ctrlKey: true });

    clickCanvas(canvas.dom, 380, 140);
    expect(canvas.dom.querySelector<HTMLElement>('[data-resize-direction="e"]')?.style.left).toBe("420px");
    pointer(canvas.dom, "pointerdown", 420, 140);
    pointer(window, "pointerup", 481, 140);
    expect(state.getNode("circle")).toMatchObject({ x: 340, y: 70, width: 140, height: 140 });
    key(canvas.dom, "z", { ctrlKey: true });
    expect(state.getNode("circle")).toMatchObject({ x: 300, y: 100, width: 160, height: 80 });

    button('[data-uml-tool="circle"]').click();
    pointer(canvas.dom, "pointerdown", 240, 420);
    pointer(window, "pointerup", 100, 380);
    expect(state.getDocument().nodes.at(-1)).toMatchObject({ kind: "circle", x: 100, y: 280, width: 140, height: 140 });
  });

  it("focuses inline text on double-click, retains the draft through repaint and respects composition and Escape", () => {
    const doc = createEmptyDocument();
    doc.nodes.push(createNode({ id: "rectangle", kind: "rectangle", x: 60, y: 60, text: "Original" }));
    const { canvas, state } = openDialog(doc);
    const editor = () => canvas.dom.querySelector<HTMLTextAreaElement>(".uml-node-editor");

    doubleClickCanvas(canvas.dom, 100, 90);
    const draft = editor()!;
    expect(document.activeElement).toBe(draft);
    expect([draft.selectionStart, draft.selectionEnd]).toEqual([0, "Original".length]);
    draft.value = "第一行\n第二行";
    key(draft, "Enter", { isComposing: true });
    key(draft, "Enter", { shiftKey: true });
    canvas.setZoom(1.5);
    expect(editor()).toBe(draft);
    expect(document.activeElement).toBe(draft);
    expect(draft.style.left).toBe("90px");
    expect(draft.value).toBe("第一行\n第二行");
    expect(state.canUndo()).toBe(false);
    key(draft, "Enter");
    expect(editor()).toBeNull();
    expect(state.getNode("rectangle")?.text).toBe("第一行\n第二行");
    expect(dialog!.dom.querySelector<HTMLTextAreaElement>("#uml-prop-text")?.value).toBe("第一行\n第二行");
    expect(document.activeElement).toBe(canvas.dom);

    doubleClickCanvas(canvas.dom, 150, 135);
    editor()!.value = "取消此处修改";
    key(editor()!, "Escape");
    expect(editor()).toBeNull();
    expect(dialog!.dom.isConnected).toBe(true);
    expect(state.getNode("rectangle")?.text).toBe("第一行\n第二行");
    key(canvas.dom, "z", { ctrlKey: true });
    expect(state.getNode("rectangle")?.text).toBe("Original");
    expect(state.canUndo()).toBe(false);
  });

  it("commits on blur and includes an explicitly cleared UML label when saving with the keyboard", () => {
    const doc = createEmptyDocument();
    doc.nodes.push(createNode({ id: "actor", kind: "uml_actor", x: 60, y: 60 }));
    const save = vi.fn((json: string) => Boolean(json));
    const { canvas, state } = openDialog(doc, save);
    const editor = () => canvas.dom.querySelector<HTMLTextAreaElement>(".uml-node-editor")!;

    doubleClickCanvas(canvas.dom, 120, 100);
    expect(editor().value).toBe("Actor");
    editor().value = "改名";
    clickCanvas(canvas.dom, 400, 300);
    expect(editor()).toBeNull();
    expect(state.getNode("actor")?.text).toBe("改名");

    doubleClickCanvas(canvas.dom, 120, 100);
    editor().value = "";
    key(editor(), "s", { ctrlKey: true });
    expect(save).toHaveBeenCalledOnce();
    expect(canvas.dom.querySelector('[data-node-id="actor"] text')).toBeNull();
    const persisted = parseUMLDocument(save.mock.calls[0][0]).document;
    expect(persisted.nodes[0].text).toBe("");
  });

  it("edits the visible node above an overlapping line, and still edits a line on its exposed path", () => {
    const doc = createEmptyDocument();
    doc.nodes.push(createNode({ id: "node", kind: "rectangle", x: 60, y: 60, text: "Node" }));
    doc.edges.push(createEdge({
      id: "line",
      from: { type: "point", x: 20, y: 100 },
      to: { type: "point", x: 500, y: 100 },
      label: "Line",
    }));
    const { canvas, state } = openDialog(doc);
    const editor = () => canvas.dom.querySelector<HTMLTextAreaElement>(".uml-node-editor")!;

    doubleClickCanvas(canvas.dom, 120, 100);
    expect(editor().value).toBe("Node");
    expect(canvas.getSelection()).toEqual(["node"]);
    editor().value = "Discarded";
    key(editor(), "Escape");
    expect(state.canUndo()).toBe(false);
    expect(state.getNode("node")?.text).toBe("Node");

    doubleClickCanvas(canvas.dom, 320, 100);
    expect(editor().value).toBe("Line");
    expect(canvas.getSelection()).toEqual(["line"]);
    editor().value = "New line";
    key(editor(), "Enter");
    expect(state.getEdge("line")?.label).toBe("New line");
    expect(state.getNode("node")?.text).toBe("Node");
  });
});
