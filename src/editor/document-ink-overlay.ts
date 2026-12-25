import { closeHistory } from "prosemirror-history";
import type { Node as PMNode } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import {
  applyInkTransform,
  buildPastedInkStrokes,
  getDocumentInk,
  inkBlockSignature,
  inkPathsBounds,
  type InkClipboardEntry,
  type MwInkSegment,
  type MwInkStroke,
  type MwInkStyle,
  type MwInkTransform,
} from "../drawing/document-ink";
import {
  inkPathHitsPoint,
  inkPathInsidePolygon,
  inkPathInsideRect,
  inkPathSweptBySegment,
  inkRectsOverlap,
  inkShapePoints,
  projectInkStroke,
  type InkRect,
} from "../drawing/document-ink-geometry";
import type { MwCanvasPoint } from "../drawing/mw-canvas";
import { toast } from "../ui/components";
import { DocumentInkTools } from "./document-ink-tools";
import "./document-ink-overlay.css";

/** 跨分栏共享的应用内矢量墨迹剪贴板 */
const sharedInkClipboard: {
  entries: InkClipboardEntry[];
  sourceDocId: string | null;
  lastPasteDocId: string | null;
  pasteCount: number;
} = {
  entries: [],
  sourceDocId: null,
  lastPasteDocId: null,
  pasteCount: 0,
};

export interface DocumentInkPaneHooks {
  /** 当前覆盖层所属分栏是否拥有焦点（防止未聚焦栏劫持快捷键） */
  isFocusedPane?: () => boolean;
  /** 指针落在本覆盖层时通知宿主把焦点切换到该栏 */
  onActivatePane?: () => void;
}

type HandMode = "move" | "scale" | "rotate" | "stretch-x" | "stretch-y";

interface HandGesture {
  mode: HandMode;
  pointerId: number;
  start: MwCanvasPoint;
  /** 按下时冻结的组包围盒（视口 CSS px） */
  box: InkRect;
  /** 缩放/旋转的支点：角柄=对角，边柄=对边中点，旋转=框中心 */
  anchor: { x: number; y: number };
  /** 按下时指针到手柄的距离（缩放/旋转的基准向量） */
  baseVector: { x: number; y: number };
  /** 按下时每笔已应用的变换 */
  base: Map<string, MwInkTransform>;
  /** 按下时每笔的原始可见包围盒中心（组级变换的基准） */
  baseCenters: Map<string, { x: number; y: number }>;
  moved: boolean;
}

type Gesture = {
  pointerId: number;
  pointerType: string;
  settings: ReturnType<DocumentInkTools["settings"]>;
  start: MwCanvasPoint;
  end: MwCanvasPoint;
  segments: MwInkSegment[];
  erased: Set<string>;
  /** 套索框选时记录的多边形路径（视口坐标） */
  lasso?: MwCanvasPoint[];
};

interface CachedStrokeGeometry {
  layoutEpoch: number;
  docContent: PMNode["content"] | null;
  paths: MwCanvasPoint[][];
  bounds: InkRect | null;
  outline: Path2D;
  outlineWidth: number;
  outlineCap: "round" | "square";
}

interface ContentBlockRect {
  left: number;
  top: number;
  bottom: number;
}

function bounds(a: MwCanvasPoint, b: MwCanvasPoint): InkRect {
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
}

export class DocumentInkOverlay {
  private readonly canvas = document.createElement("canvas");
  /** 旋转角度的 DOM 浮层读数（比画在 canvas 上更稳，也不受缩放影响） */
  private readonly angleReadout = document.createElement("div");
  private readonly context = this.canvas.getContext("2d");
  private readonly signatures = new WeakMap<PMNode, string>();
  private readonly view: EditorView;
  private readonly scroller: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly tools: DocumentInkTools;
  private readonly markMw: () => void;
  private readonly applyHistory: (redo: boolean) => void;
  private readonly isTouchDrawEnabled: () => boolean;
  private readonly isFocusedPane: () => boolean;
  private readonly onActivatePane?: () => void;
  private paneFocused = true;
  /** 当前被笔（或已启用的手指）拥有的指针；其余指针只能导航 */
  private ownedPointerId: number | null = null;
  /** 正在多点触摸（第二指加入）时抑制落墨 */
  private suppressTouchUntilRelease = false;
  /** 当前按下的所有指针（用于判断多指/多设备竞争） */
  private readonly activePointers = new Set<number>();
  private documentId: string | null = null;
  private blocks: { node: PMNode; position: number }[] = [];
  private blockSignatures: string[] = [];
  private blocksBySignature = new Map<string, number[]>();
  private documentContent: PMNode["content"] | null = null;
  private layoutDirty = true;
  private layoutEpoch = 0;
  private cachedScrollHeight = -1;
  private cachedScrollWidth = -1;
  private contentBlockRects: (ContentBlockRect | null)[] = [];
  private strokeCache = new WeakMap<MwInkStroke, CachedStrokeGeometry>();
  private pending: Gesture | null = null;
  /** 手形工具的当前拖动状态 */
  private hand: HandGesture | null = null;
  /** 手形拖动过程中的笔迹预览（不写文档，避免频繁历史） */
  private handPreview: MwInkStroke[] | null = null;
  /** 最近一次有效指针位置（视口坐标），供跨文档粘贴选落点 */
  private lastPointer: MwCanvasPoint | null = null;
  /** 手形工具在无选中时让出指针事件，交给正文做拖动/选择文字 */
  private passThrough = false;
  /** 手形导航：记录按下时滚动位置与指针原点 */
  private navigating: { pointerId: number; startX: number; startY: number; scrollLeft: number; scrollTop: number; active: boolean } | null = null;

  private eraserCursor: MwCanvasPoint | null = null;
  private selected = new Set<string>();
  private frame = 0;
  private available = true;
  private drawing = false;
  /** 笔迹是否可见（显示/隐藏切换，不影响数据，也不影响在绘图模式下继续画） */
  private inkVisible = true;
  private visibilityListeners = new Set<(visible: boolean) => void>();
  private density = 1;
  private densityQuery: MediaQueryList | null = null;
  private densityTimer: number | undefined;

  constructor(
    view: EditorView,
    scroller: HTMLElement,
    button: HTMLButtonElement,
    toolbar: HTMLElement,
    markMw: () => void,
    /** 撤销/重做（交给编辑器历史栈，Ctrl+Z 在绘图模式下也能用） */
    applyHistory: (redo: boolean) => void,
    /** 手指是否可落墨（默认 false：手指用于滚动） */
    isTouchDrawEnabled: () => boolean = () => false,
    paneHooks?: DocumentInkPaneHooks,
  ) {
    this.isTouchDrawEnabled = isTouchDrawEnabled;
    this.isFocusedPane = paneHooks?.isFocusedPane ?? (() => true);
    this.onActivatePane = paneHooks?.onActivatePane;
    this.paneFocused = this.isFocusedPane();
    this.view = view;
    this.applyHistory = applyHistory;
    this.scroller = scroller;
    this.button = button;
    this.markMw = markMw;
    this.tools = new DocumentInkTools(toolbar, {
      onToolChange: () => {
        this.resetPassThrough();
        if (this.drawing) this.canvas.dataset.tool = this.tools.settings().tool;
        // 笔侧键切换工具发生在笔画开始前/进行中；此时不能取消正在进行的笔画，
        // 也不能抢焦点，否则侧键橡皮会出现"点下去没反应"。
        if (!this.pending) {
          this.clearPending();
          this.eraserCursor = null;
          this.canvas.style.cursor = "";
          // 切到「手形」「矩形框选」或「套索」时保留选中：三者之间切换不丢失已选笔迹。
          const tool = this.tools.settings().tool;
          if (tool !== "hand" && !this.isSelectionTool(tool)) this.updateSelection(new Set());
        }
        this.requestPaint();
      },
      onStyleChange: this.requestPaint,
      onDeleteSelected: () => this.removeSelected(),
      onTransformSelected: (patch) => this.transformSelected(patch),
      getSelectionCount: () => this.selected.size,
      onHistory: (redo) => {
        this.applyHistory(redo);
        this.requestPaint();
      },
      onExit: () => {
        this.setDrawing(false);
        this.focusEditorInPlace();
      },
    });
    this.angleReadout.className = "mw-ink-angle-readout";
    this.angleReadout.hidden = true;
    this.angleReadout.setAttribute("aria-live", "polite");
    this.angleReadout.innerHTML = '<span class="mw-ink-angle-current">0°</span><span class="mw-ink-angle-complement">90°</span>';
    this.canvas.className = "mw-document-ink-overlay";
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.width = 0;
    this.canvas.height = 0;
    scroller.after(this.canvas);
    scroller.after(this.angleReadout);

    this.canvas.addEventListener("pointerdown", this.pointerDown);
    this.canvas.addEventListener("pointermove", this.pointerMove);
    this.canvas.addEventListener("pointerup", this.pointerUp);
    this.canvas.addEventListener("pointerleave", this.canvasPointerLeave);
    this.canvas.addEventListener("pointercancel", this.pointerCancel);
    this.canvas.addEventListener("lostpointercapture", this.lostPointerCapture);
    this.canvas.addEventListener("wheel", this.wheel, { passive: false });
    scroller.addEventListener("pointermove", this.scrollerPointerMove);
    scroller.addEventListener("pointerleave", this.scrollerPointerLeave);
    scroller.addEventListener("scroll", this.requestPaint, { passive: true });
    window.addEventListener("keydown", this.keyDown, true);
    window.addEventListener("blur", this.windowBlur);
    const onLayoutChange = (): void => {
      this.invalidateLayout();
      this.requestPaint();
    };
    const resize = new ResizeObserver(onLayoutChange);
    resize.observe(scroller);
    resize.observe(view.dom);
    const appearance = new MutationObserver(onLayoutChange);
    appearance.observe(document.body, { attributeFilter: ["class", "style", "data-theme"] });
    appearance.observe(document.documentElement, { attributeFilter: ["class", "style", "data-theme"] });
    window.addEventListener("resize", onLayoutChange);
    window.visualViewport?.addEventListener("resize", onLayoutChange);
    this.watchDensity();
  }

  get isDrawing(): boolean {
    return this.drawing;
  }

  setPaneFocused(focused: boolean): void {
    this.paneFocused = focused;
    this.tools.setVisible(this.drawing && focused);
    this.syncGlobalUi();
  }

  private syncGlobalUi(): void {
    if (!this.paneFocused) return;
    this.button.disabled = !this.available;
    this.button.setAttribute("aria-pressed", String(this.drawing));
    // 绘图时隐藏块拖拽手柄与「+」插入按钮：它们浮在正文左侧，
    // 画笔经过时容易被误触（用户反馈）。
    document.body.classList.toggle("is-drawing-mode", this.drawing);
  }

  toggle(): void {
    if (!this.available) return;
    this.setDrawing(!this.drawing);
    this.focusEditorInPlace();
  }

  /** 当前笔迹是否可见 */
  get isInkVisible(): boolean {
    return this.inkVisible;
  }

  /** 显示 / 隐藏笔迹（只影响渲染，不改动文档数据） */
  setInkVisible(visible: boolean): void {
    if (this.inkVisible === visible) return;
    this.inkVisible = visible;
    this.canvas.classList.toggle("is-ink-hidden", !visible);
    this.requestPaint();
    for (const listener of this.visibilityListeners) listener(visible);
  }

  toggleInkVisible(): boolean {
    this.setInkVisible(!this.inkVisible);
    return this.inkVisible;
  }

  /** 当前文档已提交的笔迹条数（供撤销后给出反馈） */
  get strokeCount(): number {
    return getDocumentInk(this.view.state.doc)?.strokes.length ?? 0;
  }

  /** 当前选中的笔迹条数 */
  get selectionCount(): number {
    return this.selected.size;
  }


  /** 订阅可见性变化，用于同步工具栏按钮状态 */
  onVisibilityChange(listener: (visible: boolean) => void): () => void {
    this.visibilityListeners.add(listener);
    return () => this.visibilityListeners.delete(listener);
  }

  setAvailable(available: boolean): void {
    this.available = available;
    this.canvas.hidden = !available;
    if (!available) {
      this.stopDensityPolling();
      this.setDrawing(false);
    }
    this.syncGlobalUi();
    this.requestPaint();
  }

  refresh(documentId: string): void {
    if (this.documentId !== documentId) {
      this.documentId = documentId;
      this.lastPointer = null;
      this.setDrawing(false);
      this.invalidateLayout();
    }
    const doc = this.view.state.doc;
    if (this.documentContent !== doc.content) {
      this.clearPending();
      this.documentContent = doc.content;
      this.blocks = [];
      this.blockSignatures = [];
      this.blocksBySignature = new Map();
      doc.forEach((node, position, index) => {
        this.blocks.push({ node, position });
        let sig = this.signatures.get(node);
        if (sig === undefined) {
          sig = inkBlockSignature(node);
          this.signatures.set(node, sig);
        }
        this.blockSignatures.push(sig);
        const list = this.blocksBySignature.get(sig);
        if (list) list.push(index);
        else this.blocksBySignature.set(sig, [index]);
      });
      this.invalidateLayout();
    }
    if (this.selected.size) {
      const selected = new Set(getDocumentInk(doc)?.strokes.filter((stroke) => this.selected.has(stroke.id)).map((stroke) => stroke.id));
      if (selected.size !== this.selected.size) this.updateSelection(selected);
    }
    this.requestPaint();
  }

  private invalidateLayout(): void {
    this.layoutDirty = true;
  }

  private readonly watchDensity = (): void => {
    this.density = window.devicePixelRatio || 1;
    this.densityQuery?.removeEventListener("change", this.watchDensity);
    this.densityQuery = window.matchMedia?.("(resolution: " + this.density + "dppx)") ?? null;
    this.densityQuery?.addEventListener("change", this.watchDensity);
    this.invalidateLayout();
    this.requestPaint();
  };

  private readonly checkDensity = (): void => {
    if ((window.devicePixelRatio || 1) !== this.density) this.watchDensity();
  };

  private stopDensityPolling(): void {
    window.clearInterval(this.densityTimer);
    this.densityTimer = undefined;
  }

  /**
   * 手形工具「穿透」：临时让 canvas 不接收指针，指针事件落到下面的正文层，
   * 从而支持拖动页面与选择文字。移出绘图或换工具时必须复位。
   */
  private setPassThrough(on: boolean): void {
    if (this.passThrough === on) return;
    this.passThrough = on;
    this.canvas.classList.toggle("is-passthrough", on);
  }

  private setDrawing(drawing: boolean): void {
    this.drawing = drawing;
    if (!drawing) {
      this.clearPending();
      this.eraserCursor = null;
      this.updateSelection(new Set());
    }
    this.canvas.classList.toggle("is-drawing", drawing);
    if (!drawing) {
      this.ownedPointerId = null;
      this.activePointers.clear();
      this.suppressTouchUntilRelease = false;
    }
    this.canvas.dataset.tool = drawing ? this.tools.settings().tool : "";
    if (!drawing) this.resetPassThrough();
    this.tools.setVisible(drawing && this.paneFocused);
    this.syncGlobalUi();
    this.requestPaint();
  }

  /** 换工具后取消穿透，恢复绘图交互 */
  private resetPassThrough(): void {
    this.setPassThrough(false);
  }

  /**
   * 手形导航：捕获指针，按起始滚动位置减去指针位移滚动当前 scroller。
   * 钳制在可滚动范围内；不改文档、不进历史。
   */
  private beginNavigate(event: PointerEvent): void {
    this.navigating = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: this.scroller.scrollLeft,
      scrollTop: this.scroller.scrollTop,
      active: false,
    };
    event.preventDefault();
    if (event.isTrusted) this.canvas.setPointerCapture(event.pointerId);
    this.canvas.classList.add("is-panning");
  }

  private updateNavigate(event: PointerEvent): void {
    const nav = this.navigating;
    if (!nav) return;
    const dx = event.clientX - nav.startX;
    const dy = event.clientY - nav.startY;
    if (!nav.active) {
      if (Math.hypot(dx, dy) < 3) return;
      nav.active = true;
    }
    event.preventDefault();
    const maxLeft = Math.max(0, this.scroller.scrollWidth - this.scroller.clientWidth);
    const maxTop = Math.max(0, this.scroller.scrollHeight - this.scroller.clientHeight);
    this.scroller.scrollLeft = Math.min(maxLeft, Math.max(0, nav.scrollLeft - dx));
    this.scroller.scrollTop = Math.min(maxTop, Math.max(0, nav.scrollTop - dy));
  }

  private endNavigate(): void {
    this.navigating = null;
    this.canvas.classList.remove("is-panning");
  }

  private focusEditorInPlace(): void {
    const { scrollTop, scrollLeft } = this.scroller;
    this.view.focus();
    if (this.scroller.scrollTop !== scrollTop) this.scroller.scrollTop = scrollTop;
    if (this.scroller.scrollLeft !== scrollLeft) this.scroller.scrollLeft = scrollLeft;
  }

  private readonly keyDown = (event: KeyboardEvent): void => {
    if (event.isComposing || !this.isFocusedPane()) return;
    // 撤销 / 重做：绘图模式下焦点常在工具栏按钮或画布上，
    // ProseMirror 的 keymap 收不到按键，这里统一兜底（用户反馈 Ctrl+Z 失效）。
    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      const inField = event.target instanceof HTMLElement &&
        event.target.closest("input, select, textarea, [contenteditable='true']:not(.ProseMirror)");
      if (!inField && (key === "z" || key === "y")) {
        event.preventDefault();
        event.stopPropagation();
        this.applyHistory(key === "y" || event.shiftKey);
        return;
      }
    }
    // 复制 / 粘贴笔迹即使在绘图模式外也应可用（选中状态会保留）
    if (!this.drawing) {
      const inField = event.target instanceof HTMLElement && event.target.closest("input, select, textarea, [contenteditable='true']");
      if (!inField && (event.ctrlKey || event.metaKey) && !event.altKey && this.selected.size) {
        const key = event.key.toLowerCase();
        if (key === "c") { this.copySelected(); event.preventDefault(); event.stopPropagation(); return; }
        if (key === "x") { this.copySelected(); this.removeSelected(); event.preventDefault(); event.stopPropagation(); return; }
      }
      if (!inField && (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "v" && sharedInkClipboard.entries.length) {
        this.pasteClipboard(); event.preventDefault(); event.stopPropagation(); return;
      }
      return;
    }
    // Ctrl+Space 临时切到橡皮（可在画笔右键菜单里改绑定）
    if ((event.ctrlKey || event.metaKey) && event.code === "Space" && !event.altKey && !event.shiftKey) {
      if (this.tools.toggleEraser()) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    const inField = event.target instanceof HTMLElement && event.target.closest("input, select, textarea");
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !inField) {
      const key = event.key.toLowerCase();
      if (key === "c" && this.selected.size) {
        this.copySelected();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (key === "x" && this.selected.size) {
        this.copySelected();
        this.removeSelected();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      if (key === "v" && sharedInkClipboard.entries.length) {
        this.pasteClipboard();
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    if (event.key === "Escape") {
      if (!this.tools.closePanel()) {
        this.setDrawing(false);
        this.focusEditorInPlace();
      }
    } else if (event.key === "Delete" && this.selected.size && !inField) {
      this.removeSelected();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  /* ---------- 手形工具：选中范围与变换 ---------- */

  /** 选中笔迹的视口包围盒（含各自变换） */
  private selectionBounds(): InkRect | null {
    if (!this.selected.size) return null;
    this.ensureLayoutCache();
    const origin = this.canvasOrigin();
    const dx = origin.left - this.scroller.scrollLeft;
    const dy = origin.top - this.scroller.scrollTop;
    // 拖动中优先用预览数据：选框必须和笔迹同步，否则要等松手才跳过去
    const strokes = this.handPreview ?? getDocumentInk(this.view.state.doc)?.strokes ?? [];
    let box: InkRect | null = null;
    for (const stroke of strokes) {
      if (!this.selected.has(stroke.id)) continue;
      const b = this.getCachedStroke(stroke, stroke.style).bounds;
      if (!b) continue;
      const vb = { left: b.left + dx, top: b.top + dy, right: b.right + dx, bottom: b.bottom + dy };
      box = box
        ? { left: Math.min(box.left, vb.left), top: Math.min(box.top, vb.top), right: Math.max(box.right, vb.right), bottom: Math.max(box.bottom, vb.bottom) }
        : vb;
    }
    return box;
  }

  /** 画选中框 + 4 个缩放手柄 + 1 个旋转手柄 */
  /**
   * 选中框的几何（视口坐标）。绘制与命中测试共用，避免两处漂移。
   *
   * 布局对照参考图：
   *   - 虚线矩形框住选中笔迹；
   *   - 四角为大圆形缩放手柄（拖角缩放）；
   *   - 顶边中点外侧一个胶囊手柄（拖动整体移动）；
   *   - 底边中点外侧一个圆形按钮（拖动旋转）。
   */
  private selectionFrameGeometry(box: InkRect): {
    left: number; top: number; right: number; bottom: number;
    corners: [number, number][];
    pill: { x: number; y: number };
    rotate: { x: number; y: number };
    /** 四条边中点的「单向拉伸」胶囊手柄（参考图 16/17） */
    edges: { x: number; y: number; axis: "x" | "y"; dir: -1 | 1 }[];
    radius: number;
  } {
    const pad = 10;
    const left = box.left - pad, top = box.top - pad, right = box.right + pad, bottom = box.bottom + pad;
    const cx = (left + right) / 2;
    const cy = (top + bottom) / 2;
    return {
      left, top, right, bottom,
      corners: [[left, top], [right, top], [right, bottom], [left, bottom]],
      pill: { x: cx, y: top - 20 },
      rotate: { x: cx, y: bottom + 30 },
      edges: [
        { x: left, y: cy, axis: "x", dir: -1 },
        { x: right, y: cy, axis: "x", dir: 1 },
        { x: cx, y: top, axis: "y", dir: -1 },
        { x: cx, y: bottom, axis: "y", dir: 1 },
      ],
      radius: 10,
    };
  }

  private paintSelectionFrame(context: CanvasRenderingContext2D, box: InkRect): void {
    const geo = this.selectionFrameGeometry(box);
    const { left, top, right, bottom } = geo;
    context.save();

    // 选中区域淡色填充，强调可操作范围
    context.fillStyle = "rgba(14, 165, 233, 0.08)";
    context.fillRect(left, top, right - left, bottom - top);

    context.strokeStyle = "#0ea5e9";
    context.lineWidth = 1.5;
    context.setLineDash([6, 4]);
    context.strokeRect(left, top, right - left, bottom - top);
    context.setLineDash([]);

    // 四角缩放圆点：白色填充 + 蓝边 + 阴影，确保在任何背景上都看得见
    for (const [x, y] of geo.corners) {
      context.beginPath();
      context.arc(x, y, geo.radius, 0, Math.PI * 2);
      context.fillStyle = "#ffffff";
      context.shadowColor = "rgba(0,0,0,0.28)";
      context.shadowBlur = 4;
      context.fill();
      context.shadowBlur = 0;
      context.stroke();
    }

    // 顶部胶囊手柄（移动）
    const pillW = 46, pillH = 18;
    const { x: px, y: py } = geo.pill;
    context.beginPath();
    this.roundRectPath(context, px - pillW / 2, py - pillH / 2, pillW, pillH, pillH / 2);
    context.fillStyle = "#ffffff";
    context.shadowColor = "rgba(0,0,0,0.28)";
    context.shadowBlur = 4;
    context.fill();
    context.shadowBlur = 0;
    context.stroke();
    // 胶囊内三道短竖线，暗示可拖动
    context.save();
    context.strokeStyle = "#9aa4b2";
    context.lineWidth = 1;
    for (const dx of [-4, 0, 4]) {
      context.beginPath();
      context.moveTo(px + dx, py - 4);
      context.lineTo(px + dx, py + 4);
      context.stroke();
    }
    context.restore();

    // 边中点胶囊：左右为竖条（横向拉伸），底边为横条（纵向拉伸）。
    // 顶边中点已被"移动胶囊"占用，因此不重复绘制。
    for (const edge of geo.edges) {
      if (edge.axis === "y" && edge.dir === -1) continue;
      const vertical = edge.axis === "x";
      const w = vertical ? 14 : 38;
      const h = vertical ? 38 : 14;
      context.beginPath();
      this.roundRectPath(context, edge.x - w / 2, edge.y - h / 2, w, h, vertical ? 7 : 7);
      context.fillStyle = "#ffffff";
      context.shadowColor = "rgba(0,0,0,0.28)";
      context.shadowBlur = 4;
      context.fill();
      context.shadowBlur = 0;
      context.stroke();
      // 手柄内的双向箭头
      context.save();
      context.strokeStyle = "#9aa4b2";
      context.lineWidth = 1;
      const a1 = vertical ? edge.y - 9 : edge.x - 9;
      const a2c = vertical ? edge.y + 9 : edge.x + 9;
      if (vertical) {
        context.beginPath(); context.moveTo(edge.x, a1); context.lineTo(edge.x, a2c); context.stroke();
      } else {
        context.beginPath(); context.moveTo(a1, edge.y); context.lineTo(a2c, edge.y); context.stroke();
      }
      context.restore();
    }

    // 底部旋转按钮：白色圆底 + 旋转箭头
    const { x: rx, y: ry } = geo.rotate;
    context.beginPath();
    context.arc(rx, ry, 13, 0, Math.PI * 2);
    context.fillStyle = "#ffffff";
    context.shadowColor = "rgba(0,0,0,0.28)";
    context.shadowBlur = 4;
    context.fill();
    context.shadowBlur = 0;
    context.stroke();
    // 箭头弧线
    context.beginPath();
    context.strokeStyle = "#0ea5e9";
    context.lineWidth = 2;
    context.arc(rx, ry, 7, Math.PI * 0.15, Math.PI * 1.75);
    context.stroke();
    // 箭头头部
    const headAngle = Math.PI * 1.75;
    const hx = rx + Math.cos(headAngle) * 7;
    const hy = ry + Math.sin(headAngle) * 7;
    context.beginPath();
    context.fillStyle = "#0ea5e9";
    context.moveTo(hx + 3, hy - 1);
    context.lineTo(hx - 2, hy - 3);
    context.lineTo(hx - 1.5, hy + 3);
    context.closePath();
    context.fill();

    context.restore();
  }

  /** 圆角矩形路径（避免依赖 ctx.roundRect 的兼容性） */
  private roundRectPath(context: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    const radius = Math.min(r, w / 2, h / 2);
    context.moveTo(x + radius, y);
    context.lineTo(x + w - radius, y);
    context.arcTo(x + w, y, x + w, y + radius, radius);
    context.lineTo(x + w, y + h - radius);
    context.arcTo(x + w, y + h, x + w - radius, y + h, radius);
    context.lineTo(x + radius, y + h);
    context.arcTo(x, y + h, x, y + h - radius, radius);
    context.lineTo(x, y + radius);
    context.arcTo(x, y, x + radius, y, radius);
    context.closePath();
  }

  /** 命中选中框的哪个手柄（返回 null 表示框内拖动=移动） */
  /**
   * 命中测试：与 selectionFrameGeometry 完全一致的布局。
   * 手柄优先于框内移动，避免点手柄被当成整体拖动。
   */
  private handHitTest(box: InkRect, x: number, y: number): HandMode | "none" {
    const geo = this.selectionFrameGeometry(box);
    // 旋转按钮（底部圆点）
    if (Math.hypot(x - geo.rotate.x, y - geo.rotate.y) <= 16) return "rotate";
    // 边中点胶囊 vs 四角圆点：取距离更近的那个，避免扁框下互相抢占
    let best: { mode: HandMode; dist: number } | null = null;
    for (const [cx, cy] of geo.corners) {
      const d = Math.hypot(x - cx, y - cy);
      if (d <= 16 && (!best || d < best.dist)) best = { mode: "scale", dist: d };
    }
    for (const edge of geo.edges) {
      if (edge.axis === "y" && edge.dir === -1) continue; // 顶边被移动胶囊占用
      const along = edge.axis === "x" ? Math.abs(y - edge.y) : Math.abs(x - edge.x);
      const across = edge.axis === "x" ? Math.abs(x - edge.x) : Math.abs(y - edge.y);
      if (along > 19 || across > 8) continue;
      // 扁框里边中点会贴着角点：若它落在某个角点的判定圆内，则让位给角点。
      const nearCorner = geo.corners.some(([cx, cy]) => Math.hypot(edge.x - cx, edge.y - cy) <= 18);
      if (nearCorner) continue;
      const d = Math.hypot(across, along);
      if (!best || d + 2 < best.dist) best = { mode: edge.axis === "x" ? "stretch-x" : "stretch-y", dist: d };
    }
    if (best) return best.mode;
    // 顶部胶囊（移动）
    if (Math.abs(x - geo.pill.x) <= 27 && Math.abs(y - geo.pill.y) <= 13) return "move";
    // 框内任意位置也可移动（更宽容，符合直接操作预期）
    if (x >= geo.left && x <= geo.right && y >= geo.top && y <= geo.bottom) return "move";
    return "none";
  }

  /** 命中选区手柄或框内时开始变换；返回 false 表示应交给框选流程 */
  private beginSelectionTransform(event: PointerEvent): boolean {
    const box = this.selectionBounds();
    if (!box) return false;
    const sample = this.sample(event);
    const mode = this.handHitTest(box, sample.x, sample.y);
    if (mode === "none") return false;
    const center = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
    // 支点：角柄固定对角；边柄固定对边中点；旋转固定框中心。
    // 用选区框几何（含 pad）计算，与手柄绘制完全一致
    const frame = this.selectionFrameGeometry(box);
    const fcx = (frame.left + frame.right) / 2;
    const fcy = (frame.top + frame.bottom) / 2;
    let anchor = center;
    if (mode === "scale") {
      // 对角固定
      anchor = {
        x: sample.x < fcx ? frame.right : frame.left,
        y: sample.y < fcy ? frame.bottom : frame.top,
      };
    } else if (mode === "stretch-x") {
      // 对边固定
      anchor = { x: sample.x < fcx ? frame.right : frame.left, y: fcy };
    } else if (mode === "stretch-y") {
      anchor = { x: fcx, y: sample.y < fcy ? frame.bottom : frame.top };
    } else if (mode === "rotate") {
      anchor = { x: fcx, y: fcy };
    }
    this.handForSelected({
      mode,
      pointerId: event.pointerId,
      start: sample,
      box,
      anchor,
      baseVector: { x: sample.x - anchor.x, y: sample.y - anchor.y },
      base: this.selectedTransforms(),
      baseCenters: this.selectedCenters(),
      moved: false,
    });
    event.preventDefault();
    if (event.isTrusted) this.canvas.setPointerCapture(event.pointerId);
    return true;
  }

  /** 选中笔迹各自的可见包围盒中心（组级变换的基准，按下时冻结） */
  private selectedCenters(): Map<string, { x: number; y: number }> {
    this.ensureLayoutCache();
    const origin = this.canvasOrigin();
    const dx = origin.left - this.scroller.scrollLeft;
    const dy = origin.top - this.scroller.scrollTop;
    const out = new Map<string, { x: number; y: number }>();
    for (const stroke of getDocumentInk(this.view.state.doc)?.strokes ?? []) {
      if (!this.selected.has(stroke.id)) continue;
      const b = this.getCachedStroke(stroke, stroke.style).bounds;
      if (b) out.set(stroke.id, { x: (b.left + b.right) / 2 + dx, y: (b.top + b.bottom) / 2 + dy });
    }
    return out;
  }

  private selectedTransforms(): Map<string, MwInkTransform> {
    const out = new Map<string, MwInkTransform>();
    for (const stroke of getDocumentInk(this.view.state.doc)?.strokes ?? []) {
      if (!this.selected.has(stroke.id)) continue;
      const t = stroke.transform;
      out.set(stroke.id, {
        dx: t?.dx ?? 0,
        dy: t?.dy ?? 0,
        scale: t?.scale ?? 1,
        rotation: t?.rotation ?? 0,
        scaleX: t?.scaleX ?? t?.scale ?? 1,
        scaleY: t?.scaleY ?? t?.scale ?? 1,
      });
    }
    return out;
  }

  private handForSelected(gesture: HandGesture | null): void {
    this.hand = gesture;
    this.requestPaint();
  }

  private updateHandGesture(event: PointerEvent): void {
    const g = this.hand;
    if (!g) return;
    g.moved = true;
    const sample = this.sample(event);
    const dx = sample.x - g.start.x;
    const dy = sample.y - g.start.y;
    const strokes = getDocumentInk(this.view.state.doc)?.strokes ?? [];

    // 组级仿射参数（相对按下时刻）。以支点 anchor 为不动点。
    let sx = 1;
    let sy = 1;
    let rotationDelta = 0;

    if (g.mode === "scale") {
      // 等比：对角固定。s = dot(P-A, H-A) / |H-A|²（有符号，拖过对角时为负）
      const bv = g.baseVector;
      const denom = bv.x * bv.x + bv.y * bv.y;
      if (denom > 0) {
        const s = ((sample.x - g.anchor.x) * bv.x + (sample.y - g.anchor.y) * bv.y) / denom;
        // 越过对角即停在最小尺寸，避免翻转
        const clamped = Math.max(0.05, s);
        sx = clamped;
        sy = clamped;
      }
    } else if (g.mode === "stretch-x") {
      const bv = g.baseVector.x;
      if (Math.abs(bv) > 0.5) sx = Math.max(0.05, (sample.x - g.anchor.x) / bv);
    } else if (g.mode === "stretch-y") {
      const bv = g.baseVector.y;
      if (Math.abs(bv) > 0.5) sy = Math.max(0.05, (sample.y - g.anchor.y) / bv);
    } else if (g.mode === "rotate") {
      const a0 = Math.atan2(g.start.y - g.anchor.y, g.start.x - g.anchor.x);
      let a1 = Math.atan2(sample.y - g.anchor.y, sample.x - g.anchor.x);
      let delta = a1 - a0;
      // 归一化到 (−π, π]，保证跨 ±180° 时连续
      while (delta > Math.PI) delta -= Math.PI * 2;
      while (delta <= -Math.PI) delta += Math.PI * 2;
      rotationDelta = event.shiftKey ? this.snapAngle(delta) : delta;
      this.showAngleReadout((rotationDelta * 180) / Math.PI, g.anchor.x, g.anchor.y);
    }

    const next = strokes.map((stroke) => {
      const base = g.base.get(stroke.id);
      if (!base) return stroke;
      const center0 = g.baseCenters.get(stroke.id);
      if (!center0) return stroke;

      // 笔迹中心的组级变换：先绕支点缩放，再绕支点旋转
      let cx = center0.x;
      let cy = center0.y;
      if (g.mode === "move") {
        return { ...stroke, transform: { ...base, dx: base.dx + dx, dy: base.dy + dy } };
      }
      cx = g.anchor.x + (cx - g.anchor.x) * sx;
      cy = g.anchor.y + (cy - g.anchor.y) * sy;
      if (rotationDelta) {
        const rx = cx - g.anchor.x;
        const ry = cy - g.anchor.y;
        const cos = Math.cos(rotationDelta);
        const sin = Math.sin(rotationDelta);
        cx = g.anchor.x + rx * cos - ry * sin;
        cy = g.anchor.y + rx * sin + ry * cos;
      }
      return {
        ...stroke,
        transform: {
          ...base,
          // 组级变换后的中心位移并入平移
          dx: base.dx + (cx - center0.x),
          dy: base.dy + (cy - center0.y),
          scaleX: Math.min(20, Math.max(0.05, (base.scaleX ?? base.scale) * sx)),
          scaleY: Math.min(20, Math.max(0.05, (base.scaleY ?? base.scale) * sy)),
          rotation: base.rotation + rotationDelta,
        },
      };
    });

    // 手势进行中先只更新预览，不改文档（避免每个 pointermove 都写历史）
    this.handPreview = next;
    this.requestPaint();
  }

  /**
   * 旋转吸附：按 15° 的整数倍吸附，覆盖 15/30/45/60/75/90… 所有常见角度，
   * 而不只是 45° 的整数倍（用户要求「类比到其他角度」）。
   *
   * 阈值取步长的一半略小（6°），既保证 90°/45° 这类直角好用，
   * 也不会让 10° 附近的手抖被吸走。
   */
  private snapAngle(radians: number): number {
    const stepDeg = 15;
    const step = (stepDeg * Math.PI) / 180;
    const nearest = Math.round(radians / step) * step;
    const tolerance = ((stepDeg / 2 - 1.5) * Math.PI) / 180; // 6°
    return Math.abs(radians - nearest) <= tolerance ? nearest : radians;
  }

  /**
   * 角度读数文案，形如「57°/33°」：前一段是规整到 0–359 的当前角度，
   * 后一段是它的补角（90°−θ 归一到 0–180），与参考图的「两段式」一致。
   */
  /** 在指针附近显示角度读数 */
  private showAngleReadout(radians: number, x: number, y: number): void {
    const [cur, comp] = this.formatAngleHud(radians);
    const current = this.angleReadout.querySelector(".mw-ink-angle-current");
    const complement = this.angleReadout.querySelector(".mw-ink-angle-complement");
    if (current) current.textContent = `${cur}°`;
    if (complement) complement.textContent = `${comp}°`;
    this.angleReadout.hidden = false;
    // 固定在框下方一点，避免跟着指针抖动
    const rect = this.canvas.getBoundingClientRect();
    this.angleReadout.style.left = `${Math.round(x - rect.left)}px`;
    this.angleReadout.style.top = `${Math.round(y - rect.top + 44)}px`;
  }

  private hideAngleReadout(): void {
    this.angleReadout.hidden = true;
  }

  private formatAngleHud(radians: number): [number, number] {
    const deg = ((Math.round((radians * 180) / Math.PI) % 360) + 360) % 360;
    const normalised = deg > 180 ? deg - 360 : deg;
    const shown = Math.abs(normalised) > 90 ? 180 - Math.abs(normalised) : Math.abs(normalised);
    const current = Math.round(shown);
    return [current, Math.abs(90 - current)];
  }

  private endHandGesture(): void {
    const g = this.hand;
    this.hand = null;
    this.hideAngleReadout();
    const preview = this.handPreview;
    this.handPreview = null;
    if (g?.moved && preview) this.commit(preview);
    else this.requestPaint();
  }

  /** 面板按钮触发的按步变换 */
  private transformSelected(patch: { scale?: number; rotationDelta?: number; reset?: boolean }): void {
    if (!this.selected.size) return;
    const strokes = getDocumentInk(this.view.state.doc)?.strokes ?? [];
    const next = strokes.map((stroke) => {
      if (!this.selected.has(stroke.id)) return stroke;
      if (patch.reset) {
        const { transform, ...rest } = stroke;
        return transform ? rest : stroke;
      }
      const base = stroke.transform ?? { dx: 0, dy: 0, scale: 1, rotation: 0 };
      const factor = patch.scale ?? 1;
      const sx = (base.scaleX ?? base.scale) * factor;
      const sy = (base.scaleY ?? base.scale) * factor;
      const rotation = patch.rotationDelta ? base.rotation + patch.rotationDelta : base.rotation;
      return {
        ...stroke,
        transform: {
          ...base,
          scaleX: Math.min(20, Math.max(0.05, sx)),
          scaleY: Math.min(20, Math.max(0.05, sy)),
          rotation,
        },
      };
    });
    this.commit(next);
  }

  private clearPending(): void {
    const gesture = this.pending;
    if (!gesture) return;
    this.pending = null;
    if (this.canvas.hasPointerCapture(gesture.pointerId)) this.canvas.releasePointerCapture(gesture.pointerId);
  }

  private isSelectionTool(tool: string = this.tools.settings().tool): boolean {
    return tool === "select" || tool === "lasso";
  }

  private selectionCursorForMode(mode: HandMode | "none"): string {
    switch (mode) {
      case "move":
        return "move";
      case "rotate":
        return "grab";
      case "stretch-x":
        return "ew-resize";
      case "stretch-y":
        return "ns-resize";
      case "scale":
        return "nwse-resize";
      default:
        return "";
    }
  }

  private updateSelection(selected: Set<string>): void {
    this.selected = selected;
    if (!selected.size) this.canvas.style.cursor = "";
    this.tools.setSelection(selected.size);
    this.requestPaint();
  }

  private canvasOrigin(): { left: number; top: number } {
    const rect = this.scroller.getBoundingClientRect();
    return { left: rect.left + this.scroller.clientLeft, top: rect.top + this.scroller.clientTop };
  }

  /**
   * 缓存正文块在滚动内容坐标系（scroller-content）下的坐标。
   * 滚动、画笔拖动、橡皮扫掠时布局未变，直接做一次加减法即可换算视口坐标，
   * 避免每帧对 500 个块调用 getBoundingClientRect() 触发强制重排（审查 P1-8）。
   */
  private ensureLayoutCache(): void {
    const sw = this.scroller.scrollWidth;
    const sh = this.scroller.scrollHeight;
    if (!this.layoutDirty && this.cachedScrollWidth === sw && this.cachedScrollHeight === sh &&
        this.contentBlockRects.length === this.blocks.length) {
      return;
    }
    this.cachedScrollWidth = sw;
    this.cachedScrollHeight = sh;
    const origin = this.canvasOrigin();
    const sl = this.scroller.scrollLeft;
    const st = this.scroller.scrollTop;
    const rects: (ContentBlockRect | null)[] = new Array(this.blocks.length);
    for (let i = 0; i < this.blocks.length; i++) {
      const dom = this.view.nodeDOM(this.blocks[i].position);
      if (dom instanceof Element) {
        const br = dom.getBoundingClientRect();
        rects[i] = {
          left: br.left - origin.left + sl,
          top: br.top - origin.top + st,
          bottom: br.bottom - origin.top + st,
        };
      } else {
        rects[i] = null;
      }
    }
    this.contentBlockRects = rects;
    this.layoutDirty = false;
    this.layoutEpoch += 1;
  }

  private blockRect(index: number): { left: number; top: number; bottom: number } | null {
    this.ensureLayoutCache();
    const cached = this.contentBlockRects[index];
    if (!cached) return null;
    const origin = this.canvasOrigin();
    const sl = this.scroller.scrollLeft;
    const st = this.scroller.scrollTop;
    return {
      left: cached.left + origin.left - sl,
      top: cached.top + origin.top - st,
      bottom: cached.bottom + origin.top - st,
    };
  }

  private signature(index: number): string | undefined {
    const cached = this.blockSignatures[index];
    if (cached !== undefined) return cached;
    const node = this.blocks[index]?.node;
    if (!node) return undefined;
    let signature = this.signatures.get(node);
    if (signature === undefined) {
      signature = inkBlockSignature(node);
      this.signatures.set(node, signature);
    }
    return signature;
  }

  private projectContent(stroke: Pick<MwInkStroke, "segments">): MwCanvasPoint[][] {
    this.ensureLayoutCache();
    const blockCount = this.blocks.length;
    return projectInkStroke(stroke, (segment) => {
      const block = this.resolveAnchor(segment, blockCount);
      if (block === null) return null;
      const rect = this.contentBlockRects[block];
      return rect ? { x: rect.left, y: rect.top } : null;
    });
  }

  private getCachedStroke(stroke: MwInkStroke, style?: MwInkStyle): CachedStrokeGeometry {
    this.ensureLayoutCache();
    const width = style?.width ?? stroke.style?.width ?? 3;
    const cap = style?.cap ?? stroke.style?.cap ?? "round";
    const existing = this.strokeCache.get(stroke);
    if (existing && existing.layoutEpoch === this.layoutEpoch && existing.docContent === this.documentContent &&
        existing.outlineWidth === width && existing.outlineCap === cap) {
      return existing;
    }
    const paths = applyInkTransform(this.projectContent(stroke), stroke.transform);
    const bounds = inkPathsBounds(paths);
    const outline = buildStrokeOutline(paths, width, cap);
    const entry: CachedStrokeGeometry = {
      layoutEpoch: this.layoutEpoch,
      docContent: this.documentContent,
      paths,
      bounds,
      outline,
      outlineWidth: width,
      outlineCap: cap,
    };
    this.strokeCache.set(stroke, entry);
    return entry;
  }

  /**
   * 投影一笔墨迹到当前视口坐标（供绘制中的临时笔画使用）。
   */
  private project(stroke: Pick<MwInkStroke, "segments">): MwCanvasPoint[][] {
    this.ensureLayoutCache();
    const origin = this.canvasOrigin();
    const dx = origin.left - this.scroller.scrollLeft;
    const dy = origin.top - this.scroller.scrollTop;
    const blockCount = this.blocks.length;
    return projectInkStroke(stroke, (segment) => {
      const block = this.resolveAnchor(segment, blockCount);
      if (block === null) return null;
      const rect = this.contentBlockRects[block];
      return rect ? { x: rect.left + dx, y: rect.top + dy } : null;
    });
  }

  /**
   * 点选命中：返回该点下**最上层**（数组靠后即后画）的笔迹 id。
   * 命中半径包含笔宽与一笔的视觉容差，用 CSS 像素表达。
   */
  private hitTestStroke(point: MwCanvasPoint): string | null {
    const strokes = getDocumentInk(this.view.state.doc)?.strokes ?? [];
    if (!strokes.length) return null;
    this.ensureLayoutCache();
    const origin = this.canvasOrigin();
    const cx = point.x - origin.left + this.scroller.scrollLeft;
    const cy = point.y - origin.top + this.scroller.scrollTop;
    const pointBox: InkRect = { left: cx, top: cy, right: cx, bottom: cy };
    for (let i = strokes.length - 1; i >= 0; i--) {
      const stroke = strokes[i];
      const width = stroke.style?.width ?? 3;
      const radius = Math.max(6, width / 2 + 4);
      const cached = this.getCachedStroke(stroke, stroke.style);
      if (!cached.bounds || !inkRectsOverlap(cached.bounds, pointBox, radius)) continue;
      if (cached.paths.some((points) => inkPathHitsPoint(points, cx, cy, radius))) {
        return stroke.id;
      }
    }
    return null;
  }

  /** 把墨迹段锚点解析成当前文档里的块序号（容错，优先 O(1) 签名索引） */
  private resolveAnchor(segment: MwInkSegment, blockCount: number): number | null {
    if (!blockCount) return null;
    const index = segment.block;
    if (index >= 0 && index < blockCount && this.signature(index) === segment.signature) {
      return index;
    }
    if (segment.signature) {
      const matches = this.blocksBySignature.get(segment.signature);
      if (matches?.length) return matches[0];
    }
    // 签名变了（组字或原地编辑）或序号越界：落到序号附近的块，保证笔迹可见
    if (index >= 0 && index < blockCount) return index;
    return index < 0 ? 0 : blockCount - 1;
  }

  private closestBlock(y: number): number {
    this.ensureLayoutCache();
    const origin = this.canvasOrigin();
    const contentY = y - origin.top + this.scroller.scrollTop;
    let start = 0;
    let finish = this.blocks.length;
    while (start < finish) {
      const middle = (start + finish) >>> 1;
      if ((this.contentBlockRects[middle]?.bottom ?? -Infinity) < contentY) start = middle + 1;
      else finish = middle;
    }
    const before = this.contentBlockRects[start - 1];
    const after = this.contentBlockRects[start];
    return !after || (before && contentY - before.bottom < after.top - contentY) ? start - 1 : start;
  }

  private recordPoint(segments: MwInkSegment[], sample: MwCanvasPoint): void {
    const block = this.closestBlock(sample.y);
    const rect = this.blockRect(block);
    const signature = this.signature(block);
    if (!rect || signature === undefined) return;
    const point = {
      x: Math.round((sample.x - rect.left) * 100) / 100,
      y: Math.round((sample.y - rect.top) * 100) / 100,
      pressure: sample.pressure,
    };
    const previous = segments.at(-1);
    if (previous?.block === block) {
      const last = previous.points.at(-1);
      if (last?.x !== point.x || last.y !== point.y || last.pressure !== point.pressure) previous.points.push(point);
    } else {
      segments.push({ block, signature, points: [point] });
    }
  }

  /**
   * 输入分工（审查 P1-6）：笔落墨、手指导航。
   *
   * - `pointerType === "pen"`：不论是否开启手指绘图，都归笔所有（可书写）。
   * - `pointerType === "touch"`：默认导航；仅当用户在设置里开启「手指绘图」，
   *   且当前没有笔在接触、也没有多指触摸时才落墨。
   * - `pointerType === "mouse"`：按工具正常书写（桌面无笔场景）。
   *
   * 第二根手指加入时立刻取消未提交的触摸笔画并转为导航，
   * 两指都离开前不再落墨（避免手掌/误触留下笔迹）。
   */
  private acceptsPointer(event: PointerEvent): boolean {
    if (event.pointerType === "pen") return true;
    if (event.pointerType === "touch") {
      if (this.suppressTouchUntilRelease) return false;
      if (!this.isTouchDrawEnabled()) return false;
      // 已有其它指针（多半是笔）在接触：手指不抢
      if (this.ownedPointerId !== null && this.ownedPointerId !== event.pointerId) return false;
      return true;
    }
    return true;
  }

  private readonly pointerDown = (event: PointerEvent): void => {
    if (!this.drawing) return;
    this.onActivatePane?.();
    this.lastPointer = this.sample(event);
    this.activePointers.add(event.pointerId);
    // 笔尖一旦落下，立即清理未提交的触摸笔画/导航并独占指针（审查 P1-6）
    if (event.pointerType === "pen") {
      if (this.pending?.pointerType === "touch") {
        this.clearPending();
        this.requestPaint();
      }
      if (this.navigating) this.endNavigate();
      this.ownedPointerId = event.pointerId;
    }
    // 第二根手指加入：只丢弃未提交的「触摸」笔画，绝不打断进行中的手写笔笔画（审查 P1-6）
    if (event.pointerType === "touch" && this.activePointers.size > 1) {
      this.suppressTouchUntilRelease = true;
      if (this.pending && this.pending.pointerType === "touch" && !this.pending.lasso) {
        this.clearPending();
        this.requestPaint();
      }
    }
    if (this.pending || this.hand) return;
    // 记录指针归属：笔一旦接触，整个手势期间独占
    if (this.ownedPointerId === null) this.ownedPointerId = event.pointerId;
    if (!this.acceptsPointer(event)) {
      // 未获授权：交给页面滚动
      this.beginNavigate(event);
      return;
    }
    const activeTool = this.tools.settings().tool;
    // 手形工具 = 页面导航（审查 P0）。
    // 选区变换改由「选择」工具承担；手形无论有无选区都只滚动当前分栏，
    // 不写笔迹、不写正文、不进历史。
    if (event.button === 0 && activeTool === "hand") {
      this.beginNavigate(event);
      return;
    }
    // Shift+单击优先尝试切换笔迹选中状态（即使点击在已选框内部也不被移动拖走，审查 P1-7）
    if (event.button === 0 && this.isSelectionTool(activeTool) && event.shiftKey) {
      const sample = this.sample(event);
      const box = this.selected.size ? this.selectionBounds() : null;
      const mode = box ? this.handHitTest(box, sample.x, sample.y) : "none";
      if (mode === "none" || mode === "move") {
        const hit = this.hitTestStroke(sample);
        if (hit) {
          const next = this.selected.has(hit)
            ? new Set([...this.selected].filter((id) => id !== hit))
            : new Set([...this.selected, hit]);
          this.updateSelection(next);
          this.pending = null;
          return;
        }
      }
    }
    // 选择 / 套索工具：已有选区且命中手柄/框内 -> 直接变换（审查 P0：选区是直接操作）
    if (event.button === 0 && this.isSelectionTool(activeTool) && this.selected.size) {
      if (this.beginSelectionTransform(event)) return;
    }
    // 选择工具：点选单笔（审查 P1-7）——命中最上层笔迹即选中；点空白清选
    if (event.button === 0 && activeTool === "select") {
      const hit = this.hitTestStroke(this.sample(event));
      if (hit) {
        // Shift 点击切换该笔的选中状态；否则只选它
        const next = event.shiftKey
          ? (this.selected.has(hit)
              ? new Set([...this.selected].filter((id) => id !== hit))
              : new Set([...this.selected, hit]))
          : new Set([hit]);
        this.updateSelection(next);
        this.pending = null;
        return;
      }
      if (!event.shiftKey) this.updateSelection(new Set());
      // 未命中则继续走矩形框选流程
    }
    // 套索框选：记录自由路径
    if (event.button === 0 && activeTool === "lasso") {
      event.preventDefault();
      const start = this.sample(event);
      const lassoGesture: Gesture = {
        pointerId: event.pointerId, pointerType: event.pointerType, start, end: start, settings: this.tools.settings(),
        segments: [], erased: new Set(), lasso: [start],
      };
      this.pending = lassoGesture;
      if (event.isTrusted) this.canvas.setPointerCapture(event.pointerId);
      this.requestPaint();
      return;
    }
    if (event.button !== 0) {
      // 笔侧键 / 笔尾 / 鼠标右键：先按绑定切工具，再以该工具开始这次笔画
      const binding = this.tools.resolvePointerTool(event.pointerType, event.button);
      if (!binding) return;
      event.preventDefault();
      const start = this.sample(event);
      const gesture: Gesture = {
        pointerId: event.pointerId, pointerType: event.pointerType, start, end: start, settings: this.tools.settings(), segments: [], erased: new Set(),
      };
      this.pending = gesture;
      this.updateGesture(gesture, start);
      if (event.isTrusted) this.canvas.setPointerCapture(event.pointerId);
      this.requestPaint();
      return;
    }
    event.preventDefault();
    const start = this.sample(event);
    const gesture: Gesture = {
      pointerId: event.pointerId, pointerType: event.pointerType, start, end: start, settings: this.tools.settings(), segments: [], erased: new Set(),
    };
    this.pending = gesture;
    this.updateGesture(gesture, start);
    if (event.isTrusted) this.canvas.setPointerCapture(event.pointerId);
    this.requestPaint();
  };

  private sample(event: PointerEvent, pressure = event.pointerType === "pen" ? event.pressure : event.pressure || 0.5): MwCanvasPoint {
    // 非压感输入给稳定默认值；压感输入保留合法的 0（审查 P1-8）
    const fallback = event.pointerType === "pen" ? pressure : 0.5;
    const raw = Number.isFinite(fallback) ? fallback : 0.5;
    return { x: event.clientX, y: event.clientY, pressure: Math.max(0, Math.min(1, raw)) };
  }

  /**
   * 展开一次指针移动里的真实采样（审查 P1-8）。
   * `getCoalescedEvents()` 为空时退回当前事件；丢弃与上一点完全重合的样本，
   * 但**保留抬笔前的最后一个真实端点**（由 updateGesture 的 sample 保证）。
   */
  private coalescedSamples(event: PointerEvent, previous: MwCanvasPoint | null): MwCanvasPoint[] {
    const raw = event.getCoalescedEvents?.() ?? [];
    const list = raw.length ? raw : [event];
    const out: MwCanvasPoint[] = [];
    let last = previous;
    for (const ev of list) {
      const p = this.sample(ev);
      if (last && p.x === last.x && p.y === last.y && p.pressure === last.pressure) continue;
      out.push(p);
      last = p;
    }
    return out;
  }

  private updateGesture(gesture: Gesture, sample: MwCanvasPoint): void {
    // 擦除要用「上一个采样点 → 当前点」的扫掠段，必须在覆盖 end 之前取旧值
    const previousSample = gesture.end;
    gesture.end = sample;
    switch (gesture.settings.tool) {
      case "pen":
        this.recordPoint(gesture.segments, sample);
        break;
      case "lasso":
        if (gesture.lasso) {
          const last = gesture.lasso.at(-1);
          if (!last || Math.hypot(sample.x - last.x, sample.y - last.y) >= 2) gesture.lasso.push(sample);
        }
        break;
      case "eraser": {
        // 从上一个采样点扫到当前点（审查 P1-2）：快速划过细线也能命中，
        // 先用缓存的内容坐标系 AABB 粗筛，避免千笔规模下每帧遍历全部点集（审查 P1-8）。
        const from = previousSample;
        this.eraserCursor = sample;
        const strokes = getDocumentInk(this.view.state.doc)?.strokes ?? [];
        if (!strokes.length) break;
        this.ensureLayoutCache();
        const origin = this.canvasOrigin();
        const sl = this.scroller.scrollLeft;
        const st = this.scroller.scrollTop;
        const cf = { x: from.x - origin.left + sl, y: from.y - origin.top + st };
        const cs = { x: sample.x - origin.left + sl, y: sample.y - origin.top + st };
        const sweepBox: InkRect = {
          left: Math.min(cf.x, cs.x),
          top: Math.min(cf.y, cs.y),
          right: Math.max(cf.x, cs.x),
          bottom: Math.max(cf.y, cs.y),
        };
        for (const stroke of strokes) {
          if (gesture.erased.has(stroke.id)) continue;
          const radius = (gesture.settings.style.width + (stroke.style?.width ?? 3)) / 2;
          const cached = this.getCachedStroke(stroke, stroke.style);
          if (!cached.bounds || !inkRectsOverlap(cached.bounds, sweepBox, radius)) continue;
          const hit = cached.paths.some((points) =>
            inkPathSweptBySegment(points, cf, cs, radius) ||
            inkPathHitsPoint(points, cs.x, cs.y, radius));
          if (hit) gesture.erased.add(stroke.id);
        }
        break;
      }
    }
  }

  private readonly pointerMove = (event: PointerEvent): void => {
    this.lastPointer = this.sample(event);
    if (this.navigating) {
      if (event.pointerId === this.navigating.pointerId) this.updateNavigate(event);
      return;
    }
    if (this.hand) {
      if (event.pointerId === this.hand.pointerId) {
        const coalesced = event.getCoalescedEvents?.();
        this.updateHandGesture(coalesced?.length ? coalesced[coalesced.length - 1] : event);
      }
      return;
    }
    const gesture = this.pending;
    if (gesture?.pointerId !== event.pointerId) {
      if (this.drawing && !gesture) {
        if (this.tools.settings().tool === "eraser") {
          this.eraserCursor = this.sample(event);
          this.requestPaint();
        }
        if (this.selected.size && this.isSelectionTool()) {
          const box = this.selectionBounds();
          const mode = box ? this.handHitTest(box, this.lastPointer.x, this.lastPointer.y) : "none";
          const nextCursor = this.selectionCursorForMode(mode);
          if (this.canvas.style.cursor !== nextCursor) this.canvas.style.cursor = nextCursor;
        } else if (this.canvas.style.cursor) {
          this.canvas.style.cursor = "";
        }
      }
      return;
    }
    // previous 必须是视口坐标（gesture.end），不能取 segment 的块内相对点
    for (const sample of this.coalescedSamples(event, gesture.end)) this.updateGesture(gesture, sample);
    this.requestPaint();
  };

  private readonly pointerUp = (event: PointerEvent): void => {
    this.activePointers.delete(event.pointerId);
    if (this.ownedPointerId === event.pointerId) this.ownedPointerId = null;
    if (this.activePointers.size === 0) this.suppressTouchUntilRelease = false;
    if (this.navigating) {
      if (event.pointerId === this.navigating.pointerId) {
        event.preventDefault();
        if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
        this.endNavigate();
      }
      return;
    }
    if (this.hand) {
      if (event.pointerId === this.hand.pointerId) {
        event.preventDefault();
        if (this.canvas.hasPointerCapture(event.pointerId)) this.canvas.releasePointerCapture(event.pointerId);
        this.endHandGesture();
      }
      return;
    }
    const gesture = this.pending;
    if (gesture?.pointerId !== event.pointerId) {
      // 笔侧键 / 鼠标右键的临时切换在抬起时恢复
      this.tools.releasePointerTool();
      return;
    }
    event.preventDefault();
    this.updateGesture(gesture, this.sample(event, gesture.end.pressure));
    this.clearPending();
    const strokes = getDocumentInk(this.view.state.doc)?.strokes ?? [];
    if (gesture.settings.tool === "select" || gesture.settings.tool === "lasso") {
      if (gesture.settings.tool === "lasso") {
        const lassoPoints = gesture.lasso ?? [];
        const isLassoClick = lassoPoints.every((p) => Math.hypot(p.x - gesture.start.x, p.y - gesture.start.y) < 4);
        if (isLassoClick) {
          const hit = this.hitTestStroke(gesture.end);
          if (hit) {
            const next = event.shiftKey
              ? (this.selected.has(hit)
                  ? new Set([...this.selected].filter((id) => id !== hit))
                  : new Set([...this.selected, hit]))
              : new Set([hit]);
            this.updateSelection(next);
          } else if (!event.shiftKey) {
            this.updateSelection(new Set());
          }
          this.tools.releasePointerTool();
          this.requestPaint();
          return;
        }
      }
      this.ensureLayoutCache();
      const origin = this.canvasOrigin();
      const sl = this.scroller.scrollLeft;
      const st = this.scroller.scrollTop;
      const toContent = (p: MwCanvasPoint): MwCanvasPoint => ({ x: p.x - origin.left + sl, y: p.y - origin.top + st, pressure: p.pressure });
      // rnote 语义：必须**整条笔迹都在选区里**才纳入（相交判定会误选）
      const tolerance = 2;
      const contentRect = gesture.settings.tool === "select"
        ? bounds(toContent(gesture.start), toContent(gesture.end))
        : null;
      const contentPolygon = gesture.settings.tool === "lasso"
        ? (gesture.lasso ?? []).map(toContent)
        : null;
      const polyRect = contentPolygon?.length ? inkPathsBounds([contentPolygon]) : null;
      const picked = strokes
        .filter((stroke) => {
          const cached = this.getCachedStroke(stroke, stroke.style);
          if (!cached.bounds || !cached.paths.length) return false;
          if (contentRect) {
            if (!inkRectsOverlap(cached.bounds, contentRect, tolerance)) return false;
            return cached.paths.every((points) => inkPathInsideRect(points, contentRect, tolerance));
          }
          if (!contentPolygon?.length || !polyRect) return false;
          if (!inkRectsOverlap(cached.bounds, polyRect, tolerance)) return false;
          return cached.paths.every((points) => inkPathInsidePolygon(points, contentPolygon, tolerance));
        })
        .map((stroke) => stroke.id);
      // 按住 Shift 追加选择
      const next = new Set(event.shiftKey ? [...this.selected, ...picked] : picked);
      this.updateSelection(next);
      // 审查 P0：框选完成后**保持选择工具**，选区变换由选择工具直接操作。
      // （此前自动切到手形，会让同一图标承担两种语义，与手形=导航冲突。）
    } else if (gesture.settings.tool === "eraser") {
      if (gesture.erased.size) this.commit(strokes.filter((stroke) => !gesture.erased.has(stroke.id)));
    } else {
      if (gesture.settings.tool === "shape") {
        for (const point of inkShapePoints(gesture.settings.shape, gesture.start, gesture.end)) this.recordPoint(gesture.segments, point);
      }
      if (gesture.segments.length) {
        this.commit([...strokes, { id: crypto.randomUUID(), segments: gesture.segments, style: gesture.settings.style }]);
      }
    }
    this.tools.releasePointerTool();
    this.requestPaint();
  };

  private readonly scrollerPointerMove = (event: PointerEvent): void => {
    if (!this.drawing) this.lastPointer = this.sample(event);
  };

  private readonly scrollerPointerLeave = (event: PointerEvent): void => {
    if (!this.drawing && event.relatedTarget !== this.canvas) this.lastPointer = null;
  };

  private readonly canvasPointerLeave = (event: PointerEvent): void => {
    this.clearEraserCursor();
    if (event.relatedTarget !== this.scroller && !this.scroller.contains(event.relatedTarget as Node | null)) {
      this.lastPointer = null;
    }
  };

  private readonly pointerCancel = (event: PointerEvent): void => {
    this.activePointers.delete(event.pointerId);
    if (this.ownedPointerId === event.pointerId) this.ownedPointerId = null;
    if (this.activePointers.size === 0) this.suppressTouchUntilRelease = false;
    this.cancelActivePointerGesture(event.pointerId);
  };

  /**
   * `lostpointercapture` 不等价于手指抬起（例如双指介入主动释放第一指捕获时，第一指仍贴在屏幕上）。
   * 若在这里删除 `activePointers`，会导致双指未全部抬起就提前解除抑制（审查 P1-6）。
   */
  private readonly lostPointerCapture = (event: PointerEvent): void => {
    this.cancelActivePointerGesture(event.pointerId);
  };

  private readonly windowBlur = (): void => {
    this.activePointers.clear();
    this.ownedPointerId = null;
    this.suppressTouchUntilRelease = false;
    this.endNavigate();
    if (this.hand) {
      this.hand = null;
      this.handPreview = null;
      this.hideAngleReadout();
    }
    this.clearPending();
    this.tools.releasePointerTool();
    this.requestPaint();
  };

  private cancelActivePointerGesture(pointerId: number): void {
    if (this.navigating?.pointerId === pointerId) {
      this.endNavigate();
      return;
    }
    if (this.hand?.pointerId === pointerId) {
      this.hand = null;
      this.handPreview = null;
      this.hideAngleReadout();
      this.requestPaint();
      return;
    }
    if (this.pending?.pointerId !== pointerId) return;
    this.clearPending();
    this.tools.releasePointerTool();
    this.requestPaint();
  }

  private readonly clearEraserCursor = (): void => {
    if (!this.eraserCursor) return;
    this.eraserCursor = null;
    this.requestPaint();
  };

  private removeSelected(): void {
    const ink = getDocumentInk(this.view.state.doc);
    if (!ink || !this.selected.size) return;
    const strokes = ink.strokes.filter((stroke) => !this.selected.has(stroke.id));
    this.updateSelection(new Set());
    if (strokes.length !== ink.strokes.length) this.commit(strokes);
  }

  /** 复制选中的笔迹到共享剪贴板（保留跨块相对偏移与视觉位置修正） */
  private copySelected(): void {
    if (!this.selected.size) return;
    const strokes = getDocumentInk(this.view.state.doc)?.strokes ?? [];
    const picked = strokes.filter((stroke) => this.selected.has(stroke.id));
    if (!picked.length) return;
    this.ensureLayoutCache();
    const blockCount = this.blocks.length;
    const contentTop = (block: number): number | null => this.contentBlockRects[block]?.top ?? null;

    // 确定整组视觉最上方所在的块，作为跨文档粘贴时的基准锚点
    let groupTop = Infinity;
    for (const stroke of picked) {
      const b = this.getCachedStroke(stroke, stroke.style).bounds;
      if (b && b.top < groupTop) groupTop = b.top;
    }
    const visualBaseBlock = Number.isFinite(groupTop)
      ? Math.max(0, Math.min(blockCount - 1, this.closestContentBlock(groupTop)))
      : (this.resolveAnchor(picked[0].segments[0], blockCount) ?? 0);
    const visualBaseTop = contentTop(visualBaseBlock) ?? 0;

    sharedInkClipboard.entries = picked.map((stroke) => {
      const firstAnchor = this.resolveAnchor(stroke.segments[0], blockCount) ?? 0;
      const firstAnchorTop = contentTop(firstAnchor) ?? visualBaseTop;
      const segmentOffsetsY = stroke.segments.map((seg) => {
        const segBlock = this.resolveAnchor(seg, blockCount) ?? firstAnchor;
        const segTop = contentTop(segBlock) ?? firstAnchorTop;
        return segTop - visualBaseTop;
      });
      // 若源笔迹因 transform.dy 偏离其原始锚点块（例如向下拖了 200px），
      // 跨文档粘贴时按视觉所在块重新折算 dy，避免落到目标段落几百像素之外。
      const visualDyAdjust = firstAnchorTop - visualBaseTop;
      return {
        stroke: JSON.parse(JSON.stringify(stroke)) as MwInkStroke,
        segmentOffsetsY,
        visualDyAdjust,
      };
    });
    sharedInkClipboard.sourceDocId = this.documentId;
    sharedInkClipboard.lastPasteDocId = null;
    sharedInkClipboard.pasteCount = 0;
  }

  private closestContentBlock(contentY: number): number {
    let start = 0;
    let finish = this.blocks.length;
    while (start < finish) {
      const middle = (start + finish) >>> 1;
      if ((this.contentBlockRects[middle]?.bottom ?? -Infinity) < contentY) start = middle + 1;
      else finish = middle;
    }
    const before = this.contentBlockRects[start - 1];
    const after = this.contentBlockRects[start];
    return !after || (before && contentY - before.bottom < after.top - contentY) ? start - 1 : start;
  }

  /**
   * 粘贴墨迹。
   *
   * 同文档：保留原锚点，累计偏移避免完全重叠。
   * 跨文档：按目标分栏的「落点块」重建 `block`/`signature` 锚点（审查 P1-7）；
   * 落点优先本栏有效指针位置所在块，其次光标所在块，再退到视口内可见块。
   */
  private pasteClipboard(): void {
    if (!sharedInkClipboard.entries.length) return;
    if (!this.blocks.length) {
      toast("当前文档没有可落点的段落，无法粘贴笔迹", "info");
      return;
    }
    const strokes = getDocumentInk(this.view.state.doc)?.strokes ?? [];
    const sameDoc = sharedInkClipboard.sourceDocId === this.documentId;
    if (sharedInkClipboard.lastPasteDocId !== this.documentId) {
      sharedInkClipboard.lastPasteDocId = this.documentId;
      sharedInkClipboard.pasteCount = 0;
    }
    sharedInkClipboard.pasteCount += 1;
    const offset = 16 * sharedInkClipboard.pasteCount;

    const targetBlock = sameDoc ? 0 : this.pasteTargetBlock();
    const targetSignature = this.signature(targetBlock) ?? "";
    if (!sameDoc && !targetSignature) {
      toast("目标段落无法生成锚点，无法粘贴笔迹", "info");
      return;
    }

    const pasted = buildPastedInkStrokes(sharedInkClipboard.entries, {
      sameDoc,
      offset,
      targetBlock,
      targetSignature,
      createId: () => crypto.randomUUID(),
    });

    this.commit([...strokes, ...pasted]);
    this.updateSelection(new Set(pasted.map((stroke) => stroke.id)));
    this.requestPaint();
  }

  /** 跨文档粘贴的落点块：有效指针所在块 > 光标所在块 > 视口内首块 > 0 */
  private pasteTargetBlock(): number {
    const scrollerRect = this.scroller.getBoundingClientRect();
    if (
      this.lastPointer &&
      scrollerRect.width > 0 &&
      scrollerRect.height > 0 &&
      this.lastPointer.x >= scrollerRect.left &&
      this.lastPointer.x <= scrollerRect.right &&
      this.lastPointer.y >= scrollerRect.top &&
      this.lastPointer.y <= scrollerRect.bottom
    ) {
      const block = this.closestBlock(this.lastPointer.y);
      if (block >= 0 && block < this.blocks.length) return block;
    }
    const pos = this.view.state.selection.from;
    const index = this.view.state.doc.resolve(Math.min(pos, this.view.state.doc.content.size)).index(0);
    if (index >= 0 && index < this.blocks.length) return index;
    const firstVisible = this.closestBlock(scrollerRect.top + 8);
    return Math.min(Math.max(0, firstVisible), Math.max(0, this.blocks.length - 1));
  }

  private commit(strokes: MwInkStroke[]): void {
    this.markMw();
    this.view.dispatch(closeHistory(this.view.state.tr.setDocAttribute("mwInk", { version: 1, strokes })));
  }

  private readonly wheel = (event: WheelEvent): void => {
    if (event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const unit = event.deltaMode === WheelEvent.DOM_DELTA_PAGE ? this.scroller.clientHeight
      : event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
    const shift = event.shiftKey && event.deltaX === 0;
    this.scroller.scrollBy({ left: (shift ? event.deltaY : event.deltaX) * unit, top: shift ? 0 : event.deltaY * unit });
  };

  private readonly requestPaint = (): void => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.paint();
    });
  };

  private paint(): void {
    const context = this.context;
    if (!this.available || !context) return;
    const width = this.scroller.clientWidth;
    const height = this.scroller.clientHeight;
    this.canvas.style.left = (this.scroller.offsetLeft + this.scroller.clientLeft) + "px";
    this.canvas.style.top = (this.scroller.offsetTop + this.scroller.clientTop) + "px";
    this.canvas.style.width = width + "px";
    this.canvas.style.height = height + "px";
    // 手形拖动中用预览替换文档中的笔迹（不写历史）
    const strokes = this.handPreview ?? getDocumentInk(this.view.state.doc)?.strokes ?? [];
    const scale = this.drawing || strokes.length ? Math.min(3, window.devicePixelRatio || 1) : 0;
    const bitmapWidth = Math.round(width * scale);
    const bitmapHeight = Math.round(height * scale);
    if (this.canvas.width !== bitmapWidth) this.canvas.width = bitmapWidth;
    if (this.canvas.height !== bitmapHeight) this.canvas.height = bitmapHeight;
    if (!bitmapWidth || !bitmapHeight) {
      this.stopDensityPolling();
      return;
    }
    // Chromium can change devicePixelRatio without dispatching a resize or media-query event.
    this.densityTimer ??= window.setInterval(this.checkDensity, 250);

    this.ensureLayoutCache();
    const sl = this.scroller.scrollLeft;
    const st = this.scroller.scrollTop;
    const dprX = bitmapWidth / width;
    const dprY = bitmapHeight / height;
    context.setTransform(dprX, 0, 0, dprY, 0, 0);
    context.clearRect(0, 0, width, height);
    context.translate(-sl, -st);

    const fallback: MwInkStyle = { color: getComputedStyle(this.canvas).color, width: 3, opacity: 1, cap: "round" };
    const viewContent: InkRect = { left: sl, top: st, right: sl + width, bottom: st + height };
    // 隐藏笔迹时不再画已提交的笔画；正在进行的这一笔仍可见，便于继续绘制。
    for (const stroke of this.inkVisible ? strokes : []) {
      if (this.pending?.erased.has(stroke.id)) continue;
      const style = stroke.style ?? fallback;
      const cached = this.getCachedStroke(stroke, style);
      if (!cached.bounds || !inkRectsOverlap(cached.bounds, viewContent, style.width + 6)) continue;
      if (this.selected.has(stroke.id)) {
        const selection = this.tools.settings().style;
        paintStroke(context, cached.paths, { ...style, color: selection.color, opacity: 0.3, width: style.width + 5 });
      }
      context.save();
      context.fillStyle = style.color;
      context.globalAlpha = style.opacity;
      context.fill(cached.outline);
      context.restore();
    }

    // 选区手柄、进行中手势与橡皮光标使用视口坐标系
    const origin = this.canvasOrigin();
    context.setTransform(dprX, 0, 0, dprY, 0, 0);
    context.translate(-origin.left, -origin.top);

    // 选择 / 套索：绘制选中范围与变形手柄（拖动、缩放、拉伸、旋转）
    if (this.selected.size && this.isSelectionTool()) {
      const box = this.selectionBounds();
      if (box) this.paintSelectionFrame(context, box);
    }

    const gesture = this.pending;
    if (gesture?.settings.tool === "select") {
      const rect = bounds(gesture.start, gesture.end);
      context.strokeStyle = gesture.settings.style.color;
      context.setLineDash([4, 3]);
      context.lineWidth = 1;
      context.fillStyle = "rgba(118, 97, 219, 0.08)";
      context.fillRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
      context.strokeRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
      context.setLineDash([]);
    } else if (gesture?.settings.tool === "lasso" && gesture.lasso && gesture.lasso.length > 1) {
      context.strokeStyle = gesture.settings.style.color;
      context.lineWidth = 1.5;
      context.setLineDash([5, 3]);
      context.beginPath();
      context.moveTo(gesture.lasso[0].x, gesture.lasso[0].y);
      for (const p of gesture.lasso.slice(1)) context.lineTo(p.x, p.y);
      context.closePath();
      context.fillStyle = "rgba(13, 148, 136, 0.08)";
      context.fill();
      context.stroke();
      context.setLineDash([]);
    } else if (gesture?.settings.tool === "shape") {
      paintStroke(context, [inkShapePoints(gesture.settings.shape, gesture.start, gesture.end)], gesture.settings.style);
    } else if (gesture?.segments.length) {
      paintStroke(context, this.project(gesture), gesture.settings.style);
    }
    if (this.eraserCursor) {
      const { x, y } = this.eraserCursor;
      const { width: ew, color } = (gesture?.settings ?? this.tools.settings()).style;
      context.beginPath();
      context.arc(x, y, ew / 2, 0, Math.PI * 2);
      context.strokeStyle = color;
      context.lineWidth = 1;
      context.stroke();
    }
  }
}

function buildStrokeOutline(paths: readonly MwCanvasPoint[][], width: number, cap: "round" | "square"): Path2D {
  const outline = new Path2D();
  for (const points of paths) {
    let previous: MwCanvasPoint | undefined;
    let previousRadius = 0;
    for (const point of points) {
      const radius = width * (0.5 + point.pressure) / 2;
      if (previous) {
        const dx = point.x - previous.x;
        const dy = point.y - previous.y;
        const length = Math.hypot(dx, dy);
        if (length) {
          const nx = -dy / length;
          const ny = dx / length;
          outline.moveTo(previous.x + nx * previousRadius, previous.y + ny * previousRadius);
          outline.lineTo(previous.x - nx * previousRadius, previous.y - ny * previousRadius);
          outline.lineTo(point.x - nx * radius, point.y - ny * radius);
          outline.lineTo(point.x + nx * radius, point.y + ny * radius);
          outline.closePath();
        }
      }
      if (cap === "round") {
        outline.moveTo(point.x + radius, point.y);
        outline.arc(point.x, point.y, radius, 0, Math.PI * 2);
        outline.closePath();
      } else {
        outline.rect(point.x - radius, point.y - radius, radius * 2, radius * 2);
      }
      previous = point;
      previousRadius = radius;
    }
  }
  return outline;
}

function paintStroke(context: CanvasRenderingContext2D, paths: MwCanvasPoint[][], style: MwInkStyle): void {
  const outline = buildStrokeOutline(paths, style.width, style.cap);
  context.save();
  context.fillStyle = style.color;
  context.globalAlpha = style.opacity;
  context.fill(outline);
  context.restore();
}
