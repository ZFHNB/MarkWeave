import { closeHistory } from "prosemirror-history";
import type { Node as PMNode } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import type { MwCanvas, MwCanvasObject, MwCanvasPoint, MwCanvasText } from "../../drawing/mw-canvas";
import "./mw-canvas.css";

const WIDTH = 720;
const HEIGHT = 360;

function button(action: string, label: string): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.dataset.action = action;
  el.textContent = label;
  return el;
}

export class MwCanvasView implements NodeView {
  readonly dom = document.createElement("section");
  private readonly canvas = document.createElement("canvas");
  private readonly labels = document.createElement("div");
  private readonly drawButton = button("draw", "画笔");
  private readonly textButton = button("text", "文本");
  private readonly removeStrokeButton = button("remove-stroke", "移除上一笔");
  private readonly textForm = document.createElement("div");
  private readonly textEditor = document.createElement("textarea");
  private readonly context: CanvasRenderingContext2D | null;
  private readonly view: EditorView;
  private readonly getPos: () => number | undefined;
  private readonly onDestroy: () => void;
  private readonly repaint = () => this.paint();
  private scene: MwCanvas;
  private tool: "draw" | "text" = "draw";
  private editing: MwCanvasText | null = null;
  private composing = false;
  private stroke: { pointer: number; points: MwCanvasPoint[] } | null = null;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined, onDestroy: () => void) {
    this.view = view;
    this.getPos = getPos;
    this.onDestroy = onDestroy;
    this.scene = node.attrs.scene;
    this.dom.className = "md-block mw-canvas";
    this.dom.dataset.mwCanvas = this.scene.id;
    this.dom.contentEditable = "false";
    this.dom.setAttribute("aria-label", "绘图块");

    const toolbar = document.createElement("div");
    toolbar.className = "mw-canvas-toolbar";
    toolbar.append(this.drawButton, this.textButton, this.removeStrokeButton);
    this.drawButton.onclick = () => this.setTool("draw");
    this.textButton.onclick = () => this.setTool("text");
    this.removeStrokeButton.onclick = () => this.removeLastStroke();

    const surface = document.createElement("div");
    surface.className = "mw-canvas-viewport";
    this.canvas.className = "mw-canvas-surface";
    this.canvas.setAttribute("aria-label", "绘图区域");
    this.canvas.width = WIDTH;
    this.canvas.height = HEIGHT;
    this.context = this.canvas.getContext("2d");
    this.labels.className = "mw-canvas-labels";
    surface.append(this.canvas, this.labels);
    this.canvas.addEventListener("pointerdown", (event) => this.pointerDown(event));
    this.canvas.addEventListener("pointermove", (event) => this.pointerMove(event));
    this.canvas.addEventListener("pointerup", (event) => this.pointerUp(event));
    this.canvas.addEventListener("pointercancel", (event) => this.cancelStroke(event.pointerId));
    this.canvas.addEventListener("lostpointercapture", (event) => this.cancelStroke(event.pointerId));

    this.textForm.className = "mw-canvas-text-form";
    this.textForm.hidden = true;
    this.textEditor.className = "mw-canvas-text-editor";
    this.textEditor.rows = 3;
    this.textEditor.setAttribute("aria-label", "绘图文字");
    this.textEditor.addEventListener("compositionstart", () => { this.composing = true; });
    this.textEditor.addEventListener("compositionend", () => { this.composing = false; });
    this.textEditor.addEventListener("keydown", (event) => {
      if (event.isComposing || this.composing) return;
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        this.saveText();
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.closeText();
      }
    });
    const controls = document.createElement("div");
    controls.className = "mw-canvas-toolbar";
    const save = button("save-text", "保存文字");
    const cancel = button("cancel-text", "取消");
    save.onclick = () => this.saveText();
    cancel.onclick = () => this.closeText();
    controls.append(save, cancel);
    this.textForm.append(this.textEditor, controls);

    this.dom.append(toolbar, surface, this.textForm);
    this.setTool("draw");
    this.render();
    requestAnimationFrame(this.repaint);
    window.addEventListener("theme-change", this.repaint);
  }

  update(node: PMNode): boolean {
    if (node.type.name !== "mw_canvas") return false;
    const scene: MwCanvas = node.attrs.scene;
    if (scene.id !== this.scene.id) return false;
    if (scene !== this.scene) {
      this.scene = scene;
      this.render();
    }
    return true;
  }

  stopEvent(event: Event): boolean {
    return event.type !== "dragstart";
  }

  ignoreMutation(): boolean {
    return true;
  }

  destroy(): void {
    window.removeEventListener("theme-change", this.repaint);
    this.onDestroy();
  }

  get isComposingText(): boolean {
    return this.composing;
  }

  commitPendingText(): void {
    this.saveText(false);
  }

  private setTool(tool: "draw" | "text"): void {
    this.tool = tool;
    this.dom.dataset.tool = tool;
    this.drawButton.setAttribute("aria-pressed", String(tool === "draw"));
    this.textButton.setAttribute("aria-pressed", String(tool === "text"));
  }

  private point(event: PointerEvent): MwCanvasPoint {
    const bounds = this.canvas.getBoundingClientRect();
    const rescale = (offset: number, extent: number, max: number) =>
      Math.round(100 * Math.max(0, Math.min(max, offset * max / Math.max(1, extent)))) / 100;
    return {
      x: rescale(event.clientX - bounds.left, bounds.width, WIDTH),
      y: rescale(event.clientY - bounds.top, bounds.height, HEIGHT),
      pressure: Number.isFinite(event.pressure) && (event.pointerType === "pen" || event.pressure > 0)
        ? Math.max(0, Math.min(1, event.pressure))
        : 0.5,
    };
  }

  private pointerDown(event: PointerEvent): void {
    if (event.button !== 0 || this.stroke) return;
    const point = this.point(event);
    if (this.tool === "text") {
      this.openText({
        id: crypto.randomUUID(),
        type: "text",
        x: Math.min(point.x, WIDTH - 18),
        y: Math.min(point.y, HEIGHT - 22),
        text: "",
      });
    } else {
      this.stroke = { pointer: event.pointerId, points: [point] };
      this.canvas.setPointerCapture(event.pointerId);
      this.paint();
    }
    event.preventDefault();
  }

  private pointerMove(event: PointerEvent): void {
    if (this.stroke?.pointer !== event.pointerId) return;
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) this.stroke.points.push(this.point(sample));
    this.paint();
  }

  private pointerUp(event: PointerEvent): void {
    if (this.stroke?.pointer !== event.pointerId) return;
    const { points } = this.stroke;
    const last = points[points.length - 1];
    const end = this.point(event);
    if (end.x !== last.x || end.y !== last.y) points.push({ ...end, pressure: last.pressure });
    this.stroke = null;
    this.commit([...this.scene.objects, { id: crypto.randomUUID(), type: "stroke", points }]);
    this.paint();
  }

  private cancelStroke(pointerId: number): void {
    if (this.stroke?.pointer !== pointerId) return;
    this.stroke = null;
    this.paint();
  }

  private removeLastStroke(): void {
    const objects = this.scene.objects;
    let index = objects.length - 1;
    while (index >= 0 && objects[index].type !== "stroke") index--;
    if (index >= 0) this.commit([...objects.slice(0, index), ...objects.slice(index + 1)]);
  }

  private openText(object: MwCanvasText): void {
    if (this.editing) {
      this.textEditor.focus();
      return;
    }
    this.editing = object;
    this.textEditor.value = object.text;
    this.textForm.hidden = false;
    this.textEditor.focus();
  }

  private saveText(restoreFocus = true): void {
    if (!this.editing || this.composing) return;
    const object = { ...this.editing, text: this.textEditor.value };
    const objects = this.scene.objects;
    const existing = objects.find((item) => item.id === object.id);
    if (existing && object.text !== this.editing.text) {
      this.commit(objects.map((item) => item.id === object.id ? object : item));
    } else if (!existing && object.text.trim()) {
      this.commit([...objects, object]);
    }
    this.closeText(restoreFocus);
  }

  private closeText(restoreFocus = true): void {
    this.editing = null;
    this.composing = false;
    this.textForm.hidden = true;
    if (restoreFocus) this.textButton.focus();
  }

  private commit(objects: MwCanvasObject[]): void {
    const pos = this.getPos();
    if (pos === undefined) return;
    const node = this.view.state.doc.nodeAt(pos);
    if (node?.type.name !== "mw_canvas" || node.attrs.scene.id !== this.scene.id) return;
    const scene: MwCanvas = { ...this.scene, objects };
    this.view.dispatch(closeHistory(this.view.state.tr.setNodeMarkup(pos, undefined, { scene })));
  }

  private render(): void {
    this.removeStrokeButton.disabled = !this.scene.objects.some((object) => object.type === "stroke");
    this.labels.replaceChildren();
    for (const object of this.scene.objects) {
      if (object.type !== "text") continue;
      const label = button("edit-text", object.text || "编辑文字");
      label.className = "mw-canvas-text";
      label.style.left = `${object.x * 100 / WIDTH}%`;
      label.style.top = `${object.y * 100 / HEIGHT}%`;
      label.onclick = () => this.openText(object);
      this.labels.append(label);
    }
    this.paint();
  }

  private paint(): void {
    const context = this.context;
    if (!context) return;
    context.clearRect(0, 0, WIDTH, HEIGHT);
    context.strokeStyle = context.fillStyle = getComputedStyle(this.dom).color || "#333";
    context.lineCap = "round";
    for (const object of this.scene.objects) {
      if (object.type === "stroke") this.paintStroke(context, object.points);
    }
    if (this.stroke) this.paintStroke(context, this.stroke.points);
  }

  private paintStroke(context: CanvasRenderingContext2D, points: readonly MwCanvasPoint[]): void {
    const [first] = points;
    context.beginPath();
    context.arc(first.x, first.y, 0.6 + first.pressure * 1.8, 0, Math.PI * 2);
    context.fill();
    for (let index = 1; index < points.length; index++) {
      const from = points[index - 1];
      const to = points[index];
      context.lineWidth = 1.2 + (from.pressure + to.pressure) * 1.8;
      context.beginPath();
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      context.stroke();
    }
  }
}
