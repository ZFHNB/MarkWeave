import { Plugin, PluginKey, TextSelection } from "prosemirror-state";
import type { Node as PMNode } from "prosemirror-model";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import katex from "katex";

export const syntaxFoldingKey = new PluginKey("syntaxFolding");

/**
 * Typora 核心机制：光标驱动的语法折叠与显现插件 (Inline Syntax Folding)
 * 1. 块级语法符号（标题的 # 符号、引用标记）在折叠态隐藏，光标进入块时显现
 * 2. 行内样式符号（加粗 **、斜体 *、删除线 ~~、行内代码 `、链接 []()、行内公式 $）在光标离开时折叠，进入时展开
 * 3. 行内公式 `$...$` 在光标离开时实时渲染为 KaTeX 矢量排版；出错时提供清晰角标/悬停报错说明
 *
 * 性能：对不可变 block PMNode 使用 WeakMap 缓存行内公式扫描结果，
 * 避免无公式的大文档在拖拽选区时遍历子孙节点。
 */

export interface SyntaxFoldingOptions {
  /** 编辑器当前是否获得焦点；未提供时始终视为聚焦 */
  isFocused?: () => boolean;
}

const CAPTION_MARKS: Record<string, [string, string]> = {
  strong: ["**", "**"],
  em: ["*", "*"],
  strike: ["~~", "~~"],
  code: ["`", "`"],
  highlight: ["==", "=="],
  superscript: ["^", "^"],
  subscript: ["~", "~"],
  inline_math: ["$", "$"],
};

interface InlineMathEntry {
  relStart: number;
  relEnd: number;
  formula: string;
}

const inlineMathCache = new WeakMap<PMNode, InlineMathEntry[]>();
const EMPTY_MATH_ENTRIES: InlineMathEntry[] = [];

function getBlockInlineMath(block: PMNode): InlineMathEntry[] {
  const cached = inlineMathCache.get(block);
  if (cached) return cached;

  let entries: InlineMathEntry[] | null = null;
  block.descendants((node, offset) => {
    if (!node.isText) return;
    const mathMark = node.marks.find((m) => m.type.name === "inline_math");
    if (!mathMark) return;
    const formula = node.text || String(mathMark.attrs.formula || "");
    if (!formula) return;
    if (!entries) entries = [];
    entries.push({
      relStart: offset,
      relEnd: offset + node.nodeSize,
      formula,
    });
  });

  const resolved = entries ?? EMPTY_MATH_ENTRIES;
  inlineMathCache.set(block, resolved);
  return resolved;
}

export function formatKatexErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || "公式语法错误");
  const stripped = raw.replace(/^KaTeX parse error:\s*/i, "");
  if (/Expected\s*'\}'/i.test(stripped)) return `缺少闭合大括号 }（${stripped}）`;
  if (/Expected\s*'\]'/i.test(stripped)) return `缺少闭合中括号 ]（${stripped}）`;
  if (/Undefined control sequence/i.test(stripped)) return `未定义的 LaTeX 命令（${stripped}）`;
  if (/Extra\s*close brace|\}/i.test(stripped) && /unexpected/i.test(stripped)) {
    return `多余的闭合括号 }（${stripped}）`;
  }
  return stripped;
}

export function renderInlineMathWidget(
  formula: string,
  absStart: number
): (view: EditorView) => HTMLElement {
  return (view: EditorView) => {
    const el = document.createElement("span");
    el.className = "md-inline-math-rendered";
    el.setAttribute("data-formula", formula);

    try {
      el.innerHTML = katex.renderToString(formula, {
        displayMode: false,
        throwOnError: true,
      });
      el.title = `$${formula}$ · 点击编辑公式`;
    } catch (err) {
      const reason = formatKatexErrorMessage(err);
      el.classList.add("is-error");
      el.title = `行内公式语法错误：${reason}`;
      const badge = document.createElement("span");
      badge.className = "md-inline-math-err-badge";
      badge.textContent = "!";
      const code = document.createElement("span");
      code.className = "md-inline-math-err-text";
      code.textContent = formula;
      el.appendChild(code);
      el.appendChild(badge);
    }

    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const target = Math.min(absStart + 1, view.state.doc.content.size);
      view.dispatch(
        view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(target)))
      );
      view.focus();
    });

    return el;
  };
}

function linkMarkers(attrs: Record<string, any>): [string, string] {
  if (attrs.reference) {
    return ["[", attrs.referenceCollapsed ? "][]" : `][${attrs.reference}]`];
  }
  return ["[", `](${attrs.href})`];
}

function metaSpan(className: string, text: string, visible: boolean): HTMLSpanElement {
  const el = document.createElement("span");
  el.className = `${className} ${visible ? "md-visible" : "md-hidden"}`;
  el.textContent = text;
  // 不设 contenteditable="false"：ProseMirror 的 widget 本身已不可编辑，
  // 额外标成 false 会让浏览器把它当成一个"整体对象"，光标无法越过它，
  // 表现为「光标移不到收尾 ** 后面」。
  el.setAttribute("aria-hidden", "true");
  return el;
}

function pushCollapsedInlineMath(
  decorations: Decoration[],
  block: PMNode,
  blockStart: number,
  from: number,
  to: number,
  checkCaret: boolean
): void {
  const mathEntries = getBlockInlineMath(block);
  if (mathEntries.length === 0) return;

  for (const entry of mathEntries) {
    const absStart = blockStart + 1 + entry.relStart;
    const absEnd = blockStart + 1 + entry.relEnd;
    const near = checkCaret && from <= absEnd + 1 && to >= absStart - 1;
    if (near) continue;

    decorations.push(
      Decoration.inline(absStart, absEnd, {
        class: "md-inline-math-source-hidden",
      }),
      Decoration.widget(absStart, renderInlineMathWidget(entry.formula, absStart), {
        side: -1,
      })
    );
  }
}

/** 展开态：标题井号常显，行内标记只在光标附近显现 */
function buildExpandedDecorations(
  block: PMNode,
  blockStart: number,
  from: number,
  to: number
): Decoration[] {
  const decorations: Decoration[] = [
    Decoration.node(blockStart, blockStart + block.nodeSize, { class: "md-focus-block" }),
  ];

  block.descendants((node, offset) => {
    const pos = blockStart + 1 + offset;

    if (node.type.name === "heading") {
      const level = node.attrs.level || 1;
      decorations.push(
        Decoration.widget(
          pos + 1,
          metaSpan("md-meta md-heading-mark", `${"#".repeat(level)} `, true),
          { side: -1, stopEvent: () => false }
        )
      );
    }

    if (!node.isText) return;

    for (const mark of node.marks) {
      const markers =
        mark.type.name === "link"
          ? linkMarkers(mark.attrs as Record<string, any>)
          : CAPTION_MARKS[mark.type.name];
      if (!markers) continue;

      const startPos = pos;
      const endPos = pos + node.nodeSize;
      const near = from <= endPos + 1 && to >= startPos - 1;

      if (mark.type.name === "inline_math") {
        const formula = node.text || String(mark.attrs.formula || "");
        if (!near) {
          decorations.push(
            Decoration.inline(startPos, endPos, {
              class: "md-inline-math-source-hidden",
            }),
            Decoration.widget(startPos, renderInlineMathWidget(formula, startPos), {
              side: -1,
            })
          );
          continue;
        }
        // 光标进入行内公式编辑态时，校验当前源码并在闭合 `$` 旁显示报错角标
        try {
          katex.renderToString(formula, { displayMode: false, throwOnError: true });
        } catch (err) {
          const reason = formatKatexErrorMessage(err);
          decorations.push(
            Decoration.widget(
              endPos,
              () => {
                const warn = document.createElement("span");
                warn.className = "md-inline-math-err-badge is-inline";
                warn.textContent = "!";
                warn.title = `公式语法错误：${reason}`;
                return warn;
              },
              { side: 1 }
            )
          );
        }
      }

      const caretAtStart = from === startPos && to === startPos;
      const caretAtEnd = from === endPos && to === endPos;

      decorations.push(
        Decoration.widget(
          startPos,
          metaSpan("md-meta md-inline-mark md-before", markers[0], near && !caretAtStart),
          { side: -1 }
        ),
        Decoration.widget(
          endPos,
          metaSpan("md-meta md-inline-mark md-after", markers[1], near && !caretAtEnd),
          { side: 1 }
        )
      );
    }
  });

  return decorations;
}

export function createSyntaxFoldingPlugin(options: SyntaxFoldingOptions = {}) {
  let focused = true;
  /**
   * 构建装饰集。
   * 只有光标命中的块才会展开语法标记；其余块仅对含 `inline_math` 节点（O(1) WeakMap 命中）
   * 渲染 KaTeX，维持大文档拖选性能。
   */
  const collect = (doc: PMNode, from: number, to: number): DecorationSet => {
    const useFolding = focused;
    const all: Decoration[] = [];

    doc.forEach((block, offset) => {
      const blockStart = offset;
      const blockEnd = offset + block.nodeSize;
      const touched = useFolding && from <= blockEnd && to >= blockStart;
      if (touched) {
        all.push(...buildExpandedDecorations(block, blockStart, from, to));
      } else {
        pushCollapsedInlineMath(all, block, blockStart, from, to, useFolding);
      }
    });

    return DecorationSet.create(doc, all);
  };

  return new Plugin({
    key: syntaxFoldingKey,
    state: {
      init(_, { doc, selection }) {
        focused = options.isFocused ? options.isFocused() : true;
        return collect(doc, selection.from, selection.to);
      },
      apply(tr, oldSet, oldState, newState) {
        const meta = tr.getMeta(syntaxFoldingKey) as { focused?: boolean } | undefined;
        const selectionChanged = !oldState.selection.eq(newState.selection);
        const docChanged = tr.docChanged;

        if (meta && typeof meta.focused === "boolean") {
          if (focused === meta.focused && !docChanged && !selectionChanged) return oldSet;
          focused = meta.focused;
          return collect(newState.doc, newState.selection.from, newState.selection.to);
        }

        if (!docChanged && !selectionChanged) return oldSet;

        return collect(newState.doc, newState.selection.from, newState.selection.to);
      },
    },
    view(editorView: EditorView) {
      const refresh = (isFocused: boolean) => {
        focused = isFocused;
        editorView.dispatch(editorView.state.tr.setMeta(syntaxFoldingKey, { focused }));
      };

      const onFocus = () => refresh(true);
      const onBlur = () => {
        if (options.isFocused && options.isFocused()) return;
        refresh(false);
      };

      editorView.dom.addEventListener("focus", onFocus);
      editorView.dom.addEventListener("blur", onBlur);

      return {
        destroy() {
          editorView.dom.removeEventListener("focus", onFocus);
          editorView.dom.removeEventListener("blur", onBlur);
        },
      };
    },
    props: {
      decorations(state) {
        return this.getState(state);
      },
    },
  });
}
