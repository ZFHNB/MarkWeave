/**
 * `.uml.json` 的解析与序列化。
 *
 * 读取必须容错：文件可能被外部工具编辑过、字段缺失、类型写错。
 * 这里做「尽量修复」而不是直接抛错——一个坏字段不应该让整张图打不开。
 */

import {
  UML_SCHEMA_VERSION,
  type ArrowHead,
  type ShapeKind,
  type UMLEdge,
  type UMLEndpoint,
  type UMLNode,
  type UMLDocument,
} from "./model";

const SHAPE_KINDS: ShapeKind[] = [
  "rectangle",
  "rounded",
  "ellipse",
  "circle",
  "diamond",
  "triangle",
  "parallelogram",
  "hexagon",
  "star",
  "note",
  "uml_class",
  "uml_interface",
  "uml_component",
  "uml_database",
  "uml_actor",
  "uml_lifeline",
];

const ARROW_HEADS: ArrowHead[] = ["none", "arrow", "triangle", "diamond"];

function num(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function parseEndpoint(raw: unknown, knownNodeIds: Set<string>): UMLEndpoint | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  if (obj.type === "node") {
    const nodeId = str(obj.nodeId);
    // 指向不存在的节点时丢弃这条连线，避免渲染出悬空箭头
    if (!nodeId || !knownNodeIds.has(nodeId)) return null;
    const port = obj.port;
    return {
      type: "node",
      nodeId,
      port:
        port === "top" || port === "right" || port === "bottom" || port === "left"
          ? port
          : undefined,
    };
  }

  if (obj.type === "point") {
    return { type: "point", x: num(obj.x, 0), y: num(obj.y, 0) };
  }

  return null;
}

function parseNode(raw: unknown, index: number): UMLNode | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  const kind = SHAPE_KINDS.includes(obj.kind as ShapeKind)
    ? (obj.kind as ShapeKind)
    : "rectangle";
  const id = str(obj.id) || `n${index}`;

  return {
    id,
    kind,
    x: num(obj.x, 0),
    y: num(obj.y, 0),
    width: Math.max(1, num(obj.width, 160)),
    height: Math.max(1, num(obj.height, 80)),
    fill: str(obj.fill),
    stroke: str(obj.stroke),
    text: str(obj.text),
    textAlign:
      obj.textAlign === "left" || obj.textAlign === "right" ? obj.textAlign : "center",
    fontSize: typeof obj.fontSize === "number" ? obj.fontSize : undefined,
    textColor: str(obj.textColor),
    strokeWidth: typeof obj.strokeWidth === "number" ? obj.strokeWidth : undefined,
    strokeStyle:
      obj.strokeStyle === "dashed" || obj.strokeStyle === "dotted"
        ? obj.strokeStyle
        : undefined,
    radius: typeof obj.radius === "number" ? obj.radius : undefined,
    rotation: typeof obj.rotation === "number" ? obj.rotation : undefined,
    linkTarget: str(obj.linkTarget)?.trim() || undefined,
  };
}

function parseEdge(raw: unknown, knownNodeIds: Set<string>, index: number): UMLEdge | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;

  const from = parseEndpoint(obj.from, knownNodeIds);
  const to = parseEndpoint(obj.to, knownNodeIds);
  if (!from || !to) return null;

  const style =
    obj.style === "dashed" || obj.style === "dotted" ? obj.style : "solid";
  const curve =
    obj.curve === "orthogonal" || obj.curve === "curve" ? obj.curve : "straight";
  const startHead = ARROW_HEADS.includes(obj.startHead as ArrowHead)
    ? (obj.startHead as ArrowHead)
    : "none";
  const endHead = ARROW_HEADS.includes(obj.endHead as ArrowHead)
    ? (obj.endHead as ArrowHead)
    : "arrow";

  const points = Array.isArray(obj.points)
    ? obj.points
        .map((p) => {
          if (!p || typeof p !== "object") return null;
          const point = p as Record<string, unknown>;
          return { x: num(point.x, 0), y: num(point.y, 0) };
        })
        .filter((p): p is { x: number; y: number } => p !== null)
    : undefined;

  return {
    id: str(obj.id) || `e${index}`,
    from,
    to,
    style,
    startHead,
    endHead,
    label: str(obj.label),
    curve,
    points: points && points.length > 0 ? points : undefined,
    stroke: str(obj.stroke),
  };
}

/**
 * 解析 `.uml.json`。
 *
 * 返回 `{ document, warnings }`：warnings 记录被修复/丢弃的条目，
 * 调用方可以选择提示用户（例如"有 2 条连线指向不存在的图形，已忽略"）。
 */
export function parseUMLDocument(raw: string | unknown): {
  document: UMLDocument;
  warnings: string[];
} {
  const warnings: string[] = [];
  let data: unknown = raw;

  if (typeof raw === "string") {
    try {
      data = JSON.parse(raw);
    } catch (err) {
      return {
        document: { version: UML_SCHEMA_VERSION, width: 1200, height: 800, nodes: [], edges: [] },
        warnings: ["JSON 解析失败：" + (err instanceof Error ? err.message : String(err))],
      };
    }
  }

  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      document: { version: UML_SCHEMA_VERSION, width: 1200, height: 800, nodes: [], edges: [] },
      warnings: ["内容不是有效的图形对象"],
    };
  }

  const obj = data as Record<string, unknown>;
  const version = num(obj.version, UML_SCHEMA_VERSION);
  if (version > UML_SCHEMA_VERSION) {
    warnings.push(`文件版本 ${version} 高于当前支持的 ${UML_SCHEMA_VERSION}，可能无法完整显示`);
  }

  const rawNodes = Array.isArray(obj.nodes) ? obj.nodes : [];
  const nodes = rawNodes
    .map((n, i) => parseNode(n, i))
    .filter((n): n is UMLNode => n !== null);
  if (nodes.length < rawNodes.length) {
    warnings.push(`忽略了 ${rawNodes.length - nodes.length} 个无效图形`);
  }

  // 去重 id：重复 id 会让连线指向歧义
  const seen = new Set<string>();
  const uniqueNodes = nodes.filter((n) => {
    if (seen.has(n.id)) {
      warnings.push(`图形 id 重复：${n.id}`);
      return false;
    }
    seen.add(n.id);
    return true;
  });

  const knownNodeIds = new Set(uniqueNodes.map((n) => n.id));
  const rawEdges = Array.isArray(obj.edges) ? obj.edges : [];
  const edges = rawEdges
    .map((e, i) => parseEdge(e, knownNodeIds, i))
    .filter((e): e is UMLEdge => e !== null);
  if (edges.length < rawEdges.length) {
    warnings.push(`忽略了 ${rawEdges.length - edges.length} 条无效连线`);
  }

  return {
    document: {
      version: UML_SCHEMA_VERSION,
      width: Math.max(1, num(obj.width, 1200)),
      height: Math.max(1, num(obj.height, 800)),
      showGrid: obj.showGrid !== false,
      nodes: uniqueNodes,
      edges,
    },
    warnings,
  };
}

/** 序列化为适合落盘的 JSON 文本（2 空格缩进，便于 diff 与外部编辑） */
export function serializeUMLDocument(doc: UMLDocument): string {
  const clean: UMLDocument = {
    version: UML_SCHEMA_VERSION,
    width: Math.round(doc.width),
    height: Math.round(doc.height),
    showGrid: doc.showGrid !== false,
    nodes: doc.nodes.map((n) => {
      // 只写有效字段，避免 undefined 变成 null 污染文件
      const out: UMLNode = {
        id: n.id,
        kind: n.kind,
        x: Math.round(n.x),
        y: Math.round(n.y),
        width: Math.round(n.width),
        height: Math.round(n.height),
      };
      if (n.text !== undefined) out.text = n.text;
      if (n.fill) out.fill = n.fill;
      if (n.stroke) out.stroke = n.stroke;
      if (n.textAlign && n.textAlign !== "center") out.textAlign = n.textAlign;
      if (typeof n.fontSize === "number" && n.fontSize !== 14) out.fontSize = n.fontSize;
      if (n.textColor) out.textColor = n.textColor;
      if (typeof n.strokeWidth === "number" && n.strokeWidth !== 2) out.strokeWidth = n.strokeWidth;
      if (n.strokeStyle && n.strokeStyle !== "solid") out.strokeStyle = n.strokeStyle;
      if (typeof n.radius === "number") out.radius = n.radius;
      if (typeof n.rotation === "number") out.rotation = n.rotation;
      if (n.linkTarget && n.linkTarget.trim()) out.linkTarget = n.linkTarget.trim();
      return out;
    }),
    edges: doc.edges.map((e) => {
      const out: UMLEdge = { id: e.id, from: e.from, to: e.to };
      if (e.style && e.style !== "solid") out.style = e.style;
      if (e.startHead && e.startHead !== "none") out.startHead = e.startHead;
      if (e.endHead && e.endHead !== "arrow") out.endHead = e.endHead;
      if (e.label) out.label = e.label;
      if (e.curve && e.curve !== "straight") out.curve = e.curve;
      if (e.points && e.points.length > 0) {
        out.points = e.points.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
      }
      if (e.stroke) out.stroke = e.stroke;
      return out;
    }),
  };
  return JSON.stringify(clean, null, 2);
}

/** 判断文本看起来是否是 UML 图形文件 */
export function looksLikeUMLDocument(raw: string): boolean {
  try {
    const data = JSON.parse(raw);
    return Boolean(data && typeof data === "object" && Array.isArray(data.nodes));
  } catch {
    return false;
  }
}
