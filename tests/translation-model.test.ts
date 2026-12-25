import { afterEach, expect, it, vi } from "vitest";
import { chooseChatModel, saveModelSettings, useSettingsStore } from "../src/ai/qoder/store/settingsStore";
import { translator } from "../src/translation/client";
import { translateSegment } from "../src/translation/protocol";
import { prepareReview } from "../src/translation/review";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  useSettingsStore.setState(useSettingsStore.getInitialState(), true);
});

it("uses the configured chat endpoint, model, session key and reasoning for literature without a backend", async () => {
  await saveModelSettings({ providerMode: "custom", apiBaseUrl: "https://api.deepseek.com",
    chatModel: "deepseek-flash", apiKey: "test-key", rememberKey: false });
  chooseChatModel("deepseek-flash", "high");
  const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({
    choices: [{ message: { content: "债券收益率上升。" } }],
  }));
  const [entry] = prepareReview("The bond yield rose.", {
    articleType: "行业报告", context: "固定收益", glossary: [{ source: "unmatched", target: "private" }],
  }, [], ["private heading"]).entries;
  const result = await translateSegment(entry.part, await translator(), new AbortController().signal);
  expect(result.text).toBe("债券收益率上升。");
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, options] = fetch.mock.calls[0];
  expect(String(url)).toBe("https://api.deepseek.com/chat/completions");
  expect(new Headers(options?.headers).get("authorization")).toBe("Bearer test-key");
  const payload = JSON.parse(String(options?.body));
  expect(payload).toMatchObject({ model: "deepseek-flash", stream: true, reasoning_effort: "high" });
  expect(JSON.parse(payload.messages[1].content)).toMatchObject({ articleType: "行业报告", context: "固定收益" });
  expect(JSON.stringify([payload, localStorage])).not.toMatch(/test-key|private/);
});

it("does not use a previously saved remote model in local-only mode", async () => {
  await saveModelSettings({ providerMode: "demo", apiBaseUrl: "https://api.deepseek.com",
    chatModel: "deepseek-flash", apiKey: "test-key", rememberKey: false });
  await expect(translator()).rejects.toThrow("语言模型");
});

it("never saves a partial stream and stops sending when the user switches back to local mode", async () => {
  await saveModelSettings({ providerMode: "custom", apiBaseUrl: "http://localhost:11434/v1",
    chatModel: "fixture", apiKey: "", rememberKey: false });
  const task = prepareReview("The first paragraph.", {}, []).entries[0].part.task!;
  const signal = new AbortController().signal;
  const send = await translator();
  const fetch = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response('data: {"choices":[{"delta":{"content":"还有"}}]}\n\n', {
      headers: { "content-type": "text/event-stream" },
    }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "还有" }, finish_reason: "length" }] }));
  await expect(send(task, false, signal)).rejects.toThrow("完整");
  await expect(send(task, false, signal)).rejects.toThrow("完整");
  useSettingsStore.setState({ providerMode: "demo" });
  await expect(send(task, false, signal)).rejects.toThrow("配置");
  expect(fetch).toHaveBeenCalledTimes(2);
});
