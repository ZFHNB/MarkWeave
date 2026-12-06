import { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import { EditorView, type NodeView } from "prosemirror-view";

export interface FootnoteIndexInfo {
  numbers: Map<string, number>;
}

/**
 * 按正文出现顺序为所有脚注分配可见序号（1, 2, 3...），
 * 孤立的底部脚注定义依次排在引用之后。
 */
export function computeFootnoteNumbers(doc: PMNode): FootnoteIndexInfo {
  const numbers = new Map<string, number>();
  let next = 1;

  doc.descendants((node) => {
    if (node.type.name === "footnote_ref") {
      const id = String(node.attrs.id || "");
      if (id && !numbers.has(id)) {
        numbers.set(id, next++);
      }
    }
    return true;
  });

  doc.descendants((node) => {
    if (node.type.name === "footnote_definition") {
      const id = String(node.attrs.id || "");
      if (id && !numbers.has(id)) {
        numbers.set(id, next++);
      }
    }
    return true;
  });

  return { numbers };
}

function flashElement(el: HTMLElement): void {
  el.classList.remove("is-footnote-highlight");
  void el.offsetWidth;
  el.classList.add("is-footnote-highlight");
  setTimeout(() => el.classList.remove("is-footnote-highlight"), 1400);
}

function escapeSelectorAttr(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function jumpToFootnoteDefinition(view: EditorView, id: string): boolean {
  if (!id) return false;
  const selector = `.md-footnote-def[data-footnote-id="${escapeSelectorAttr(id)}"]`;
  const target = view.dom.querySelector<HTMLElement>(selector);
  if (!target) return false;
  target.scrollIntoView?.({ behavior: "smooth", block: "center" });
  flashElement(target);
  const input = target.querySelector<HTMLTextAreaElement>(".md-footnote-input");
  if (input) {
    setTimeout(() => input.focus(), 60);
  }
  return true;
}

export function jumpToFootnoteReference(view: EditorView, id: string): boolean {
  if (!id) return false;
  const selector = `.md-footnote-ref[data-footnote-id="${escapeSelectorAttr(id)}"]`;
  const target = view.dom.querySelector<HTMLElement>(selector);
  if (target) {
    target.scrollIntoView?.({ behavior: "smooth", block: "center" });
    flashElement(target);
  }

  let refPos: number | null = null;
  view.state.doc.descendants((node, pos) => {
    if (refPos !== null) return false;
    if (node.type.name === "footnote_ref" && node.attrs.id === id) {
      refPos = pos;
      return false;
    }
    return true;
  });

  if (refPos !== null) {
    const clamped = Math.min(refPos + 1, view.state.doc.content.size);
    view.dispatch(
      view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(clamped))).scrollIntoView()
    );
    view.focus();
    return true;
  }
  return Boolean(target);
}

export function refreshFootnoteBadges(view: EditorView): void {
  const { numbers } = computeFootnoteNumbers(view.state.doc);
  view.dom.querySelectorAll<HTMLElement>(".md-footnote-ref[data-footnote-id]").forEach((el) => {
    const id = el.getAttribute("data-footnote-id") || "";
    const num = numbers.get(id);
    const display = num !== undefined ? `[${num}]` : `[${id}]`;
    if (el.textContent !== display) el.textContent = display;
    if (num !== undefined) el.setAttribute("data-footnote-num", String(num));
  });
  view.dom.querySelectorAll<HTMLElement>(".md-footnote-def[data-footnote-id]").forEach((el) => {
    const id = el.getAttribute("data-footnote-id") || "";
    const num = numbers.get(id);
    const badge = el.querySelector<HTMLElement>(".md-footnote-def-num");
    if (badge) {
      badge.textContent = num !== undefined ? `[${num}]` : "[-]";
    }
  });
}

export const footnoteSyncKey = new PluginKey("footnote-sync");

export function createFootnoteSyncPlugin(): Plugin {
  return new Plugin({
    key: footnoteSyncKey,
    view(editorView) {
      requestAnimationFrame(() => {
        if (!editorView.isDestroyed) refreshFootnoteBadges(editorView);
      });
      return {
        update(view, prevState) {
          if (view.state.doc !== prevState.doc) {
            refreshFootnoteBadges(view);
          }
        },
      };
    },
  });
}

/** 正文脚注引用徽标（显示序号如 `[1]`，支持悬停预览与点击跳转到底部定义） */
export class FootnoteRefView implements NodeView {
  dom: HTMLElement;
  node: PMNode;
  view: EditorView;
  getPos: () => number | undefined;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement("sup");
    this.dom.className = "md-footnote-ref";
    this.dom.setAttribute("contenteditable", "false");
    this.syncDom();

    this.dom.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    this.dom.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const id = String(this.node.attrs.id || "");
      jumpToFootnoteDefinition(this.view, id);
    });
  }

  private syncDom(): void {
    const id = String(this.node.attrs.id || "");
    const { numbers } = computeFootnoteNumbers(this.view.state.doc);
    const num = numbers.get(id);
    this.dom.setAttribute("data-footnote-id", id);
    if (num !== undefined) {
      this.dom.setAttribute("data-footnote-num", String(num));
      this.dom.textContent = `[${num}]`;
      this.dom.title = `脚注 [${num}] ([^${id}]) · 点击跳转到定义`;
    } else {
      this.dom.removeAttribute("data-footnote-num");
      this.dom.textContent = `[${id || "?"}]`;
      this.dom.title = `脚注 [^${id}] · 点击跳转到定义`;
    }
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.syncDom();
    return true;
  }

  stopEvent(): boolean {
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }
}

/** 底部脚注定义卡片（直接显示可编辑脚注正文 + 返回引用跳转按钮） */
export class FootnoteDefView implements NodeView {
  dom: HTMLElement;
  node: PMNode;
  view: EditorView;
  getPos: () => number | undefined;

  private numBadge: HTMLButtonElement;
  private idLabel: HTMLSpanElement;
  private textarea: HTMLTextAreaElement;
  private backBtn: HTMLButtonElement;

  constructor(node: PMNode, view: EditorView, getPos: () => number | undefined) {
    this.node = node;
    this.view = view;
    this.getPos = getPos;

    this.dom = document.createElement("div");
    this.dom.className = "md-footnote-def md-block";
    this.dom.setAttribute("contenteditable", "false");

    const head = document.createElement("div");
    head.className = "md-footnote-def-head";

    this.numBadge = document.createElement("button");
    this.numBadge.type = "button";
    this.numBadge.className = "md-footnote-def-num";
    this.numBadge.title = "点击返回正文脚注引用处";
    this.numBadge.addEventListener("mousedown", (e) => e.preventDefault());
    this.numBadge.addEventListener("click", (e) => {
      e.preventDefault();
      jumpToFootnoteReference(this.view, String(this.node.attrs.id || ""));
    });

    this.idLabel = document.createElement("span");
    this.idLabel.className = "md-footnote-def-id";

    this.backBtn = document.createElement("button");
    this.backBtn.type = "button";
    this.backBtn.className = "md-footnote-backref";
    this.backBtn.textContent = "↩";
    this.backBtn.title = "返回正文引用";
    this.backBtn.setAttribute("aria-label", "返回正文脚注引用");
    this.backBtn.addEventListener("mousedown", (e) => e.preventDefault());
    this.backBtn.addEventListener("click", (e) => {
      e.preventDefault();
      jumpToFootnoteReference(this.view, String(this.node.attrs.id || ""));
    });

    head.appendChild(this.numBadge);
    head.appendChild(this.idLabel);
    head.appendChild(this.backBtn);

    this.textarea = document.createElement("textarea");
    this.textarea.className = "md-footnote-input";
    this.textarea.rows = 1;
    this.textarea.placeholder = "输入脚注解释内容…";
    this.textarea.setAttribute("aria-label", `脚注 ${node.attrs.id || ""} 内容`);
    this.textarea.addEventListener("mousedown", (e) => e.stopPropagation());
    this.textarea.addEventListener("input", () => {
      this.autoResize();
      this.commit();
    });
    this.textarea.addEventListener("blur", () => this.commit());
    this.textarea.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        this.textarea.blur();
        this.view.focus();
      }
    });

    this.dom.appendChild(head);
    this.dom.appendChild(this.textarea);

    this.syncDom(true);
    requestAnimationFrame(() => this.autoResize());
  }

  private autoResize(): void {
    const lines = Math.max(1, (this.textarea.value || "").split("\n").length);
    this.textarea.rows = lines;
    this.textarea.style.height = "auto";
    if (this.textarea.scrollHeight > 0) {
      this.textarea.style.height = `${this.textarea.scrollHeight}px`;
    }
  }

  private syncDom(forceValue = false): void {
    const id = String(this.node.attrs.id || "");
    const content = String(this.node.attrs.content || "");
    const { numbers } = computeFootnoteNumbers(this.view.state.doc);
    const num = numbers.get(id);

    this.dom.setAttribute("data-footnote-id", id);
    this.dom.setAttribute("data-content", encodeURIComponent(content));
    this.numBadge.textContent = num !== undefined ? `[${num}]` : "[-]";
    this.idLabel.textContent = `[^${id}]`;
    this.textarea.setAttribute("aria-label", `脚注 ${id} 内容`);

    if (forceValue || document.activeElement !== this.textarea) {
      this.textarea.value = content;
      this.autoResize();
    }
  }

  private commit(): void {
    const pos = this.getPos();
    if (typeof pos !== "number") return;
    const value = this.textarea.value;
    if (value === (this.node.attrs.content || "")) return;
    this.dom.setAttribute("data-content", encodeURIComponent(value));
    this.view.dispatch(
      this.view.state.tr.setNodeMarkup(pos, undefined, {
        ...this.node.attrs,
        content: value,
      })
    );
  }

  update(node: PMNode): boolean {
    if (node.type !== this.node.type) return false;
    this.node = node;
    this.syncDom();
    return true;
  }

  stopEvent(): boolean {
    return true;
  }

  ignoreMutation(): boolean {
    return true;
  }
}
