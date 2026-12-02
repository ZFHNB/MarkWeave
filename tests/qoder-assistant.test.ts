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
