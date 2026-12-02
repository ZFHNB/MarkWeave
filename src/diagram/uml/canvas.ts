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

import type { ShapeKind } from "./model";
import { renderUMLToSVG, themeFor } from "./render";
import { hitTest, nearestPort, nodesInRect, snapToGrid } from "./hit-test";
import type { UMLEditorState } from "./editor-state";

export interface CanvasOptions {
  state: UMLEditorState;
  dark?: boolean;
  /** 网格吸附步长；0 表示自由拖拽 */
  gridSize?: number;
  /** 选中集变化 */
  onSelectionChange?: (ids: string[]) => void;
  /** 画布尺寸变化（用于状态栏） */
  onViewportChange?: () => void;
}

type DragMode = "none" | "move" | "box" | "pan" | "connect";

interface DragState {
  mode: DragMode;
  startX: number;
  startY: number;
  /** 移动时：起始位置与被拖动图形 */
  originals: Map<string, { x: number; y: number }>;
  /** 框选起点（画布坐标） */
  boxStart?: { x: number; y: number };
  currentBox?: { x: number; y: number };
  /** 连线：起点图形与当前指针位置 */
  connectFrom?: { nodeId: string; port: "top" | "right" | "bottom" | "left" };
  connectTo?: { x: number; y: number };
  moved: boolean;
}

export class UMLCanvas {
  readonly dom: HTMLElement;
  private state: UMLEditorState;
  private options: CanvasOptions;
  private svgHost: HTMLElement;
  private overlay: HTMLElement;
  private selection = new Set<string>();
  private drag: DragState = { mode: "none", startX: 0, startY: 0, originals: new Map(), moved: false };
  private rafId = 0;
  private zoom = 1;
  /** 连线模式：开启后从图形拖出即可创建连线 */
  private connectMode = false;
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

    // 选择框等交互浮层（覆盖在 SVG 之上，不拦截 SVG 自己的事件）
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
    const doc = this.state.getDocument();
    const dark = this.options.dark ?? false;
    this.svgHost.innerHTML = renderUMLToSVG(doc, { dark });

    // 选中高亮：给对应节点加 class
    const svg = this.svgHost.querySelector("svg");
    if (svg) {
      svg.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
      svg.style.transformOrigin = "0 0";
      for (const id of this.selection) {
        svg.querySelector(`[data-node-id="${cssEscape(id)}"]`)?.classList.add("is-selected");
      }
    }

    this.renderSelectionBox();
    this.options.onViewportChange?.();
  }

  private renderSelectionBox(): void {
    this.overlay.innerHTML = "";

    // 连线拖拽中的预览线
    if (this.drag.mode === "connect" && this.drag.connectFrom && this.drag.connectTo) {
      const node = this.state.getNode(this.drag.connectFrom.nodeId);
      if (node) {
        const start = this.portPoint(node, this.drag.connectFrom.port);
        const end = this.drag.connectTo;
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
        this.overlay.appendChild(preview);
      }
      return;
    }

    if (this.drag.mode !== "box" || !this.drag.boxStart || !this.drag.currentBox) return;

    const { boxStart, currentBox } = this.drag;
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

  /* ================= 事件 ================= */

  private bindEvents(): void {
    this.dom.addEventListener("pointerdown", this.onPointerDown);
    window.addEventListener("pointermove", this.onPointerMove);
    window.addEventListener("pointerup", this.onPointerUp);
    this.dom.addEventListener("dblclick", this.onDoubleClick);
    this.dom.addEventListener("wheel", this.onWheel, { passive: false });
    this.dom.addEventListener("keydown", this.onKeyDown);
  }

  destroy(): void {
    this.dom.removeEventListener("pointerdown", this.onPointerDown);
    window.removeEventListener("pointermove", this.onPointerMove);
    window.removeEventListener("pointerup", this.onPointerUp);
    this.dom.removeEventListener("dblclick", this.onDoubleClick);
    this.dom.removeEventListener("wheel", this.onWheel);
    this.dom.removeEventListener("keydown", this.onKeyDown);
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.dom.remove();
  }

  private onPointerDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    const p = this.toCanvas(event.clientX, event.clientY);

    // 空格/中键平移由 wheel + 按键控制，这里先处理选择与拖拽
    const hit = hitTest(p, this.state.getDocument(), { edgeTolerance: 8 / this.zoom });

    if (hit) {
      this.dom.focus();

      // 连线模式：从图形上按下就开始拉线
      if (this.connectMode && hit.kind === "node") {
        const node = this.state.getNode(hit.id);
        if (node) {
          this.drag = {
            mode: "connect",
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
        this.beginMove(p);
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

  private beginMove(p: { x: number; y: number }): void {
    const originals = new Map<string, { x: number; y: number }>();
    for (const id of this.selection) {
      const node = this.state.getNode(id);
      if (node) originals.set(id, { x: node.x, y: node.y });
    }
    this.drag = {
      mode: "move",
      startX: p.x,
      startY: p.y,
      originals,
      moved: false,
    };
  }

  private onPointerMove = (event: PointerEvent): void => {
    if (this.drag.mode === "none") return;
    const p = this.toCanvas(event.clientX, event.clientY);

    if (this.drag.mode === "box") {
      this.drag.currentBox = { ...p };
      this.drag.moved = true;
      this.renderSelectionBox();
      return;
    }

    if (this.drag.mode === "connect") {
      this.drag.connectTo = { ...p };
      this.drag.moved = true;
      this.renderSelectionBox();
      return;
    }

    if (this.drag.mode === "move") {
      const dx = p.x - this.drag.startX;
      const dy = p.y - this.drag.startY;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) this.drag.moved = true;

      const grid = this.options.gridSize ?? 0;
      for (const [id, origin] of this.drag.originals) {
        const nx = snapToGrid(origin.x + dx, grid);
        const ny = snapToGrid(origin.y + dy, grid);
        this.state.updateNodeTransient(id, { x: nx, y: ny });
      }
      this.scheduleRender();
    }
  };

  private onPointerUp = (event: PointerEvent): void => {
    if (this.drag.mode === "none") return;

    if (this.drag.mode === "box" && this.drag.boxStart && this.drag.currentBox) {
      const { boxStart, currentBox } = this.drag;
      if (this.drag.moved) {
        const ids = nodesInRect(
          this.state.getDocument(),
          boxStart.x,
          boxStart.y,
          currentBox.x,
          currentBox.y
        );
        for (const id of ids) this.selection.add(id);
        this.emitSelection();
      }
    }

    if (this.drag.mode === "move" && this.drag.moved) {
      // 拖动结束才写历史，过程中用 transient 更新
      this.state.batch("移动图形", () => {
        for (const id of this.drag.originals.keys()) {
          const node = this.state.getNode(id);
          if (node) this.state.updateNodeTransient(id, { x: node.x, y: node.y });
        }
      });
    }

    if (this.drag.mode === "connect" && this.drag.connectFrom) {
      const p = this.toCanvas(event.clientX, event.clientY);
      const target = hitTest(p, this.state.getDocument());
      // 必须落在另一个图形上才建立连线；落在自己身上视为取消
      if (
        target?.kind === "node" &&
        target.id !== this.drag.connectFrom.nodeId
      ) {
        const targetNode = this.state.getNode(target.id);
        if (targetNode) {
          this.state.addEdge({
            from: {
              type: "node",
              nodeId: this.drag.connectFrom.nodeId,
              port: this.drag.connectFrom.port,
            },
            to: {
              type: "node",
              nodeId: target.id,
              port: nearestPort(p, targetNode),
            },
          });
        }
      }
    }

    this.drag = { mode: "none", startX: 0, startY: 0, originals: new Map(), moved: false };
    this.render();
    void event;
  };

  private onDoubleClick = (event: MouseEvent): void => {
    const p = this.toCanvas(event.clientX, event.clientY);
    const hit = hitTest(p, this.state.getDocument());
    if (hit?.kind === "node") {
      this.editNodeText(hit.id);
    }
  };

  /** 原地编辑图形文字 */
  private editNodeText(id: string): void {
    const node = this.state.getNode(id);
    if (!node) return;

    const input = document.createElement("textarea");
    input.className = "uml-node-editor";
    input.value = node.text || "";
    input.style.left = `${node.x * this.zoom + this.panX}px`;
    input.style.top = `${node.y * this.zoom + this.panY}px`;
    input.style.width = `${node.width * this.zoom}px`;
    input.style.height = `${node.height * this.zoom}px`;
    this.overlay.appendChild(input);
    input.focus();
    input.select();

    let done = false;
    const commit = (save: boolean) => {
      if (done) return;
      done = true;
      if (save) this.state.updateNode(id, { text: input.value }, "修改文字");
      input.remove();
      this.render();
    };

    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        commit(false);
      } else if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        commit(true);
      }
    });
    input.addEventListener("blur", () => commit(true));
  }

  private onWheel = (event: WheelEvent): void => {
    if (!event.ctrlKey && !event.metaKey) return; // 普通滚动留给容器
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.1 : 0.9;
    this.setZoom(this.zoom * factor);
  };

  private onKeyDown = (event: KeyboardEvent): void => {
    const mod = event.ctrlKey || event.metaKey;

    if (mod && event.key.toLowerCase() === "z") {
      event.preventDefault();
      if (event.shiftKey) this.state.redo();
      else this.state.undo();
      this.render();
      return;
    }

    if (event.key === "Delete" || event.key === "Backspace") {
      if (this.selection.size === 0) return;
      event.preventDefault();
      this.state.batch("删除选中", () => {
        for (const id of this.selection) {
          this.state.removeNode(id);
        }
      });
      this.selection.clear();
      this.emitSelection();
      this.render();
      return;
    }

    if (event.key === "Escape") {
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

    const node = this.state.addNode({
      kind,
      x: snapToGrid(center.x, grid),
      y: snapToGrid(center.y, grid),
      width: 160,
      height: 80,
      text: "",
    });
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
    this.connectMode = enabled;
    this.dom.classList.toggle("is-connect-mode", enabled);
  }

  isConnectMode(): boolean {
    return this.connectMode;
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
