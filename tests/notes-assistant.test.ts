import { describe, expect, it, vi } from "vitest";
import { fetchProviderModels, modelsEndpoint } from "../src/ai/qoder/ai/model-catalog";
import { extractSummary, modelEndpoint, prepareQuestion, readChatResponse, streamModel } from "../src/ai/assistant";
import { fuzzyTextScore } from "../src/search/fuzzy";
import { chunkDocument, locatePassage, relatedDocuments, retrievePassages } from "../src/search/passages";
import { quickOpen } from "../src/workspace/file-tree";
import { WorkspaceSearchIndex } from "../src/workspace/search-scope";
import { createNote, listNotes } from "../web/notes/model";
import { NoteWrites } from "../web/notes/writes";

const meeting = { id: "a", title: "会议", content: "# 决定\r\n\r\n交付截止日期定为十二月五日。\r\n\r\n## 预算\r\n批准预算为二万元。" };

describe("workspace and note retrieval", () => {
  it("recovers spaced, normalized, and mistyped names with exact matches ahead of fuzzy matches", () => {
    expect(fuzzyTextScore("  ＰＲＯＪＥＣＴ   2027 ", "Project plan 2027.md")).toBeGreaterThan(0);
    expect(fuzzyTextScore("proejct", "project.md")).toBeGreaterThan(0);
    expect(fuzzyTextScore("会纪", "会议纪要")).toBeGreaterThan(0);
    expect(quickOpen([
      { name: "project.md", path: "/a", relativePath: "project.md" },
      { name: "proejct.md", path: "/b", relativePath: "proejct.md" },
    ], "proejct").map((file) => file.path)).toEqual(["/b", "/a"]);
    expect(listNotes([createNote({ content: "发布日期需要确定", title: "周报", tags: ["项目"] })],
      { query: "项目 发布日期" })).toHaveLength(1);
  });

  it("preserves raw offsets under CRLF and keeps headings with their following evidence", () => {
    const chunks = chunkDocument(meeting);
    expect(chunks[0].text).toContain("十二月五日");
    for (const chunk of chunks) {
      expect(meeting.content.slice(chunk.start, chunk.end)).toBe(chunk.text);
    }
    const hit = retrievePassages("请问交付截止日期是什么？", chunks)[0];
    expect(hit?.text).toContain("十二月五日");
    const reformatted = "引言\n\n" + meeting.content.replace(/\r\n/g, "\n");
    expect(locatePassage(reformatted, hit)).toBe(4);
  });

  it("bounds long paragraphs and skips inline attachment payloads", () => {
    const payload = "a".repeat(2_000);
    const content = `![图](data:image/png;base64,${payload})\n\n${"文".repeat(1_400)}`;
    const chunks = chunkDocument({ ...meeting, content });
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((chunk) => chunk.text.length <= 640 && !chunk.text.includes("a".repeat(20)))).toBe(true);
    expect(chunks.every((chunk) => content.slice(chunk.start, chunk.end) === chunk.text)).toBe(true);
  });

  it("retrieves only relevant excerpts, with local summary and cross-document relationships", () => {
    const other = { id: "b", title: "采购", content: "服务器采购各部门单独报销。" };
    const related = { id: "c", title: "项目计划", content: "交付截止日期待定，计划与预算一并更新。" };
    const { sources, messages } = prepareQuestion("交付截止日期是什么？", [meeting, other]);
    expect(sources.map((item) => item.document.id)).toEqual(["a"]);
    expect(messages.at(-1)?.content).toContain('"reference":1');
    expect(messages.at(-1)?.content).not.toContain("采购");
    expect(extractSummary(meeting)).toContain("十二月五日");
    expect(relatedDocuments(meeting, [meeting, other, related]).map((doc) => doc.id)).toEqual(["c"]);
    expect(prepareQuestion("公司注册地址？", [meeting]).sources).toEqual([]);
  });

  it("prefers drafts over disk and reports skipped or unreadable files", async () => {
    const read = vi.fn(async (path: string) => path.endsWith("bad.md") ? null : { path, content: "正文" });
    const files = ["draft.md", "valid.md", "bad.md", "large.md"].map((name) => ({
      name, relativePath: name, path: `D:\\notes\\${name}`, size: name === "large.md" ? 2_000_000 : 42,
    }));
    const index = new WorkspaceSearchIndex(read);
    index.update("D:/notes", files);
    const scope = await index.scope(() => [{ ...meeting, path: "D:/notes/draft.md" }], new AbortController().signal);
    expect(scope.documents.map((doc) => doc.content)).toEqual([meeting.content, "正文"]);
    expect(scope.skipped).toBe(2);
    expect(read.mock.calls.map(([path]) => path)).toEqual(files.slice(0, 3).map((file) => file.path));
  });
});

describe("OpenAI-compatible response", () => {
  it("keeps local endpoints, enforces HTTPS elsewhere, and appends the route once", () => {
    expect(modelEndpoint("http://127.0.0.1:11434/v1").href).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(modelEndpoint("https://example.test/chat/completions").pathname).toBe("/chat/completions");
    expect(() => modelEndpoint("http://example.test/v1")).toThrow();
  });

  it("uses the same service base for model discovery and chat, including pasted routes", () => {
    expect(modelEndpoint("https://api.deepseek.com").href).toBe("https://api.deepseek.com/chat/completions");
    expect(modelsEndpoint("https://api.deepseek.com/chat/completions").href).toBe("https://api.deepseek.com/models");
    expect(modelEndpoint("http://127.0.0.1:11434/v1/models").pathname).toBe("/v1/chat/completions");
    expect(() => modelsEndpoint("http://example.test/v1")).toThrow();
  });

  it("detects dialogue models without duplicating ids or sending an empty key", async () => {
    const mocked = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      data: [{ id: "chat-one" }, { id: "chat-one" }, { id: "text-embedding-3" }, { id: "chat-two" }],
    }));
    try {
      expect(await fetchProviderModels("http://localhost:11434/v1", "", new AbortController().signal))
        .toEqual(["chat-one", "chat-two"]);
      expect(String(mocked.mock.calls[0][0])).toBe("http://localhost:11434/v1/models");
      expect(new Headers(mocked.mock.calls[0][1]?.headers).has("authorization")).toBe(false);
      expect(mocked.mock.calls[0][1]?.redirect).toBe("error");
    } finally {
      mocked.mockRestore();
    }
  });

  it("reads fragmented UTF-8, CRLF events and full JSON responses", async () => {
    const bytes = new TextEncoder().encode('data: {"choices":[{"delta":{"content":"中文"}}]}\r\n\r\ndata: [DONE]');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
        controller.close();
      },
    });
    const response = new Response(stream, { headers: { "content-type": "text/event-stream" } });
    expect(await Array.fromAsync(readChatResponse(response))).toEqual(["中文"]);
    const json = Response.json({ choices: [{ message: { content: [{ text: "成功" }] } }] });
    expect(await Array.fromAsync(readChatResponse(json))).toEqual(["成功"]);
  });

  it("keeps optional credentials out of anonymous calls and blocks redirects", async () => {
    const mocked = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
      choices: [{ message: { content: "ok" } }],
    }));
    try {
      const response = streamModel({ endpoint: "http://localhost:11434", model: "local", key: "" },
        [{ role: "user", content: "probe" }], new AbortController().signal);
      expect(await Array.fromAsync(response)).toEqual(["ok"]);
      const init = mocked.mock.calls[0][1]!;
      expect(new Headers(init.headers).has("authorization")).toBe(false);
      expect(init.redirect).toBe("error");
    } finally {
      mocked.mockRestore();
    }
  });
});

describe("web autosave ordering", () => {
  it("queues a newer edit during a write and does not resurrect a deleted draft", async () => {
    const stored = new Map();
    let finishFirst: () => void = () => {};
    const first = new Promise<void>((resolve) => { finishFirst = resolve; });
    const saveMany = vi.fn(async (notes: ReturnType<typeof createNote>[]) => {
      if (saveMany.mock.calls.length === 1) await first;
      notes.forEach((note) => stored.set(note.id, note));
    });
    const remove = vi.fn(async (id: string) => { stored.delete(id); });
    const writes = new NoteWrites({
      list: async () => [], get: async () => null, save: async () => {},
      clear: async () => {}, saveMany, remove,
    }, () => {});
    const draft = createNote({ content: "旧稿" });
    const other = createNote({ content: "另一篇" });
    writes.schedule(draft);
    const initial = writes.flush();
    writes.schedule({ ...draft, content: "待删除新稿" });
    writes.schedule(other);
    const removing = writes.remove(draft.id);
    finishFirst();
    await Promise.all([initial, removing]);
    await writes.flush();
    expect(stored.has(draft.id)).toBe(false);
    expect(stored.get(other.id)).toEqual(other);
    expect(saveMany.mock.calls.flat(2).filter((note) => note.id === draft.id)).toEqual([draft]);
  });
});
