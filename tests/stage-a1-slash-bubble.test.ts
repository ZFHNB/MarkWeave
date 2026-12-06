// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { schema } from "../src/editor/schema";
import { markdownToDoc, docToMarkdown } from "../src/editor/serializer/markdown";
import {
  createSlashMenuPlugin,
  detectSlashQuery,
  filterSlashEntries,
} from "../src/editor/plugins/slash-menu";
import {
  createSelectionBubblePlugin,
  shouldShowSelectionBubble,
} from "../src/editor/plugins/selection-bubble";

describe("Stage A-1: Slash Menu & Selection Bubble Toolbar", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("detects `/` commands at paragraph start or after space, ignoring URLs", () => {
    const emptySlash = markdownToDoc("/table", schema);
    let state = EditorState.create({ doc: emptySlash });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 7)));
    expect(detectSlashQuery(state)).toMatchObject({ query: "table", slashPos: 1, cursorPos: 7 });

    const urlDoc = markdownToDoc("Visit https://example.com/foo", schema);
    let urlState = EditorState.create({ doc: urlDoc });
    urlState = urlState.apply(
      urlState.tr.setSelection(TextSelection.create(urlState.doc, urlDoc.content.size - 1))
    );
    expect(detectSlashQuery(urlState)).toBeNull();
  });

  it("filters slash entries cleanly by keyword, Chinese label, and Mermaid presets", () => {
    expect(filterSlashEntries("mermaid").map((e) => e.id)).toContain("mermaid");
    expect(filterSlashEntries("mermaid").map((e) => e.id)).toContain("mermaid_sequence");
    expect(filterSlashEntries("公式")[0].id).toBe("math_block");
    expect(filterSlashEntries("时序")[0].id).toBe("mermaid_sequence");
  });

  it("executes slash entry and removes `/query` text from editor", () => {
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const executed: string[] = [];
    const doc = markdownToDoc("", schema);
    const state = EditorState.create({
      doc,
      plugins: [createSlashMenuPlugin({ onExecute: (action) => executed.push(action) })],
    });
    const view = new EditorView(mount, {
      state,
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
      },
    });
    view.dispatch(view.state.tr.insertText("/math", 1));

    view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(executed).toEqual(["math_block"]);
    expect(view.state.doc.textContent).toBe("");
    view.destroy();
  });

  it("shows floating bubble toolbar on text selection and applies bold / highlight / AI actions", () => {
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const aiSpy = vi.fn();
    const doc = markdownToDoc("Hello MarkWeave world", schema);
    const state = EditorState.create({
      doc,
      plugins: [createSelectionBubblePlugin({ onAiAction: aiSpy })],
    });
    expect(shouldShowSelectionBubble(state)).toBe(false);

    const view = new EditorView(mount, {
      state,
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
      },
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 7, 16)));
    expect(shouldShowSelectionBubble(view.state)).toBe(true);

    const bubble = document.querySelector<HTMLElement>(".md-selection-bubble")!;
    expect(bubble.style.display).not.toBe("none");

    bubble.querySelector<HTMLButtonElement>('[data-bubble-action="highlight"]')!.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true })
    );
    expect(docToMarkdown(view.state.doc)).toContain("==MarkWeave==");

    bubble.querySelector<HTMLButtonElement>('[data-bubble-action="ai-diagram"]')!.dispatchEvent(
      new MouseEvent("mousedown", { bubbles: true, cancelable: true })
    );
    expect(aiSpy).toHaveBeenCalledWith("diagram", "MarkWeave");
    view.destroy();
  });
});
