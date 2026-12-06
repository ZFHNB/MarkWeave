/**
 * 画布命中测试：判断点击位置落在哪个图形/连线上。
 *
 * 纯几何计算，不依赖 DOM 事件；画布视图拿到指针坐标后调用这里。
 * 判定顺序是「连线优先于图形」——连线的可点击区域较窄，若先判图形，
 * 压在图形边缘的连线永远点不中。
 */

import type { UMLEdge, UMLNode, UMLPoint, UMLDocument } from "./model";
import { resolveEndpoint } from "./render";

export interface HitResult {
  kind: "node" | "edge";
  id: string;
  /** 距离命中目标的像素距离（越小越靠前） */
  distance: number;
}

/** 点到线段的距离 */
export function distanceToSegment(p: UMLPoint, a: UMLPoint, b: UMLPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);

  // 投影参数，钳制到 [0,1] 保证落在段内
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));

  const projX = a.x + t * dx;
  const projY = a.y + t * dy;
  return Math.hypot(p.x - projX, p.y - projY);
}

/** 点是否落在图形内（按包围盒判定，简单且足够） */
export function pointInNode(p: UMLPoint, node: UMLNode): boolean {
  return (
    p.x >= node.x &&
    p.x <= node.x + node.width &&
    p.y >= node.y &&
    p.y <= node.y + node.height
  );
}

/** 点到图形中心距离（用于多个图形重叠时选择最近的） */
function distanceToNodeCenter(p: UMLPoint, node: UMLNode): number {
  return Math.hypot(p.x - (node.x + node.width / 2), p.y - (node.y + node.height / 2));
}

/** 把连线展开成折线顶点序列 */
export function edgePolyline(edge: UMLEdge, nodes: Map<string, UMLNode>): UMLPoint[] {
  const from = resolveEndpoint(edge.from, nodes);
  const to = resolveEndpoint(edge.to, nodes);
  if (edge.points && edge.points.length > 0) return [from, ...edge.points, to];

  if (edge.curve === "orthogonal") {
    const midX = (from.x + to.x) / 2;
    return [
      from,
      { x: midX, y: from.y },
      { x: midX, y: to.y },
      to,
    ];
  }
  // 曲线按直线近似命中，视觉误差在可接受范围内
  return [from, to];
}

/** 点到连线的最短距离 */
export function distanceToEdge(
  p: UMLPoint,
  edge: UMLEdge,
  nodes: Map<string, UMLNode>
): number {
  const pts = edgePolyline(edge, nodes);
  let best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distanceToSegment(p, pts[i], pts[i + 1]);
    if (d < best) best = d;
  }
  return best;
}

export interface HitTestOptions {
  /** 连线命中的容差（像素） */
  edgeTolerance?: number;
  /** 原地编辑时优先命中画在连线上方的图形 */
  preferNodes?: boolean;
}

/**
 * 在给定点做命中测试。
 *
 * 返回 null 表示点了空白处。有多个候选时，连线优先；同类取最近。
 */
export function hitTest(
  point: UMLPoint,
  doc: UMLDocument,
  options: HitTestOptions = {}
): HitResult | null {
  if (options.preferNodes) {
    const node = hitNode(point, doc.nodes);
    if (node) return node;
  }
  const tolerance = options.edgeTolerance ?? 6;
  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));

  // 1. 连线优先（可点击区域窄，容易被图形覆盖）
  let bestEdge: HitResult | null = null;
  for (const edge of doc.edges) {
    const d = distanceToEdge(point, edge, nodes);
    if (d <= tolerance && (!bestEdge || d < bestEdge.distance)) {
      bestEdge = { kind: "edge", id: edge.id, distance: d };
    }
  }
  return bestEdge ?? (options.preferNodes ? null : hitNode(point, doc.nodes));
}

function hitNode(point: UMLPoint, nodes: UMLNode[]): HitResult | null {
  let bestNode: HitResult | null = null;
  for (const node of nodes) {
    if (!pointInNode(point, node)) continue;
    const d = distanceToNodeCenter(point, node);
    if (!bestNode || d < bestNode.distance) {
      bestNode = { kind: "node", id: node.id, distance: d };
    }
  }
  return bestNode;
}

/** 矩形框选：返回完全落在框内的图形 id（连线暂不参与框选） */
export function nodesInRect(
  doc: UMLDocument,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): string[] {
  const left = Math.min(x1, x2);
  const right = Math.max(x1, x2);
  const top = Math.min(y1, y2);
  const bottom = Math.max(y1, y2);

  return doc.nodes
    .filter(
      (n) =>
        n.x >= left &&
        n.x + n.width <= right &&
        n.y >= top &&
        n.y + n.height <= bottom
    )
    .map((n) => n.id);
}

/**
 * 拖拽吸附网格。
 *
 * `grid` 为 0 时返回原值（自由拖拽）。
 */
export function snapToGrid(value: number, grid: number): number {
  if (grid <= 0) return value;
  return Math.round(value / grid) * grid;
}

/** 连线端点吸附到图形最近的边 */
export function nearestPort(
  point: UMLPoint,
  node: UMLNode
): "top" | "right" | "bottom" | "left" {
  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;

  // 按方向分别算「到该边的距离」，取最近
  const candidates: { port: "top" | "right" | "bottom" | "left"; dist: number }[] = [
    { port: "top", dist: Math.abs(point.y - node.y) },
    { port: "bottom", dist: Math.abs(point.y - (node.y + node.height)) },
    { port: "left", dist: Math.abs(point.x - node.x) },
    { port: "right", dist: Math.abs(point.x - (node.x + node.width)) },
  ];

  // 点在图形内部时，用相对中心的方位判断
  if (pointInNode(point, node)) {
    const dx = point.x - cx;
    const dy = point.y - cy;
    if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? "right" : "left";
    return dy > 0 ? "bottom" : "top";
  }

  candidates.sort((a, b) => a.dist - b.dist);
  return candidates[0].port;
}

export type UMLPort = "top" | "right" | "bottom" | "left";

/** 根据两个图形相对方位自动选取最自然的一对连接端口（横向并排取 right->left，纵向堆叠取 bottom->top） */
export function smartConnectPorts(
  fromNode: UMLNode,
  toNode: UMLNode
): { fromPort: UMLPort; toPort: UMLPort } {
  const fromCx = fromNode.x + fromNode.width / 2;
  const fromCy = fromNode.y + fromNode.height / 2;
  const toCx = toNode.x + toNode.width / 2;
  const toCy = toNode.y + toNode.height / 2;

  const dx = toCx - fromCx;
  const dy = toCy - fromCy;

  // 若两者在水平方向明显分开或水平跨度大于垂直跨度，优先左右边对接
  const horizontalGap = Math.max(
    toNode.x - (fromNode.x + fromNode.width),
    fromNode.x - (toNode.x + toNode.width)
  );
  const verticalGap = Math.max(
    toNode.y - (fromNode.y + fromNode.height),
    fromNode.y - (toNode.y + toNode.height)
  );

  if (horizontalGap > verticalGap || (horizontalGap <= 0 && verticalGap <= 0 && Math.abs(dx) >= Math.abs(dy))) {
    return dx >= 0 ? { fromPort: "right", toPort: "left" } : { fromPort: "left", toPort: "right" };
  }
  return dy >= 0 ? { fromPort: "bottom", toPort: "top" } : { fromPort: "top", toPort: "bottom" };
}

/** 命中已选中连线的控制点/中点，用于拖动调整折点 */
export function hitEdgeWaypoint(
  point: UMLPoint,
  edge: UMLEdge,
  nodes: Map<string, UMLNode>,
  tolerance = 10
): { index: number; isNew: boolean; point: UMLPoint } | null {
  if (edge.points && edge.points.length > 0) {
    for (let i = 0; i < edge.points.length; i++) {
      const wp = edge.points[i];
      if (Math.hypot(point.x - wp.x, point.y - wp.y) <= tolerance) {
        return { index: i, isNew: false, point: wp };
      }
    }
  }
  const from = resolveEndpoint(edge.from, nodes);
  const to = resolveEndpoint(edge.to, nodes);
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  if (Math.hypot(point.x - mid.x, point.y - mid.y) <= tolerance) {
    return { index: 0, isNew: true, point: mid };
  }
  return null;
}
