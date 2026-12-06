import type { Node as PMNode } from "prosemirror-model";
import { Plugin } from "prosemirror-state";
import { DocAttrStep, Mapping } from "prosemirror-transform";
import { getDocumentInk, inkBlockSignature, remapDocumentInk } from "../../drawing/document-ink";

export function createDocumentInkPlugin(): Plugin {
  return new Plugin({
    appendTransaction(transactions, oldState, newState) {
      const ink = getDocumentInk(newState.doc);
      if (!ink?.strokes.length || !newState.doc.childCount || oldState.doc.content.eq(newState.doc.content)) return null;
      if (transactions.some((tr) => tr.getMeta("replaceMarkdown") ||
        tr.steps.some((step) => step instanceof DocAttrStep && step.attr === "mwInk"))) return null;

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
  });
}
