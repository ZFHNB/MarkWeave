import type { Node as PMNode } from "prosemirror-model";
import { Plugin } from "prosemirror-state";
import { DocAttrStep, Mapping } from "prosemirror-transform";
import type { EditorView } from "prosemirror-view";
import {
  getDocumentInk,
  inkBlockSignature,
  reanchorDocumentInk,
  remapDocumentInk,
} from "../../drawing/document-ink";

/**
 * 墨迹锚点跟随正文。
 *
 * 难点：锚点（block/signature）是文档根节点的属性。改这个属性会让
 * ProseMirror 的 docViewDesc.matchesNode 变成 false，从而在 updateState 时
 * 重建整个文档 DOM。若此时浏览器正在输入法组字（composition），重建会把
 * 组字中的文本抛出 DOM —— 表现为拼音输入时文本重复、乱码或丢失。
 *
 * 因此组字期间绝不改文档属性，只记下「待重锚」；组字结束后再补一次
 * reanchor。这样既不会打断输入法，也不会让旧锚点长期失效导致笔迹消失。
 */
export function createDocumentInkPlugin(): Plugin {
  let pendingAfterComposition = false;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  return new Plugin({
    appendTransaction(transactions, oldState, newState) {
      const ink = getDocumentInk(newState.doc);
      if (!ink?.strokes.length || !newState.doc.childCount || oldState.doc.content.eq(newState.doc.content)) return null;
      if (transactions.some((tr) => tr.getMeta("replaceMarkdown") ||
        tr.steps.some((step) => step instanceof DocAttrStep && step.attr === "mwInk"))) return null;

      // 输入法组字过程中改根属性会重建 DOM，直接打断组字。
      if (transactions.some((tr) => tr.getMeta("composition"))) {
        pendingAfterComposition = true;
        return null;
      }

      const mapping = new Mapping();
      for (const tr of transactions) mapping.appendMapping(tr.mapping);

      const oldOffsets: number[] = [];
      oldState.doc.forEach((_node, offset) => oldOffsets.push(offset));
      const newIndices = new Map<PMNode, number[]>();
      newState.doc.forEach((node, _offset, index) => {
        const indices = newIndices.get(node);
        if (indices) indices.push(index);
        else newIndices.set(node, [index]);
      });

      const anchors = new Map<number, { block: number; signature: string }>();
      const updated = remapDocumentInk(ink, ({ block: previous }) => {
        const existing = anchors.get(previous);
        if (existing) return existing;

        const oldNode = oldState.doc.maybeChild(previous);
        let block = Math.min(previous, newState.doc.childCount - 1);
        if (oldNode) {
          const inner = oldOffsets[previous] + Math.min(1, oldNode.nodeSize - 1);
          const mapped = mapping.map(inner, 1);
          const near = newState.doc.resolve(mapped).index(0);
          block = Math.min(near, newState.doc.childCount - 1);

          // Moving an existing node can be encoded as deletion plus insertion. Its reference
          // survives even when the position map has lost the original block's position.
          let distance = Infinity;
          for (const index of newIndices.get(oldNode) ?? []) {
            const nextDistance = Math.abs(index - near);
            if (nextDistance >= distance) continue;
            distance = nextDistance;
            block = index;
          }
        }

        const anchor = { block, signature: inkBlockSignature(newState.doc.child(block)) };
        anchors.set(previous, anchor);
        return anchor;
      });

      // ProseMirror records an appended DocAttrStep in the originating history event.
      return updated === ink ? null : newState.tr.setDocAttribute("mwInk", updated);
    },
    view(editorView: EditorView) {
      const flushPending = (): void => {
        if (!pendingAfterComposition) return;
        // 组字可能跨多个事件循环（拼音每敲一个字母就更新一次），
        // 只要编辑器仍在组字就继续等，绝不在组字中途改文档属性。
        if (editorView.composing) return;
        pendingAfterComposition = false;
        const ink = getDocumentInk(editorView.state.doc);
        if (!ink?.strokes.length) return;
        // 组字结束后按签名重新锚定：不依赖组字期间的 position mapping。
        const next = reanchorDocumentInk(ink, editorView.state.doc);
        if (next === ink) return;
        editorView.dispatch(
          editorView.state.tr.setDocAttribute("mwInk", next).setMeta("inkReanchor", true)
        );
      };

      const scheduleFlush = (): void => {
        if (!pendingAfterComposition) return;
        if (flushTimer !== null) clearTimeout(flushTimer);
        // 等浏览器把组字收尾、DOM observer 落定后再改属性。
        flushTimer = setTimeout(() => {
          flushTimer = null;
          flushPending();
        }, 0);
      };

      const onCompositionEnd = (): void => {
        // 组字结束的同一拍里 DOM 还没稳定，推迟到下一回合再重锚。
        setTimeout(scheduleFlush, 0);
      };

      editorView.dom.addEventListener("compositionend", onCompositionEnd);
      return {
        update() {
          if (pendingAfterComposition) scheduleFlush();
        },
        destroy() {
          if (flushTimer !== null) clearTimeout(flushTimer);
          editorView.dom.removeEventListener("compositionend", onCompositionEnd);
        },
      };
    },
  });
}
