/**
 * UML 画布的状态管理。
 *
 * 职责：
 * - 持有当前 UMLDocument
 * - 提供原子化的变更操作（增删图形、移动、连线）
 * - 维护撤销/重做历史
 *
 * 这里**只管数据**，不碰 DOM。渲染由画布视图订阅 `onChange` 完成，
 * 这样编辑逻辑可以纯函数化地单测，也便于将来接入协同编辑。
 */

import {
  createEdge,
  createNode,
  UML_SCHEMA_VERSION,
  type ShapeKind,
  type UMLEdge,
  type UMLEndpoint,
  type UMLNode,
  type UMLDocument,
} from "./model";

export interface HistoryEntry {
  document: UMLDocument;
  /** 产生这次变更的操作名，用于撤销提示 */
  label: string;
}

export interface EditorOptions {
  /** 历史栈上限，避免大文档长时间编辑占满内存 */
  maxHistory?: number;
  /** 文档变化时的回调 */
  onChange?: (doc: UMLDocument) => void;
}

/** 深拷贝文档（结构化克隆；图形数据不含函数，安全） */
export function cloneDocument(doc: UMLDocument): UMLDocument {
  return {
    version: doc.version,
    width: doc.width,
    height: doc.height,
    showGrid: doc.showGrid,
    nodes: doc.nodes.map((n) => ({ ...n })),
    edges: doc.edges.map((e) => ({
      ...e,
      from: { ...e.from },
      to: { ...e.to },
      points: e.points ? e.points.map((p) => ({ ...p })) : undefined,
    })),
  };
}

export class UMLEditorState {
  private doc: UMLDocument;
  private history: HistoryEntry[] = [];
  private future: HistoryEntry[] = [];
  private readonly maxHistory: number;
  private readonly onChange?: (doc: UMLDocument) => void;
  /** 是否处于批量操作中（批量期间不记录历史） */
  private batchDepth = 0;
  /** 脏标记：是否有未落盘的修改 */
  private dirty = false;

  constructor(initial: UMLDocument, options: EditorOptions = {}) {
    this.doc = cloneDocument(initial);
    this.maxHistory = Math.max(1, options.maxHistory ?? 100);
    this.onChange = options.onChange;
  }

  /* ================= 读取 ================= */

  getDocument(): UMLDocument {
    return this.doc;
  }

  getNode(id: string): UMLNode | undefined {
    return this.doc.nodes.find((n) => n.id === id);
  }

  getEdge(id: string): UMLEdge | undefined {
    return this.doc.edges.find((e) => e.id === id);
  }

  isDirty(): boolean {
    return this.dirty;
  }

  canUndo(): boolean {
    return this.history.length > 0;
  }

  canRedo(): boolean {
    return this.future.length > 0;
  }

  undoLabel(): string | null {
    return this.history.length > 0 ? this.history[this.history.length - 1].label : null;
  }

  redoLabel(): string | null {
    return this.future.length > 0 ? this.future[this.future.length - 1].label : null;
  }

  /* ================= 历史 ================= */

  /**
   * 记录一次变更前的快照。
   *
   * 在变更**之前**调用（保存旧状态），这样 undo 就是回退到这个快照。
   */
  private pushHistory(label: string): void {
    if (this.batchDepth > 0) return;
    this.history.push({ document: cloneDocument(this.doc), label });
    if (this.history.length > this.maxHistory) this.history.shift();
    // 新操作会清空重做栈
    this.future = [];
  }

  private emit(): void {
    this.dirty = true;
    this.onChange?.(this.doc);
  }

  undo(): boolean {
    const entry = this.history.pop();
    if (!entry) return false;
    this.future.push({ document: cloneDocument(this.doc), label: entry.label });
    this.doc = entry.document;
    this.dirty = true;
    this.onChange?.(this.doc);
    return true;
  }

  redo(): boolean {
    const entry = this.future.pop();
    if (!entry) return false;
    this.history.push({ document: cloneDocument(this.doc), label: entry.label });
    this.doc = entry.document;
    this.dirty = true;
    this.onChange?.(this.doc);
    return true;
  }

  /**
   * 批量操作：期间的多次变更只产生一条历史。
   * 用于「拖拽移动」「批量删除」这类连续动作。
   */
  batch<T>(label: string, fn: () => T): T {
    this.pushHistory(label);
    this.batchDepth += 1;
    try {
      return fn();
    } finally {
      this.batchDepth -= 1;
      this.emit();
    }
  }

  /** 保存成功后调用，清除脏标记并丢弃历史起点之外的状态 */
  markSaved(): void {
    this.dirty = false;
  }

  /* ================= 图形操作 ================= */

  addNode(partial: Parameters<typeof createNode>[0]): UMLNode {
    this.pushHistory(`添加${shapeLabel(partial.kind)}`);
    const node = createNode(partial);
    this.doc.nodes.push(node);
    this.emit();
    return node;
  }

  /** 更新图形属性；只覆盖传入的字段 */
  updateNode(id: string, patch: Partial<UMLNode>, label = "修改图形"): boolean {
    const index = this.doc.nodes.findIndex((n) => n.id === id);
    if (index === -1) return false;
    this.pushHistory(label);
    this.doc.nodes[index] = { ...this.doc.nodes[index], ...patch, id };
    this.emit();
    return true;
  }

  /** 不做历史记录的更新，供拖拽过程中高频调用 */
  updateNodeTransient(id: string, patch: Partial<UMLNode>): boolean {
    const index = this.doc.nodes.findIndex((n) => n.id === id);
    if (index === -1) return false;
    this.doc.nodes[index] = { ...this.doc.nodes[index], ...patch, id };
    this.dirty = true;
    this.onChange?.(this.doc);
    return true;
  }

  removeNode(id: string): boolean {
    const index = this.doc.nodes.findIndex((n) => n.id === id);
    if (index === -1) return false;
    this.pushHistory("删除图形");
    this.doc.nodes.splice(index, 1);
    // 连带删除挂在它上面的连线
    this.doc.edges = this.doc.edges.filter(
      (e) => !endpointRefsNode(e.from, id) && !endpointRefsNode(e.to, id)
    );
    this.emit();
    return true;
  }

  /* ================= 连线操作 ================= */

  addEdge(partial: Parameters<typeof createEdge>[0]): UMLEdge {
    this.pushHistory("添加连线");
    const edge = createEdge(partial);
    this.doc.edges.push(edge);
    this.emit();
    return edge;
  }

  updateEdge(id: string, patch: Partial<UMLEdge>, label = "修改连线"): boolean {
    const index = this.doc.edges.findIndex((e) => e.id === id);
    if (index === -1) return false;
    this.pushHistory(label);
    this.doc.edges[index] = { ...this.doc.edges[index], ...patch, id };
    this.emit();
    return true;
  }

  /** 不写历史的高频连线更新（用于拖动拐点控制点） */
  updateEdgeTransient(id: string, patch: Partial<UMLEdge>): boolean {
    const index = this.doc.edges.findIndex((e) => e.id === id);
    if (index === -1) return false;
    this.doc.edges[index] = { ...this.doc.edges[index], ...patch, id };
    this.dirty = true;
    this.onChange?.(this.doc);
    return true;
  }

  removeEdge(id: string): boolean {
    const index = this.doc.edges.findIndex((e) => e.id === id);
    if (index === -1) return false;
    this.pushHistory("删除连线");
    this.doc.edges.splice(index, 1);
    this.emit();
    return true;
  }

  /* ================= 画布 ================= */

  resize(width: number, height: number): void {
    this.pushHistory("调整画布尺寸");
    this.doc.width = Math.max(100, Math.round(width));
    this.doc.height = Math.max(100, Math.round(height));
    this.emit();
  }

  setGridVisible(visible: boolean): void {
    this.pushHistory(visible ? "显示网格" : "隐藏网格");
    this.doc.showGrid = visible;
    this.emit();
  }

  /** 整体替换文档（例如加载文件、外部修改重载） */
  replaceDocument(doc: UMLDocument, options: { keepHistory?: boolean } = {}): void {
    if (options.keepHistory !== false) this.pushHistory("载入图形");
    this.doc = cloneDocument(doc);
    this.dirty = false;
    this.onChange?.(this.doc);
  }

  /** 清空全部图形 */
  clear(): void {
    this.pushHistory("清空画布");
    this.doc.nodes = [];
    this.doc.edges = [];
    this.emit();
  }
}

function endpointRefsNode(endpoint: UMLEndpoint, nodeId: string): boolean {
  return endpoint.type === "node" && endpoint.nodeId === nodeId;
}

const SHAPE_LABELS: Record<ShapeKind, string> = {
  rectangle: "矩形",
  rounded: "圆角矩形",
  ellipse: "椭圆",
  circle: "圆",
  diamond: "菱形",
  triangle: "三角形",
  parallelogram: "平行四边形",
  hexagon: "六边形",
  star: "星形",
  note: "便签",
  uml_class: "UML 类",
  uml_interface: "UML 接口",
  uml_component: "UML 组件",
  uml_database: "数据库",
  uml_actor: "参与者",
  uml_lifeline: "时序生命线",
};

function shapeLabel(kind: ShapeKind): string {
  return SHAPE_LABELS[kind] ?? "图形";
}

/** 版本常量转发，便于调用方只 import 一处 */
export { UML_SCHEMA_VERSION };
