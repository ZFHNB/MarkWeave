// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { closeHistory, undoDepth } from "prosemirror-history";
import type { EditorView } from "prosemirror-view";
import { MarkWeaveEditor } from "../src/editor";
import { blockDragKey } from "../src/editor/plugins/block-drag";
import { runNativeEditHistory } from "../src/ui/edit-history";

const markdown = Array.from({ length: 30 }, (_, index) => `Paragraph ${index + 1}`).join("\n\n");
let editor: MarkWeaveEditor | undefined;

function makeEditor() {
  const scroller = document.createElement("div");
  scroller.className = "ty-editor-scroller";
  const mountEl = scroller.appendChild(document.createElement("div"));
  document.body.append(scroller);
  editor = new MarkWeaveEditor({ mountEl, initialMarkdown: markdown });
  const view = (editor as unknown as { view: EditorView }).view;
  const coords = vi.spyOn(view, "coordsAtPos").mockReturnValue({ top: 0, bottom: 10, left: 0, right: 100 });
  return { editor, view, scroller, coords };
}

function key(view: EditorView, key: string, ctrlKey = true) {
  view.dom.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey, bubbles: true, cancelable: true }));
}

afterEach(() => {
  editor?.destroy();
  editor = undefined;
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("editor viewport", () => {
  it("keeps the reading position on repeated keyboard and native history events", () => {
    const { editor, view, scroller, coords } = makeEditor();
    editor.focus();
    view.dispatch(view.state.tr.insertText("first ", 1));
    view.dispatch(closeHistory(view.state.tr.insertText("second ", 1)));
    view.dispatch(closeHistory(view.state.tr.insertText("third ", 1)));
    scroller.scrollTop = 620;
    coords.mockClear();

    key(view, "z");
    expect(editor.getMarkdown()).toContain("second first Paragraph 1");
    expect(scroller.scrollTop).toBe(620);

    key(view, "z");
    expect(editor.getMarkdown()).toContain("first Paragraph 1");
    expect(scroller.scrollTop).toBe(620);

    view.dom.dispatchEvent(new InputEvent("beforeinput", {
      inputType: "historyUndo", bubbles: true, cancelable: true,
    }));
    expect(editor.getMarkdown()).toBe(markdown);
    expect(scroller.scrollTop).toBe(620);

    key(view, "y");
    key(view, "y");
    key(view, "y");
    expect(editor.getMarkdown()).toContain("third second first Paragraph 1");
    expect(scroller.scrollTop).toBe(620);
    expect(coords).not.toHaveBeenCalled();
  });

  it("keeps the viewport for native menu undo and redo and respects a modal text input", () => {
    const { editor, view, scroller } = makeEditor();
    const applyDocumentHistory = (redo: boolean) => editor.applyHistory(redo);
    view.dispatch(view.state.tr.insertText("Edited: ", 1));
    scroller.scrollTop = 620;

    runNativeEditHistory("undo", applyDocumentHistory);
    expect(editor.getMarkdown()).toBe(markdown);
    runNativeEditHistory("redo", applyDocumentHistory);
    expect(editor.getMarkdown()).toBe(`Edited: ${markdown}`);
    expect(scroller.scrollTop).toBe(620);

    const modal = document.body.appendChild(document.createElement("div"));
    modal.className = "ty-modal-overlay";
    const input = modal.appendChild(document.createElement("textarea"));
    runNativeEditHistory("undo", applyDocumentHistory);
    expect(editor.getMarkdown()).toBe(`Edited: ${markdown}`);

    const previous = document.execCommand;
    const execCommand = vi.fn();
    document.execCommand = execCommand;
    try {
      input.focus();
      runNativeEditHistory("undo", applyDocumentHistory);
      runNativeEditHistory("redo", applyDocumentHistory);
      expect(execCommand.mock.calls).toEqual([["undo"], ["redo"]]);
      expect(editor.getMarkdown()).toBe(`Edited: ${markdown}`);
    } finally {
      document.execCommand = previous;
    }
  });

  it("keeps focus and scroll on block moves and allows immediate Ctrl+Z", () => {
    const { editor, view, scroller } = makeEditor();
    scroller.scrollTop = 620;
    const { doc, tr } = view.state;
    const first = doc.child(0);
    tr.delete(0, first.nodeSize).insert(tr.doc.content.size, first);
    view.dispatch(tr.setMeta(blockDragKey, true));
    expect(document.activeElement).toBe(view.dom);
    expect(scroller.scrollTop).toBe(620);
    expect(editor.getMarkdown()).toMatch(/^Paragraph 2/);
    key(view, "z");
    expect(editor.getMarkdown()).toBe(markdown);
    expect(scroller.scrollTop).toBe(620);
  });

  it("keeps the position on focus and same-document refresh, while allowing explicit navigation", () => {
    const { editor, view, scroller, coords } = makeEditor();
    vi.spyOn(window, "scrollBy").mockImplementation(() => {});
    scroller.scrollTop = 570;
    editor.setCursorToBlock(18);
    editor.focus();
    editor.setMarkdown(markdown);
    expect(undoDepth(view.state)).toBe(0);
    editor.setMarkdown(markdown.replace("Paragraph 29", "Revised paragraph 29"), { resetHistory: true });
    expect(view.state.selection.$head.parent.textContent).toBe("Paragraph 19");
    expect(scroller.scrollTop).toBe(570);

    coords.mockClear();
    key(view, "Home");
    expect(editor.getCursorPosition()).toBe(1);
    expect(coords).toHaveBeenCalled();
    editor.setMarkdown(markdown, { resetHistory: true, resetScroll: true });
    expect(scroller.scrollTop).toBe(0);
  });
});
