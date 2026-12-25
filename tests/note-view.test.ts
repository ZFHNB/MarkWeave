// @vitest-environment jsdom
import { TextSelection } from "prosemirror-state";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarkWeaveEditor } from "../src/editor";
import { currentEditorLink, setEditorLink } from "../src/editor/commands/editing";
import { NoteView } from "../src/ui/note-view";
import { desktopOriginalPreview, originalPathFromMarkdown, withOriginalSource } from "../src/workspace/imported-source";
import type { MarkWeaveDesktopAPI } from "../src/platform/desktop";

Object.assign(Range.prototype, {
  getClientRects: () => [],
  getBoundingClientRect: () => new DOMRect(),
});

afterEach(() => document.body.replaceChildren());

function makeNoteView(markdown = "") {
  const controls = document.createElement("div");
  const preview = document.createElement("section");
  const mountEl = document.createElement("div");
  document.body.append(controls, mountEl, preview);
  const editor = new MarkWeaveEditor({ mountEl, initialMarkdown: markdown });
  const onModeChange = vi.fn((show: boolean) => { mountEl.hidden = show; });
  const onLiterature = vi.fn();
  const view = new NoteView({ controls, preview, getEditor: () => editor, onModeChange, onLiterature });
  view.setDocument("note", null);
  const button = (label: string) => controls.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
  return { controls, preview, mountEl, editor, onModeChange, view, button, onLiterature };
}

describe("imported original preview", () => {
  it("switches between editable notes and an embedded PDF and clears the preview on note changes", async () => {
    const { button, editor, mountEl, preview, view } = makeNoteView("Unchanged note");
    const revealInFolder = vi.fn(async () => true);
    const api = { statFile: async () => ({ size: 512, mtime: 0 }), revealInFolder } as unknown as MarkWeaveDesktopAPI;
    view.setDocument("imported", desktopOriginalPreview("D:\\Doc #100%\\paper #100%.pdf", api));
    button("原文预览").click();
    await vi.waitFor(() => expect(preview.querySelector("iframe")?.getAttribute("src")).toBe(
      "app://markweave/__local/D:/Doc%20%23100%25/paper%20%23100%25.pdf"
    ));
    expect(mountEl.hidden).toBe(true);
    expect(button("加粗").parentElement?.hidden).toBe(true);
    preview.querySelector("button")?.click();
    expect(revealInFolder).toHaveBeenCalledWith("D:\\Doc #100%\\paper #100%.pdf");
    button("笔记").click();
    expect(mountEl.hidden).toBe(false);
    expect(editor.getMarkdown()).toContain("Unchanged note");
    view.setDocument("other", null);
    expect(button("原文预览").parentElement?.hidden).toBe(true);
    expect(preview.querySelector("iframe")).toBeNull();
    editor.destroy();
  });

  it("previews the original text as text and handles moved or external files", async () => {
    const text = "<script>plain text</script>";
    const readFile = vi.fn(async () => ({ content: text }));
    const missing = vi.fn(async () => null);
    const api = { readFile, statFile: async () => ({ size: 27, mtime: 0 }) } as unknown as MarkWeaveDesktopAPI;
    expect(await desktopOriginalPreview("D:/doc.txt", api).load()).toEqual({ kind: "text", text });
    expect(readFile).toHaveBeenCalledWith("D:/doc.txt", 1024 * 1024);
    expect(await desktopOriginalPreview("D:/doc.docx", api).load()).toMatchObject({ kind: "message" });
    expect(await desktopOriginalPreview("D:/doc.pdf", { ...api, statFile: missing }).load())
      .toMatchObject({ kind: "message", text: expect.stringContaining("找不到") });
  });

  it("reads legacy source_pdf and the new source_file metadata without changing the note text", () => {
    const path = "D:\\论文\\中文 #100%.txt";
    const original = "---\ntitle: Example\n\nabstract: |\n  line one\n\n  line two\n---\n\nbody";
    const imported = withOriginalSource(original, path);
    expect(imported).toContain(original.slice(4));
    expect(originalPathFromMarkdown(imported)).toBe(path);
    expect(originalPathFromMarkdown("---\nsource_pdf: './sample.pdf'\n---\n\nbody", "D:/papers/note.md"))
      .toBe("D:/papers/./sample.pdf");
    expect(originalPathFromMarkdown(withOriginalSource("body", "https://example.test/file.pdf"))).toBeNull();
  });
});

describe("note formatting toolbar", () => {
  it("opens literature tools directly and keeps the bilingual action in the PDF preview", () => {
    const { controls, button, editor, view, onLiterature } = makeNoteView("A research note");
    const translate = button("文献翻译与术语校对");
    expect(translate.dispatchEvent(new MouseEvent("mousedown", { cancelable: true }))).toBe(false);
    translate.click();
    button("PDF 解析").click();
    button("网页剪藏").click();
    view.setDocument("paper", desktopOriginalPreview("D:/paper.pdf", { statFile: async () => null } as unknown as MarkWeaveDesktopAPI));
    button("原文预览").click();
    const exportButton = button("双语 PDF 对照与导出");
    expect(exportButton.textContent).toContain("导出");
    expect(exportButton.closest("[hidden]")).toBeNull();
    exportButton.click();
    expect(onLiterature.mock.calls).toEqual([["translate"], ["pdf"], ["clip"], ["bilingual"]]);
    view.setDocument(null, null);
    expect(controls.hidden).toBe(true);
    exportButton.click();
    expect(onLiterature).toHaveBeenCalledTimes(4);
    editor.destroy();
  });

  it("formats the selected content with the standard editor commands", () => {
    const { controls, button, editor } = makeNoteView("格式文本");
    editor.runCommand((state, dispatch) => {
      dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, 1, 5)));
      return true;
    });
    for (const label of ["加粗", "斜体", "删除线", "行内代码"]) {
      const action = button(label);
      action.click();
      expect(action.getAttribute("aria-pressed")).toBe("true");
      action.click();
      expect(action.getAttribute("aria-pressed")).toBe("false");
    }
    editor.runCommand(setEditorLink("https://example.test/path"));
    expect(currentEditorLink(editor.getState())).toBe("https://example.test/path");
    const select = controls.querySelector<HTMLSelectElement>("select")!;
    select.value = "1";
    select.dispatchEvent(new Event("change"));
    expect(editor.getMarkdown()).toContain("# [格式文本](https://example.test/path)");
    select.value = "0";
    select.dispatchEvent(new Event("change"));
    button("引用").click();
    expect(editor.getMarkdown()).toContain("> [格式文本]");
    button("引用").click();
    button("项目列表").click();
    expect(editor.getMarkdown()).toMatch(/^[-*] \[格式文本\]/);
    button("编号列表").click();
    expect(editor.getMarkdown()).toMatch(/^1[.)] \[格式文本\]/);
    editor.destroy();
  });
});
