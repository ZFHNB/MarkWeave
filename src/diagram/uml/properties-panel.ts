/**
 * 图形属性面板。
 *
 * 选中单个图形时显示于编辑器右侧，可改：填充色、描边色、描边粗细/线型、
 * 文字内容/字号/颜色/对齐。多个选中时只显示"批量"可用的项（对齐、删除）。
 *
 * 面板本身不持有状态——每次选中变化时由外部调用 `update(nodes)` 重绘。
 */

import type { UMLNode } from "./model";

export interface PropertiesPanelOptions {
  onChange: (patch: Partial<UMLNode>, nodeId: string) => void;
  onAlign?: (mode: "left" | "center" | "right" | "top" | "middle" | "bottom") => void;
  onDelete?: () => void;
}

const SWATCHES = [
  "#ffffff", "#f8fafc", "#f1f5f9", "#e2e8f0",
  "#dbeafe", "#e0f2fe", "#dcfce7", "#fef9c3",
  "#fee2e2", "#fce7f3", "#ede9fe", "#f3f4f6",
];

const LINE_COLORS = ["#4a5568", "#1f2430", "#4285f4", "#16a34a", "#dc2626", "#ca8a04"];

export class UmlPropertiesPanel {
  readonly dom: HTMLElement;
  private options: PropertiesPanelOptions;
  private currentId: string | null = null;
  private pending = new Map<HTMLInputElement | HTMLTextAreaElement, {
    timer: ReturnType<typeof setTimeout>;
    commit: () => void;
  }>();

  constructor(options: PropertiesPanelOptions) {
    this.options = options;
    this.dom = document.createElement("aside");
    this.dom.className = "uml-props";
    this.renderEmpty();
  }

  private renderEmpty(): void {
    this.dom.innerHTML = `<div class="uml-props-empty">未选中图形<br><span>点击画布中的图形以编辑属性</span></div>`;
  }

  previewSize(node: Pick<UMLNode, "id" | "width" | "height">): void {
    if (this.currentId !== node.id) return;
    const width = this.dom.querySelector<HTMLInputElement>("#uml-prop-width");
    const height = this.dom.querySelector<HTMLInputElement>("#uml-prop-height");
    if (width) width.value = String(Math.round(node.width));
    if (height) height.value = String(Math.round(node.height));
  }

  /** 选中集或所选图形的已提交属性变化时调用 */
  update(nodes: UMLNode[]): void {
    this.cancelPending();
    this.currentId = nodes.length === 1 ? nodes[0].id : null;
    if (nodes.length === 0) {
      this.renderEmpty();
      return;
    }

    if (nodes.length > 1) {
      this.renderMulti(nodes.length);
      return;
    }

    this.renderSingle(nodes[0]);
  }

  flushPending(): void {
    for (const { commit } of this.pending.values()) commit();
  }

  cancelPending(): void {
    for (const { timer } of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
  }

  private bindDebouncedInput(
    input: HTMLInputElement | HTMLTextAreaElement,
    delay: number,
    onCommit: (value: string) => void,
  ): void {
    let lastValue = input.value;
    const cancel = () => {
      const pending = this.pending.get(input);
      if (pending) clearTimeout(pending.timer);
      this.pending.delete(input);
    };
    const commit = () => {
      cancel();
      if (!this.dom.contains(input) || input.value === lastValue) return;
      lastValue = input.value;
      onCommit(lastValue);
    };
    input.addEventListener("input", () => {
      cancel();
      this.pending.set(input, { timer: setTimeout(commit, delay), commit });
    });
    input.addEventListener("change", commit);
    input.addEventListener("blur", commit);
  }

  private renderMulti(count: number): void {
    this.dom.innerHTML = `
      <div class="uml-props-head">已选中 ${count} 个图形</div>
      <div class="uml-props-section">
        <div class="uml-props-hint">批量操作</div>
        <div class="uml-props-align">
          <button type="button" class="uml-btn uml-btn-sm" data-align="left">左对齐</button>
          <button type="button" class="uml-btn uml-btn-sm" data-align="center">水平居中</button>
          <button type="button" class="uml-btn uml-btn-sm" data-align="right">右对齐</button>
        </div>
        <div class="uml-props-align">
          <button type="button" class="uml-btn uml-btn-sm" data-align="top">顶对齐</button>
          <button type="button" class="uml-btn uml-btn-sm" data-align="middle">垂直居中</button>
          <button type="button" class="uml-btn uml-btn-sm" data-align="bottom">底对齐</button>
        </div>
        <button type="button" class="uml-btn uml-btn-sm uml-btn-danger" data-action="delete">删除选中</button>
      </div>
    `;
    this.bindCommon();
  }

  private renderSingle(node: UMLNode): void {
    this.dom.innerHTML = `
      <div class="uml-props-head">图形属性</div>

      <div class="uml-props-section">
        <label class="uml-props-label">文字</label>
        <textarea class="uml-props-text" id="uml-prop-text" rows="2" placeholder="输入图形文字">${escapeHtml(node.text || "")}</textarea>

        <label class="uml-props-label">字号</label>
        <input class="uml-props-range" type="range" id="uml-prop-fontsize" min="10" max="32" step="1" value="${node.fontSize ?? 14}" />
        <span class="uml-props-value" id="uml-prop-fontsize-val">${node.fontSize ?? 14}px</span>

        <label class="uml-props-label">文字对齐</label>
        <div class="uml-props-align">
          <button type="button" class="uml-btn uml-btn-sm" data-textalign="left">左</button>
          <button type="button" class="uml-btn uml-btn-sm" data-textalign="center">中</button>
          <button type="button" class="uml-btn uml-btn-sm" data-textalign="right">右</button>
        </div>

        <label class="uml-props-label">文字颜色</label>
        <div class="uml-props-swatches" id="uml-prop-textcolors">
          ${LINE_COLORS.map(
            (c) =>
              `<button type="button" class="uml-swatch${c === node.textColor ? " is-active" : ""}" data-color="${c}" style="background:${c}" title="${c}"></button>`
          ).join("")}
        </div>
      </div>

      <div class="uml-props-section">
        <label class="uml-props-label">填充色</label>
        <div class="uml-props-swatches" id="uml-prop-fills">
          ${SWATCHES.map(
            (c) =>
              `<button type="button" class="uml-swatch${c === node.fill ? " is-active" : ""}" data-color="${c}" style="background:${c}" title="${c}"></button>`
          ).join("")}
          <button type="button" class="uml-swatch uml-swatch-none${node.fill ? "" : " is-active"}" data-color="" title="跟随主题">◌</button>
        </div>

        <label class="uml-props-label">描边色</label>
        <div class="uml-props-swatches" id="uml-prop-strokes">
          ${LINE_COLORS.map(
            (c) =>
              `<button type="button" class="uml-swatch${c === node.stroke ? " is-active" : ""}" data-color="${c}" style="background:${c}" title="${c}"></button>`
          ).join("")}
          <button type="button" class="uml-swatch uml-swatch-none${node.stroke ? "" : " is-active"}" data-color="" title="跟随主题">◌</button>
        </div>

        <label class="uml-props-label">描边粗细</label>
        <input class="uml-props-range" type="range" id="uml-prop-strokewidth" min="1" max="6" step="0.5" value="${node.strokeWidth ?? 2}" />
        <span class="uml-props-value" id="uml-prop-strokewidth-val">${node.strokeWidth ?? 2}</span>

        <label class="uml-props-label">线型</label>
        <div class="uml-props-align">
          <button type="button" class="uml-btn uml-btn-sm" data-strokestyle="">实线</button>
          <button type="button" class="uml-btn uml-btn-sm" data-strokestyle="dashed">虚线</button>
          <button type="button" class="uml-btn uml-btn-sm" data-strokestyle="dotted">点线</button>
        </div>
      </div>

      <div class="uml-props-section">
        <label class="uml-props-label">尺寸</label>
        <div class="uml-props-size">
          <label>宽 <input class="uml-props-num" type="number" id="uml-prop-width" min="20" max="2000" value="${Math.round(node.width)}" /></label>
          <label>高 <input class="uml-props-num" type="number" id="uml-prop-height" min="20" max="2000" value="${Math.round(node.height)}" /></label>
        </div>
      </div>

      <div class="uml-props-section">
        <label class="uml-props-label" for="uml-prop-linktarget">关联笔记锚点</label>
        <input class="uml-props-num" type="text" id="uml-prop-linktarget"
          placeholder="例如：架构设计.md#缓存策略"
          value="${escapeHtml(node.linkTarget || "")}" />
      </div>
    `;

    this.bindSingle(node.id);
  }

  private bindCommon(): void {
    this.dom.querySelectorAll<HTMLElement>("[data-align]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const mode = btn.dataset.align as "left" | "center" | "right" | "top" | "middle" | "bottom";
        this.options.onAlign?.(mode);
      });
    });
    this.dom.querySelector('[data-action="delete"]')?.addEventListener("click", () => {
      this.options.onDelete?.();
    });
  }

  private bindSingle(nodeId: string): void {
    const emit = (patch: Partial<UMLNode>) => this.options.onChange(patch, nodeId);

    // 文字：输入即更新（防抖避免大量历史）
    const textEl = this.dom.querySelector<HTMLTextAreaElement>("#uml-prop-text");
    if (textEl) {
      this.bindDebouncedInput(textEl, 350, (text) => emit({ text }));
    }

    // 字号
    const fsEl = this.dom.querySelector<HTMLInputElement>("#uml-prop-fontsize");
    const fsVal = this.dom.querySelector<HTMLElement>("#uml-prop-fontsize-val");
    fsEl?.addEventListener("input", () => {
      const v = Number(fsEl.value);
      if (fsVal) fsVal.textContent = `${v}px`;
      emit({ fontSize: v });
    });

    // 文字对齐
    this.dom.querySelectorAll<HTMLElement>("[data-textalign]").forEach((btn) => {
      btn.addEventListener("click", () => {
        emit({ textAlign: btn.dataset.textalign as "left" | "center" | "right" });
      });
    });

    // 颜色面板
    this.bindSwatches("#uml-prop-fills", "fill", emit);
    this.bindSwatches("#uml-prop-strokes", "stroke", emit);
    this.bindSwatches("#uml-prop-textcolors", "textColor", emit);

    // 描边粗细
    const swEl = this.dom.querySelector<HTMLInputElement>("#uml-prop-strokewidth");
    const swVal = this.dom.querySelector<HTMLElement>("#uml-prop-strokewidth-val");
    swEl?.addEventListener("input", () => {
      const v = Number(swEl.value);
      if (swVal) swVal.textContent = String(v);
      emit({ strokeWidth: v });
    });

    // 线型
    this.dom.querySelectorAll<HTMLElement>("[data-strokestyle]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const v = btn.dataset.strokestyle;
        emit({ strokeStyle: v === "dashed" || v === "dotted" ? v : undefined });
      });
    });

    // 尺寸
    const wEl = this.dom.querySelector<HTMLInputElement>("#uml-prop-width");
    const hEl = this.dom.querySelector<HTMLInputElement>("#uml-prop-height");
    const emitSize = () => {
      const w = Number(wEl?.value);
      const h = Number(hEl?.value);
      if (Number.isFinite(w) && Number.isFinite(h)) emit({ width: w, height: h });
    };
    wEl?.addEventListener("change", emitSize);
    hEl?.addEventListener("change", emitSize);

    // 关联笔记锚点
    const linkEl = this.dom.querySelector<HTMLInputElement>("#uml-prop-linktarget");
    if (linkEl) {
      this.bindDebouncedInput(linkEl, 300, (value) => emit({ linkTarget: value.trim() || undefined }));
    }
  }

  private bindSwatches(
    selector: string,
    field: "fill" | "stroke" | "textColor",
    emit: (patch: Partial<UMLNode>) => void,
  ): void {
    this.dom.querySelectorAll<HTMLElement>(`${selector} .uml-swatch`).forEach((btn) => {
      btn.addEventListener("click", () => {
        const color = btn.dataset.color || undefined;
        emit({ [field]: color });
        // 高亮当前选中
        this.dom
          .querySelectorAll(`${selector} .uml-swatch`)
          .forEach((b) => b.classList.toggle("is-active", b === btn));
      });
    });
  }

  /** 当前编辑的图形 id（供外部判断是否需要刷新） */
  getCurrentId(): string | null {
    return this.currentId;
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
