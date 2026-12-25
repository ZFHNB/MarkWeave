import { closeHistory, redo, undo } from "prosemirror-history";
import type { Node as PMNode } from "prosemirror-model";
import type { EditorView, NodeView } from "prosemirror-view";
import type {
  MwCanvas,
  MwCanvasCamera,
  MwCanvasObject,
  MwCanvasPoint,
  MwCanvasShape,
  MwCanvasShapeKind,
  MwCanvasStroke,
  MwCanvasText,
} from "../../drawing/mw-canvas";
import {
  CANVAS_MAX_BACKING_PIXELS,
  CanvasSpatialGrid,
  canvasObjectBounds,
  canvasObjectHitsPoint,
  canvasObjectInsideRect,
  canvasShapePoints,
  computeBackingSize,
  computeGridStepWorld,
  edgePanDeltaForPoint,
  eraseCanvasObjects,
  fitCameraToContent,
  normalizeCamera,
  panCameraByScreenDelta,
  screenToWorld,
  translateCanvasObject,
  viewportWorldRect,
  worldToScreen,
  zoomCameraAt,
  type CanvasPoint2D,
  type InkRect,
  type MwCanvasEraseMode,
} from "../../drawing/mw-canvas-geometry";
import { inkRectsOverlap } from "../../drawing/document-ink-geometry";
import "./mw-canvas.css";

type CanvasTool = "draw" | "eraser" | "select" | "text" | "shape" | "hand";

const DEFAULT_WIDTH = 720;
const DEFAULT_HEIGHT = 380;
const MIN_VIEWPORT_HEIGHT = 240;
const MAX_VIEWPORT_HEIGHT = 720;
const ERASER_RADIUS_CSS = 12;
const ZOOM_STEP = 1.25;

const PEN_COLORS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "", label: "自动主题对比色" },
  { value: "#dc2626", label: "红色" },
  { value: "#2563eb", label: "蓝色" },
  { value: "#16a34a", label: "绿色" },
  { value: "#d97706", label: "橙色" },
  { value: "#7c3aed", label: "紫色" },
];

const CANVAS_ICONS = {
  draw: '<path d="m4 20 4-1 11-11-3-3L5 16l-1 4Zm10-13 3 3"/>',
  eraser: '<path d="m4 14 8-8a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-5 5H9l-5-5Zm4-4 8 8"/>',
  select: '<path d="M5 4l6 15 2.4-5.6L19 11Z"/>',
  text: '<path d="M5 6h14M12 6v13M9 19h6"/>',
  shape: '<rect x="4" y="6" width="16" height="12" rx="2"/>',
  hand: '<path d="M8 13V6a1.5 1.5 0 0 1 3 0v5.5m0-5a1.5 1.5 0 0 1 3 0V12m0-4.5a1.5 1.5 0 0 1 3 0V13m0-3.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6v-2a1.5 1.5 0 0 1 3 0"/>',
  undoStroke: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  fitView: '<path d="M4 9V5h4M16 5h4v4M20 15v4h-4M8 19H4v-4"/>',
} as const;

type ActiveGesture =
  | { kind: "draw"; pointerId: number; pointerType: string; points: MwCanvasPoint[] }
  | { kind: "erase"; pointerId: number; lastWorld: CanvasPoint2D; working: MwCanvasObject[]; changed: boolean }
  | { kind: "pan"; pointerId: number; lastScreen: CanvasPoint2D }
  | { kind: "pinch"; startDistance: number; startZoom: number; prevMid: CanvasPoint2D }
  | { kind: "shape"; pointerId: number; startWorld: CanvasPoint2D; currentWorld: CanvasPoint2D }
  | { kind: "marquee"; pointerId: number; startWorld: CanvasPoint2D; currentWorld: CanvasPoint2D; additive: boolean }
  | { kind: "move"; pointerId: number; startWorld: CanvasPoint2D; dx: number; dy: number; moved: boolean }
  | { kind: "resize"; pointerId: number; startY: number; startHeight: number };

function actionButton(action: string, label: string, title?: string, iconPath?: string): HTMLButtonElement {
  const el = document.createElement("button");
  el.type = "button";
  el.dataset.action = action;
  if (iconPath) {
    el.innerHTML = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${iconPath}</svg><span>${label}</span>`;
  } else {
    el.textContent = label;
  }
  if (title) el.title = title;
  return el;
}

function clampPressure(event: PointerEvent, fallback = 0.5): number {
  if (event.pointerType === "pen") {
    return Number.isFinite(event.pressure) ? Math.max(0, Math.min(1, event.pressure)) : fallback;
  }
  if (Number.isFinite(event.pressure) && event.pressure > 0) {
    return Math.max(0, Math.min(1, event.pressure));
  }
  return fallback;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function hasCustomCamera(camera: MwCanvasCamera, existing?: MwCanvasCamera): boolean {
  return Boolean(existing) ||
    Math.abs(camera.x) > 0.5 ||
    Math.abs(camera.y) > 0.5 ||
    Math.abs(camera.zoom - 1) > 0.005;
}

export class MwCanvasView implements NodeView {
  readonly dom = document.createElement("section");
  private readonly viewportEl = document.createElement("div");
  private readonly canvas = document.createElement("canvas");
  private readonly labels = document.createElement("div");
  private readonly resizerEl = document.createElement("div");
  private readonly statusEl = document.createElement("span");

  private readonly drawButton = actionButton("draw", "画笔", "自由画笔 · 拖动书写矢量线条（支持压感）", CANVAS_ICONS.draw);
  private readonly eraserButton = actionButton("eraser", "橡皮", "橡皮擦 · 局部拆段或整笔删除", CANVAS_ICONS.eraser);
  private readonly eraserModeButton = actionButton("eraser-mode", "局部", "切换局部拆段擦除 / 整笔擦除");
  private readonly selectButton = actionButton("select", "选择", "选择工具 · 单击/框选与拖动移动（Shift 多选，Delete 删除）", CANVAS_ICONS.select);
  private readonly textButton = actionButton("text", "文本", "画布文本 · 单击放置可编辑文字标签", CANVAS_ICONS.text);
  private readonly shapeButton = actionButton("shape", "图形", "绘制矩形 / 椭圆 / 直线 / 箭头", CANVAS_ICONS.shape);
  private readonly shapeSelect = document.createElement("select");
  private readonly handButton = actionButton("hand", "手形", "手形平移 · 拖动画布视野（任意工具按住 Space 或中键也可平移）", CANVAS_ICONS.hand);
  private readonly widthSelect = document.createElement("select");
  private readonly removeStrokeButton = actionButton("remove-stroke", "撤回上笔", "移除最近绘制的一笔（Ctrl+Z 可回退编辑历史）", CANVAS_ICONS.undoStroke);
  private readonly zoomOutButton = actionButton("zoom-out", "-", "缩小视野（Ctrl+向下滚轮）");
  private readonly zoomResetButton = actionButton("zoom-reset", "100%", "点击重置为 100% 缩放");
  private readonly zoomInButton = actionButton("zoom-in", "+", "放大视野（Ctrl+向上滚轮）");
  private readonly fitViewButton = actionButton("fit-view", "全图", "缩放并居中显示画布上的全部对象", CANVAS_ICONS.fitView);

  private readonly colorButtons: HTMLButtonElement[] = [];
  private readonly textForm = document.createElement("div");
  private readonly textEditor = document.createElement("textarea");
  private readonly deleteTextButton = actionButton("delete-text", "删除文字");
  private readonly context: CanvasRenderingContext2D | null;
  private readonly view: EditorView;
  private readonly getPos: () => number | undefined;
  private readonly onDestroy: () => void;

  private scene: MwCanvas;
  private camera: MwCanvasCamera;
  private tool: CanvasTool = "draw";
  private eraseMode: MwCanvasEraseMode = "partial";
  private shapeKind: MwCanvasShapeKind = "rect";
  private penColor = "";
  private penWidth = 4;

  private editing: MwCanvasText | null = null;
  private composing = false;
  private selectedIds = new Set<string>();
  private gesture: ActiveGesture | null = null;
  private activeTouchPoints = new Map<number, CanvasPoint2D>();
  private suppressTouchDrawUntilLift = false;
  private spacePan = false;
  private eraserCursor: CanvasPoint2D | null = null;
  private pendingLabelDrag: { pointerId: number; object: MwCanvasText; startScreen: CanvasPoint2D; active: boolean } | null = null;

  private cssWidth = DEFAULT_WIDTH;
  private cssHeight = DEFAULT_HEIGHT;
  private backingScale = 1;
  private paintRaf: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private labelElements = new Map<string, HTMLButtonElement>();
  private spatialGrid: CanvasSpatialGrid | null = null;
  private spatialSource: readonly MwCanvasObject[] | null = null;

  private readonly onRepaintEvent = () => this.schedulePaint();
  private readonly onWindowKeyDown = (event: KeyboardEvent) => {
    if (event.code !== "Space" || event.repeat || this.editing) return;
    if (!this.dom.contains(document.activeElement) && document.activeElement !== this.dom) return;
    event.preventDefault();
    this.spacePan = true;
    this.dom.dataset.panOverride = "true";
  };
  private readonly onWindowKeyUp = (event: KeyboardEvent) => {
    if (event.code !== "Space" || !this.spacePan) return;
    event.preventDefault();
    this.spacePan = false;
    delete this.dom.dataset.panOverride;
  };
  private readonly onWindowBlur = () => {
    this.spacePan = false;
    delete this.dom.dataset.panOverride;
    this.activeTouchPoints.clear();
    this.suppressTouchDrawUntilLift = false;
    this.pendingLabelDrag = null;
    this.cancelGesture();
  };

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined, onDestroy: () => void) {
    this.view = view;
    this.getPos = getPos;
    this.onDestroy = onDestroy;
    this.scene = node.attrs.scene;
    this.camera = normalizeCamera(this.scene.camera);

    this.dom.className = "md-block mw-canvas";
    this.dom.dataset.mwCanvas = this.scene.id;
    this.dom.contentEditable = "false";
    this.dom.tabIndex = 0;
    this.dom.setAttribute("aria-label", "自由画布绘图块");

    const toolbar = this.buildToolbar();
    this.viewportEl.className = "mw-canvas-viewport";
    this.canvas.className = "mw-canvas-surface";
    this.canvas.setAttribute("aria-label", "自由画布区域");
    this.context = this.canvas.getContext("2d");
    this.labels.className = "mw-canvas-labels";
    this.viewportEl.append(this.canvas, this.labels);

    this.resizerEl.className = "mw-canvas-resizer";
    this.resizerEl.title = "上下拖拽调整画布高度";
    this.resizerEl.addEventListener("pointerdown", this.onResizerPointerDown);

    this.buildTextForm();
    this.dom.append(toolbar, this.viewportEl, this.resizerEl, this.textForm);

    this.bindSurfaceEvents();
    this.dom.addEventListener("keydown", this.onDomKeyDown);
    window.addEventListener("keydown", this.onWindowKeyDown);
    window.addEventListener("keyup", this.onWindowKeyUp);
    window.addEventListener("blur", this.onWindowBlur);
    window.addEventListener("theme-change", this.onRepaintEvent);
    window.addEventListener("resize", this.onViewportResize);

    if (typeof ResizeObserver !== "undefined") {
      this.resizeObserver = new ResizeObserver(() => this.measureViewport());
      this.resizeObserver.observe(this.viewportEl);
    }

    this.setTool("draw");
    this.updateToolbarState();
    this.measureViewport();
    this.syncLabels();
    this.schedulePaint();
  }

  private buildToolbar(): HTMLElement {
    const toolbar = document.createElement("div");
    toolbar.className = "mw-canvas-toolbar";

    const toolsGroup = document.createElement("div");
    toolsGroup.className = "mw-canvas-group";
    this.drawButton.onclick = () => this.setTool("draw");
    this.eraserButton.onclick = () => this.setTool("eraser");
    this.eraserModeButton.onclick = () => {
      this.eraseMode = this.eraseMode === "partial" ? "whole" : "partial";
      this.updateToolbarState();
    };
    this.selectButton.onclick = () => this.setTool("select");
    this.textButton.onclick = () => this.setTool("text");
    this.shapeButton.onclick = () => this.setTool("shape");
    this.shapeSelect.dataset.action = "shape-kind";
    this.shapeSelect.setAttribute("aria-label", "图形类型");
    for (const [value, text] of [["rect", "矩形"], ["ellipse", "椭圆"], ["line", "直线"], ["arrow", "箭头"]] as const) {
      const opt = document.createElement("option");
      opt.value = value;
      opt.textContent = text;
      this.shapeSelect.append(opt);
    }
    this.shapeSelect.value = this.shapeKind;
    this.shapeSelect.onchange = () => {
      this.shapeKind = this.shapeSelect.value as MwCanvasShapeKind;
      this.setTool("shape");
    };
    this.handButton.onclick = () => this.setTool("hand");

    toolsGroup.append(
      this.drawButton,
      this.eraserButton,
      this.eraserModeButton,
      this.selectButton,
      this.textButton,
      this.shapeButton,
      this.shapeSelect,
      this.handButton,
    );

    const styleGroup = document.createElement("div");
    styleGroup.className = "mw-canvas-group";
    for (const entry of PEN_COLORS) {
      const btn = actionButton("pen-color", "", entry.label);
      btn.className = "mw-canvas-swatch";
      btn.dataset.color = entry.value;
      btn.setAttribute("aria-label", entry.label);
      const dot = document.createElement("span");
      dot.className = "mw-canvas-swatch-dot";
      if (entry.value) dot.style.background = entry.value;
      btn.append(dot);
      btn.onclick = () => {
        this.penColor = entry.value;
        this.updateToolbarState();
      };
      this.colorButtons.push(btn);
      styleGroup.append(btn);
    }
    this.widthSelect.dataset.action = "stroke-width";
    this.widthSelect.setAttribute("aria-label", "画笔粗细");
    for (const [val, text] of [["2", "细 2px"], ["4", "中 4px"], ["8", "粗 8px"]] as const) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = text;
      this.widthSelect.append(opt);
    }
    this.widthSelect.value = String(this.penWidth);
    this.widthSelect.onchange = () => {
      this.penWidth = Number(this.widthSelect.value) || 4;
    };
    styleGroup.append(this.widthSelect);

    const camGroup = document.createElement("div");
    camGroup.className = "mw-canvas-group";
    this.removeStrokeButton.onclick = () => this.removeLastStroke();
    this.zoomOutButton.onclick = () => this.zoomCentered(this.camera.zoom / ZOOM_STEP);
    this.zoomResetButton.onclick = () => this.setCamera({ x: this.camera.x, y: this.camera.y, zoom: 1 });
    this.zoomInButton.onclick = () => this.zoomCentered(this.camera.zoom * ZOOM_STEP);
    this.fitViewButton.onclick = () => this.fitToContent();
    camGroup.append(
      this.removeStrokeButton,
      this.sep(),
      this.zoomOutButton,
      this.zoomResetButton,
      this.zoomInButton,
      this.fitViewButton,
    );

    const spacer = document.createElement("span");
    spacer.className = "mw-canvas-spacer";
    this.statusEl.className = "mw-canvas-status";

    toolbar.append(toolsGroup, this.sep(), styleGroup, this.sep(), camGroup, spacer, this.statusEl);
    return toolbar;
  }

  private sep(): HTMLElement {
    const el = document.createElement("span");
    el.className = "mw-canvas-sep";
    return el;
  }

  private buildTextForm(): void {
    this.textForm.className = "mw-canvas-text-form";
    this.textForm.hidden = true;
    this.textEditor.className = "mw-canvas-text-editor";
    this.textEditor.rows = 3;
    this.textEditor.placeholder = "输入画布文字内容…（Ctrl+Enter 保存，Esc 取消）";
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
    controls.className = "mw-canvas-text-actions";
    const save = actionButton("save-text", "保存文字");
    const cancel = actionButton("cancel-text", "取消");
    this.deleteTextButton.className = "mw-canvas-danger";
    save.onclick = () => this.saveText();
    cancel.onclick = () => this.closeText();
    this.deleteTextButton.onclick = () => this.deleteEditingText();
    controls.append(save, cancel, this.deleteTextButton);
    this.textForm.append(this.textEditor, controls);
  }

  private bindSurfaceEvents(): void {
    this.canvas.addEventListener("pointerdown", (e) => this.pointerDown(e));
    this.canvas.addEventListener("pointermove", (e) => this.pointerMove(e));
    this.canvas.addEventListener("pointerup", (e) => this.pointerUp(e));
    this.canvas.addEventListener("pointerleave", () => {
      if (this.eraserCursor) {
        this.eraserCursor = null;
        this.schedulePaint();
      }
    });
    this.canvas.addEventListener("pointercancel", (e) => this.onPointerCancel(e.pointerId));
    this.canvas.addEventListener("lostpointercapture", (e) => this.onLostPointerCapture(e.pointerId));
    this.canvas.addEventListener("wheel", (e) => this.onWheel(e), { passive: false });
  }

  update(node: PMNode): boolean {
    if (node.type.name !== "mw_canvas") return false;
    const scene: MwCanvas = node.attrs.scene;
    if (scene.id !== this.scene.id) return false;
    if (scene !== this.scene) {
      this.scene = scene;
      this.selectedIds = new Set(
        [...this.selectedIds].filter((id) => scene.objects.some((obj) => obj.id === id)),
      );
      this.invalidateSpatialGrid();
      this.syncLabels();
      this.updateToolbarState();
      this.schedulePaint();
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
    if (this.paintRaf !== null) cancelAnimationFrame(this.paintRaf);
    this.resizeObserver?.disconnect();
    window.removeEventListener("keydown", this.onWindowKeyDown);
    window.removeEventListener("keyup", this.onWindowKeyUp);
    window.removeEventListener("blur", this.onWindowBlur);
    window.removeEventListener("theme-change", this.onRepaintEvent);
    window.removeEventListener("resize", this.onViewportResize);
    this.onDestroy();
  }

  get isComposingText(): boolean {
    return this.composing;
  }

  commitPendingText(): void {
    this.saveText(false);
  }

  private readonly onViewportResize = (): void => this.measureViewport();

  private measureViewport(): void {
    const w = this.viewportEl.clientWidth || this.canvas.clientWidth || DEFAULT_WIDTH;
    const h = this.viewportEl.clientHeight || this.canvas.clientHeight || DEFAULT_HEIGHT;
    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const backing = computeBackingSize(w, h, dpr, CANVAS_MAX_BACKING_PIXELS);
    this.cssWidth = w;
    this.cssHeight = h;
    this.backingScale = backing.scale;
    if (this.canvas.width !== backing.width || this.canvas.height !== backing.height) {
      this.canvas.width = backing.width;
      this.canvas.height = backing.height;
    }
    this.positionLabels();
    this.schedulePaint();
  }

  private setTool(tool: CanvasTool): void {
    this.tool = tool;
    this.dom.dataset.tool = tool;
    if (tool !== "eraser") this.eraserCursor = null;
    if (tool !== "select" && this.selectedIds.size) {
      this.selectedIds.clear();
      this.syncLabelSelection();
    }
    this.updateToolbarState();
    this.schedulePaint();
  }

  private updateToolbarState(): void {
    this.drawButton.setAttribute("aria-pressed", String(this.tool === "draw"));
    this.eraserButton.setAttribute("aria-pressed", String(this.tool === "eraser"));
    this.eraserModeButton.hidden = this.tool !== "eraser";
    this.eraserModeButton.textContent = this.eraseMode === "partial" ? "局部" : "整笔";
    this.eraserModeButton.setAttribute("aria-pressed", String(this.eraseMode === "partial"));
    this.selectButton.setAttribute("aria-pressed", String(this.tool === "select"));
    this.textButton.setAttribute("aria-pressed", String(this.tool === "text"));
    this.shapeButton.setAttribute("aria-pressed", String(this.tool === "shape"));
    this.shapeSelect.hidden = this.tool !== "shape";
    this.handButton.setAttribute("aria-pressed", String(this.tool === "hand"));

    for (const btn of this.colorButtons) {
      btn.setAttribute("aria-pressed", String((btn.dataset.color ?? "") === this.penColor));
    }
    this.removeStrokeButton.disabled = !this.scene.objects.some((obj) => obj.type === "stroke");
    const pct = Math.round(this.camera.zoom * 100);
    this.zoomResetButton.textContent = `${pct}%`;
    const countLabel = this.scene.objects.length ? `${this.scene.objects.length} 项` : "空白画布";
    let tip = "";
    switch (this.tool) {
      case "draw":
        tip = `${countLabel} · 拖动绘制（Space 平移 · Ctrl+滚轮缩放）`;
        break;
      case "eraser":
        tip = this.eraseMode === "partial"
          ? `${countLabel} · 局部擦除：划过拆段清除`
          : `${countLabel} · 整笔擦除：碰触整项清除`;
        break;
      case "select":
        tip = this.selectedIds.size > 0
          ? `已选 ${this.selectedIds.size} 项 · 拖动移动（Delete 删除）`
          : `${countLabel} · 点选或框选，Shift 可多选`;
        break;
      case "text":
        tip = `${countLabel} · 单击放置文字（Ctrl+Enter 保存）`;
        break;
      case "shape": {
        const shapeNames: Record<MwCanvasShapeKind, string> = {
          rect: "矩形",
          ellipse: "椭圆",
          line: "直线",
          arrow: "箭头",
        };
        tip = `${countLabel} · 拖动绘制${shapeNames[this.shapeKind]}（Space 平移）`;
        break;
      }
      case "hand":
        tip = `${countLabel} · 拖动画布平移视野（Ctrl+滚轮缩放）`;
        break;
    }
    this.statusEl.textContent = tip;
    this.statusEl.title = tip;
  }

  private screenPointFromEvent(event: { clientX: number; clientY: number }): CanvasPoint2D {
    const rect = this.canvas.getBoundingClientRect();
    const width = rect.width || this.cssWidth || DEFAULT_WIDTH;
    const height = rect.height || this.cssHeight || DEFAULT_HEIGHT;
    return {
      x: round2(((event.clientX - rect.left) * this.cssWidth) / Math.max(1, width)),
      y: round2(((event.clientY - rect.top) * this.cssHeight) / Math.max(1, height)),
    };
  }

  private worldPointFromEvent(event: PointerEvent): MwCanvasPoint {
    const screen = this.screenPointFromEvent(event);
    const world = screenToWorld(screen, this.camera);
    return {
      x: round2(world.x),
      y: round2(world.y),
      pressure: clampPressure(event),
    };
  }

  private setCamera(next: MwCanvasCamera): void {
    this.camera = normalizeCamera(next);
    this.positionLabels();
    this.updateToolbarState();
    this.schedulePaint();
  }

  private zoomCentered(targetZoom: number): void {
    const anchor = { x: this.cssWidth / 2, y: this.cssHeight / 2 };
    this.setCamera(zoomCameraAt(this.camera, anchor, targetZoom));
  }

  private fitToContent(): void {
    this.setCamera(fitCameraToContent(this.activeObjects(), this.cssWidth, this.cssHeight, 36));
  }

  private onWheel(event: WheelEvent): void {
    if (!event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    event.stopPropagation();
    const factor = Math.exp(-event.deltaY * 0.0025);
    const anchor = this.screenPointFromEvent(event);
    this.setCamera(zoomCameraAt(this.camera, anchor, this.camera.zoom * factor));
  }

  private activeObjects(): readonly MwCanvasObject[] {
    if (this.gesture?.kind === "erase") return this.gesture.working;
    if (this.gesture?.kind === "move" && this.gesture.moved) {
      const { dx, dy } = this.gesture;
      return this.scene.objects.map((obj) =>
        this.selectedIds.has(obj.id) ? translateCanvasObject(obj, dx, dy) : obj,
      );
    }
    return this.scene.objects;
  }

  private pointerDown(event: PointerEvent): void {
    this.dom.focus({ preventScroll: true });

    if (event.pointerType === "touch") {
      this.activeTouchPoints.set(event.pointerId, this.screenPointFromEvent(event));
      if (this.activeTouchPoints.size >= 2) {
        this.suppressTouchDrawUntilLift = true;
        if (this.gesture?.kind === "draw" && this.gesture.pointerType === "touch") {
          this.gesture = null;
        }
        if (this.gesture?.kind !== "pinch") {
          const pts = [...this.activeTouchPoints.values()];
          const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
          const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
          this.gesture = { kind: "pinch", startDistance: dist, startZoom: this.camera.zoom, prevMid: mid };
          this.dom.dataset.panning = "true";
        }
        event.preventDefault();
        this.schedulePaint();
        return;
      }
      if (this.suppressTouchDrawUntilLift) return;
    }

    if (event.pointerType === "pen" && this.gesture?.kind === "draw" && this.gesture.pointerType === "touch") {
      this.gesture = null;
    }

    if (event.button === 1 || (event.button === 0 && (this.tool === "hand" || this.spacePan))) {
      this.gesture = { kind: "pan", pointerId: event.pointerId, lastScreen: this.screenPointFromEvent(event) };
      this.dom.dataset.panning = "true";
      this.safeSetCapture(event);
      event.preventDefault();
      return;
    }

    if (event.button !== 0 || this.gesture) return;
    const screen = this.screenPointFromEvent(event);
    const worldPt = this.worldPointFromEvent(event);

    if (this.tool === "text") {
      this.openText({
        id: crypto.randomUUID(),
        type: "text",
        x: worldPt.x,
        y: worldPt.y,
        text: "",
        ...(this.penColor ? { color: this.penColor } : {}),
      });
      event.preventDefault();
      return;
    }

    if (this.tool === "eraser") {
      const worldRadius = ERASER_RADIUS_CSS / this.camera.zoom;
      const res = eraseCanvasObjects(
        this.scene.objects,
        worldPt,
        worldPt,
        worldRadius,
        this.eraseMode,
        () => crypto.randomUUID(),
      );
      this.eraserCursor = screen;
      this.gesture = {
        kind: "erase",
        pointerId: event.pointerId,
        lastWorld: worldPt,
        working: res.objects,
        changed: res.changed,
      };
      this.safeSetCapture(event);
      event.preventDefault();
      this.schedulePaint();
      return;
    }

    if (this.tool === "select") {
      const hitId = this.hitTestObject(worldPt);
      if (hitId) {
        if (event.shiftKey) {
          if (this.selectedIds.has(hitId)) this.selectedIds.delete(hitId);
          else this.selectedIds.add(hitId);
          this.syncLabelSelection();
          this.schedulePaint();
          event.preventDefault();
          return;
        }
        if (!this.selectedIds.has(hitId)) {
          this.selectedIds = new Set([hitId]);
          this.syncLabelSelection();
        }
        this.gesture = {
          kind: "move",
          pointerId: event.pointerId,
          startWorld: worldPt,
          dx: 0,
          dy: 0,
          moved: false,
        };
      } else {
        if (!event.shiftKey) {
          this.selectedIds.clear();
          this.syncLabelSelection();
        }
        this.gesture = {
          kind: "marquee",
          pointerId: event.pointerId,
          startWorld: worldPt,
          currentWorld: worldPt,
          additive: event.shiftKey,
        };
      }
      this.safeSetCapture(event);
      event.preventDefault();
      this.schedulePaint();
      return;
    }

    if (this.tool === "shape") {
      this.gesture = {
        kind: "shape",
        pointerId: event.pointerId,
        startWorld: worldPt,
        currentWorld: worldPt,
      };
      this.safeSetCapture(event);
      event.preventDefault();
      this.schedulePaint();
      return;
    }

    this.gesture = {
      kind: "draw",
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      points: [worldPt],
    };
    this.safeSetCapture(event);
    event.preventDefault();
    this.schedulePaint();
  }

  private pointerMove(event: PointerEvent): void {
    const screen = this.screenPointFromEvent(event);
    if (event.pointerType === "touch" && this.activeTouchPoints.has(event.pointerId)) {
      this.activeTouchPoints.set(event.pointerId, screen);
      if (this.gesture?.kind === "pinch" && this.activeTouchPoints.size >= 2) {
        const pts = [...this.activeTouchPoints.values()];
        const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const dx = mid.x - this.gesture.prevMid.x;
        const dy = mid.y - this.gesture.prevMid.y;
        const nextCam = zoomCameraAt(
          panCameraByScreenDelta(this.camera, dx, dy),
          mid,
          this.gesture.startZoom * (dist / this.gesture.startDistance),
        );
        this.gesture.prevMid = mid;
        this.setCamera(nextCam);
        event.preventDefault();
        return;
      }
    }

    if (!this.gesture) {
      if (this.tool === "eraser") {
        this.eraserCursor = screen;
        this.schedulePaint();
      }
      return;
    }

    const g = this.gesture;
    if (g.kind === "resize" && g.pointerId === event.pointerId) {
      const nextH = Math.max(MIN_VIEWPORT_HEIGHT, Math.min(MAX_VIEWPORT_HEIGHT, g.startHeight + (event.clientY - g.startY)));
      this.viewportEl.style.height = `${Math.round(nextH)}px`;
      this.measureViewport();
      return;
    }
    if (g.kind === "pan" && g.pointerId === event.pointerId) {
      const dx = screen.x - g.lastScreen.x;
      const dy = screen.y - g.lastScreen.y;
      g.lastScreen = screen;
      this.setCamera(panCameraByScreenDelta(this.camera, dx, dy));
      return;
    }
    if (!("pointerId" in g) || g.pointerId !== event.pointerId) return;

    const samples = event.getCoalescedEvents?.();
    const list = samples?.length ? samples : [event];

    if (g.kind === "draw") {
      const edgeDelta = edgePanDeltaForPoint(screen, this.cssWidth, this.cssHeight);
      if (edgeDelta.dx !== 0 || edgeDelta.dy !== 0) {
        this.camera = panCameraByScreenDelta(this.camera, edgeDelta.dx, edgeDelta.dy);
        this.positionLabels();
      }
      for (const sample of list) {
        const pt = this.worldPointFromEvent(sample);
        const last = g.points[g.points.length - 1];
        if (!last || pt.x !== last.x || pt.y !== last.y || pt.pressure !== last.pressure) {
          g.points.push(pt);
        }
      }
      this.schedulePaint();
      return;
    }

    const latestScreen = this.screenPointFromEvent(list[list.length - 1]);
    const latestWorld = this.worldPointFromEvent(list[list.length - 1]);
    if (g.kind === "erase") {
      this.eraserCursor = latestScreen;
      const worldRadius = ERASER_RADIUS_CSS / this.camera.zoom;
      for (const sample of list) {
        const wp = this.worldPointFromEvent(sample);
        const res = eraseCanvasObjects(
          g.working,
          g.lastWorld,
          wp,
          worldRadius,
          this.eraseMode,
          () => crypto.randomUUID(),
        );
        g.lastWorld = wp;
        if (res.changed) {
          g.working = res.objects;
          g.changed = true;
        }
      }
      this.schedulePaint();
      return;
    }
    if (g.kind === "shape") {
      g.currentWorld = latestWorld;
      this.schedulePaint();
      return;
    }
    if (g.kind === "marquee") {
      g.currentWorld = latestWorld;
      this.schedulePaint();
      return;
    }
    if (g.kind === "move") {
      g.dx = round2(latestWorld.x - g.startWorld.x);
      g.dy = round2(latestWorld.y - g.startWorld.y);
      if (Math.hypot(g.dx, g.dy) * this.camera.zoom >= 3) g.moved = true;
      this.positionLabels();
      this.schedulePaint();
    }
  }

  private pointerUp(event: PointerEvent): void {
    if (event.pointerType === "touch") {
      this.activeTouchPoints.delete(event.pointerId);
      if (this.activeTouchPoints.size === 0) this.suppressTouchDrawUntilLift = false;
      if (this.gesture?.kind === "pinch" && this.activeTouchPoints.size < 2) {
        this.gesture = null;
        delete this.dom.dataset.panning;
        this.schedulePaint();
        return;
      }
    }

    const g = this.gesture;
    if (!g || !("pointerId" in g) || g.pointerId !== event.pointerId) return;
    this.gesture = null;
    delete this.dom.dataset.panning;
    this.safeReleaseCapture(event.pointerId);
    event.preventDefault();

    if (g.kind === "resize" || g.kind === "pan") {
      this.updateToolbarState();
      return;
    }

    const endWorld = this.worldPointFromEvent(event);
    if (g.kind === "draw") {
      const last = g.points[g.points.length - 1];
      if (!last || endWorld.x !== last.x || endWorld.y !== last.y) {
        g.points.push({ ...endWorld, pressure: last?.pressure ?? endWorld.pressure });
      }
      const stroke: MwCanvasStroke = {
        id: crypto.randomUUID(),
        type: "stroke",
        points: g.points,
        ...(this.penColor ? { color: this.penColor } : {}),
        width: this.penWidth,
      };
      this.commit([...this.scene.objects, stroke]);
      return;
    }

    if (g.kind === "erase") {
      const worldRadius = ERASER_RADIUS_CSS / this.camera.zoom;
      const res = eraseCanvasObjects(
        g.working,
        g.lastWorld,
        endWorld,
        worldRadius,
        this.eraseMode,
        () => crypto.randomUUID(),
      );
      if (g.changed || res.changed) {
        this.commit(res.objects);
      } else {
        this.schedulePaint();
      }
      return;
    }

    if (g.kind === "shape") {
      const distScreen = Math.hypot(endWorld.x - g.startWorld.x, endWorld.y - g.startWorld.y) * this.camera.zoom;
      if (distScreen >= 4) {
        const shape: MwCanvasShape = {
          id: crypto.randomUUID(),
          type: "shape",
          kind: this.shapeKind,
          x1: round2(g.startWorld.x),
          y1: round2(g.startWorld.y),
          x2: round2(endWorld.x),
          y2: round2(endWorld.y),
          ...(this.penColor ? { color: this.penColor } : {}),
          width: this.penWidth,
        };
        this.commit([...this.scene.objects, shape]);
      } else {
        this.schedulePaint();
      }
      return;
    }

    if (g.kind === "marquee") {
      const rect: InkRect = {
        left: Math.min(g.startWorld.x, endWorld.x),
        top: Math.min(g.startWorld.y, endWorld.y),
        right: Math.max(g.startWorld.x, endWorld.x),
        bottom: Math.max(g.startWorld.y, endWorld.y),
      };
      const picked = this.scene.objects
        .filter((obj) => canvasObjectInsideRect(obj, rect, 2 / this.camera.zoom))
        .map((obj) => obj.id);
      this.selectedIds = new Set(g.additive ? [...this.selectedIds, ...picked] : picked);
      this.syncLabelSelection();
      this.schedulePaint();
      return;
    }

    if (g.kind === "move") {
      if (g.moved && (g.dx !== 0 || g.dy !== 0)) {
        const movedObjects = this.scene.objects.map((obj) =>
          this.selectedIds.has(obj.id) ? translateCanvasObject(obj, g.dx, g.dy) : obj,
        );
        this.commit(movedObjects);
      } else {
        this.schedulePaint();
      }
    }
  }

  private onPointerCancel(pointerId: number): void {
    this.activeTouchPoints.delete(pointerId);
    if (this.activeTouchPoints.size === 0) this.suppressTouchDrawUntilLift = false;
    this.cancelGesture(pointerId);
  }

  private onLostPointerCapture(pointerId: number): void {
    this.cancelGesture(pointerId);
  }

  private cancelGesture(pointerId?: number): void {
    const g = this.gesture;
    if (!g) return;
    if (pointerId !== undefined && "pointerId" in g && g.pointerId !== pointerId) return;
    this.gesture = null;
    delete this.dom.dataset.panning;
    this.positionLabels();
    this.schedulePaint();
  }

  private readonly onResizerPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.gesture) return;
    this.gesture = {
      kind: "resize",
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: this.cssHeight,
    };
    try { this.resizerEl.setPointerCapture(event.pointerId); } catch {}
    const onMove = (e: PointerEvent) => this.pointerMove(e);
    const onUp = (e: PointerEvent) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      this.pointerUp(e);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    event.preventDefault();
  };

  private readonly onDomKeyDown = (event: KeyboardEvent): void => {
    if (this.editing || this.composing) return;
    const mod = event.ctrlKey || event.metaKey;
    if (mod && (event.key.toLowerCase() === "z" || event.key.toLowerCase() === "y")) {
      event.preventDefault();
      event.stopPropagation();
      const doRedo = event.key.toLowerCase() === "y" || event.shiftKey;
      if (doRedo) redo(this.view.state, this.view.dispatch);
      else undo(this.view.state, this.view.dispatch);
      return;
    }
    if ((event.key === "Delete" || event.key === "Backspace") && this.selectedIds.size > 0) {
      event.preventDefault();
      event.stopPropagation();
      this.deleteSelected();
      return;
    }
    if (event.key === "Escape") {
      if (this.gesture) {
        this.cancelGesture();
        event.preventDefault();
        event.stopPropagation();
      } else if (this.selectedIds.size > 0) {
        this.selectedIds.clear();
        this.syncLabelSelection();
        this.schedulePaint();
        event.preventDefault();
        event.stopPropagation();
      }
    }
  };

  private hitTestObject(worldPt: CanvasPoint2D): string | null {
    const tol = 6 / this.camera.zoom;
    const grid = this.ensureSpatialGrid();
    const candidates = grid.queryIndices(
      { left: worldPt.x, top: worldPt.y, right: worldPt.x, bottom: worldPt.y },
      tol + 16,
    );
    for (let i = candidates.length - 1; i >= 0; i--) {
      const obj = this.scene.objects[candidates[i]];
      if (obj && canvasObjectHitsPoint(obj, worldPt.x, worldPt.y, tol)) {
        return obj.id;
      }
    }
    return null;
  }

  private removeLastStroke(): void {
    const objects = this.scene.objects;
    let index = objects.length - 1;
    while (index >= 0 && objects[index].type !== "stroke") index--;
    if (index >= 0) this.commit([...objects.slice(0, index), ...objects.slice(index + 1)]);
  }

  private deleteSelected(): void {
    if (!this.selectedIds.size) return;
    const next = this.scene.objects.filter((obj) => !this.selectedIds.has(obj.id));
    this.selectedIds.clear();
    if (next.length !== this.scene.objects.length) this.commit(next);
  }

  private openText(object: MwCanvasText): void {
    if (this.editing) {
      this.textEditor.focus();
      return;
    }
    this.editing = object;
    this.textEditor.value = object.text;
    const exists = this.scene.objects.some((item) => item.id === object.id);
    this.deleteTextButton.hidden = !exists;
    this.textForm.hidden = false;
    this.textEditor.focus();
  }

  private saveText(restoreFocus = true): void {
    if (!this.editing || this.composing) return;
    const object: MwCanvasText = { ...this.editing, text: this.textEditor.value };
    const objects = this.scene.objects;
    const existing = objects.find((item) => item.id === object.id);
    if (existing && object.text !== this.editing.text) {
      if (!object.text.trim()) {
        this.commit(objects.filter((item) => item.id !== object.id));
      } else {
        this.commit(objects.map((item) => (item.id === object.id ? object : item)));
      }
    } else if (!existing && object.text.trim()) {
      this.commit([...objects, object]);
    }
    this.closeText(restoreFocus);
  }

  private deleteEditingText(): void {
    if (!this.editing) return;
    const id = this.editing.id;
    this.closeText(true);
    const next = this.scene.objects.filter((item) => item.id !== id);
    if (next.length !== this.scene.objects.length) this.commit(next);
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
    const nextScene: MwCanvas = {
      ...this.scene,
      objects,
      ...(hasCustomCamera(this.camera, this.scene.camera)
        ? { camera: { x: round2(this.camera.x), y: round2(this.camera.y), zoom: round3(this.camera.zoom) } }
        : {}),
    };
    this.view.dispatch(closeHistory(this.view.state.tr.setNodeMarkup(pos, undefined, { scene: nextScene })));
  }

  private syncLabels(): void {
    this.labelElements.clear();
    this.labels.replaceChildren();
    for (const object of this.scene.objects) {
      if (object.type !== "text") continue;
      const label = actionButton("edit-text", object.text || "编辑文字");
      label.className = "mw-canvas-text";
      label.dataset.objectId = object.id;
      if (object.color) label.style.color = object.color;
      this.attachLabelHandlers(label, object);
      this.labelElements.set(object.id, label);
      this.labels.append(label);
    }
    this.syncLabelSelection();
    this.positionLabels();
  }

  private attachLabelHandlers(label: HTMLButtonElement, object: MwCanvasText): void {
    label.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || this.tool === "hand" || this.spacePan) return;
      event.stopPropagation();
      const startScreen = { x: event.clientX, y: event.clientY };
      this.pendingLabelDrag = { pointerId: event.pointerId, object, startScreen, active: false };
      try { label.setPointerCapture(event.pointerId); } catch {}
    });
    label.addEventListener("pointermove", (event) => {
      const drag = this.pendingLabelDrag;
      if (!drag || drag.pointerId !== event.pointerId || drag.object.id !== object.id) return;
      const dx = event.clientX - drag.startScreen.x;
      const dy = event.clientY - drag.startScreen.y;
      if (!drag.active && Math.hypot(dx, dy) >= 4) {
        drag.active = true;
        if (!this.selectedIds.has(object.id)) {
          this.selectedIds = new Set([object.id]);
          this.syncLabelSelection();
        }
      }
      if (drag.active) {
        const wDx = round2(dx / this.camera.zoom);
        const wDy = round2(dy / this.camera.zoom);
        this.gesture = { kind: "move", pointerId: event.pointerId, startWorld: { x: 0, y: 0 }, dx: wDx, dy: wDy, moved: true };
        this.positionLabels();
        this.schedulePaint();
      }
    });
    const finishLabel = (event: PointerEvent, canceled: boolean) => {
      const drag = this.pendingLabelDrag;
      if (!drag || drag.pointerId !== event.pointerId || drag.object.id !== object.id) return;
      this.pendingLabelDrag = null;
      try {
        if (label.hasPointerCapture(event.pointerId)) label.releasePointerCapture(event.pointerId);
      } catch {}
      if (canceled) {
        this.gesture = null;
        this.positionLabels();
        this.schedulePaint();
        return;
      }
      if (drag.active) {
        this.gesture = null;
        const wDx = round2((event.clientX - drag.startScreen.x) / this.camera.zoom);
        const wDy = round2((event.clientY - drag.startScreen.y) / this.camera.zoom);
        if (wDx !== 0 || wDy !== 0) {
          this.commit(
            this.scene.objects.map((item) =>
              (this.selectedIds.has(item.id) || item.id === object.id)
                ? translateCanvasObject(item, wDx, wDy)
                : item,
            ),
          );
        } else {
          this.positionLabels();
          this.schedulePaint();
        }
        return;
      }
      if (this.tool === "select") {
        if (event.shiftKey) {
          if (this.selectedIds.has(object.id)) this.selectedIds.delete(object.id);
          else this.selectedIds.add(object.id);
          this.syncLabelSelection();
          this.schedulePaint();
          return;
        }
        if (!this.selectedIds.has(object.id)) {
          this.selectedIds = new Set([object.id]);
          this.syncLabelSelection();
          this.schedulePaint();
          return;
        }
      }
      this.openText(object);
    };
    label.addEventListener("pointerup", (event) => finishLabel(event, false));
    label.addEventListener("pointercancel", (event) => finishLabel(event, true));
  }

  private syncLabelSelection(): void {
    for (const [id, el] of this.labelElements) {
      el.classList.toggle("is-selected", this.selectedIds.has(id));
    }
  }

  private positionLabels(): void {
    const movePreview = this.gesture?.kind === "move" && this.gesture.moved ? this.gesture : null;
    for (const object of this.scene.objects) {
      if (object.type !== "text") continue;
      const label = this.labelElements.get(object.id);
      if (!label) continue;
      const ox = movePreview && this.selectedIds.has(object.id) ? movePreview.dx : 0;
      const oy = movePreview && this.selectedIds.has(object.id) ? movePreview.dy : 0;
      const screen = worldToScreen({ x: object.x + ox, y: object.y + oy }, this.camera);
      label.style.left = `${round2(screen.x)}px`;
      label.style.top = `${round2(screen.y)}px`;
      label.style.fontSize = `${round2((object.fontSize ?? 14) * this.camera.zoom)}px`;
    }
  }

  private invalidateSpatialGrid(): void {
    this.spatialGrid = null;
    this.spatialSource = null;
  }

  private ensureSpatialGrid(): CanvasSpatialGrid {
    if (!this.spatialGrid || this.spatialSource !== this.scene.objects) {
      this.spatialSource = this.scene.objects;
      this.spatialGrid = new CanvasSpatialGrid(this.scene.objects);
    }
    return this.spatialGrid;
  }

  private schedulePaint(): void {
    if (this.paintRaf !== null) return;
    this.paintRaf = requestAnimationFrame(() => {
      this.paintRaf = null;
      this.paint();
    });
  }

  private paint(): void {
    const ctx = this.context;
    if (!ctx) return;
    const defaultColor = getComputedStyle(this.dom).color || "#333333";
    const worldRect = viewportWorldRect(this.camera, this.cssWidth, this.cssHeight);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    ctx.scale(this.backingScale, this.backingScale);
    this.paintWorldGrid(ctx, worldRect, defaultColor);

    ctx.translate(-this.camera.x * this.camera.zoom, -this.camera.y * this.camera.zoom);
    ctx.scale(this.camera.zoom, this.camera.zoom);

    const objects = this.activeObjects();
    const visibleIndices = objects === this.scene.objects
      ? this.ensureSpatialGrid().queryIndices(worldRect, 32 / this.camera.zoom)
      : objects.map((_, idx) => idx);

    for (const index of visibleIndices) {
      const obj = objects[index];
      if (!obj) continue;
      if (obj.type === "stroke") {
        const bounds = canvasObjectBounds(obj);
        if (bounds && !inkRectsOverlap(bounds, worldRect, 4 / this.camera.zoom)) continue;
        this.paintStroke(ctx, obj.points, obj.color || defaultColor, obj.width, obj.opacity);
      } else if (obj.type === "shape") {
        const bounds = canvasObjectBounds(obj);
        if (bounds && !inkRectsOverlap(bounds, worldRect, 4 / this.camera.zoom)) continue;
        this.paintShape(ctx, obj, obj.color || defaultColor);
      }
      if (this.selectedIds.has(obj.id) && obj.type !== "text") {
        const b = canvasObjectBounds(obj);
        if (b) this.paintSelectionBox(ctx, b);
      }
    }

    if (this.gesture?.kind === "draw") {
      this.paintStroke(ctx, this.gesture.points, this.penColor || defaultColor, this.penWidth);
    } else if (this.gesture?.kind === "shape") {
      this.paintShape(ctx, {
        id: "preview",
        type: "shape",
        kind: this.shapeKind,
        x1: this.gesture.startWorld.x,
        y1: this.gesture.startWorld.y,
        x2: this.gesture.currentWorld.x,
        y2: this.gesture.currentWorld.y,
        width: this.penWidth,
      }, this.penColor || defaultColor);
    } else if (this.gesture?.kind === "marquee") {
      const x = Math.min(this.gesture.startWorld.x, this.gesture.currentWorld.x);
      const y = Math.min(this.gesture.startWorld.y, this.gesture.currentWorld.y);
      const w = Math.abs(this.gesture.currentWorld.x - this.gesture.startWorld.x);
      const h = Math.abs(this.gesture.currentWorld.y - this.gesture.startWorld.y);
      ctx.save();
      ctx.strokeStyle = "#2599ed";
      ctx.fillStyle = "rgba(37, 153, 237, 0.12)";
      ctx.lineWidth = 1.5 / this.camera.zoom;
      ctx.setLineDash([5 / this.camera.zoom, 4 / this.camera.zoom]);
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }
    ctx.restore();

    if (this.tool === "eraser" && this.eraserCursor) {
      ctx.save();
      ctx.scale(this.backingScale, this.backingScale);
      ctx.beginPath();
      ctx.arc(this.eraserCursor.x, this.eraserCursor.y, ERASER_RADIUS_CSS, 0, Math.PI * 2);
      ctx.strokeStyle = this.eraseMode === "partial" ? "#e84d59" : "#d97706";
      ctx.fillStyle = this.eraseMode === "partial" ? "rgba(232, 77, 89, 0.12)" : "rgba(217, 119, 6, 0.12)";
      ctx.lineWidth = 1.5;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private paintWorldGrid(ctx: CanvasRenderingContext2D, worldRect: InkRect, baseColor: string): void {
    const step = computeGridStepWorld(this.camera.zoom, 24);
    const startX = Math.floor(worldRect.left / step) * step;
    const startY = Math.floor(worldRect.top / step) * step;

    ctx.save();
    ctx.fillStyle = baseColor;
    ctx.globalAlpha = 0.22;
    for (let wy = startY; wy <= worldRect.bottom; wy += step) {
      const sy = (wy - this.camera.y) * this.camera.zoom;
      for (let wx = startX; wx <= worldRect.right; wx += step) {
        const sx = (wx - this.camera.x) * this.camera.zoom;
        ctx.fillRect(sx - 0.75, sy - 0.75, 1.5, 1.5);
      }
    }
    const origin = worldToScreen({ x: 0, y: 0 }, this.camera);
    if (origin.x >= -20 && origin.x <= this.cssWidth + 20 && origin.y >= -20 && origin.y <= this.cssHeight + 20) {
      ctx.globalAlpha = 0.28;
      ctx.strokeStyle = baseColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(origin.x - 8, origin.y);
      ctx.lineTo(origin.x + 8, origin.y);
      ctx.moveTo(origin.x, origin.y - 8);
      ctx.lineTo(origin.x, origin.y + 8);
      ctx.stroke();
    }
    ctx.restore();
  }

  private paintStroke(
    ctx: CanvasRenderingContext2D,
    points: readonly MwCanvasPoint[],
    color: string,
    width?: number,
    opacity = 1,
  ): void {
    if (!points.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = opacity;
    const [first] = points;
    const dotRadius = width !== undefined
      ? Math.max(0.6, (width * (0.4 + first.pressure * 0.7)) / 2)
      : 0.6 + first.pressure * 1.8;
    ctx.beginPath();
    ctx.arc(first.x, first.y, dotRadius, 0, Math.PI * 2);
    ctx.fill();
    for (let index = 1; index < points.length; index++) {
      const from = points[index - 1];
      const to = points[index];
      ctx.lineWidth = width !== undefined
        ? Math.max(0.8, width * (0.4 + ((from.pressure + to.pressure) / 2) * 0.7))
        : 1.2 + (from.pressure + to.pressure) * 1.8;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private paintShape(ctx: CanvasRenderingContext2D, shape: MwCanvasShape, color: string): void {
    const pts = canvasShapePoints(shape);
    if (!pts.length) return;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = shape.width ?? 2.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalAlpha = shape.opacity ?? 1;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
    ctx.restore();
  }

  private paintSelectionBox(ctx: CanvasRenderingContext2D, bounds: InkRect): void {
    ctx.save();
    ctx.strokeStyle = "#2599ed";
    ctx.lineWidth = 1.5 / this.camera.zoom;
    ctx.setLineDash([4 / this.camera.zoom, 3 / this.camera.zoom]);
    ctx.strokeRect(
      bounds.left - 3 / this.camera.zoom,
      bounds.top - 3 / this.camera.zoom,
      bounds.right - bounds.left + 6 / this.camera.zoom,
      bounds.bottom - bounds.top + 6 / this.camera.zoom,
    );
    ctx.restore();
  }

  private safeSetCapture(event: PointerEvent): void {
    if (!event.isTrusted) return;
    try { this.canvas.setPointerCapture(event.pointerId); } catch {}
  }

  private safeReleaseCapture(pointerId: number): void {
    try {
      if (this.canvas.hasPointerCapture(pointerId)) this.canvas.releasePointerCapture(pointerId);
    } catch {}
  }
}
