import { Plugin, PluginKey, TextSelection, type EditorState } from "prosemirror-state";
import type { MarkType } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { toggleMark } from "prosemirror-commands";
import { schema } from "../schema";

export const selectionBubbleKey = new PluginKey("selection-bubble");

export type SelectionBubbleAiAction = "explain" | "polish" | "diagram" | "translate";

export interface SelectionBubbleOptions {
  onAiAction?: (action: SelectionBubbleAiAction, selectedText: string) => void;
}

/** 判断当前选区是否适合展示行内悬浮气泡格式栏 */
export function shouldShowSelectionBubble(state: EditorState): boolean {
  const { selection } = state;
  if (!(selection instanceof TextSelection)) return false;
  if (selection.empty || selection.from >= selection.to) return false;
  const { $from, $to } = selection;
  if ($from.parent.type.spec.code || $to.parent.type.spec.code) return false;
  if ($from.parent.type.name === "math_block" || $from.parent.type.name === "yaml_frontmatter") return false;
  const selectedText = state.doc.textBetween(selection.from, selection.to, " ").trim();
  return selectedText.length > 0;
}

function isMarkActive(state: EditorState, type: MarkType): boolean {
  const { from, to, empty, $from } = state.selection;
  if (empty) return Boolean(type.isInSet(state.storedMarks || $from.marks()));
  return state.doc.rangeHasMark(from, to, type);
}

export function createSelectionBubblePlugin(options: SelectionBubbleOptions = {}): Plugin {
  let bubbleEl: HTMLElement | null = null;
  let linkBarEl: HTMLElement | null = null;
  let linkInputEl: HTMLInputElement | null = null;
  let activeView: EditorView | null = null;
  let linkEditing = false;

  const ensureBubble = (): HTMLElement => {
    if (bubbleEl && document.body.contains(bubbleEl)) return bubbleEl;

    const el = document.createElement("div");
    el.className = "md-selection-bubble";
    el.setAttribute("role", "toolbar");
    el.setAttribute("aria-label", "文本格式悬浮工具栏");
    el.setAttribute("contenteditable", "false");
    el.style.display = "none";

    const row = document.createElement("div");
    row.className = "md-bubble-row";

    const makeBtn = (
      id: string,
      html: string,
      title: string,
      onClick: () => void,
      extraClass = ""
    ) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `md-bubble-btn${extraClass ? ` ${extraClass}` : ""}`;
      btn.dataset.bubbleAction = id;
      btn.title = title;
      btn.setAttribute("aria-label", title);
      btn.innerHTML = html;
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        e.stopPropagation();
        onClick();
      });
      return btn;
    };

    const toggle = (mark: MarkType) => {
      if (!activeView) return;
      toggleMark(mark)(activeView.state, activeView.dispatch);
      activeView.focus();
    };

    row.appendChild(makeBtn("strong", "<b>B</b>", "加粗 (Ctrl+B)", () => toggle(schema.marks.strong)));
    row.appendChild(makeBtn("em", "<i>I</i>", "斜体 (Ctrl+I)", () => toggle(schema.marks.em)));
    row.appendChild(makeBtn("highlight", "<mark>==</mark>", "高亮 (==text==)", () => toggle(schema.marks.highlight)));
    row.appendChild(makeBtn("strike", "<s>S</s>", "删除线 (~~text~~)", () => toggle(schema.marks.strike)));
    row.appendChild(makeBtn("code", "&lt;/&gt;", "行内代码 (`code`)", () => toggle(schema.marks.code)));
    row.appendChild(
      makeBtn("inline_math", "$x$", "转为行内公式 ($...$)", () => {
        if (!activeView) return;
        const { state, dispatch } = activeView;
        const { from, to } = state.selection;
        if (isMarkActive(state, schema.marks.inline_math)) {
          dispatch(state.tr.removeMark(from, to, schema.marks.inline_math));
        } else {
          const formula = state.doc.textBetween(from, to, " ").trim();
          dispatch(state.tr.addMark(from, to, schema.marks.inline_math.create({ formula })));
        }
        activeView.focus();
      })
    );
    row.appendChild(
      makeBtn("link", "🔗", "添加或修改超链接", () => {
        if (!activeView) return;
        const { state } = activeView;
        const { from, to } = state.selection;
        let currentHref = "";
        state.doc.nodesBetween(from, to, (node) => {
          const m = node.marks.find((item) => item.type === schema.marks.link);
          if (m && !currentHref) currentHref = m.attrs.href || "";
        });
        linkEditing = !linkEditing;
        if (linkEditing && linkBarEl && linkInputEl) {
          linkBarEl.style.display = "flex";
          linkInputEl.value = currentHref;
          linkInputEl.focus();
          linkInputEl.select();
        } else if (linkBarEl) {
          linkBarEl.style.display = "none";
        }
      })
    );

    const sep = document.createElement("span");
    sep.className = "md-bubble-sep";
    row.appendChild(sep);

    const runAi = (action: SelectionBubbleAiAction) => {
      if (!activeView) return;
      const { from, to } = activeView.state.selection;
      const selected = activeView.state.doc.textBetween(from, to, "\n").trim();
      if (!selected) return;
      options.onAiAction?.(action, selected);
    };

    row.appendChild(makeBtn("ai-explain", "✨ 解释", "由 AI 解释选中内容", () => runAi("explain"), "md-bubble-ai"));
    row.appendChild(makeBtn("ai-translate", "翻译", "对照翻译选中文献", () => runAi("translate"), "md-bubble-ai"));
    row.appendChild(makeBtn("ai-polish", "润色", "由 AI 润色选中文本", () => runAi("polish"), "md-bubble-ai"));
    row.appendChild(makeBtn("ai-diagram", "❖ 转图", "将选中描述一键转为 Mermaid / UML 图表", () => runAi("diagram"), "md-bubble-ai"));

    el.appendChild(row);

    const linkBar = document.createElement("div");
    linkBar.className = "md-bubble-link-row";
    linkBar.style.display = "none";

    const input = document.createElement("input");
    input.type = "url";
    input.className = "md-bubble-link-input";
    input.placeholder = "输入链接地址 (https:// 或 ./笔记.md)";

    const applyBtn = document.createElement("button");
    applyBtn.type = "button";
    applyBtn.className = "md-bubble-link-apply";
    applyBtn.textContent = "应用";

    const commitLink = () => {
      if (!activeView) return;
      const url = input.value.trim();
      const { from, to } = activeView.state.selection;
      let tr = activeView.state.tr.removeMark(from, to, schema.marks.link);
      if (url) {
        tr = tr.addMark(from, to, schema.marks.link.create({ href: url }));
      }
      activeView.dispatch(tr);
      linkEditing = false;
      linkBar.style.display = "none";
      activeView.focus();
    };

    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") {
        e.preventDefault();
        commitLink();
      } else if (e.key === "Escape") {
        e.preventDefault();
        linkEditing = false;
        linkBar.style.display = "none";
        activeView?.focus();
      }
    });
    applyBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      commitLink();
    });

    linkBar.appendChild(input);
    linkBar.appendChild(applyBtn);
    el.appendChild(linkBar);

    linkBarEl = linkBar;
    linkInputEl = input;
    document.body.appendChild(el);
    bubbleEl = el;
    return el;
  };

  const hide = () => {
    if (bubbleEl) bubbleEl.style.display = "none";
    if (linkBarEl) linkBarEl.style.display = "none";
    linkEditing = false;
  };

  const syncStates = (el: HTMLElement, state: EditorState) => {
    const map: Record<string, MarkType> = {
      strong: schema.marks.strong,
      em: schema.marks.em,
      highlight: schema.marks.highlight,
      strike: schema.marks.strike,
      code: schema.marks.code,
      inline_math: schema.marks.inline_math,
      link: schema.marks.link,
    };
    el.querySelectorAll<HTMLButtonElement>("[data-bubble-action]").forEach((btn) => {
      const key = btn.dataset.bubbleAction || "";
      const mark = map[key];
      if (mark) btn.classList.toggle("is-active", isMarkActive(state, mark));
    });
  };

  const position = (view: EditorView) => {
    const el = ensureBubble();
    el.style.display = "block";
    syncStates(el, view.state);

    if (typeof view.coordsAtPos !== "function") return;
    try {
      const { from, to } = view.state.selection;
      const startCoords = view.coordsAtPos(from);
      const endCoords = view.coordsAtPos(to);
      const rect = el.getBoundingClientRect();
      const midX = (startCoords.left + endCoords.right) / 2;
      const width = rect.width || 380;
      const height = rect.height || 36;
      const left = Math.max(8, Math.min(midX - width / 2, window.innerWidth - width - 8));
      let top = Math.min(startCoords.top, endCoords.top) - height - 8;
      if (top < 8) {
        top = Math.max(startCoords.bottom, endCoords.bottom) + 8;
      }
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
    } catch {
      // jsdom fallback
    }
  };

  return new Plugin({
    key: selectionBubbleKey,
    view(editorView) {
      activeView = editorView;

      const updateBubble = (view: EditorView) => {
        activeView = view;
        // 查找导航也会设置文本选区，输入框仍有焦点时不要弹出格式栏。
        if (view.root.activeElement?.closest(".md-search-panel") || !shouldShowSelectionBubble(view.state)) {
          if (!linkEditing) hide();
          return;
        }
        position(view);
      };

      const onDocMouseDown = (e: MouseEvent) => {
        if (bubbleEl && bubbleEl.contains(e.target as Node)) return;
        linkEditing = false;
        if (linkBarEl) linkBarEl.style.display = "none";
      };

      const onBlur = () => {
        setTimeout(() => {
          const active = document.activeElement;
          if (bubbleEl && active && bubbleEl.contains(active)) return;
          if (!editorView.hasFocus()) hide();
        }, 80);
      };

      document.addEventListener("mousedown", onDocMouseDown, true);
      editorView.dom.addEventListener("blur", onBlur);

      return {
        update(view, prevState) {
          if (view.state.doc === prevState.doc && view.state.selection.eq(prevState.selection)) return;
          updateBubble(view);
        },
        destroy() {
          document.removeEventListener("mousedown", onDocMouseDown, true);
          editorView.dom.removeEventListener("blur", onBlur);
          bubbleEl?.remove();
          bubbleEl = null;
          linkBarEl = null;
          linkInputEl = null;
          activeView = null;
        },
      };
    },
  });
}
