/**
 * UML 图形编辑器（全屏对话框）。
 *
 * 组成：左侧图形库 + 中间画布 + 顶部工具条 + 底部状态栏。
 * 只管 UI 组装；数据变更全部委托给 UMLEditorState。
 */

import type { ShapeKind } from "./model";
import { createEmptyDocument } from "./model";
import { UMLEditorState } from "./editor-state";
import { UMLCanvas, type CanvasTool } from "./canvas";
import { parseUMLDocument, serializeUMLDocument } from "./serializer";
import { UmlPropertiesPanel } from "./properties-panel";
import { getEditHistoryDialog, isNativeEditHistoryTarget } from "../../ui/edit-history";

export interface UmlEditorDialogOptions {
  /** 已有图形内容；为空时创建空白画布 */
  initialJson?: string | null;
  dark?: boolean;
  /** 保存回调：拿到序列化后的 JSON 文本 */
  onSave: (json: string) => Promise<boolean> | boolean;
  /** 取消时的回调 */
  onCancel?: () => void;
}

const SHAPE_GROUPS: { title: string; items: { kind: ShapeKind; label: string; glyph: string }[] }[] = [
  {
    title: "基础图形",
    items: [
      { kind: "rectangle", label: "矩形", glyph: "▭" },
      { kind: "rounded", label: "圆角矩形", glyph: "▢" },
      { kind: "ellipse", label: "椭圆", glyph: "⬭" },
      { kind: "circle", label: "圆形", glyph: "◯" },
      { kind: "diamond", label: "菱形", glyph: "◇" },
      { kind: "triangle", label: "三角形", glyph: "△" },
      { kind: "parallelogram", label: "平行四边形", glyph: "▱" },
      { kind: "hexagon", label: "六边形", glyph: "⬡" },
      { kind: "star", label: "星形", glyph: "☆" },
      { kind: "note", label: "便签", glyph: "🗒" },
    ],
  },
  {
    title: "UML 专业图元",
    items: [
      { kind: "uml_class", label: "类图", glyph: "⊟" },
      { kind: "uml_interface", label: "接口", glyph: "◈" },
      { kind: "uml_component", label: "组件", glyph: "⊞" },
      { kind: "uml_database", label: "数据库", glyph: "⛁" },
      { kind: "uml_actor", label: "参与者", glyph: "웃" },
      { kind: "uml_lifeline", label: "生命线", glyph: "⊤" },
    ],
  },
];

/** 连线模式是工具而非图形，单独列出 */
const CONNECTOR_TOOL = { label: "连线", glyph: "↗", hint: "从图形拖到另一个图形" };

export class UmlEditorDialog {
  readonly dom: HTMLElement;
  private canvas: UMLCanvas;
  private state: UMLEditorState;
  private options: UmlEditorDialogOptions;
  private saveBtn: HTMLButtonElement;
  private undoBtn: HTMLButtonElement;
  private redoBtn: HTMLButtonElement;
  private zoomLabel: HTMLElement;
  private statusEl: HTMLElement;
  private props: UmlPropertiesPanel;
  private closed = false;

  constructor(options: UmlEditorDialogOptions) {
    this.options = options;

    let doc = createEmptyDocument(1000, 700);
    if (options.initialJson) {
      const parsed = parseUMLDocument(options.initialJson);
      if (parsed.document.nodes.length > 0 || parsed.document.edges.length > 0) {
        doc = parsed.document;
      }
    }

    this.state = new UMLEditorState(doc);

    this.dom = document.createElement("div");
    this.dom.className = "uml-editor-overlay";
    this.dom.innerHTML = `
      <div class="uml-editor" role="dialog" aria-modal="true" aria-label="UML 图形编辑器">
        <header class="uml-editor-bar">
          <span class="uml-editor-title">UML 图形编辑器</span>
          <div class="uml-editor-actions">
            <button type="button" class="uml-btn" id="uml-undo" title="撤销 (Ctrl+Z)">↶ 撤销</button>
            <button type="button" class="uml-btn" id="uml-redo" title="重做 (Ctrl+Shift+Z)">↷ 重做</button>
            <button type="button" class="uml-btn" id="uml-cancel">取消</button>
            <button type="button" class="uml-btn uml-btn-primary" id="uml-save">保存</button>
          </div>
        </header>
        <div class="uml-editor-body">
          <aside class="uml-palette" id="uml-palette"></aside>
          <div class="uml-editor-stage" id="uml-stage"></div>
          <div class="uml-props-slot" id="uml-props-slot"></div>
        </div>
        <footer class="uml-editor-foot">
          <span id="uml-status">0 个图形 · 0 条连线</span>
          <span class="uml-foot-sep"></span>
          <label class="uml-foot-zoom">
            缩放
            <button type="button" class="uml-btn uml-btn-sm" id="uml-zoom-out">−</button>
            <span id="uml-zoom">100%</span>
            <button type="button" class="uml-btn uml-btn-sm" id="uml-zoom-in">＋</button>
          </label>
        </footer>
      </div>
    `;

    document.body.appendChild(this.dom);

    this.saveBtn = this.dom.querySelector("#uml-save") as HTMLButtonElement;
    this.undoBtn = this.dom.querySelector("#uml-undo") as HTMLButtonElement;
    this.redoBtn = this.dom.querySelector("#uml-redo") as HTMLButtonElement;
    this.zoomLabel = this.dom.querySelector("#uml-zoom") as HTMLElement;
    this.statusEl = this.dom.querySelector("#uml-status") as HTMLElement;

    const stage = this.dom.querySelector("#uml-stage") as HTMLElement;
    // 注意：UMLCanvas 构造时就会触发一次 render → onViewportChange →
    // syncStatus()，所以这里必须在创建画布之前把状态栏元素准备好，
    // 否则 syncStatus 里访问 this.zoomLabel 会拿到 undefined。
    this.canvas = new UMLCanvas({
      state: this.state,
      dark: options.dark,
      gridSize: 20,
      onSelectionChange: () => {
        this.syncButtons();
        this.syncProperties();
      },
      onToolChange: (tool) => this.syncTool(tool),
      onViewportChange: () => this.syncStatus(),
      onResizePreview: (node) => this.props.previewSize(node),
    });
    stage.appendChild(this.canvas.dom);

    // 属性面板：放在画布右侧
    const propsSlot = this.dom.querySelector("#uml-props-slot") as HTMLElement;
    this.props = new UmlPropertiesPanel({
      onChange: (patch, nodeId) => {
        if (!this.state.updateNode(nodeId, patch, "修改属性")) return;
        this.canvas.refresh();
        this.syncButtons();
      },
      onAlign: (mode) => this.alignSelection(mode),
      onDelete: () => this.deleteSelection(),
    });
    propsSlot.appendChild(this.props.dom);

    this.buildPalette();
    this.bindActions();
    this.syncButtons();
    this.syncStatus();

    // 关闭前提示未保存
    this.dom.addEventListener("mousedown", (e) => {
      if (e.target === this.dom) void this.requestClose();
    });
    document.addEventListener("keydown", this.onGlobalKeyDown, true);
  }

  /* ================= 图形库 ================= */

  private buildPalette(): void {
    const palette = this.dom.querySelector("#uml-palette") as HTMLElement;
    for (const group of SHAPE_GROUPS) {
      const title = document.createElement("div");
      title.className = "uml-palette-title";
      title.textContent = group.title;
      palette.appendChild(title);

      const grid = document.createElement("div");
      grid.className = "uml-palette-grid";
      for (const item of group.items) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "uml-palette-item";
        btn.dataset.umlTool = item.kind;
        btn.title = `选择${item.label}，在画布点击或拖动绘制`;
        btn.setAttribute("aria-label", `添加${item.label}`);
        btn.setAttribute("aria-pressed", "false");
        btn.innerHTML = `<span class="uml-palette-glyph">${item.glyph}</span><span class="uml-palette-label">${item.label}</span>`;
        btn.addEventListener("click", () => {
          this.canvas.setTool(item.kind);
        });
        grid.appendChild(btn);
      }
      palette.appendChild(grid);
    }

    // 连线工具：切换模式而不是添加图形
    const toolTitle = document.createElement("div");
    toolTitle.className = "uml-palette-title";
    toolTitle.textContent = "工具";
    palette.appendChild(toolTitle);

    const toolGrid = document.createElement("div");
    toolGrid.className = "uml-palette-grid";
    const connectBtn = document.createElement("button");
    connectBtn.type = "button";
    connectBtn.className = "uml-palette-item uml-palette-tool";
    connectBtn.id = "uml-tool-connect";
    connectBtn.dataset.umlTool = "connect";
    connectBtn.title = CONNECTOR_TOOL.hint;
    connectBtn.setAttribute("aria-label", CONNECTOR_TOOL.hint);
    connectBtn.setAttribute("aria-pressed", "false");
    connectBtn.innerHTML = `<span class="uml-palette-glyph">${CONNECTOR_TOOL.glyph}</span><span class="uml-palette-label">${CONNECTOR_TOOL.label}</span>`;
    connectBtn.addEventListener("click", () => {
      this.canvas.setConnectMode(!this.canvas.isConnectMode());
    });
    toolGrid.appendChild(connectBtn);
    palette.appendChild(toolGrid);
  }

  private syncTool(tool: CanvasTool): void {
    this.dom.querySelectorAll<HTMLButtonElement>("[data-uml-tool]").forEach((button) => {
      const active = tool === button.dataset.umlTool;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
    this.syncStatus();
  }

  /* ================= 顶部动作 ================= */

  private bindActions(): void {
    this.undoBtn.addEventListener("click", () => this.applyHistory(false));
    this.redoBtn.addEventListener("click", () => this.applyHistory(true));

    this.saveBtn.addEventListener("click", () => void this.save());

    this.dom.querySelector("#uml-cancel")?.addEventListener("click", () => void this.requestClose());

    this.dom.querySelector("#uml-zoom-in")?.addEventListener("click", () => {
      this.canvas.setZoom(this.canvas.getZoom() * 1.1);
      this.syncStatus();
    });
    this.dom.querySelector("#uml-zoom-out")?.addEventListener("click", () => {
      this.canvas.setZoom(this.canvas.getZoom() / 1.1);
      this.syncStatus();
    });
  }

  private onGlobalKeyDown = (event: KeyboardEvent): void => {
    if (this.closed || event.isComposing) return;
    if (event.key === "Escape") {
      if (event.target instanceof Element && event.target.closest(".uml-node-editor")) return;
      event.preventDefault();
      event.stopPropagation();
      if (this.canvas.cancelTool()) return;
      void this.requestClose();
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && !event.altKey && (key === "z" || key === "y")) {
      const dialog = getEditHistoryDialog();
      if (!dialog?.matches(".uml-editor") || !this.dom.contains(dialog)) return;
      const target = event.target instanceof Element ? event.target : null;
      if (this.dom.contains(target) && isNativeEditHistoryTarget(target)) return;
      event.preventDefault();
      event.stopPropagation();
      this.applyHistory(key === "y" || event.shiftKey);
      return;
    }
    // Ctrl+S 在编辑器内保存
    if (mod && key === "s") {
      event.preventDefault();
      event.stopPropagation();
      void this.save();
    }
  };

  private applyHistory(redo: boolean): void {
    this.props.flushPending();
    this.canvas.applyHistory(redo);
  }

  /* ================= 状态同步 ================= */

  private syncButtons(): void {
    this.undoBtn.disabled = !this.state.canUndo();
    this.redoBtn.disabled = !this.state.canRedo();
    this.undoBtn.title = this.state.canUndo()
      ? `撤销：${this.state.undoLabel()} (Ctrl+Z)`
      : "撤销 (Ctrl+Z)";
    this.redoBtn.title = this.state.canRedo()
      ? `重做：${this.state.redoLabel()} (Ctrl+Shift+Z)`
      : "重做 (Ctrl+Shift+Z)";
    this.syncStatus();
  }

  /** 把画布选中状态同步到属性面板 */
  private syncProperties(): void {
    if (!this.props) return;
    const ids = this.canvas.getSelection();
    const nodes = ids
      .map((id) => this.state.getNode(id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n && n.kind));
    this.props.update(nodes);
  }

  /**
   * 对齐选中图形。
   *
   * left/center/right 按选中集合的包围盒对齐；top/middle/bottom 同理。
   * 单个图形时对齐到画布（左/中/右、上/中/下）。
   */
  private alignSelection(mode: "left" | "center" | "right" | "top" | "middle" | "bottom"): void {
    const ids = this.canvas.getSelection();
    if (ids.length === 0) return;

    const nodes = ids.map((id) => this.state.getNode(id)).filter(Boolean) as NonNullable<
      ReturnType<typeof this.state.getNode>
    >[];
    if (nodes.length === 0) return;

    const doc = this.state.getDocument();

    if (nodes.length === 1) {
      // 单选：对齐到画布
      const node = nodes[0];
      this.state.batch("对齐图形", () => {
        if (mode === "left") this.state.updateNodeTransient(node.id, { x: 20 });
        else if (mode === "center") this.state.updateNodeTransient(node.id, { x: (doc.width - node.width) / 2 });
        else if (mode === "right") this.state.updateNodeTransient(node.id, { x: doc.width - node.width - 20 });
        else if (mode === "top") this.state.updateNodeTransient(node.id, { y: 20 });
        else if (mode === "middle") this.state.updateNodeTransient(node.id, { y: (doc.height - node.height) / 2 });
        else this.state.updateNodeTransient(node.id, { y: doc.height - node.height - 20 });
      });
    } else {
      const minX = Math.min(...nodes.map((n) => n.x));
      const maxX = Math.max(...nodes.map((n) => n.x + n.width));
      const minY = Math.min(...nodes.map((n) => n.y));
      const maxY = Math.max(...nodes.map((n) => n.y + n.height));

      this.state.batch("对齐图形", () => {
        for (const node of nodes) {
          if (mode === "left") this.state.updateNodeTransient(node.id, { x: minX });
          else if (mode === "right") this.state.updateNodeTransient(node.id, { x: maxX - node.width });
          else if (mode === "center") this.state.updateNodeTransient(node.id, { x: (minX + maxX) / 2 - node.width / 2 });
          else if (mode === "top") this.state.updateNodeTransient(node.id, { y: minY });
          else if (mode === "bottom") this.state.updateNodeTransient(node.id, { y: maxY - node.height });
          else this.state.updateNodeTransient(node.id, { y: (minY + maxY) / 2 - node.height / 2 });
        }
      });
    }

    this.canvas.refresh();
    this.syncButtons();
  }

  /** 删除画布上选中的图形 */
  private deleteSelection(): void {
    const ids = this.canvas.getSelection();
    if (ids.length === 0) return;
    this.state.batch("删除选中", () => {
      for (const id of ids) this.state.removeNode(id);
    });
    // 清空选中：删除后原 id 已不存在
    this.canvas.clearSelection();
    this.canvas.refresh();
    this.syncButtons();
  }

  private syncStatus(): void {
    if (!this.statusEl || !this.zoomLabel) return;
    // 构造期间画布可能尚未赋值（UMLCanvas 初始化会回调一次）
    if (!this.canvas) return;
    const doc = this.state.getDocument();
    const tool = this.canvas.getTool();
    if (tool === "connect") {
      this.statusEl.textContent = CONNECTOR_TOOL.hint;
    } else if (tool === "select") {
      this.statusEl.textContent = `${doc.nodes.length} 个图形 · ${doc.edges.length} 条连线`;
    } else {
      const shape = SHAPE_GROUPS.flatMap(({ items }) => items).find(({ kind }) => kind === tool);
      this.statusEl.textContent = `单击放置${shape?.label ?? "图形"}，或拖动绘制`;
    }
    this.zoomLabel.textContent = `${Math.round(this.canvas.getZoom() * 100)}%`;
  }

  /* ================= 保存 / 关闭 ================= */

  private async save(): Promise<boolean> {
    this.props.flushPending();
    this.canvas.commitInlineEdit();
    this.saveBtn.disabled = true;
    this.saveBtn.textContent = "保存中…";
    try {
      const json = serializeUMLDocument(this.state.getDocument());
      const ok = await this.options.onSave(json);
      if (ok) {
        this.state.markSaved();
        this.destroy();
      }
      return ok;
    } finally {
      if (!this.closed) {
        this.saveBtn.disabled = false;
        this.saveBtn.textContent = "保存";
      }
    }
  }

  private async requestClose(): Promise<void> {
    if (this.closed) return;
    this.props.flushPending();
    this.canvas.commitInlineEdit();
    if (!this.state.isDirty()) {
      this.options.onCancel?.();
      this.destroy();
      return;
    }

    const discard = window.confirm("图形有未保存的修改，确定要放弃吗？");
    if (!discard) return;
    this.options.onCancel?.();
    this.destroy();
  }

  private destroy(): void {
    if (this.closed) return;
    this.closed = true;
    document.removeEventListener("keydown", this.onGlobalKeyDown, true);
    this.props.cancelPending();
    this.canvas.destroy();
    this.dom.remove();
  }

  /** 供测试/外部调用 */
  getState(): UMLEditorState {
    return this.state;
  }

  getCanvas(): UMLCanvas {
    return this.canvas;
  }
}

/** 打开编辑器（便捷入口） */
export function openUmlEditor(options: UmlEditorDialogOptions): UmlEditorDialog {
  return new UmlEditorDialog(options);
}
