/**
 * UML 图形的数据模型。
 *
 * 设计原则：
 * 1. **纯数据**——所有图形都是可 JSON 序列化的普通对象，不持有 DOM。
 *    `.uml.json` 文件就是这个结构的直接 dump，外部工具也能读写。
 * 2. **版本化**——`version` 字段用于未来的结构升级，读取时按版本分派。
 * 3. **与 Mermaid 完全独立**——两套数据结构、两套渲染器、两套文件，
 *    互不影响。Mermaid 仍是代码块，UML 是独立文件引用。
 *
 * 坐标单位是画布像素（1px = 1 单位），原点在左上角。
 */

/** 当前数据结构版本 */
export const UML_SCHEMA_VERSION = 1;

export type ShapeKind =
  | "rectangle"
  | "rounded"
  | "ellipse"
  | "circle"
  | "diamond"
  | "triangle"
  | "parallelogram"
  | "hexagon"
  | "star"
  | "note"
  | "uml_class"
  | "uml_interface"
  | "uml_component"
  | "uml_database"
  | "uml_actor"
  | "uml_lifeline";

export interface UMLPoint {
  x: number;
  y: number;
}

/** 图形节点 */
export interface UMLNode {
  id: string;
  kind: ShapeKind;
  /** 左上角坐标与尺寸（圆心/菱形等按包围盒计算） */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 填充色；空字符串表示跟随主题 */
  fill?: string;
  stroke?: string;
  /** 图形内文字 */
  text?: string;
  /** 文字相对图形的位置 */
  textAlign?: "left" | "center" | "right";
  /** 文字字号（px），缺省 14 */
  fontSize?: number;
  /** 文字颜色；空则跟随主题 */
  textColor?: string;
  /** 描边宽度，缺省 2 */
  strokeWidth?: number;
  /** 线型（节点描边） */
  strokeStyle?: "solid" | "dashed" | "dotted";
  /** 圆角半径（仅 rounded 与 generic 使用） */
  radius?: number;
  /** 旋转角度（度），当前仅存储不渲染 */
  rotation?: number;
  /** 绑定的笔记/章节锚点（用于图表即知识索引跳转与漂移检查） */
  linkTarget?: string;
}

export type ArrowHead = "none" | "arrow" | "triangle" | "diamond";

/** 连线端点：可以挂在节点上（自动跟随移动），也可以固定在画布坐标 */
export type UMLEndpoint =
  | { type: "node"; nodeId: string; port?: "top" | "right" | "bottom" | "left" }
  | { type: "point"; x: number; y: number };

/** 连线 */
export interface UMLEdge {
  id: string;
  from: UMLEndpoint;
  to: UMLEndpoint;
  /** 线型 */
  style?: "solid" | "dashed" | "dotted";
  /** 起止箭头 */
  startHead?: ArrowHead;
  endHead?: ArrowHead;
  /** 连线文字 */
  label?: string;
  /** 路径形态 */
  curve?: "straight" | "orthogonal" | "curve";
  /** 折点（相对画布坐标），目前仅供渲染与未来的拖拽编辑使用 */
  points?: UMLPoint[];
  stroke?: string;
}

/** 整个图形文档 */
export interface UMLDocument {
  version: number;
  /** 画布尺寸；渲染时用于设置 SVG viewBox */
  width: number;
  height: number;
  /** 背景网格开关（仅影响预览） */
  showGrid?: boolean;
  nodes: UMLNode[];
  edges: UMLEdge[];
}

/* ================= 构造与校验 ================= */

export function createEmptyDocument(width = 1200, height = 800): UMLDocument {
  return {
    version: UML_SCHEMA_VERSION,
    width,
    height,
    showGrid: true,
    nodes: [],
    edges: [],
  };
}

export function createNode(partial: Partial<UMLNode> & { kind: ShapeKind }): UMLNode {
  const width = partial.width ?? 160;
  const height = partial.height ?? 80;
  return {
    id: partial.id ?? makeId("n"),
    kind: partial.kind,
    x: partial.x ?? 0,
    y: partial.y ?? 0,
    width,
    height,
    fill: partial.fill,
    stroke: partial.stroke,
    text: partial.text,
    textAlign: partial.textAlign ?? "center",
    fontSize: partial.fontSize,
    textColor: partial.textColor,
    strokeWidth: partial.strokeWidth,
    strokeStyle: partial.strokeStyle,
    radius: partial.radius,
    rotation: partial.rotation,
    linkTarget: partial.linkTarget,
  };
}

export function createEdge(partial: Partial<UMLEdge> & { from: UMLEndpoint; to: UMLEndpoint }): UMLEdge {
  return {
    id: partial.id ?? makeId("e"),
    from: partial.from,
    to: partial.to,
    style: partial.style ?? "solid",
    startHead: partial.startHead ?? "none",
    endHead: partial.endHead ?? "arrow",
    label: partial.label,
    curve: partial.curve ?? "straight",
    points: partial.points,
    stroke: partial.stroke,
  };
}

let idCounter = 0;
function makeId(prefix: string): string {
  idCounter += 1;
  return `${prefix}${Date.now().toString(36)}${idCounter}`;
}

/** 供测试重置自增计数器 */
export function resetIdCounter(): void {
  idCounter = 0;
}
