import { Plugin, PluginKey } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

export interface SearchJumpHighlightRange {
  from: number;
  to: number;
  seq: number;
}

export const searchJumpHighlightKey = new PluginKey<SearchJumpHighlightRange | null>("searchJumpHighlight");

/**
 * 在 ProseMirror 状态层维护搜索跳转后的目标段落/子块高亮装饰，
 * 避免直接修改 DOM 类名被 ProseMirror DOMObserver 对齐重建抹除。
 */
export function createSearchJumpHighlightPlugin(): Plugin<SearchJumpHighlightRange | null> {
  return new Plugin<SearchJumpHighlightRange | null>({
    key: searchJumpHighlightKey,
    state: {
      init: () => null,
      apply(tr, prev) {
        const meta = tr.getMeta(searchJumpHighlightKey);
        if (meta === null) return null;
        if (meta && typeof meta.from === "number" && typeof meta.to === "number") {
          return { from: meta.from, to: meta.to, seq: typeof meta.seq === "number" ? meta.seq : 1 };
        }
        if (!prev) return null;
        if (tr.docChanged) {
          const from = tr.mapping.map(prev.from, 1);
          const to = tr.mapping.map(prev.to, -1);
          if (from < 0 || to > tr.doc.content.size || from >= to) return null;
          const node = tr.doc.nodeAt(from);
          if (!node || from + node.nodeSize !== to) return null;
          return { from, to, seq: prev.seq };
        }
        return prev;
      },
    },
    props: {
      decorations(state) {
        const active = searchJumpHighlightKey.getState(state);
        if (!active) return DecorationSet.empty;
        const node = state.doc.nodeAt(active.from);
        if (!node || active.from + node.nodeSize !== active.to) return DecorationSet.empty;
        return DecorationSet.create(state.doc, [
          Decoration.node(active.from, active.to, {
            class: "mw-search-hit-block",
            "data-search-highlighted": "true",
            "data-search-seq": String(active.seq),
          }),
        ]);
      },
    },
  });
}
