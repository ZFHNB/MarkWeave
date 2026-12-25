import type { MwInkSegment, MwInkStroke } from "./document-ink";
import type { MwCanvasPoint } from "./mw-canvas";

export type InkShapeKind = "line" | "rectangle" | "ellipse" | "arrow";

export interface InkRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** 两个轴对齐包围盒是否相交（含容差扩展），用于视口与橡皮扫掠粗筛 */
export function inkRectsOverlap(a: InkRect, b: InkRect, padding = 0): boolean {
  return (
    a.right >= b.left - padding &&
    a.left <= b.right + padding &&
    a.bottom >= b.top - padding &&
    a.top <= b.bottom + padding
  );
}

/** A pen gesture stays continuous even when its blocks move by different amounts. */
export function projectInkStroke(
  stroke: Pick<MwInkStroke, "segments">,
  originFor: (segment: MwInkSegment) => { x: number; y: number } | null,
): MwCanvasPoint[][] {
  const paths: MwCanvasPoint[][] = [];
  let path: MwCanvasPoint[] = [];
  for (const segment of stroke.segments) {
    const origin = originFor(segment);
    if (!origin) {
      if (path.length) paths.push(path);
      path = [];
      continue;
    }
    for (const point of segment.points) {
      path.push({ x: origin.x + point.x, y: origin.y + point.y, pressure: point.pressure });
    }
  }
  if (path.length) paths.push(path);
  return paths;
}

export function inkPathHitsPoint(points: readonly MwCanvasPoint[], x: number, y: number, radius: number): boolean {
  const limit = radius * radius;
  return points.some((point, index) => {
    const previous = points[index - 1] ?? point;
    const dx = point.x - previous.x;
    const dy = point.y - previous.y;
    const squared = dx * dx + dy * dy;
    const ratio = squared ? Math.max(0, Math.min(1, ((x - previous.x) * dx + (y - previous.y) * dy) / squared)) : 0;
    return (x - previous.x - ratio * dx) ** 2 + (y - previous.y - ratio * dy) ** 2 <= limit;
  });
}

/**
 * 线段 a→b 是否从笔迹路径附近扫过（审查 P1-2：快速擦过细线也要命中）。
 *
 * 逐点检测在快速划动时会漏掉细线——采样点之间隔着很远的距离。
 * 这里取「本次扫掠线段与笔迹每条线段」的最短距离判定，
 * 用包围盒先粗筛，避免对整篇笔迹做 O(n) 精算。
 */
export function inkPathSweptBySegment(
  points: readonly MwCanvasPoint[],
  from: { x: number; y: number },
  to: { x: number; y: number },
  radius: number,
): boolean {
  if (!points.length) return false;
  const minX = Math.min(from.x, to.x) - radius;
  const maxX = Math.max(from.x, to.x) + radius;
  const minY = Math.min(from.y, to.y) - radius;
  const maxY = Math.max(from.y, to.y) + radius;
  // 包围盒粗筛：笔迹整体包围盒与扫掠包围盒无交集时才可安全跳过。
  // 注意不能逐点判断——线段可能从包围盒外穿过内部（如垂直线穿过水平笔迹）。
  let bx = Infinity, by = Infinity, bX = -Infinity, bY = -Infinity;
  for (const p of points) {
    if (p.x < bx) bx = p.x;
    if (p.x > bX) bX = p.x;
    if (p.y < by) by = p.y;
    if (p.y > bY) bY = p.y;
  }
  if (bX < minX || bx > maxX || bY < minY || by > maxY) return false;

  const limit = radius * radius;
  const segDistSq = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    // 两条线段的最近距离平方
    const d1x = to.x - from.x, d1y = to.y - from.y;
    const d2x = b.x - a.x, d2y = b.y - a.y;
    // 参数式求交：from + t*d1 = a + u*d2
    const denom = d1x * d2y - d1y * d2x;
    if (Math.abs(denom) > 1e-9) {
      const t = ((a.x - from.x) * d2y - (a.y - from.y) * d2x) / denom;
      const u = ((a.x - from.x) * d1y - (a.y - from.y) * d1x) / denom;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) return 0; // 相交
    }
    const pointSeg = (p: { x: number; y: number }, s1: { x: number; y: number }, s2: { x: number; y: number }) => {
      const vx = s2.x - s1.x, vy = s2.y - s1.y;
      const len2 = vx * vx + vy * vy;
      const t = len2 ? Math.max(0, Math.min(1, ((p.x - s1.x) * vx + (p.y - s1.y) * vy) / len2)) : 0;
      const dx = p.x - (s1.x + t * vx);
      const dy = p.y - (s1.y + t * vy);
      return dx * dx + dy * dy;
    };
    return Math.min(pointSeg(from, a, b), pointSeg(to, a, b), pointSeg(a, from, to), pointSeg(b, from, to));
  };

  for (let i = 0; i < points.length; i++) {
    const a = points[i - 1] ?? points[i];
    const b = points[i];
    if (segDistSq(a, b) <= limit) return true;
  }
  return false;
}

export function inkPathIntersectsRect(points: readonly MwCanvasPoint[], rect: InkRect): boolean {
  return points.some((end, index) => {
    const start = points[index - 1] ?? end;
    let enter = 0;
    let exit = 1;
    for (const [position, displacement, low, high] of [
      [start.x, end.x - start.x, rect.left, rect.right],
      [start.y, end.y - start.y, rect.top, rect.bottom],
    ]) {
      if (!displacement) {
        if (position < low || position > high) return false;
        continue;
      }
      const a = (low - position) / displacement;
      const b = (high - position) / displacement;
      enter = Math.max(enter, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      if (enter > exit) return false;
    }
    return true;
  });
}

/**
 * 笔迹是否**完全**落在矩形内（rnote 语义）。
 *
 * 早期用「相交即选中」，只框住笔迹一角也会被选中，误选率很高。
 * 现在要求全部点都在矩形内，符合「框住它」的直觉。
 */
export function inkPathInsideRect(
  points: readonly MwCanvasPoint[],
  rect: InkRect,
  tolerance = 0,
): boolean {
  if (!points.length) return false;
  return points.every(
    (p) =>
      p.x >= rect.left - tolerance &&
      p.x <= rect.right + tolerance &&
      p.y >= rect.top - tolerance &&
      p.y <= rect.bottom + tolerance,
  );
}

/** 射线法：点是否在多边形（套索路径）内 */
export function pointInPolygon(polygon: readonly MwCanvasPoint[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x, yi = polygon[i].y;
    const xj = polygon[j].x, yj = polygon[j].y;
    const intersects = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

/** 笔迹是否整条落在套索多边形内（rnote 语义） */
export function inkPathInsidePolygon(
  points: readonly MwCanvasPoint[],
  polygon: readonly MwCanvasPoint[],
  tolerance = 0,
): boolean {
  if (!points.length || polygon.length < 3) return false;
  return points.every((p) => {
    if (pointInPolygon(polygon, p.x, p.y)) return true;
    if (tolerance <= 0) return false;
    // 容差：点贴近多边形边时也算在内（避免逐点抖动导致漏选）
    return polygon.some((v, i) => {
      const prev = polygon[(i + polygon.length - 1) % polygon.length];
      return inkPathHitsPoint([prev, v], p.x, p.y, tolerance);
    });
  });
}

export function inkShapePoints(kind: InkShapeKind, start: MwCanvasPoint, end: MwCanvasPoint): MwCanvasPoint[] {
  const point = (x: number, y: number) => ({ x, y, pressure: 0.5 });
  const a = point(start.x, start.y);
  const b = point(end.x, end.y);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);

  if (!length) return [a];
  switch (kind) {
    case "line":
      return [a, b];
    case "rectangle":
      return [a, point(b.x, a.y), b, point(a.x, b.y), a];
    case "ellipse": {
      if (!dx || !dy) return [a, b];
      return Array.from({ length: 49 }, (_, index) => {
        const angle = index * Math.PI / 24;
        return point(a.x + dx * (1 + Math.cos(angle)) / 2, a.y + dy * (1 + Math.sin(angle)) / 2);
      });
    }
    case "arrow": {
      const head = Math.min(16, length / 3);
      const angle = Math.atan2(dy, dx);
      const wing = (offset: number) => point(
        b.x - head * Math.cos(angle + offset),
        b.y - head * Math.sin(angle + offset),
      );
      return [a, b, wing(0.55), b, wing(-0.55)];
    }
  }
}
