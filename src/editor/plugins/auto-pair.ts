import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";

export const autoPairKey = new PluginKey<AutoPairState>("auto-pair");

interface AutoCloseEntry {
  pos: number;
  char: string;
}

interface AutoPairState {
  closeEntries: AutoCloseEntry[];
}

/**
 * 自动配对括号与引号（对标 Typora 的 Auto Pair），以及智能标点。
 */
export interface AutoPairOptions {
  isEnabled: () => boolean;
  smartPunctuation?: () => boolean;
}

const PAIRS: Record<string, string> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "'": "'",
  '"': '"',
  "`": "`",
};

const PURE_CLOSERS = new Set([")", "]", "}"]);
const SYMMETRIC_DELIMITERS = new Set(["'", '"', "`"]);

function charAt(view: EditorView, pos: number): string {
  const size = view.state.doc.content.size;
  if (pos < 0 || pos >= size) return "";
  return view.state.doc.textBetween(pos, pos + 1, "", "");
}

function docCharAt(state: EditorState, pos: number): string {
  const size = state.doc.content.size;
  if (pos < 0 || pos >= size) return "";
  return state.doc.textBetween(pos, pos + 1, "", "");
}

/** 判断文档指定位置上的闭合符是否由自动配对插件插入 */
export function hasAutoPairedCloseAt(
  state: EditorState,
  pos: number,
  expectedChar?: string
): boolean {
  const pluginState = autoPairKey.getState(state);
  if (!pluginState) return false;
  return pluginState.closeEntries.some(
    (entry) =>
      entry.pos === pos &&
      (!expectedChar || entry.char === expectedChar) &&
      docCharAt(state, pos) === entry.char
  );
}

export function consumeAutoPairedClose(tr: Transaction, pos: number): Transaction {
  return tr.setMeta(autoPairKey, { removeAt: pos });
}

function shouldOvertype(view: EditorView, from: number, text: string): boolean {
  const after = charAt(view, from);
  if (after !== text) return false;

  if (PURE_CLOSERS.has(text)) {
    return true;
  }

  if (!SYMMETRIC_DELIMITERS.has(text)) {
    return false;
  }

  if (hasAutoPairedCloseAt(view.state, from, text)) {
    return true;
  }

  // 无插件状态（例如单测桩）或光标从别处移回引号内部：
  // 紧邻闭合引号前且左侧非空白时，键入闭合引号/反引号应右移跳过
  const $from = view.state.selection.$from;
  if ($from.parentOffset === 0) return false;
  const before = charAt(view, from - 1);
  return before !== "" && !/\s/.test(before);
}

export function createAutoPairPlugin(options: AutoPairOptions): Plugin<AutoPairState> {
  return new Plugin<AutoPairState>({
    key: autoPairKey,
    state: {
      init() {
        return { closeEntries: [] };
      },
      apply(tr, prev, _oldState, newState) {
        const meta = tr.getMeta(autoPairKey) as
          | { addAt?: number; char?: string; removeAt?: number }
          | undefined;

        let next = prev.closeEntries;
        if (tr.docChanged && next.length > 0) {
          const docSize = newState.doc.content.size;
          const mapped: AutoCloseEntry[] = [];
          for (const entry of next) {
            if (meta?.removeAt === entry.pos) continue;
            const res = tr.mapping.mapResult(entry.pos, 1);
            if (res.deleted) continue;
            if (res.pos < 0 || res.pos >= docSize) continue;
            if (newState.doc.textBetween(res.pos, res.pos + 1, "", "") !== entry.char) continue;
            mapped.push({ pos: res.pos, char: entry.char });
          }
          next = mapped;
        } else if (meta?.removeAt !== undefined && next.length > 0) {
          next = next.filter((entry) => entry.pos !== meta.removeAt);
        }

        if (meta?.addAt !== undefined && meta.char) {
          next = [...next.filter((e) => e.pos !== meta.addAt), { pos: meta.addAt, char: meta.char }];
        }

        return next === prev.closeEntries ? prev : { closeEntries: next };
      },
    },
    props: {
      handleTextInput(view, from, to, text) {
        const $from = view.state.selection.$from;

        // 智能标点：连续输入三个短横线时合并为长横线（代码块内及行首 `---` 除外，
        // 避免阻塞首行 YAML Front Matter 或段落分割线输入）
        if (options.smartPunctuation?.() && text === "-" && from === to && !$from.parent.type.spec.code) {
          const twoBefore = view.state.doc.textBetween(Math.max(0, from - 2), from, "", "");
          const linePrefix = $from.parent.textBetween(0, $from.parentOffset, "", "");
          if (twoBefore === "--" && !/^\s*--$/.test(linePrefix)) {
            const tr = view.state.tr.insertText("—", from - 2, from);
            tr.setSelection(TextSelection.create(tr.doc, from - 1));
            view.dispatch(tr);
            return true;
          }
          return false;
        }

        if (!options.isEnabled() || from !== to) return false;

        // 连续输入三枚反引号 ` ``` ` 时，不阻断代码块围栏输入
        if (text === "`") {
          const twoBefore = from >= 2 ? view.state.doc.textBetween(from - 2, from, "", "") : "";
          if (twoBefore === "``") {
            return false;
          }
        }

        // Overtype 覆写跳过：光标紧邻闭合符左侧且键入相同字符时仅右移光标 1 位
        if (shouldOvertype(view, from, text)) {
          const tr = view.state.tr
            .setSelection(TextSelection.create(view.state.doc, from + 1))
            .setMeta(autoPairKey, { removeAt: from });
          view.dispatch(tr);
          return true;
        }

        const close = PAIRS[text];
        if (!close) return false;

        const tr = view.state.tr.insertText(text + close, from, to);
        tr.setSelection(TextSelection.create(tr.doc, from + 1));
        tr.setMeta(autoPairKey, { addAt: from + 1, char: close });
        view.dispatch(tr);
        return true;
      },
      handleKeyDown(view, event) {
        if (!options.isEnabled()) return false;
        if (event.key !== "Backspace") return false;

        const { from, empty } = view.state.selection;
        if (!empty || from < 1) return false;

        const before = charAt(view, from - 1);
        const after = charAt(view, from);
        if (PAIRS[before] && PAIRS[before] === after) {
          const tr = view.state.tr.delete(from - 1, from + 1);
          tr.setMeta(autoPairKey, { removeAt: from });
          view.dispatch(tr);
          return true;
        }
        return false;
      },
    },
  });
}
