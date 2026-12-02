import { afterEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import path from "node:path";
import { needsDocumentSave } from "../src/workspace/dirty-state";
import { createDocument, createTemporaryDocument, createWorkspace, parseWorkspace, serializeWorkspace } from "../src/workspace/store";
import { suggestedSaveName } from "../src/platform/documents";

const require = createRequire(import.meta.url);
const files = require("node:fs/promises") as typeof import("node:fs/promises");
const { saveDocumentFile } = require("../electron/document-save.cjs");
afterEach(() => vi.restoreAllMocks());

describe("temporary document lifecycle", () => {
  it("prompts only while the current temporary document has content", () => {
    const draft = createTemporaryDocument();
    expect(draft.title).toBe("新建文档");
    expect(needsDocumentSave(draft)).toBe(false);
    expect(needsDocumentSave(draft, "尚未写盘")).toBe(true);
    expect(needsDocumentSave({ ...draft, content: "旧内容", dirty: true }, "\r\n  ")).toBe(false);
    expect(suggestedSaveName([draft], draft.id)).toBe("新建文档.md");
  });

  it("keeps dirty disk-backed documents actionable even when their edit cleared the body", () => {
    const saved = createDocument("note.md", "正文", 1, "D:/notes/note.md");
    expect(needsDocumentSave(saved)).toBe(false);
    expect(needsDocumentSave({ ...saved, content: "", dirty: true })).toBe(true);
  });

  it("skips an idle placeholder in the session, while persisting a typed draft", () => {
    const note = createDocument("笔记", "已保存");
    const draft = createTemporaryDocument();
    expect(parseWorkspace(serializeWorkspace(createWorkspace([note, draft], draft.id)))).toMatchObject({
      documents: [note], activeDocId: "",
    });
    const edited = { ...draft, content: "草稿", dirty: true };
    expect(parseWorkspace(serializeWorkspace(createWorkspace([note, edited], edited.id)))).toMatchObject({
      documents: [note, edited], activeDocId: edited.id,
    });
  });

  it("collapses legacy auto-titled empty entries without dropping real or renamed notes", () => {
    const empty = createDocument("未命名文档 (3).md");
    const content = createDocument("未命名文档 (4).md", "有内容");
    const renamed = createDocument("会后补写.md");
    const saved = createDocument("未命名文档 (5).md", "", 1, "D:/notes/real.md");
    expect(parseWorkspace(JSON.stringify(createWorkspace([empty, content, renamed, saved], empty.id)))).toMatchObject({
      documents: [content, renamed, saved], activeDocId: "",
    });
  });
});

describe("automatic first-save naming", () => {
  const previous = path.resolve("existing-folder");
  const chosen = path.resolve("chosen-folder");
  const base = "新建文档.md";

  function disk(initial: string[]) {
    const records = new Map(initial.map((p) => [p, "旧文件"]));
    const error = (code: string) => Object.assign(new Error(code), { code });
    vi.spyOn(files, "stat").mockResolvedValue({ isDirectory: () => true } as Awaited<ReturnType<typeof files.stat>>);
    vi.spyOn(files, "lstat").mockImplementation(async (p) => {
      if (!records.has(String(p))) throw error("ENOENT");
      return {} as Awaited<ReturnType<typeof files.lstat>>;
    });
    vi.spyOn(files, "writeFile").mockImplementation(async (p, text, options) => {
      if (typeof options === "object" && options?.flag === "wx" && records.has(String(p))) throw error("EEXIST");
      records.set(String(p), String(text));
    });
    return records;
  }

  it("recomputes the automatic name in the chosen directory and never overwrites the existing files", async () => {
    const initial = path.join(previous, base);
    const existing = path.join(chosen, base);
    const numbered = path.join(chosen, "新建文档 (1).md");
    const records = disk([initial, existing, numbered]);
    const choose = vi.fn(async () => ({ filePath: numbered }));
    const result = await saveDocumentFile({ content: "新内容", suggestedName: base, uniqueSuggestedName: true }, choose, previous);
    expect(choose).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: path.join(previous, "新建文档 (1).md") }));
    expect(result.path).toBe(path.join(chosen, "新建文档 (2).md"));
    expect(records.get(numbered)).toBe("旧文件");
    expect(records.get(result.path)).toBe("新内容");
  });

  it("keeps a custom filename chosen by the user and skips writes on cancellation", async () => {
    const records = disk([]);
    const payload = { content: "新内容", suggestedName: base, uniqueSuggestedName: true };
    expect(await saveDocumentFile(payload, async () => ({ canceled: true }), previous)).toBeNull();
    expect(records.size).toBe(0);
    const target = path.join(chosen, "自定义名称.md");
    expect(await saveDocumentFile(payload, async () => ({ filePath: target }), previous)).toEqual({ path: target });
  });
});
