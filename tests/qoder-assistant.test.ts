import { afterEach, describe, expect, it, vi } from "vitest";
import { loadChatHistory } from "../src/ai/qoder/store/chat-history";
import { useAiStore } from "../src/ai/qoder/store/aiStore";
import { replaceLibrary, setNoteBridge } from "../src/ai/qoder/store/notesStore";
import { chooseChatModel, useSettingsStore } from "../src/ai/qoder/store/settingsStore";
import { reasoningParameters } from "../src/ai/qoder/ai/reasoning";

const plan = { id: "plan", title: "上线计划", content: "# 计划\n\n灰度发布时间是十二月五日。" };
const review = { id: "review", title: "预算复盘", content: "# 复盘\n\n灰度发布时间另行通知。项目预算三万元。" };

function setup() {
  useAiStore.getState().clearChat();
  useAiStore.getState().setCiteScope({ mode: "current" });
  useSettingsStore.setState({ providerMode: "demo", apiBaseUrl: "", chatModel: "", apiKey: "", reasoningEffort: "default" });
  setNoteBridge({ current: () => plan, open: () => {}, update: () => {}, save: () => {} });
  replaceLibrary([plan, review]);
}

afterEach(() => {
  useAiStore.getState().clearChat();
  vi.restoreAllMocks();
});

describe("Qoder assistant bridge", () => {
  it("sends the live current document even for a question with no lexical overlap, then follows the next tab", async () => {
    setup();
    let current = { ...plan, content: "---\nsource_file: D:/local/private.pdf\n---\n\n# 计划\n\n校对代号 ALPHA-927\n\n最新修订稿" };
    setNoteBridge({ current: () => current, open: () => {}, update: () => {}, save: () => {} });
    useSettingsStore.setState({ providerMode: "custom", apiBaseUrl: "http://localhost:9900/v1", chatModel: "fixture" });
    const calls = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
      choices: [{ message: { content: "收到 [1]" } }],
    }));
    const store = useAiStore.getState();
    await store.sendQuestion("能看到文档吗？");
    expect(calls).toHaveBeenCalledTimes(1);
    const messages = (i: number) => JSON.parse(String(calls.mock.calls[i][1]?.body)).messages;
    const context = messages(0).at(-1).content;
    expect(context).toMatch(/^用户问题\n能看到文档吗？\n\n【引用资料开始】/);
    expect(context).toMatch(/【引用资料结束】$/);
    expect(messages(0)[0].content).toContain("能否看到");
    expect(context).toContain("上线计划");
    expect(context).toContain("校对代号 ALPHA-927\n\n最新修订稿");
    expect(context).not.toMatch(/private.pdf|预算复盘|十二月五日/);
    const first = useAiStore.getState().messages.at(-1)!.citations![0];
    expect(current.content.slice(first.start, first.end)).toBe(first.chunkText);
    current = review;
    await store.sendQuestion("能看到文档吗？");
    expect(JSON.stringify(messages(1))).not.toMatch(/ALPHA-927|上线计划/);
    expect(messages(1).at(-1).content).toContain("项目预算三万元");
    store.setCiteScope({ mode: "notes", ids: [] });
    await store.sendQuestion("能看到文档吗？");
    expect(calls).toHaveBeenCalledTimes(2);
  });

  it("adds manual references to the current selection, includes both, and respects removal", async () => {
    setup();
    useSettingsStore.setState({ providerMode: "custom", apiBaseUrl: "http://localhost:9900/v1", chatModel: "fixture" });
    const calls = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
      choices: [{ message: { content: "收到 [1]" } }],
    }));
    const store = useAiStore.getState();
    store.addCiteNote(review.id);
    store.addCiteNote(review.id);
    expect(useAiStore.getState().citeScope).toEqual({ mode: "notes", ids: [plan.id, review.id] });
    await store.sendQuestion("请介绍一下");
    const request = (i: number) => JSON.parse(String(calls.mock.calls[i][1]?.body)).messages.at(-1).content;
    expect(request(0)).toContain("十二月五日");
    expect(request(0)).toContain("三万元");
    store.setCiteScope({ mode: "notes", ids: [review.id] });
    await store.sendQuestion("能看到文档吗？");
    expect(request(1)).not.toContain("十二月五日");
    expect(request(1)).toContain("三万元");
  });

  it("sends bounded body excerpts on long-note misses and preserves targeted hits", async () => {
    setup();
    const content = "---\nsource_file: D:/local/private.pdf\n---\n\n" +
      "项目启动于春天。\n\n" + "评审尚未开始。\n\n".repeat(520) + "验收编号 ZX9317。";
    setNoteBridge({ current: () => ({ ...plan, content }), open: () => {}, update: () => {}, save: () => {} });
    useSettingsStore.setState({ providerMode: "custom", apiBaseUrl: "http://localhost:9900/v1", chatModel: "fixture" });
    const calls = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
      choices: [{ message: { content: "收到 [1]" } }],
    }));
    const store = useAiStore.getState();
    await store.sendQuestion("能看到文档吗？");
    expect(calls).toHaveBeenCalledTimes(1);
    const request = (i: number) => JSON.parse(String(calls.mock.calls[i][1]?.body)).messages.at(-1).content;
    expect(request(0)).toContain("项目启动于春天");
    expect(request(0)).not.toMatch(/private.pdf|预算复盘/);
    expect(request(0).length).toBeLessThan(4100);
    const citations = useAiStore.getState().messages.at(-1)!.citations!;
    expect(citations.length).toBeGreaterThan(0);
    for (const c of citations) expect(content.slice(c.start, c.end)).toBe(c.chunkText);
    await store.sendQuestion("验收编号 ZX9317");
    expect(request(1)).toContain("验收编号 ZX9317");
  });

  it("includes the adjacent Markdown table when a long paper matches only its caption", async () => {
    setup();
    useSettingsStore.setState({ providerMode: "custom", apiBaseUrl: "http://localhost:9900/v1", chatModel: "fixture" });
    const calls = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
      choices: [{ message: { content: "参考表格 [1]" } }],
    }));
    const table = "| Setting | P50 | P99 |\n| --- | --- | --- |\n| Fast | 308.48 ms | 464.55 ms |";
    const padding = "Background information.\n\n".repeat(185);
    const caption = "表 4　分离式推理延迟对照";
    for (const [i, pair] of [[table, caption], [caption, table]].entries()) {
      const content = padding + pair.join("\n\n") + "\n\n" + padding;
      setNoteBridge({ current: () => ({ ...plan, content }), open: () => {}, update: () => {}, save: () => {} });
      await useAiStore.getState().sendQuestion("分离式推理延迟对照表的数据是什么？");
      const request = JSON.parse(String(calls.mock.calls[i][1]?.body)).messages.at(-1).content;
      expect(request).toContain(table);
      expect(request).toContain(caption);
      const citations = useAiStore.getState().messages.at(-1)!.citations!;
      expect(citations.some(c => c.chunkText?.includes("464.55 ms"))).toBe(true);
      for (const c of citations) expect(content.slice(c.start, c.end)).toBe(c.chunkText);
    }
  });

  it("keeps local citations scoped to the selected note and preserves source offsets", async () => {
    setup();
    useAiStore.getState().setCiteScope({ mode: "notes", ids: [review.id] });
    await useAiStore.getState().sendQuestion("灰度发布时间");
    const answer = useAiStore.getState().messages.at(-1)!;
    expect(answer).toMatchObject({ status: "done", demo: true });
    expect(answer.content).toContain("另行通知");
    expect(answer.citations?.map((item) => item.noteId)).toEqual([review.id]);
    const citation = answer.citations![0];
    expect(review.content.slice(citation.start, citation.end)).toBe(citation.chunkText);
  });

  it("sends prior model turns and current citations in follow-up questions", async () => {
    setup();
    useSettingsStore.setState({ providerMode: "custom", apiBaseUrl: "http://localhost:9900/v1", chatModel: "fixture" });
    const mocked = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
      choices: [{ message: { content: "记录在十二月五日 [1]。" } }],
    }));
    await useAiStore.getState().sendQuestion("灰度发布时间");
    await useAiStore.getState().sendQuestion("计划中的灰度发布时间");
    const request = JSON.parse(String(mocked.mock.calls[1]?.[1]?.body));
    expect(request.messages).toContainEqual({ role: "assistant", content: "记录在十二月五日 [1]。" });
    expect(request.messages.at(-1).content).toContain("上线计划");
    expect(request.messages.at(-1).content).not.toContain("预算复盘");
  });

  it("uses the selected model and its reasoning effort in the next request", async () => {
    setup();
    useSettingsStore.setState({ providerMode: "custom", apiBaseUrl: "https://api.deepseek.com/v1", apiKey: "fixture" });
    const mocked = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({
      choices: [{ message: { content: "记录在十二月五日 [1]。" } }],
    }));
    chooseChatModel("deepseek-flash", "max");
    await useAiStore.getState().sendQuestion("灰度发布时间");
    expect(JSON.parse(String(mocked.mock.calls[0]?.[1]?.body))).toMatchObject({
      model: "deepseek-flash", reasoning_effort: "max",
    });
    chooseChatModel("deepseek-v4-pro");
    await useAiStore.getState().sendQuestion("灰度发布时间");
    const request = JSON.parse(String(mocked.mock.calls[1]?.[1]?.body));
    expect(request.model).toBe("deepseek-v4-pro");
    expect(request).not.toHaveProperty("reasoning_effort");
  });

  it("maps reasoning to the provider's request format and omits unsupported settings", () => {
    expect(reasoningParameters("https://api.openai.com/v1", "gpt-6.2-sol", "none")).toBeUndefined();
    expect(reasoningParameters("https://api.openai.com/v1", "gpt-4o", "high")).toBeUndefined();
    expect(reasoningParameters("https://api.moonshot.cn/v1", "kimi-k2.5", "none")).toEqual({ thinking: { type: "disabled" } });
    expect(reasoningParameters("https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen3.5-plus", "medium")).toEqual({
      enable_thinking: true, thinking_budget: 4096,
    });
  });

  it("resolves an elliptical follow-up from the previous turn and respects a changed scope", async () => {
    setup();
    const store = useAiStore.getState();
    await store.sendQuestion("灰度发布时间");
    await store.sendQuestion("那具体是哪一天？");
    expect(useAiStore.getState().messages.at(-1)).toMatchObject({
      status: "done",
      content: expect.stringContaining("十二月五日"),
      citations: [expect.objectContaining({ noteId: plan.id })],
    });

    store.setCiteScope({ mode: "notes", ids: [review.id] });
    await store.sendQuestion("那具体是哪一天？");
    expect(useAiStore.getState().messages.at(-1)?.citations).toBeUndefined();
    expect(useAiStore.getState().messages.at(-1)?.content).not.toContain("十二月五日");
  });

  it("saves the conversation and source selection when starting and resuming a session", async () => {
    setup();
    const store = useAiStore.getState();
    store.setCiteScope({ mode: "notes", ids: [review.id] });
    await store.sendQuestion("项目预算");
    const id = useAiStore.getState().activeSessionId;
    expect(loadChatHistory().sessions[0]).toMatchObject({ id, title: "项目预算" });

    store.newChat();
    expect(useAiStore.getState().messages).toEqual([]);
    expect(loadChatHistory().activeId).toBe(useAiStore.getState().activeSessionId);

    store.openSession(id);
    expect(useAiStore.getState().citeScope).toEqual({ mode: "notes", ids: [review.id] });
    expect(useAiStore.getState().messages.at(-1)?.content).toContain("三万元");
    expect(loadChatHistory().activeId).toBe(id);
  });

  it("keeps a stopped turn stopped when its request resolves later", async () => {
    setup();
    useSettingsStore.setState({ providerMode: "custom", apiBaseUrl: "http://localhost:9900", chatModel: "fixture" });
    let finish!: (response: Response) => void;
    const mocked = vi.spyOn(globalThis, "fetch").mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const pending = useAiStore.getState().sendQuestion("灰度发布时间");
    await vi.waitFor(() => expect(mocked).toHaveBeenCalledTimes(1));
    useAiStore.getState().stop();
    finish(Response.json({ choices: [{ message: { content: "不应显示" } }] }));
    await pending;
    expect(useAiStore.getState().messages.at(-1)).toMatchObject({ status: "stopped", content: "" });
  });
});
