import { Node as PMNode } from "prosemirror-model";
import { EditorView, type NodeView } from "prosemirror-view";
import katex from "katex";
import "katex/dist/katex.min.css";
import { formatKatexErrorMessage } from "../plugins/syntax-folding";

export class MathBlockView implements NodeView {
  dom: HTMLElement;
  node: PMNode;
  view: EditorView;
  getPos: () => number | undefined;

  private previewEl: HTMLElement;
  private editorEl: HTMLElement;
  private textarea: HTMLTextAreaElement;
  private isEditing: boolean = false;
  private resize?: ResizeObserver;
  private lastWidth = -1;
  private fitFrame?: number;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement("div");
    this.dom.className = "md-math-block-container md-block";

    // 预览区域
    this.previewEl = document.createElement("div");
    this.previewEl.className = "md-math-preview";
    this.previewEl.addEventListener("click", () => this.startEditing());

    // 编辑区域 (双击或点击展开)
    this.editorEl = document.createElement("div");
    this.editorEl.className = "md-math-editor";
    this.editorEl.style.display = "none";

    const label = document.createElement("div");
    label.className = "md-math-label";
    label.textContent = "LaTeX 数学公式编辑器（按 Esc 或点击外部保存）";

    this.textarea = document.createElement("textarea");
    this.textarea.className = "md-math-input";
    this.textarea.setAttribute("aria-label", "LaTeX 公式");
    this.textarea.value = node.attrs.formula || "f(x) = \\int_{-\\infty}^\\infty \\hat f(\\xi)\\,e^{2 \\pi i \\xi x} \\,d\\xi";
    this.textarea.rows = 3;

    this.textarea.addEventListener("input", () => {
      this.renderKaTeX(this.textarea.value);
    });

    this.textarea.addEventListener("blur", () => {
      this.stopEditing();
    });

    this.textarea.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.stopEditing();
      }
    });

    this.editorEl.appendChild(label);
    this.editorEl.appendChild(this.textarea);

    this.dom.appendChild(this.previewEl);
    this.dom.appendChild(this.editorEl);

    const initialFormula = node.attrs.formula || this.textarea.value;
    this.renderKaTeX(initialFormula);
    if (typeof ResizeObserver !== "undefined") {
      // A zoom change also changes the preview height. Defer writes until
      // after the observation cycle and ignore height-only notifications.
      this.resize = new ResizeObserver(() => {
        if (this.fitFrame !== undefined || this.previewEl.clientWidth === this.lastWidth) return;
        this.fitFrame = requestAnimationFrame(() => {
          this.fitFrame = undefined;
          this.fitFormula();
        });
      });
      this.resize.observe(this.previewEl);
    }
  }

  private fitFormula() {
    const display = this.previewEl.querySelector<HTMLElement>(":scope > .katex-display");
    const width = this.previewEl.clientWidth;
    if (!display || !width || this.lastWidth === width) return;
    this.lastWidth = width;
    display.style.zoom = "";
    const natural = display.scrollWidth;
    // Keep large equations legible. Beyond this point the preview itself
    // scrolls, without widening the page or overlapping the equation tag.
    if (natural > width) display.style.zoom = String(Math.max(0.75, (width - 2) / natural));
    if (document.fonts?.status === "loading") {
      void document.fonts.ready.then(() => {
        if (!display.isConnected) return;
        this.lastWidth = -1;
        this.fitFormula();
      });
    }
  }

  destroy() {
    this.resize?.disconnect();
    if (this.fitFrame !== undefined) cancelAnimationFrame(this.fitFrame);
  }

  private startEditing() {
    this.isEditing = true;
    this.editorEl.style.display = "block";
    this.textarea.focus();
    this.textarea.select();
  }

  private stopEditing() {
    this.isEditing = false;
    this.editorEl.style.display = "none";
    const pos = this.getPos();
    if (typeof pos === "number") {
      this.view.dispatch(
        this.view.state.tr.setNodeMarkup(pos, undefined, {
          formula: this.textarea.value,
        })
      );
    }
  }

  private renderKaTeX(formula: string) {
    if (!formula.trim()) {
      this.previewEl.innerHTML = `<span class="md-math-placeholder">点击输入 LaTeX 数学公式…</span>`;
      return;
    }

    try {
      this.previewEl.innerHTML = katex.renderToString(formula, {
        displayMode: true,
        throwOnError: true,
      });
      this.previewEl.classList.remove("is-error");
      this.lastWidth = -1;
      if (this.previewEl.isConnected) this.fitFormula();
    } catch (err: unknown) {
      const reason = formatKatexErrorMessage(err);
      const rendered = katex.renderToString(formula, {
        displayMode: true,
        throwOnError: false,
      });
      this.previewEl.classList.add("is-error");
      this.previewEl.innerHTML = `
        <div class="md-math-error-rendered">${rendered}</div>
        <div class="md-math-error-tip" title="${reason.replace(/"/g, "&quot;")}">
          <span class="md-math-error-badge">!</span>
          <span>公式语法错误：${reason.replace(/</g, "&lt;")}</span>
        </div>
      `;
    }
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    if (!this.isEditing) {
      this.textarea.value = node.attrs.formula || "";
      this.renderKaTeX(this.textarea.value);
    }
    return true;
  }

  stopEvent(e: Event): boolean {
    return this.dom.contains(e.target as Node);
  }

  ignoreMutation(): boolean {
    return true;
  }
}
