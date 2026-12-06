import { snapToGrid } from "./hit-test";
import type { ShapeKind, UMLNode, UMLPoint } from "./model";

export type NodeBounds = Pick<UMLNode, "x" | "y" | "width" | "height">;

const handleDirections = {
  nw: { x: -1, y: -1, cursor: "nwse-resize" },
  n: { x: 0, y: -1, cursor: "ns-resize" },
  ne: { x: 1, y: -1, cursor: "nesw-resize" },
  e: { x: 1, y: 0, cursor: "ew-resize" },
  se: { x: 1, y: 1, cursor: "nwse-resize" },
  s: { x: 0, y: 1, cursor: "ns-resize" },
  sw: { x: -1, y: 1, cursor: "nesw-resize" },
  w: { x: -1, y: 0, cursor: "ew-resize" },
} as const;

export type ResizeDirection = keyof typeof handleDirections;
const directions = Object.keys(handleDirections) as ResizeDirection[];

const defaultMinimumSize = { width: 20, height: 20 };
// 图元有固定尺寸的部件时，为它们留出足够空间。
const minimumSizes: Partial<Record<ShapeKind, { width: number; height: number }>> = {
  uml_class: { width: 36, height: 54 },
  uml_interface: { width: 36, height: 52 },
  uml_component: { width: 30, height: 36 },
  uml_database: { width: 20, height: 32 },
  uml_actor: { width: 36, height: 72 },
  uml_lifeline: { width: 20, height: 40 },
};

export function drawNodeBounds(kind: ShapeKind, start: UMLPoint, end: UMLPoint, grid: number): NodeBounds {
  const x = snapToGrid(start.x, grid);
  const y = snapToGrid(start.y, grid);
  const min = minimumSizes[kind] ?? defaultMinimumSize;
  let width = Math.max(min.width, Math.abs(snapToGrid(end.x, grid) - x));
  let height = Math.max(min.height, Math.abs(snapToGrid(end.y, grid) - y));
  if (kind === "circle") width = height = Math.max(width, height);
  return { x: end.x < start.x ? x - width : x, y: end.y < start.y ? y - height : y, width, height };
}

function resizeBoundsFor(node: UMLNode): NodeBounds {
  const { x, y, width, height } = node;
  if (node.kind !== "circle") return { x, y, width, height };
  // 旧文档可能用长方形包围盒保存圆。把手对准实际显示的圆。
  const diameter = Math.min(width, height);
  return { x: x + (width - diameter) / 2, y: y + (height - diameter) / 2, width: diameter, height: diameter };
}

export function resizeHandlePoints(node: UMLNode) {
  const bounds = resizeBoundsFor(node);
  return directions.map((direction) => {
    const { x, y, cursor } = handleDirections[direction];
    return {
      direction,
      cursor,
      x: bounds.x + bounds.width * (x + 1) / 2,
      y: bounds.y + bounds.height * (y + 1) / 2,
    };
  });
}

export function hitResizeHandle(node: UMLNode, point: UMLPoint, tolerance: number) {
  let closest: ReturnType<typeof resizeHandlePoints>[number] | undefined;
  let distance = Math.min(tolerance, node.width / 4, node.height / 4);
  for (const handle of resizeHandlePoints(node)) {
    const candidate = Math.hypot(handle.x - point.x, handle.y - point.y);
    if (candidate > distance) continue;
    closest = handle;
    distance = candidate;
  }
  return closest;
}

export function resizeNodeBounds(node: UMLNode, direction: ResizeDirection, delta: UMLPoint, grid: number): NodeBounds | undefined {
  const bounds = resizeBoundsFor(node);
  const handle = handleDirections[direction];
  const min = minimumSizes[node.kind] ?? defaultMinimumSize;
  let width = resizeDimension(bounds.x, bounds.width, handle.x, delta.x, grid, min.width);
  let height = resizeDimension(bounds.y, bounds.height, handle.y, delta.y, grid, min.height);
  if (node.kind === "circle") {
    const useWidth = handle.x !== 0 && (handle.y === 0 || Math.abs(delta.x) >= Math.abs(delta.y));
    width = height = useWidth ? width : height;
  }
  if (width === bounds.width && height === bounds.height) return;
  return {
    x: bounds.x + (bounds.width - width) * (1 - handle.x) / 2,
    y: bounds.y + (bounds.height - height) * (1 - handle.y) / 2,
    width,
    height,
  };
}

function resizeDimension(origin: number, size: number, direction: -1 | 0 | 1, delta: number, grid: number, minimum: number): number {
  if (direction === 0 || delta === 0) return size;
  const edge = origin + (direction > 0 ? size : 0);
  const edgeDelta = snapToGrid(edge + delta, grid) - edge;
  if (edgeDelta * delta <= 0) return size;
  return Math.max(Math.min(size, minimum), size + edgeDelta * direction);
}
