import {
  inkPathHitsPoint,
  inkPathInsideRect,
  inkPathSweptBySegment,
  inkRectsOverlap,
  inkShapePoints,
  type InkRect,
} from "./document-ink-geometry";
import {
  MW_CANVAS_DEFAULT_ZOOM,
  MW_CANVAS_MAX_ZOOM,
  MW_CANVAS_MIN_ZOOM,
  type MwCanvas,
  type MwCanvasCamera,
  type MwCanvasObject,
  type MwCanvasPoint,
  type MwCanvasShape,
  type MwCanvasStroke,
  type MwCanvasText,
} from "./mw-canvas";

export type { InkRect } from "./document-ink-geometry";

export type MwCanvasEraseMode = "partial" | "whole";

export interface CanvasPoint2D {
  x: number;
  y: number;
}

export interface CanvasTile {
  tx: number;
  ty: number;
  x: number;
  y: number;
  size: number;
}

export const DEFAULT_CANVAS_CAMERA: MwCanvasCamera = {
  x: 0,
  y: 0,
  zoom: MW_CANVAS_DEFAULT_ZOOM,
};

export const CANVAS_DEFAULT_TILE_SIZE = 256;
export const CANVAS_MAX_BACKING_PIXELS = 4_000_000;

export function clampCanvasZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return MW_CANVAS_DEFAULT_ZOOM;
  return Math.min(MW_CANVAS_MAX_ZOOM, Math.max(MW_CANVAS_MIN_ZOOM, zoom));
}

export function normalizeCamera(camera?: Partial<MwCanvasCamera> | null): MwCanvasCamera {
  if (!camera) return { ...DEFAULT_CANVAS_CAMERA };
  return {
    x: Number.isFinite(camera.x) ? Number(camera.x) : 0,
    y: Number.isFinite(camera.y) ? Number(camera.y) : 0,
    zoom: clampCanvasZoom(camera.zoom ?? MW_CANVAS_DEFAULT_ZOOM),
  };
}

export function worldToScreen(point: CanvasPoint2D, camera: MwCanvasCamera): CanvasPoint2D {
  return {
    x: (point.x - camera.x) * camera.zoom,
    y: (point.y - camera.y) * camera.zoom,
  };
}

export function screenToWorld(point: CanvasPoint2D, camera: MwCanvasCamera): CanvasPoint2D {
  const zoom = clampCanvasZoom(camera.zoom);
  return {
    x: point.x / zoom + camera.x,
    y: point.y / zoom + camera.y,
  };
}

/** 指下缩放：保持 screenAnchor 处的世界坐标点缩放前后不动 */
export function zoomCameraAt(
  camera: MwCanvasCamera,
  screenAnchor: CanvasPoint2D,
  targetZoom: number,
): MwCanvasCamera {
  const currentZoom = clampCanvasZoom(camera.zoom);
  const nextZoom = clampCanvasZoom(targetZoom);
  const worldAnchorX = screenAnchor.x / currentZoom + camera.x;
  const worldAnchorY = screenAnchor.y / currentZoom + camera.y;
  return {
    x: worldAnchorX - screenAnchor.x / nextZoom,
    y: worldAnchorY - screenAnchor.y / nextZoom,
    zoom: nextZoom,
  };
}

export function panCameraByScreenDelta(
  camera: MwCanvasCamera,
  dxScreen: number,
  dyScreen: number,
): MwCanvasCamera {
  const zoom = clampCanvasZoom(camera.zoom);
  return {
    x: camera.x - dxScreen / zoom,
    y: camera.y - dyScreen / zoom,
    zoom,
  };
}

export function viewportWorldRect(
  camera: MwCanvasCamera,
  viewportWidth: number,
  viewportHeight: number,
): InkRect {
  const zoom = clampCanvasZoom(camera.zoom);
  const w = Math.max(1, viewportWidth) / zoom;
  const h = Math.max(1, viewportHeight) / zoom;
  return {
    left: camera.x,
    top: camera.y,
    right: camera.x + w,
    bottom: camera.y + h,
  };
}

/** 限制底层位图总像素数，防止超高分屏/极大画布内存膨胀 */
export function computeBackingSize(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  maxPixels = CANVAS_MAX_BACKING_PIXELS,
): { width: number; height: number; scale: number } {
  const safeW = Math.max(1, cssWidth);
  const safeH = Math.max(1, cssHeight);
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const rawPixels = safeW * safeDpr * safeH * safeDpr;
  const scale = rawPixels > maxPixels ? safeDpr * Math.sqrt(maxPixels / rawPixels) : safeDpr;
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
    scale,
  };
}

/** 计算当前世界视口覆盖的可见分块，供按视口裁剪与网点对齐使用 */
export function computeVisibleTiles(
  worldRect: InkRect,
  tileSize = CANVAS_DEFAULT_TILE_SIZE,
): { tileSize: number; minTx: number; maxTx: number; minTy: number; maxTy: number; tiles: CanvasTile[] } {
  const size = Math.max(32, tileSize);
  const minTx = Math.floor(worldRect.left / size);
  const maxTx = Math.floor(worldRect.right / size);
  const minTy = Math.floor(worldRect.top / size);
  const maxTy = Math.floor(worldRect.bottom / size);
  const tiles: CanvasTile[] = [];
  for (let ty = minTy; ty <= maxTy; ty++) {
    for (let tx = minTx; tx <= maxTx; tx++) {
      tiles.push({ tx, ty, x: tx * size, y: ty * size, size });
    }
  }
  return { tileSize: size, minTx, maxTx, minTy, maxTy, tiles };
}

/** 随缩放自适应背景点阵步长，缩小浏览时自动合并格点 */
export function computeGridStepWorld(zoom: number, baseStep = 24): number {
  let step = baseStep;
  const safeZoom = clampCanvasZoom(zoom);
  while (step * safeZoom < 14) step *= 2;
  while (step * safeZoom > 96 && step > baseStep / 2) step /= 2;
  return step;
}

export function canvasShapePoints(shape: MwCanvasShape): MwCanvasPoint[] {
  const kind = shape.kind === "rect" ? "rectangle" : shape.kind;
  return inkShapePoints(
    kind,
    { x: shape.x1, y: shape.y1, pressure: 0.5 },
    { x: shape.x2, y: shape.y2, pressure: 0.5 },
  );
}

export function canvasStrokeBounds(stroke: MwCanvasStroke): InkRect | null {
  if (!stroke.points.length) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const p of stroke.points) {
    if (p.x < left) left = p.x;
    if (p.y < top) top = p.y;
    if (p.x > right) right = p.x;
    if (p.y > bottom) bottom = p.y;
  }
  const pad = Math.max(2, (stroke.width ?? 4) / 2);
  return { left: left - pad, top: top - pad, right: right + pad, bottom: bottom + pad };
}

export function canvasShapeBounds(shape: MwCanvasShape): InkRect {
  const pad = Math.max(2, (shape.width ?? 2.5) / 2);
  let left = Math.min(shape.x1, shape.x2);
  let right = Math.max(shape.x1, shape.x2);
  let top = Math.min(shape.y1, shape.y2);
  let bottom = Math.max(shape.y1, shape.y2);
  if (shape.kind === "arrow") {
    for (const p of canvasShapePoints(shape)) {
      if (p.x < left) left = p.x;
      if (p.x > right) right = p.x;
      if (p.y < top) top = p.y;
      if (p.y > bottom) bottom = p.y;
    }
  }
  return { left: left - pad, top: top - pad, right: right + pad, bottom: bottom + pad };
}

export function canvasTextBounds(textObj: MwCanvasText): InkRect {
  const fontSize = textObj.fontSize ?? 14;
  const lines = (textObj.text || " ").split(/\r?\n/);
  const longest = lines.reduce((max, line) => {
    let units = 0;
    for (const ch of line) units += ch.charCodeAt(0) > 127 ? 1 : 0.6;
    return Math.max(max, units);
  }, 1);
  const width = Math.max(24, longest * fontSize + 8);
  const height = Math.max(fontSize * 1.4, lines.length * fontSize * 1.4 + 4);
  return {
    left: textObj.x,
    top: textObj.y,
    right: textObj.x + width,
    bottom: textObj.y + height,
  };
}

export function canvasObjectBounds(object: MwCanvasObject): InkRect | null {
  switch (object.type) {
    case "stroke":
      return canvasStrokeBounds(object);
    case "shape":
      return canvasShapeBounds(object);
    case "text":
      return canvasTextBounds(object);
  }
}

export function computeCanvasContentBounds(objects: readonly MwCanvasObject[]): InkRect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const object of objects) {
    const rect = canvasObjectBounds(object);
    if (!rect) continue;
    if (rect.left < left) left = rect.left;
    if (rect.top < top) top = rect.top;
    if (rect.right > right) right = rect.right;
    if (rect.bottom > bottom) bottom = rect.bottom;
  }
  return Number.isFinite(left) ? { left, top, right, bottom } : null;
}

/** 适配全图：把所有对象包围盒居中放入当前视口并钳制缩放范围 */
export function fitCameraToContent(
  objects: readonly MwCanvasObject[],
  viewportWidth: number,
  viewportHeight: number,
  padding = 36,
): MwCanvasCamera {
  const bounds = computeCanvasContentBounds(objects);
  if (!bounds) return { ...DEFAULT_CANVAS_CAMERA };
  const vw = Math.max(64, viewportWidth);
  const vh = Math.max(64, viewportHeight);
  const bw = Math.max(1, bounds.right - bounds.left);
  const bh = Math.max(1, bounds.bottom - bounds.top);
  const availW = Math.max(24, vw - padding * 2);
  const availH = Math.max(24, vh - padding * 2);
  const zoom = clampCanvasZoom(Math.min(2, Math.min(availW / bw, availH / bh)));
  const centerX = (bounds.left + bounds.right) / 2;
  const centerY = (bounds.top + bounds.bottom) / 2;
  return {
    x: centerX - vw / (2 * zoom),
    y: centerY - vh / (2 * zoom),
    zoom,
  };
}

/** 当指针拖动贴近或超出视口边缘时返回平滑平移量（CSS 像素） */
export function edgePanDeltaForPoint(
  screenPoint: CanvasPoint2D,
  viewportWidth: number,
  viewportHeight: number,
  margin = 20,
  step = 10,
): { dx: number; dy: number } {
  let dx = 0;
  let dy = 0;
  if (screenPoint.x < margin) dx = step;
  else if (screenPoint.x > viewportWidth - margin) dx = -step;
  if (screenPoint.y < margin) dy = step;
  else if (screenPoint.y > viewportHeight - margin) dy = -step;
  return { dx, dy };
}

export function translateCanvasObject<T extends MwCanvasObject>(object: T, dx: number, dy: number): T {
  switch (object.type) {
    case "stroke":
      return {
        ...object,
        points: object.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })),
      };
    case "text":
      return {
        ...object,
        x: object.x + dx,
        y: object.y + dy,
      };
    case "shape":
      return {
        ...object,
        x1: object.x1 + dx,
        y1: object.y1 + dy,
        x2: object.x2 + dx,
        y2: object.y2 + dy,
      };
  }
}

export function canvasObjectHitsPoint(
  object: MwCanvasObject,
  wx: number,
  wy: number,
  toleranceWorld: number,
): boolean {
  const bounds = canvasObjectBounds(object);
  if (!bounds) return false;
  const ptBox: InkRect = { left: wx, top: wy, right: wx, bottom: wy };
  if (!inkRectsOverlap(bounds, ptBox, toleranceWorld)) return false;
  switch (object.type) {
    case "stroke":
      return inkPathHitsPoint(object.points, wx, wy, toleranceWorld + (object.width ?? 3) / 2);
    case "shape":
      return inkPathHitsPoint(canvasShapePoints(object), wx, wy, toleranceWorld + (object.width ?? 2.5) / 2);
    case "text":
      return true;
  }
}

export function canvasObjectInsideRect(object: MwCanvasObject, rect: InkRect, padding = 0): boolean {
  switch (object.type) {
    case "stroke":
      return inkPathInsideRect(object.points, rect, padding);
    case "shape":
      return inkPathInsideRect(canvasShapePoints(object), rect, padding);
    case "text": {
      const b = canvasTextBounds(object);
      return (
        b.left >= rect.left - padding &&
        b.right <= rect.right + padding &&
        b.top >= rect.top - padding &&
        b.bottom <= rect.bottom + padding
      );
    }
  }
}

/** 轻量空间网格索引：大规模自由画布下加速视口绘制、点选与橡皮命中 */
export class CanvasSpatialGrid {
  readonly cellSize: number;
  private cells = new Map<string, number[]>();

  constructor(objects: readonly MwCanvasObject[], cellSize = CANVAS_DEFAULT_TILE_SIZE) {
    this.cellSize = Math.max(32, cellSize);
    this.rebuild(objects);
  }

  rebuild(objects: readonly MwCanvasObject[]): void {
    this.cells.clear();
    for (let i = 0; i < objects.length; i++) {
      const bounds = canvasObjectBounds(objects[i]);
      if (!bounds) continue;
      const minX = Math.floor(bounds.left / this.cellSize);
      const maxX = Math.floor(bounds.right / this.cellSize);
      const minY = Math.floor(bounds.top / this.cellSize);
      const maxY = Math.floor(bounds.bottom / this.cellSize);
      for (let cy = minY; cy <= maxY; cy++) {
        for (let cx = minX; cx <= maxX; cx++) {
          const key = `${cx}:${cy}`;
          const bucket = this.cells.get(key);
          if (bucket) bucket.push(i);
          else this.cells.set(key, [i]);
        }
      }
    }
  }

  queryIndices(rect: InkRect, padding = 0): number[] {
    const minX = Math.floor((rect.left - padding) / this.cellSize);
    const maxX = Math.floor((rect.right + padding) / this.cellSize);
    const minY = Math.floor((rect.top - padding) / this.cellSize);
    const maxY = Math.floor((rect.bottom + padding) / this.cellSize);
    const seen = new Set<number>();
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.cells.get(`${cx}:${cy}`);
        if (!bucket) continue;
        for (const index of bucket) seen.add(index);
      }
    }
    return [...seen].sort((a, b) => a - b);
  }
}

function segmentCircleHitInterval(
  p0: CanvasPoint2D,
  p1: CanvasPoint2D,
  center: CanvasPoint2D,
  radius: number,
): [number, number] | null {
  const dx = p1.x - p0.x;
  const dy = p1.y - p0.y;
  const fx = p0.x - center.x;
  const fy = p0.y - center.y;
  const a = dx * dx + dy * dy;
  const r2 = radius * radius;
  if (a <= 1e-12) return fx * fx + fy * fy <= r2 ? [0, 1] : null;
  const b = 2 * (fx * dx + fy * dy);
  const c = fx * fx + fy * fy - r2;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const sqrtDisc = Math.sqrt(disc);
  const lo = Math.max(0, (-b - sqrtDisc) / (2 * a));
  const hi = Math.min(1, (-b + sqrtDisc) / (2 * a));
  return lo <= hi ? [lo, hi] : null;
}

function clipLinearRange(
  lo0: number,
  hi0: number,
  value0: number,
  delta: number,
  minBound: number,
  maxBound: number,
): [number, number] | null {
  if (Math.abs(delta) <= 1e-12) {
    return value0 >= minBound && value0 <= maxBound ? [lo0, hi0] : null;
  }
  const tA = (minBound - value0) / delta;
  const tB = (maxBound - value0) / delta;
  const lo = Math.max(lo0, Math.min(tA, tB));
  const hi = Math.min(hi0, Math.max(tA, tB));
  return lo <= hi ? [lo, hi] : null;
}

/**
 * 线段 p0→p1 与扫掠胶囊（中心线段 e0→e1 扩展 radius）相交的参数区间 [t0, t1] ⊆ [0, 1]。
 * 由于胶囊为凸集，交集必为空或单闭区间；按头圆、尾圆与中间矩形三段凸包求精确并集。
 */
export function segmentCapsuleHitInterval(
  p0: CanvasPoint2D,
  p1: CanvasPoint2D,
  e0: CanvasPoint2D,
  e1: CanvasPoint2D,
  radius: number,
): [number, number] | null {
  const hits: [number, number][] = [];
  const head = segmentCircleHitInterval(p0, p1, e0, radius);
  if (head) hits.push(head);

  const ex = e1.x - e0.x;
  const ey = e1.y - e0.y;
  const len = Math.hypot(ex, ey);
  if (len > 1e-9) {
    const tail = segmentCircleHitInterval(p0, p1, e1, radius);
    if (tail) hits.push(tail);
    const ux = ex / len;
    const uy = ey / len;
    const nx = -uy;
    const ny = ux;
    const dx = p1.x - p0.x;
    const dy = p1.y - p0.y;
    const fx = p0.x - e0.x;
    const fy = p0.y - e0.y;
    const axial = clipLinearRange(0, 1, fx * ux + fy * uy, dx * ux + dy * uy, 0, len);
    if (axial) {
      const perp = clipLinearRange(axial[0], axial[1], fx * nx + fy * ny, dx * nx + dy * ny, -radius, radius);
      if (perp) hits.push(perp);
    }
  }
  if (!hits.length) return null;
  let lo = 1;
  let hi = 0;
  for (const [a, b] of hits) {
    if (a < lo) lo = a;
    if (b > hi) hi = b;
  }
  return lo <= hi ? [lo, hi] : null;
}

function lerpPoint(a: MwCanvasPoint, b: MwCanvasPoint, t: number): MwCanvasPoint {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    pressure: Math.max(0, Math.min(1, a.pressure + (b.pressure - a.pressure) * t)),
  };
}

function polylineLength(points: readonly MwCanvasPoint[]): number {
  let len = 0;
  for (let i = 1; i < points.length; i++) {
    len += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  return len;
}

function appendUniquePoint(list: MwCanvasPoint[], point: MwCanvasPoint): void {
  const last = list[list.length - 1];
  if (!last || Math.hypot(point.x - last.x, point.y - last.y) > 1e-4) {
    list.push(point);
  }
}

/**
 * 局部橡皮：沿扫掠线段 from→to 对单条笔迹做精确拆段，保留未擦除部分与原有样式/压感插值。
 */
export function splitStrokeBySweptSegment(
  stroke: MwCanvasStroke,
  from: CanvasPoint2D,
  to: CanvasPoint2D,
  eraserRadiusWorld: number,
  createId: () => string,
): { strokes: MwCanvasStroke[]; changed: boolean } {
  const points = stroke.points;
  if (!points.length) return { strokes: [], changed: true };

  const halfStroke = stroke.width !== undefined ? stroke.width / 2 : 2;
  const radius = Math.max(1, eraserRadiusWorld + halfStroke);
  const bounds = canvasStrokeBounds(stroke);
  const sweepBox: InkRect = {
    left: Math.min(from.x, to.x),
    top: Math.min(from.y, to.y),
    right: Math.max(from.x, to.x),
    bottom: Math.max(from.y, to.y),
  };
  if (bounds && !inkRectsOverlap(bounds, sweepBox, radius + 1)) {
    return { strokes: [stroke], changed: false };
  }

  if (points.length === 1) {
    const hit = inkPathSweptBySegment(points, from, to, radius);
    return hit ? { strokes: [], changed: true } : { strokes: [stroke], changed: false };
  }

  const chunks: MwCanvasPoint[][] = [];
  let current: MwCanvasPoint[] = [];
  let anyHit = false;
  const flushChunk = () => {
    if (current.length >= 2 && polylineLength(current) >= 0.5) {
      chunks.push(current);
    }
    current = [];
  };

  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const hit = segmentCapsuleHitInterval(a, b, from, to, radius);
    if (!hit) {
      if (current.length === 0) appendUniquePoint(current, a);
      appendUniquePoint(current, b);
      continue;
    }
    const [t0, t1] = hit;
    const meaningfulCut = t1 - t0 > 1e-4 || t0 <= 1e-4 || t1 >= 1 - 1e-4;
    if (!meaningfulCut) {
      if (current.length === 0) appendUniquePoint(current, a);
      appendUniquePoint(current, b);
      continue;
    }
    anyHit = true;
    if (t0 > 1e-4) {
      if (current.length === 0) appendUniquePoint(current, a);
      appendUniquePoint(current, lerpPoint(a, b, t0));
    }
    flushChunk();
    if (t1 < 1 - 1e-4) {
      appendUniquePoint(current, lerpPoint(a, b, t1));
      appendUniquePoint(current, b);
    }
  }
  flushChunk();

  if (!anyHit) return { strokes: [stroke], changed: false };

  const stylePatch: Partial<MwCanvasStroke> = {};
  if (stroke.color !== undefined) stylePatch.color = stroke.color;
  if (stroke.width !== undefined) stylePatch.width = stroke.width;
  if (stroke.opacity !== undefined) stylePatch.opacity = stroke.opacity;

  const out: MwCanvasStroke[] = chunks.map((chunkPoints, index) => ({
    id: index === 0 ? stroke.id : createId(),
    type: "stroke",
    points: chunkPoints,
    ...stylePatch,
  }));
  return { strokes: out, changed: true };
}

export function shapeSweptBySegment(
  shape: MwCanvasShape,
  from: CanvasPoint2D,
  to: CanvasPoint2D,
  eraserRadiusWorld: number,
): boolean {
  const halfStroke = shape.width !== undefined ? shape.width / 2 : 1.5;
  const radius = Math.max(1, eraserRadiusWorld + halfStroke);
  return inkPathSweptBySegment(canvasShapePoints(shape), from, to, radius);
}

/** 橡皮擦除对象列表（支持「局部拆段」与「整笔删除」两种模式，文字对象保留不被橡皮误删） */
export function eraseCanvasObjects(
  objects: readonly MwCanvasObject[],
  from: CanvasPoint2D,
  to: CanvasPoint2D,
  eraserRadiusWorld: number,
  mode: MwCanvasEraseMode,
  createId: () => string,
): { objects: MwCanvasObject[]; changed: boolean } {
  const next: MwCanvasObject[] = [];
  let changed = false;
  const sweepBox: InkRect = {
    left: Math.min(from.x, to.x),
    top: Math.min(from.y, to.y),
    right: Math.max(from.x, to.x),
    bottom: Math.max(from.y, to.y),
  };

  for (const object of objects) {
    if (object.type === "text") {
      next.push(object);
      continue;
    }
    if (object.type === "shape") {
      const bounds = canvasShapeBounds(object);
      if (inkRectsOverlap(bounds, sweepBox, eraserRadiusWorld + 2) &&
          shapeSweptBySegment(object, from, to, eraserRadiusWorld)) {
        changed = true;
        continue;
      }
      next.push(object);
      continue;
    }
    const radius = Math.max(1, eraserRadiusWorld + (object.width ?? 4) / 2);
    const bounds = canvasStrokeBounds(object);
    if (!bounds || !inkRectsOverlap(bounds, sweepBox, radius + 1)) {
      next.push(object);
      continue;
    }
    if (mode === "whole") {
      if (inkPathSweptBySegment(object.points, from, to, radius)) {
        changed = true;
        continue;
      }
      next.push(object);
      continue;
    }
    const split = splitStrokeBySweptSegment(object, from, to, eraserRadiusWorld, createId);
    if (split.changed) changed = true;
    next.push(...split.strokes);
  }
  return { objects: changed ? next : [...objects], changed };
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 导出独立 HTML / PDF 时将自由画布对象渲染为紧凑自包含 SVG */
export function mwCanvasToSvg(scene: MwCanvas): string {
  const bounds = computeCanvasContentBounds(scene.objects);
  if (!bounds) {
    return `<svg class="mw-canvas-export-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 120" width="720" height="120" role="img" aria-label="空白绘图块"></svg>`;
  }
  const pad = 24;
  const vx = Math.round((bounds.left - pad) * 100) / 100;
  const vy = Math.round((bounds.top - pad) * 100) / 100;
  const vw = Math.max(120, Math.round((bounds.right - bounds.left + pad * 2) * 100) / 100);
  const vh = Math.max(80, Math.round((bounds.bottom - bounds.top + pad * 2) * 100) / 100);

  const elements: string[] = [];
  for (const obj of scene.objects) {
    if (obj.type === "stroke") {
      const color = escapeXml(obj.color || "currentColor");
      const opacity = obj.opacity !== undefined && obj.opacity < 1 ? ` opacity="${obj.opacity}"` : "";
      if (obj.points.length === 1) {
        const p = obj.points[0];
        const r = obj.width !== undefined ? obj.width * (0.45 + p.pressure * 0.55) / 2 : 0.6 + p.pressure * 1.8;
        elements.push(`<circle cx="${p.x}" cy="${p.y}" r="${r.toFixed(2)}" fill="${color}"${opacity} />`);
      } else {
        const avgPressure = obj.points.reduce((s, p) => s + p.pressure, 0) / obj.points.length;
        const w = obj.width !== undefined ? obj.width * (0.45 + avgPressure * 0.55) : 1.2 + avgPressure * 3.6;
        const d = obj.points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");
        elements.push(
          `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w.toFixed(2)}" stroke-linecap="round" stroke-linejoin="round"${opacity} />`,
        );
      }
    } else if (obj.type === "shape") {
      const color = escapeXml(obj.color || "currentColor");
      const w = obj.width ?? 2.5;
      const opacity = obj.opacity !== undefined && obj.opacity < 1 ? ` opacity="${obj.opacity}"` : "";
      const pts = canvasShapePoints(obj);
      const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ");
      elements.push(
        `<path d="${d}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${opacity} />`,
      );
    } else if (obj.type === "text") {
      const color = escapeXml(obj.color || "currentColor");
      const fs = obj.fontSize ?? 14;
      const lines = obj.text.split(/\r?\n/);
      const tspans = lines
        .map((line, i) => `<tspan x="${obj.x}" dy="${i === 0 ? 0 : fs * 1.4}">${escapeXml(line || " ")}</tspan>`)
        .join("");
      elements.push(
        `<text x="${obj.x}" y="${obj.y + fs}" font-size="${fs}" fill="${color}" font-family="system-ui, -apple-system, sans-serif">${tspans}</text>`,
      );
    }
  }
  return `<svg class="mw-canvas-export-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${vx} ${vy} ${vw} ${vh}" width="${vw}" height="${vh}" role="img" aria-label="绘图块">${elements.join("")}</svg>`;
}
