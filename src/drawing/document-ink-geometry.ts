import type { MwInkSegment, MwInkStroke } from "./document-ink";
import type { MwCanvasPoint } from "./mw-canvas";

export type InkShapeKind = "line" | "rectangle" | "ellipse" | "arrow";

export interface InkRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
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
