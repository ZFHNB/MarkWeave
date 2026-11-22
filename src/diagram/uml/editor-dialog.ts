/**
 * UML 图形编辑器（全屏对话框）。
 *
 * 组成：左侧图形库 + 中间画布 + 顶部工具条 + 底部状态栏。
 * 只管 UI 组装；数据变更全部委托给 UMLEditorState。
 */

import type { ShapeKind } from "./model";
import { createEmptyDocument } from "./model";
import { UMLEditorState } from "./editor-state";
import { UMLCanvas } from "./canvas";
import { parseUMLDocument, serializeUMLDocument } from "./serializer";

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
];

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
      onSelectionChange: () => this.syncButtons(),
      onViewportChange: () => this.syncStatus(),
    });
    stage.appendChild(this.canvas.dom);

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
        btn.title = `添加${item.label}`;
        btn.setAttribute("aria-label", `添加${item.label}`);
        btn.innerHTML = `<span class="uml-palette-glyph">${item.glyph}</span><span class="uml-palette-label">${item.label}</span>`;
        btn.addEventListener("click", () => {
          this.canvas.addShape(item.kind);
          this.syncButtons();
        });
        grid.appendChild(btn);
      }
      palette.appendChild(grid);
    }
  }

  /* ================= 顶部动作 ================= */

  private bindActions(): void {
    this.undoBtn.addEventListener("click", () => {
      if (this.state.undo()) {
        this.canvas.refresh();
        this.syncButtons();
      }
    });

    this.redoBtn.addEventListener("click", () => {
      if (this.state.redo()) {
        this.canvas.refresh();
        this.syncButtons();
      }
    });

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
    if (this.closed) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      void this.requestClose();
      return;
    }
    // Ctrl+S 在编辑器内保存
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
      event.preventDefault();
      event.stopPropagation();
      void this.save();
    }
  };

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

  private syncStatus(): void {
    if (!this.statusEl || !this.zoomLabel) return;
    // 构造期间画布可能尚未赋值（UMLCanvas 初始化会回调一次）
    if (!this.canvas) return;
    const doc = this.state.getDocument();
    this.statusEl.textContent = `${doc.nodes.length} 个图形 · ${doc.edges.length} 条连线`;
    this.zoomLabel.textContent = `${Math.round(this.canvas.getZoom() * 100)}%`;
  }

  /* ================= 保存 / 关闭 ================= */

  private async save(): Promise<boolean> {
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
