import { closeHistory } from "prosemirror-history";
import type { Node as PMNode } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { getDocumentInk, inkBlockSignature, type MwInkSegment, type MwInkStroke, type MwInkStyle } from "../drawing/document-ink";
import { inkPathHitsPoint, inkPathIntersectsRect, inkShapePoints, projectInkStroke, type InkRect } from "../drawing/document-ink-geometry";
import type { MwCanvasPoint } from "../drawing/mw-canvas";
import { DocumentInkTools } from "./document-ink-tools";
import "./document-ink-overlay.css";

type Gesture = {
  pointerId: number;
  settings: ReturnType<DocumentInkTools["settings"]>;
  start: MwCanvasPoint;
  end: MwCanvasPoint;
  segments: MwInkSegment[];
  erased: Set<string>;
};

function bounds(a: MwCanvasPoint, b: MwCanvasPoint): InkRect {
  return { left: Math.min(a.x, b.x), top: Math.min(a.y, b.y), right: Math.max(a.x, b.x), bottom: Math.max(a.y, b.y) };
}

export class DocumentInkOverlay {
  private readonly canvas = document.createElement("canvas");
  private readonly context = this.canvas.getContext("2d");
  private readonly signatures = new WeakMap<PMNode, string>();
  private readonly view: EditorView;
  private readonly scroller: HTMLElement;
  private readonly button: HTMLButtonElement;
  private readonly tools: DocumentInkTools;
  private readonly markMw: () => void;
  private documentId: string | null = null;
  private blocks: { node: PMNode; position: number }[] = [];
  private documentContent: PMNode["content"] | null = null;
  private pending: Gesture | null = null;
  private eraserCursor: MwCanvasPoint | null = null;
  private selected = new Set<string>();
  private frame = 0;
  private available = true;
  private drawing = false;
  private density = 1;
  private densityQuery: MediaQueryList | null = null;
  private densityTimer: number | undefined;

  constructor(view: EditorView, scroller: HTMLElement, button: HTMLButtonElement, toolbar: HTMLElement, markMw: () => void) {
    this.view = view;
    this.scroller = scroller;
    this.button = button;
    this.markMw = markMw;
    this.tools = new DocumentInkTools(toolbar, () => {
      this.clearPending();
      this.eraserCursor = null;
      this.updateSelection(new Set());
    }, this.requestPaint, () => this.removeSelected());
    this.canvas.className = "mw-document-ink-overlay";
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.width = 0;
    this.canvas.height = 0;
    scroller.after(this.canvas);

    this.canvas.addEventListener("pointerdown", this.pointerDown);
    this.canvas.addEventListener("pointermove", this.pointerMove);
    this.canvas.addEventListener("pointerup", this.pointerUp);
    this.canvas.addEventListener("pointerleave", this.clearEraserCursor);
    this.canvas.addEventListener("pointercancel", this.pointerCancel);
    this.canvas.addEventListener("lostpointercapture", this.pointerCancel);
    this.canvas.addEventListener("wheel", this.wheel, { passive: false });
    scroller.addEventListener("scroll", this.requestPaint, { passive: true });
    window.addEventListener("keydown", this.keyDown, true);
    const resize = new ResizeObserver(this.requestPaint);
    resize.observe(scroller);
    resize.observe(view.dom);
    const appearance = new MutationObserver(this.requestPaint);
    appearance.observe(document.body, { attributeFilter: ["class", "style", "data-theme"] });
    appearance.observe(document.documentElement, { attributeFilter: ["class", "style", "data-theme"] });
    window.addEventListener("resize", this.requestPaint);
    window.visualViewport?.addEventListener("resize", this.requestPaint);
    this.watchDensity();
  }

  toggle(): void {
    if (!this.available) return;
    this.setDrawing(!this.drawing);
    this.focusEditorInPlace();
  }

  setAvailable(available: boolean): void {
    this.available = available;
    this.button.disabled = !available;
    this.canvas.hidden = !available;
    if (!available) {
      this.stopDensityPolling();
      this.setDrawing(false);
    }
    this.requestPaint();
  }

  refresh(documentId: string): void {
    if (this.documentId !== documentId) {
      this.documentId = documentId;
      this.setDrawing(false);
    }
    const doc = this.view.state.doc;
    if (this.documentContent !== doc.content) {
      this.clearPending();
      this.documentContent = doc.content;
      this.blocks = [];
      doc.forEach((node, position) => this.blocks.push({ node, position }));
    }
    if (this.selected.size) {
      const selected = new Set(getDocumentInk(doc)?.strokes.filter((stroke) => this.selected.has(stroke.id)).map((stroke) => stroke.id));
      if (selected.size !== this.selected.size) this.updateSelection(selected);
    }
    this.requestPaint();
  }

  private readonly watchDensity = (): void => {
    this.density = window.devicePixelRatio || 1;
    this.densityQuery?.removeEventListener("change", this.watchDensity);
    this.densityQuery = window.matchMedia?.("(resolution: " + this.density + "dppx)") ?? null;
    this.densityQuery?.addEventListener("change", this.watchDensity);
    this.requestPaint();
  };

  private readonly checkDensity = (): void => {
    if ((window.devicePixelRatio || 1) !== this.density) this.watchDensity();
  };

  private stopDensityPolling(): void {
    window.clearInterval(this.densityTimer);
    this.densityTimer = undefined;
  }

  private setDrawing(drawing: boolean): void {
    this.drawing = drawing;
    if (!drawing) {
      this.clearPending();
      this.eraserCursor = null;
      this.updateSelection(new Set());
    }
    this.canvas.classList.toggle("is-drawing", drawing);
    this.button.setAttribute("aria-pressed", String(drawing));
    this.tools.setVisible(drawing);
    this.requestPaint();
  }

  private focusEditorInPlace(): void {
    const { scrollTop, scrollLeft } = this.scroller;
    this.view.focus();
    if (this.scroller.scrollTop !== scrollTop) this.scroller.scrollTop = scrollTop;
    if (this.scroller.scrollLeft !== scrollLeft) this.scroller.scrollLeft = scrollLeft;
  }

  private readonly keyDown = (event: KeyboardEvent): void => {
    if (!this.drawing || event.isComposing) return;
    if (event.key === "Escape") {
      if (!this.tools.closePanel()) {
        this.setDrawing(false);
        this.focusEditorInPlace();
      }
    } else if (event.key === "Delete" && this.selected.size &&
      !(event.target instanceof HTMLElement && event.target.closest("input, select, textarea"))) {
      this.removeSelected();
    } else {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
  };

  private clearPending(): void {
    const gesture = this.pending;
    if (!gesture) return;
    this.pending = null;
    if (this.canvas.hasPointerCapture(gesture.pointerId)) this.canvas.releasePointerCapture(gesture.pointerId);
  }

  private updateSelection(selected: Set<string>): void {
    this.selected = selected;
    this.tools.setSelection(selected.size);
    this.requestPaint();
  }

  private blockRect(index: number): DOMRect | null {
    const block = this.blocks[index];
    const dom = block && this.view.nodeDOM(block.position);
    return dom instanceof Element ? dom.getBoundingClientRect() : null;
  }

  private signature(index: number): string | undefined {
    const node = this.blocks[index]?.node;
    if (!node) return undefined;
    let signature = this.signatures.get(node);
    if (signature === undefined) {
      signature = inkBlockSignature(node);
      this.signatures.set(node, signature);
    }
    return signature;
  }

  private closestBlock(y: number): number {
    let start = 0;
    let finish = this.blocks.length;
    while (start < finish) {
      const middle = (start + finish) >>> 1;
      if ((this.blockRect(middle)?.bottom ?? -Infinity) < y) start = middle + 1;
      else finish = middle;
    }
    const before = this.blockRect(start - 1);
    const after = this.blockRect(start);
    return !after || (before && y - before.bottom < after.top - y) ? start - 1 : start;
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

  private project(stroke: Pick<MwInkStroke, "segments">, cache: Map<number, DOMRect | null>): MwCanvasPoint[][] {
    return projectInkStroke(stroke, ({ block, signature }) => {
      if (signature !== this.signature(block)) return null;
      if (!cache.has(block)) cache.set(block, this.blockRect(block));
      const rect = cache.get(block);
      return rect ? { x: rect.left, y: rect.top } : null;
    });
  }

  private readonly pointerDown = (event: PointerEvent): void => {
    if (!this.drawing || event.button !== 0 || this.pending) return;
    event.preventDefault();
    const start = this.sample(event);
    const gesture: Gesture = {
      pointerId: event.pointerId, start, end: start, settings: this.tools.settings(), segments: [], erased: new Set(),
    };
    this.pending = gesture;
    this.updateGesture(gesture, start);
    if (event.isTrusted) this.canvas.setPointerCapture(event.pointerId);
    this.requestPaint();
  };

  private sample(event: PointerEvent, pressure = event.pointerType === "pen" ? event.pressure : event.pressure || 0.5): MwCanvasPoint {
    return { x: event.clientX, y: event.clientY, pressure: Math.max(0, Math.min(1, pressure)) };
  }

  private updateGesture(gesture: Gesture, sample: MwCanvasPoint): void {
    gesture.end = sample;
    switch (gesture.settings.tool) {
      case "pen-1":
      case "pen-2":
        this.recordPoint(gesture.segments, sample);
        break;
      case "eraser": {
        this.eraserCursor = sample;
        const cache = new Map<number, DOMRect | null>();
        for (const stroke of getDocumentInk(this.view.state.doc)?.strokes ?? []) {
          if (!gesture.erased.has(stroke.id) && this.project(stroke, cache).some((points) =>
            inkPathHitsPoint(points, sample.x, sample.y, (gesture.settings.style.width + (stroke.style?.width ?? 3)) / 2))) {
            gesture.erased.add(stroke.id);
          }
        }
        break;
      }
    }
  }

  private readonly pointerMove = (event: PointerEvent): void => {
    const gesture = this.pending;
    if (gesture?.pointerId !== event.pointerId) {
      if (this.drawing && !gesture && this.tools.settings().tool === "eraser") {
        this.eraserCursor = this.sample(event);
        this.requestPaint();
      }
      return;
    }
    const samples = event.getCoalescedEvents?.();
    for (const sample of samples?.length ? samples : [event]) this.updateGesture(gesture, this.sample(sample));
    this.requestPaint();
  };

  private readonly pointerUp = (event: PointerEvent): void => {
    const gesture = this.pending;
    if (gesture?.pointerId !== event.pointerId) return;
    event.preventDefault();
    this.updateGesture(gesture, this.sample(event, gesture.end.pressure));
    this.clearPending();
    const strokes = getDocumentInk(this.view.state.doc)?.strokes ?? [];
    if (gesture.settings.tool === "select") {
      const cache = new Map<number, DOMRect | null>();
      const rect = bounds(gesture.start, gesture.end);
      this.updateSelection(new Set(strokes.filter((stroke) =>
        this.project(stroke, cache).some((points) => inkPathIntersectsRect(points, rect))).map((stroke) => stroke.id)));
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
    this.requestPaint();
  };

  private readonly pointerCancel = (event: PointerEvent): void => {
    if (this.pending?.pointerId !== event.pointerId) return;
    this.clearPending();
    this.requestPaint();
  };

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
    const strokes = getDocumentInk(this.view.state.doc)?.strokes ?? [];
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

    context.setTransform(bitmapWidth / width, 0, 0, bitmapHeight / height, 0, 0);
    context.clearRect(0, 0, width, height);
    const origin = this.canvas.getBoundingClientRect();
    context.translate(-origin.left, -origin.top);
    const fallback: MwInkStyle = { color: getComputedStyle(this.canvas).color, width: 3, opacity: 1, cap: "round" };
    const cache = new Map<number, DOMRect | null>();
    for (const stroke of strokes) {
      if (this.pending?.erased.has(stroke.id)) continue;
      const paths = this.project(stroke, cache);
      const style = stroke.style ?? fallback;
      if (this.selected.has(stroke.id)) {
        const selection = this.tools.settings().style;
        paintStroke(context, paths, { ...style, color: selection.color, opacity: 0.3, width: style.width + 5 }, origin);
      }
      paintStroke(context, paths, style, origin);
    }

    const gesture = this.pending;
    if (gesture?.settings.tool === "select") {
      const rect = bounds(gesture.start, gesture.end);
      context.strokeStyle = gesture.settings.style.color;
      context.setLineDash([4, 3]);
      context.lineWidth = 1;
      context.strokeRect(rect.left, rect.top, rect.right - rect.left, rect.bottom - rect.top);
      context.setLineDash([]);
    } else if (gesture?.settings.tool === "shape") {
      paintStroke(context, [inkShapePoints(gesture.settings.shape, gesture.start, gesture.end)], gesture.settings.style, origin);
    } else if (gesture?.segments.length) {
      paintStroke(context, this.project(gesture, cache), gesture.settings.style, origin);
    }
    if (this.eraserCursor) {
      const { x, y } = this.eraserCursor;
      const { width, color } = (gesture?.settings ?? this.tools.settings()).style;
      context.beginPath();
      context.arc(x, y, width / 2, 0, Math.PI * 2);
      context.strokeStyle = color;
      context.lineWidth = 1;
      context.stroke();
    }
  }
}

function paintStroke(context: CanvasRenderingContext2D, paths: MwCanvasPoint[][], style: MwInkStyle, viewport: DOMRect): void {
  const outline = new Path2D();
  for (const points of paths) {
    if (points.every((p) => p.y < viewport.top - style.width) || points.every((p) => p.y > viewport.bottom + style.width)) continue;
    let previous: MwCanvasPoint | undefined;
    let previousRadius = 0;
    for (const point of points) {
      const radius = style.width * (0.5 + point.pressure) / 2;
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
      if (style.cap === "round") {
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
  context.save();
  context.fillStyle = style.color;
  context.globalAlpha = style.opacity;
  context.fill(outline);
  context.restore();
}
