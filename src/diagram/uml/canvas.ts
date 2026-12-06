/**
 * UML 画布视图：把 EditorState 的渲染与指针交互连起来。
 *
 * 分工：
 * - EditorState 负责数据与历史
 * - render.ts 负责 SVG 字符串
 * - 这里只做「挂载/重绘/事件分发」，不实现业务规则
 *
 * 重绘策略：整块替换 innerHTML。UML 图通常只有几十个图形，
 * 全量重绘比维护增量补丁简单可靠；拖动时用 rAF 合并帧避免抖动。
 */

import { createNode, type ShapeKind, type UMLDocument, type UMLNode, type UMLPoint } from "./model";
import { nodeDisplayText, renderUMLToSVG, resolveEndpoint, themeFor } from "./render";
import {
  hitEdgeWaypoint,
  hitTest,
  nearestPort,
  nodesInRect,
  smartConnectPorts,
  snapToGrid,
  type UMLPort,
} from "./hit-test";
import {
  drawNodeBounds,
  hitResizeHandle,
  resizeHandlePoints,
  resizeNodeBounds,
  type NodeBounds,
  type ResizeDirection,
} from "./node-geometry";
import type { UMLEditorState } from "./editor-state";

export type CanvasTool = "select" | "connect" | ShapeKind;

export interface CanvasOptions {
  state: UMLEditorState;
  dark?: boolean;
  /** 网格吸附步长；0 表示自由拖拽 */
  gridSize?: number;
  /** 选中集变化 */
  onSelectionChange?: (ids: string[]) => void;
  onToolChange?: (tool: CanvasTool) => void;
  /** 画布尺寸变化（用于状态栏） */
  onViewportChange?: () => void;
  onResizePreview?: (node: Pick<UMLNode, "id" | "width" | "height">) => void;
}

type DragMode = "none" | "place" | "move" | "resize" | "box" | "connect" | "waypoint";

interface DragState {
  mode: DragMode;
  pointerId?: number;
  startX: number;
  startY: number;
  /** 移动时：起始位置与被拖动图形 */
  originals: Map<string, { x: number; y: number }>;
  nodePositions?: Map<string, UMLPoint>;
  placement?: { kind: ShapeKind; bounds?: NodeBounds };
  resize?: { node: UMLNode; direction: ResizeDirection; bounds?: NodeBounds };
  /** 框选起点（画布坐标） */
  boxStart?: { x: number; y: number };
  currentBox?: { x: number; y: number };
  /** 连线：起点图形与当前指针位置 */
  connectFrom?: { nodeId: string; port: UMLPort };
  connectTo?: { x: number; y: number };
  connectSnap?: { fromPort: UMLPort; toNodeId: string; toPort: UMLPort } | null;
  /** 连线折点拖动状态 */
  waypointEdgeId?: string;
  waypointIndex?: number;
  waypointStartPoints?: { x: number; y: number }[];
  waypointPoints?: UMLPoint[];
  moved: boolean;
}

interface InlineEditor {
  input: HTMLTextAreaElement;
  bounds: NodeBounds;
  finish: (save: boolean, focusCanvas?: boolean) => void;
}

const placementClickTolerance = 6;
const resizeHandleTolerance = 8;
const shapePresets: Partial<Record<ShapeKind, { width: number; height: number; text?: string }>> = {
  circle: { width: 80, height: 80 },
  uml_class: { width: 180, height: 120, text: "ClassName\n---\n+ id: string\n---\n+ execute()" },
  uml_interface: { width: 170, height: 100, text: "«interface»\nService" },
  uml_component: { width: 160, height: 90, text: "Component" },
  uml_database: { width: 140, height: 100, text: "Database" },
  uml_actor: { width: 90, height: 120, text: "Actor" },
  uml_lifeline: { width: 140, height: 180, text: "Object" },
};

function idleDrag(): DragState {
  return { mode: "none", startX: 0, startY: 0, originals: new Map(), moved: false };
}

export class UMLCanvas {
  readonly dom: HTMLElement;
  private state: UMLEditorState;
  private options: CanvasOptions;
  private svgHost: HTMLElement;
  private overlay: HTMLElement;
  private inlineEditor?: InlineEditor;
  private selection = new Set<string>();
  private drag = idleDrag();
  private rafId = 0;
  private zoom = 1;
  private tool: CanvasTool = "select";
  private panX = 0;
  private panY = 0;

  constructor(options: CanvasOptions) {
    this.options = options;
    this.state = options.state;

    this.dom = document.createElement("div");
    this.dom.className = "uml-canvas";
    this.dom.tabIndex = 0;

    this.svgHost = document.createElement("div");
    this.svgHost.className = "uml-canvas-svg";
    this.dom.appendChild(this.svgHost);

    // 选择框、控制柄和连线预览覆盖在绘图层上。
    this.overlay = document.createElement("div");
    this.overlay.className = "uml-canvas-overlay";
    this.dom.appendChild(this.overlay);

    this.bindEvents();
    this.render();
  }

  /* ================= 渲染 ================= */

  private scheduleRender(): void {
    if (this.rafId) return;
    this.rafId = requestAnimationFrame(() => {
      this.rafId = 0;
      this.render();
    });
  }

  render(): void {
    const doc = this.getPreviewDocument();
    const dark = this.options.dark ?? false;
    const { placement, resize } = this.drag;
    const placementPreview = placement?.bounds && createNode({
      id: "",
      kind: placement.kind,
      text: shapePresets[placement.kind]?.text,
      ...placement.bounds,
    });
    this.svgHost.innerHTML = renderUMLToSVG(doc, { dark, placementPreview });

    // 选中高亮：给对应节点加 class
    const svg = this.svgHost.querySelector("svg");
    if (svg) {
      svg.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
      svg.style.transformOrigin = "0 0";
      for (const id of this.selection) {
        svg.querySelector(`[data-node-id="${cssEscape(id)}"]`)?.classList.add("is-selected");
      }
    }

    this.renderSelectionBox(doc);
    this.positionInlineEditor();
    if (resize) this.options.onResizePreview?.({ ...resize.node, ...resize.bounds });
    this.options.onViewportChange?.();
  }

  private getPreviewDocument(): UMLDocument {
    const doc = this.state.getDocument();
    const { nodePositions, resize, waypointEdgeId, waypointPoints } = this.drag;
    if (resize?.bounds) {
      return {
        ...doc,
        nodes: doc.nodes.map((node) => node.id === resize.node.id ? { ...node, ...resize.bounds } : node),
      };
    }
    if (nodePositions?.size) {
      return {
        ...doc,
        nodes: doc.nodes.map((node) => {
          const position = nodePositions.get(node.id);
          return position ? { ...node, ...position } : node;
        }),
      };
    }
    if (waypointEdgeId && waypointPoints) {
      return {
        ...doc,
        edges: doc.edges.map((edge) => edge.id === waypointEdgeId ? { ...edge, points: waypointPoints } : edge),
      };
    }
    return doc;
  }

  private renderSelectionBox(doc = this.state.getDocument()): void {
    this.overlay.innerHTML = "";

    // 连线拖拽中的预览线与智能端口吸附指示
    if (this.drag.mode === "connect" && this.drag.connectFrom && this.drag.connectTo) {
      const node = this.state.getNode(this.drag.connectFrom.nodeId);
      if (node) {
        const snap = this.drag.connectSnap;
        const start = this.portPoint(node, snap ? snap.fromPort : this.drag.connectFrom.port);
        let end = this.drag.connectTo;
        if (snap) {
          const toNode = this.state.getNode(snap.toNodeId);
          if (toNode) end = this.portPoint(toNode, snap.toPort);
        }
        const svgNs = "http://www.w3.org/2000/svg";
        const preview = document.createElementNS(svgNs, "svg");
        preview.classList.add("uml-connect-preview");
        preview.style.cssText = "position:absolute;inset:0;pointer-events:none;overflow:visible";
        const line = document.createElementNS(svgNs, "line");
        line.setAttribute("x1", String(start.x * this.zoom + this.panX));
        line.setAttribute("y1", String(start.y * this.zoom + this.panY));
        line.setAttribute("x2", String(end.x * this.zoom + this.panX));
        line.setAttribute("y2", String(end.y * this.zoom + this.panY));
        line.setAttribute("stroke", "var(--primary-color)");
        line.setAttribute("stroke-width", "2");
        line.setAttribute("stroke-dasharray", "6 4");
        preview.appendChild(line);

        if (snap) {
          for (const pt of [start, end]) {
            const dot = document.createElementNS(svgNs, "circle");
            dot.setAttribute("cx", String(pt.x * this.zoom + this.panX));
            dot.setAttribute("cy", String(pt.y * this.zoom + this.panY));
            dot.setAttribute("r", "5");
            dot.setAttribute("fill", "var(--primary-color)");
            dot.setAttribute("stroke", "#fff");
            dot.setAttribute("stroke-width", "1.5");
            preview.appendChild(dot);
          }
        }
        this.overlay.appendChild(preview);
      }
      return;
    }

    if (this.tool === "select" && this.selection.size === 1) {
      const [selectedId] = this.selection;
      const node = doc.nodes.find(({ id }) => id === selectedId);
      if (node && (this.drag.mode === "none" || this.drag.mode === "resize" || this.drag.mode === "move")) {
        for (const point of resizeHandlePoints(node)) {
          const { x, y } = this.toViewport(point);
          const handle = document.createElement("span");
          handle.className = "uml-resize-handle";
          handle.dataset.resizeDirection = point.direction;
          handle.style.left = `${x}px`;
          handle.style.top = `${y}px`;
          handle.setAttribute("aria-hidden", "true");
          this.overlay.appendChild(handle);
        }
      }

      // 单选连线时显示可拖拽控制点（已有折点或中点句柄）
      const edge = doc.edges.find(({ id }) => id === selectedId);
      if (edge) {
        const nodeMap = new Map(doc.nodes.map((n) => [n.id, n]));
        const points =
          edge.points && edge.points.length > 0
            ? edge.points
            : [
                (() => {
                  const f = resolveEndpoint(edge.from, nodeMap);
                  const t = resolveEndpoint(edge.to, nodeMap);
                  return { x: (f.x + t.x) / 2, y: (f.y + t.y) / 2 };
                })(),
              ];
        for (const pt of points) {
          const handle = document.createElement("div");
          handle.className = "uml-edge-handle";
          handle.title = "拖动调整连线路径（双击连线可编辑文字）";
          handle.style.cssText =
            `position:absolute;width:10px;height:10px;border-radius:50%;` +
            `background:var(--primary-color);border:2px solid #fff;box-shadow:0 1px 3px rgba(0,0,0,0.3);` +
            `transform:translate(-50%,-50%);cursor:grab;` +
            `left:${pt.x * this.zoom + this.panX}px;top:${pt.y * this.zoom + this.panY}px;pointer-events:none;`;
          this.overlay.appendChild(handle);
        }
      }
    }

    if (this.drag.mode !== "box" || !this.drag.boxStart || !this.drag.currentBox) return;

    const boxStart = this.toViewport(this.drag.boxStart);
    const currentBox = this.toViewport(this.drag.currentBox);
    const left = Math.min(boxStart.x, currentBox.x);
    const top = Math.min(boxStart.y, currentBox.y);
    const width = Math.abs(currentBox.x - boxStart.x);
    const height = Math.abs(currentBox.y - boxStart.y);

    const box = document.createElement("div");
    box.className = "uml-selection-box";
    box.style.left = `${left}px`;
    box.style.top = `${top}px`;
    box.style.width = `${width}px`;
    box.style.height = `${height}px`;
    this.overlay.appendChild(box);
  }

  /* ================= 坐标换算 ================= */

  /** 屏幕坐标 → 画布坐标（考虑缩放与平移） */
  private toCanvas(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.dom.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.panX) / this.zoom,
      y: (clientY - rect.top - this.panY) / this.zoom,
    };
  }

  private toViewport(point: UMLPoint): UMLPoint {
    return { x: point.x * this.zoom + this.panX, y: point.y * this.zoom + this.panY };
  }

  private resizeHandleAt(point: UMLPoint) {
    if (this.tool !== "select" || this.selection.size !== 1) return;
    const [id] = this.selection;
    const node = this.state.getNode(id);
    if (!node) return;
    const handle = hitResizeHandle(node, point, resizeHandleTolerance / this.zoom);
    if (handle) return { node, handle };
  }

  /* ================= 事件 ================= */

  private bindEvents(): void {
    this.dom.addEventListener("pointerdown", this.onPointerDown);
    this.dom.addEventListener("pointermove", this.onPointerHover);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    window.addEventListener("pointercancel", this.onPointerCancel);
    window.addEventListener("blur", this.cancelDrag);
    this.dom.addEventListener("dblclick", this.onDoubleClick);
    this.dom.addEventListener("wheel", this.onWheel, { passive: false });
    this.dom.addEventListener("keydown", this.onKeyDown);
  }

  destroy(): void {
    this.dom.removeEventListener("pointerdown", this.onPointerDown);
    this.dom.removeEventListener("pointermove", this.onPointerHover);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    window.removeEventListener("pointercancel", this.onPointerCancel);
    window.removeEventListener("blur", this.cancelDrag);
    this.dom.removeEventListener("dblclick", this.onDoubleClick);
    this.dom.removeEventListener("wheel", this.onWheel);
    this.dom.removeEventListener("keydown", this.onKeyDown);
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.inlineEditor?.finish(false);
    this.dom.remove();
  }

  private onPointerHover = (event: PointerEvent): void => {
    if (this.tool !== "select" || this.drag.mode !== "none") return;
    const p = this.toCanvas(event.clientX, event.clientY);
    this.updateCursor(p);
  };

  private updateCursor(point: UMLPoint): void {
    const resize = this.resizeHandleAt(point);
    if (resize) {
      this.dom.style.cursor = resize.handle.cursor;
      return;
    }
    const hit = hitTest(point, this.state.getDocument(), { edgeTolerance: 8 / this.zoom });
    this.dom.style.cursor = hit?.kind === "node" ? "move" : hit?.kind === "edge" ? "pointer" : "";
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0 || this.drag.mode !== "none" || this.inlineEditor?.input === event.target) return;
    const p = this.toCanvas(event.clientX, event.clientY);
    this.dom.focus({ preventScroll: true });
    const doc = this.state.getDocument();
    if (this.tool !== "select" && this.tool !== "connect") {
      if (p.x < 0 || p.y < 0 || p.x > doc.width || p.y > doc.height) return;
      this.drag = {
        ...idleDrag(),
        mode: "place",
        pointerId: event.pointerId,
        startX: p.x,
        startY: p.y,
        placement: { kind: this.tool },
      };
      event.preventDefault();
      return;
    }

    const resize = this.resizeHandleAt(p);
    if (resize) {
      this.drag = {
        ...idleDrag(),
        mode: "resize",
        pointerId: event.pointerId,
        startX: p.x,
        startY: p.y,
        resize: { node: resize.node, direction: resize.handle.direction },
      };
      this.dom.style.cursor = resize.handle.cursor;
      event.preventDefault();
      return;
    }

    // 若当前选中了某条连线，先检测是否点中了连线折点/中点控制柄
    if (this.tool === "select" && this.selection.size === 1) {
      const selId = Array.from(this.selection)[0];
      const selectedEdge = this.state.getEdge(selId);
      if (selectedEdge) {
        const nodeMap = new Map(doc.nodes.map((n) => [n.id, n]));
        const wpHit = hitEdgeWaypoint(p, selectedEdge, nodeMap, 12 / this.zoom);
        if (wpHit) {
          const initialPoints = selectedEdge.points?.length ? selectedEdge.points : [wpHit.point];
          this.drag = {
            mode: "waypoint",
            pointerId: event.pointerId,
            startX: p.x,
            startY: p.y,
            originals: new Map(),
            waypointEdgeId: selectedEdge.id,
            waypointIndex: wpHit.index,
            waypointStartPoints: initialPoints,
            moved: false,
          };
          event.preventDefault();
          return;
        }
      }
    }

    const hit = hitTest(p, doc, { edgeTolerance: 8 / this.zoom });

    if (hit) {
      // 连线模式：从图形上按下就开始拉线
      if (this.tool === "connect" && hit.kind === "node") {
        const node = this.state.getNode(hit.id);
        if (node) {
          this.drag = {
            mode: "connect",
            pointerId: event.pointerId,
            startX: p.x,
            startY: p.y,
            originals: new Map(),
            connectFrom: { nodeId: hit.id, port: nearestPort(p, node) },
            connectTo: { ...p },
            moved: false,
          };
          this.render();
          event.preventDefault();
          return;
        }
      }

      if (hit.kind === "node") {
        if (!this.selection.has(hit.id)) {
          if (!event.shiftKey) this.selection.clear();
          this.selection.add(hit.id);
          this.emitSelection();
        }
        this.beginMove(p, event.pointerId);
      } else {
        // 点中连线：只选中，不拖拽
        this.selection.clear();
        this.selection.add(hit.id);
        this.emitSelection();
        this.render();
      }
      event.preventDefault();
      return;
    }

    // 空白处：框选
    if (!event.shiftKey) {
      this.selection.clear();
      this.emitSelection();
    }
    this.drag = {
      mode: "box",
      pointerId: event.pointerId,
      startX: p.x,
      startY: p.y,
      originals: new Map(),
      boxStart: { ...p },
      currentBox: { ...p },
      moved: false,
    };
    this.render();
    event.preventDefault();
  };

  /** 图形某条边的中点（画布坐标） */
  private portPoint(
    node: { x: number; y: number; width: number; height: number },
    port: "top" | "right" | "bottom" | "left"
  ): { x: number; y: number } {
    const cx = node.x + node.width / 2;
    const cy = node.y + node.height / 2;
    switch (port) {
      case "top":
        return { x: cx, y: node.y };
      case "bottom":
        return { x: cx, y: node.y + node.height };
      case "left":
        return { x: node.x, y: cy };
      default:
        return { x: node.x + node.width, y: cy };
    }
  }

  private beginMove(p: UMLPoint, pointerId: number): void {
    const originals = new Map<string, { x: number; y: number }>();
    for (const id of this.selection) {
      const node = this.state.getNode(id);
      if (node) originals.set(id, { x: node.x, y: node.y });
    }
    this.drag = {
      mode: "move",
      pointerId,
      startX: p.x,
      startY: p.y,
      originals,
      moved: false,
    };
  }

  private onPointerMove = (event: PointerEvent): void => {
    if (this.drag.pointerId !== event.pointerId) return;
    const p = this.toCanvas(event.clientX, event.clientY);

    if (this.drag.mode === "box") {
      this.drag.currentBox = { ...p };
      this.drag.moved = true;
      this.renderSelectionBox();
      return;
    }

    if (this.drag.mode === "connect" && this.drag.connectFrom) {
      this.drag.connectTo = { ...p };
      this.drag.moved = true;
      const doc = this.state.getDocument();
      const hit = hitTest(p, doc);
      const fromNode = this.state.getNode(this.drag.connectFrom.nodeId);
      if (hit?.kind === "node" && hit.id !== this.drag.connectFrom.nodeId && fromNode) {
        const toNode = this.state.getNode(hit.id);
        if (toNode) {
          const snapped = smartConnectPorts(fromNode, toNode);
          this.drag.connectSnap = {
            fromPort: snapped.fromPort,
            toNodeId: hit.id,
            toPort: snapped.toPort,
          };
        } else {
          this.drag.connectSnap = null;
        }
      } else {
        this.drag.connectSnap = null;
      }
      this.renderSelectionBox();
      return;
    }

    if (this.drag.placement) {
      this.previewPlacement(p);
      if (this.drag.placement.bounds) this.scheduleRender();
    } else if (this.drag.mode === "move" || this.drag.mode === "waypoint" || this.drag.resize) {
      this.previewMovement(p);
      this.scheduleRender();
    }
  };

  private previewPlacement(point: UMLPoint): void {
    const { placement, startX, startY } = this.drag;
    if (!placement) return;
    const distance = Math.hypot(point.x - startX, point.y - startY) * this.zoom;
    if (!placement.bounds && distance <= placementClickTolerance) return;
    placement.bounds = drawNodeBounds(placement.kind, { x: startX, y: startY }, point, this.options.gridSize ?? 20);
  }

  /** 预览只影响绘制，松手前文档与撤销栈都保留手势开始时的值。 */
  private previewMovement(p: UMLPoint): void {
    const { drag } = this;
    const dx = p.x - drag.startX;
    const dy = p.y - drag.startY;
    const grid = this.options.gridSize ?? 0;
    if (drag.resize) {
      const { node, direction } = drag.resize;
      drag.resize.bounds = Math.hypot(dx, dy) * this.zoom > 2
        ? resizeNodeBounds(node, direction, { x: dx, y: dy }, grid)
        : undefined;
      return;
    }
    drag.nodePositions = undefined;
    drag.waypointPoints = undefined;
    if (Math.abs(dx) <= 1 && Math.abs(dy) <= 1) return;
    if (drag.mode === "move") {
      const positions = new Map<string, UMLPoint>();
      for (const [id, origin] of drag.originals) {
        const x = snapToGrid(origin.x + dx, grid);
        const y = snapToGrid(origin.y + dy, grid);
        if (x !== origin.x || y !== origin.y) positions.set(id, { x, y });
      }
      drag.nodePositions = positions;
    } else if (drag.waypointStartPoints && drag.waypointIndex !== undefined) {
      const origin = drag.waypointStartPoints[drag.waypointIndex];
      const x = snapToGrid(origin.x + dx, grid);
      const y = snapToGrid(origin.y + dy, grid);
      if (x !== origin.x || y !== origin.y) {
        drag.waypointPoints = drag.waypointStartPoints.map((pt, index) =>
          index === drag.waypointIndex ? { x, y } : pt
        );
      }
    }
  }

  private onPointerUp = (event: PointerEvent): void => {
    const { drag } = this;
    if (drag.pointerId !== event.pointerId) return;
    const p = this.toCanvas(event.clientX, event.clientY);
    if (drag.placement) this.previewPlacement(p);
    if (drag.mode === "move" || drag.mode === "waypoint" || drag.resize) this.previewMovement(p);
    this.drag = idleDrag();

    if (drag.placement) {
      const { kind, bounds } = drag.placement;
      const { width, height } = this.state.getDocument();
      if (!bounds && (p.x < 0 || p.y < 0 || p.x > width || p.y > height)) return;
      this.setTool("select");
      if (bounds) this.commitShape(kind, bounds);
      else this.addShape(kind, p);
      return;
    }

    if (drag.mode === "box" && drag.boxStart && drag.moved) {
      const ids = nodesInRect(this.state.getDocument(), drag.boxStart.x, drag.boxStart.y, p.x, p.y);
      for (const id of ids) this.selection.add(id);
      this.emitSelection();
    }

    let changed = false;
    const { nodePositions, resize, waypointEdgeId, waypointPoints } = drag;
    if (resize?.bounds) changed = this.state.updateNode(resize.node.id, resize.bounds, "调整图形尺寸");
    if (nodePositions?.size) {
      this.state.batch("移动图形", () => {
        for (const [id, position] of nodePositions) this.state.updateNodeTransient(id, position);
      });
      changed = true;
    }

    if (waypointEdgeId && waypointPoints) {
      changed = this.state.updateEdge(waypointEdgeId, { points: waypointPoints }, "调整连线路径");
    }

    if (drag.mode === "connect" && drag.connectFrom) {
      const target = hitTest(p, this.state.getDocument());
      // 必须落在另一个图形上才建立连线；落在自己身上视为取消
      if (
        target?.kind === "node" &&
        target.id !== drag.connectFrom.nodeId
      ) {
        const fromNode = this.state.getNode(drag.connectFrom.nodeId);
        const targetNode = this.state.getNode(target.id);
        if (fromNode && targetNode) {
          const snapped = smartConnectPorts(fromNode, targetNode);
          this.state.addEdge({
            from: {
              type: "node",
              nodeId: drag.connectFrom.nodeId,
              port: snapped.fromPort,
            },
            to: {
              type: "node",
              nodeId: target.id,
              port: snapped.toPort,
            },
          });
          changed = true;
        }
      }
    }

    if (changed || resize) this.emitSelection();
    if (this.tool === "select") this.updateCursor(p);
    this.render();
  };

  private onPointerCancel = (event: PointerEvent): void => {
    if (this.drag.pointerId === event.pointerId) this.cancelDrag();
  };

  private cancelDrag = (): void => {
    const { mode } = this.drag;
    if (mode === "none") return;
    this.drag = idleDrag();
    this.dom.style.cursor = "";
    if (mode === "resize") this.emitSelection();
    this.render();
  };

  private onDoubleClick = (event: MouseEvent): void => {
    if (event.button !== 0 || this.tool !== "select" || this.drag.mode !== "none" || this.inlineEditor?.input === event.target) return;
    const p = this.toCanvas(event.clientX, event.clientY);
    const hit = hitTest(p, this.state.getDocument(), { edgeTolerance: 10 / this.zoom, preferNodes: true });
    if (!hit) return;
    event.preventDefault();
    if (!this.selection.has(hit.id)) {
      this.selection = new Set([hit.id]);
      this.emitSelection();
      this.render();
    }
    if (hit.kind === "node") {
      this.editNodeText(hit.id);
    } else {
      this.editEdgeLabel(hit.id);
    }
  };

  /** 原地编辑图形文字 */
  private editNodeText(id: string): void {
    const node = this.state.getNode(id);
    if (!node) return;
    this.openInlineEditor(
      node,
      "编辑图形文字",
      nodeDisplayText(node),
      (value) => this.state.updateNode(id, { text: value }, "修改文字")
    );
  }

  /** 原地编辑连线文字 */
  private editEdgeLabel(id: string): void {
    const edge = this.state.getEdge(id);
    if (!edge) return;
    const doc = this.state.getDocument();
    const nodes = new Map(doc.nodes.map((n) => [n.id, n]));
    const f = resolveEndpoint(edge.from, nodes);
    const t = resolveEndpoint(edge.to, nodes);
    const pt =
      edge.points && edge.points.length > 0
        ? edge.points[Math.floor(edge.points.length / 2)]
        : { x: (f.x + t.x) / 2, y: (f.y + t.y) / 2 };
    this.openInlineEditor(
      { x: pt.x - 70, y: pt.y - 16, width: 140, height: 32 },
      "编辑连线文字",
      edge.label || "",
      (value) => {
        const label = value.trim() || undefined;
        return label !== (edge.label || undefined) && this.state.updateEdge(id, { label }, "修改连线文字");
      }
    );
  }

  private openInlineEditor(
    bounds: NodeBounds,
    label: string,
    initialValue: string,
    onCommit: (value: string) => boolean
  ): void {
    this.commitInlineEdit();

    const input = document.createElement("textarea");
    input.className = "uml-node-editor";
    input.setAttribute("aria-label", label);
    input.value = initialValue;
    const finish = (save: boolean, focusCanvas = false) => {
      if (this.inlineEditor?.input !== input) return;
      this.inlineEditor = undefined;
      input.remove();
      if (save && input.value !== initialValue && onCommit(input.value)) {
        this.emitSelection();
        this.render();
      }
      if (focusCanvas) this.dom.focus({ preventScroll: true });
    };

    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.isComposing) return;
      if (e.key === "Escape") {
        e.preventDefault();
        finish(false, true);
      } else if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        finish(true, true);
      }
    });
    input.addEventListener("blur", () => finish(true));
    this.inlineEditor = { input, bounds, finish };
    this.dom.appendChild(input);
    this.positionInlineEditor();
    input.focus({ preventScroll: true });
    input.select();
  }

  private positionInlineEditor(): void {
    if (!this.inlineEditor) return;
    const { input, bounds } = this.inlineEditor;
    const { x, y } = this.toViewport(bounds);
    const viewportWidth = this.dom.clientWidth || Infinity;
    const viewportHeight = this.dom.clientHeight || Infinity;
    const width = Math.min(Math.max(80, bounds.width * this.zoom), viewportWidth);
    const height = Math.min(Math.max(30, bounds.height * this.zoom), viewportHeight);
    input.style.left = `${Math.max(0, Math.min(x, viewportWidth - width))}px`;
    input.style.top = `${Math.max(0, Math.min(y, viewportHeight - height))}px`;
    input.style.width = `${width}px`;
    input.style.height = `${height}px`;
  }

  commitInlineEdit(): void {
    this.inlineEditor?.finish(true);
  }

  private onWheel = (event: WheelEvent): void => {
    if (!event.ctrlKey && !event.metaKey) return; // 普通滚动留给容器
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.1 : 0.9;
    this.setZoom(this.zoom * factor);
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && (key === "z" || key === "y")) {
      event.preventDefault();
      this.applyHistory(key === "y" || event.shiftKey);
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      if (this.selection.size === 0) return;
      event.preventDefault();
      this.state.batch("删除选中", () => {
        for (const id of this.selection) {
          if (this.state.getNode(id)) this.state.removeNode(id);
          else if (this.state.getEdge(id)) this.state.removeEdge(id);
        }
      });
      this.selection.clear();
      this.emitSelection();
      this.render();
      return;
    }

    if (event.key === "Escape") {
      if (this.cancelTool()) return;
      this.selection.clear();
      this.emitSelection();
      this.render();
    }
  };

  /* ================= 对外操作 ================= */

  /** 在画布中心附近添加图形 */
  addShape(kind: ShapeKind, at?: { x: number; y: number }): void {
    const doc = this.state.getDocument();
    const grid = this.options.gridSize ?? 20;

    // 未指定位置时错开摆放，避免连续添加的图形叠在一起看不清
    let center = at;
    if (!center) {
      const count = doc.nodes.length;
      const spread = count % 6; // 每 6 个换一行
      const row = Math.floor(count / 6);
      center = {
        x: 80 + spread * 200,
        y: 80 + row * 140,
      };
    }

    const preset = shapePresets[kind];
    this.commitShape(kind, {
      x: snapToGrid(center.x, grid),
      y: snapToGrid(center.y, grid),
      width: preset?.width ?? 160,
      height: preset?.height ?? 80,
    });
  }

  private commitShape(kind: ShapeKind, bounds: NodeBounds): void {
    const node = this.state.addNode({ kind, text: shapePresets[kind]?.text, ...bounds });
    this.selection.clear();
    this.selection.add(node.id);
    this.emitSelection();
    this.render();
  }

  setZoom(next: number): void {
    this.zoom = Math.max(0.2, Math.min(3, next));
    this.render();
  }

  getZoom(): number {
    return this.zoom;
  }

  getSelection(): string[] {
    return Array.from(this.selection);
  }

  selectAll(): void {
    this.selection = new Set(this.state.getDocument().nodes.map((n) => n.id));
    this.emitSelection();
    this.render();
  }

  /** 清空选中（删除图形后调用，避免残留失效 id） */
  clearSelection(): void {
    this.selection.clear();
    this.emitSelection();
  }

  /** 开关连线模式；开启后从图形拖出即可创建连线 */
  setConnectMode(enabled: boolean): void {
    this.setTool(enabled ? "connect" : "select");
  }

  isConnectMode(): boolean {
    return this.tool === "connect";
  }

  setTool(tool: CanvasTool): void {
    if (tool === this.tool) return;
    this.cancelDrag();
    this.tool = tool;
    this.dom.style.cursor = "";
    this.dom.classList.toggle("is-connect-mode", tool === "connect");
    this.dom.classList.toggle("is-place-mode", tool !== "select" && tool !== "connect");
    this.renderSelectionBox();
    this.options.onToolChange?.(tool);
  }

  getTool(): CanvasTool {
    return this.tool;
  }

  cancelTool(): boolean {
    if (this.tool !== "select") {
      this.setTool("select");
      return true;
    }
    if (this.drag.mode === "none") return false;
    this.cancelDrag();
    return true;
  }

  applyHistory(redo: boolean): void {
    this.cancelDrag();
    if (!(redo ? this.state.redo() : this.state.undo())) return;
    for (const id of this.selection) {
      if (!this.state.getNode(id) && !this.state.getEdge(id)) this.selection.delete(id);
    }
    this.emitSelection();
    this.render();
  }

  /** 主题切换时调用 */
  setDark(dark: boolean): void {
    this.options.dark = dark;
    this.render();
  }

  private emitSelection(): void {
    this.options.onSelectionChange?.(this.getSelection());
  }

  /** 文档被外部替换后调用 */
  refresh(): void {
    this.render();
  }
}

function cssEscape(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
  return value.replace(/["\\]/g, "\\$&");
}

/** 供外部读取当前渲染用的主题色（如导出时） */
export { themeFor };
