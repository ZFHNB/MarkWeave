// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { TranslationPanel } from "../src/translation/translation-panel";
import { blankDraft, prepareReview, remember, type Draft } from "../src/translation/review";
import { runTranslation } from "../src/translation/job";
import { translator } from "../src/translation/client";

vi.mock("../src/translation/client", () => ({ translator: vi.fn() }));

const key = "test-paper.document";
const host = document.createElement("div");
let root: ReturnType<typeof createRoot>;
const button = (label: string) => Array.from(host.querySelectorAll("button")).find(b => b.textContent === label)!;
function show(source: string, draft: Draft, compact = true, modelLabel?: string) {
  localStorage.setItem(key, JSON.stringify(draft));
  const onDownload = vi.fn();
  document.body.appendChild(host);
  root = createRoot(host);
  flushSync(() => root.render(createElement(TranslationPanel, {
    source, storageKey: key, paperKey: "test-paper", localHints: [], modelLabel,
    signal: new AbortController().signal, onCreate: vi.fn(), onDownload,
    onBusy: vi.fn(), compact,
  })));
  return onDownload;
}
afterEach(() => {
  root?.unmount();
  host.remove();
  localStorage.clear();
  vi.clearAllMocks();
});

it("identifies a failed cell in both the sidebar and checklist without exporting the rejected reply", async () => {
  const source = "Overview.\r\n\r\n<tr><td>Name</td><td>Delay $x$</td></tr>";
  const review = prepareReview(source, {}, []);
  const draft = blankDraft();
  const [first] = review.entries;
  draft.progress[first.key] = remember(first, {text:"概述。", manual:true, review:false});
  const request = vi.fn().mockResolvedValueOnce("名称").mockResolvedValue("不合格返回");
  await runTranslation({review, draft, request, signal:new AbortController().signal, onProgress:vi.fn()});
  const download = show(source, draft);
  expect(host.textContent).toContain("原稿第 2 段（第 3 行）");
  expect(host.textContent).toContain("片段 2/2");
  expect(host.textContent).toContain("保护标记数量不符");
  const rejected = host.querySelector<HTMLTextAreaElement>('[aria-label="未采纳的模型返回"]')!;
  expect(rejected.readOnly).toBe(true);
  expect(rejected.value).toContain("不合格返回");
  expect(button("仅重试本段").disabled).toBe(true);
  expect(host.querySelector<HTMLTextAreaElement>('textarea[placeholder="填写本段译文"]')?.value).toBe("");
  expect(button("确认本段译文").disabled).toBe(true);
  button("导出校订稿").click();
  const [text, isDraft] = download.mock.calls[0];
  expect(isDraft).toBe(true);
  expect(text).toContain("概述。\r\n\r\n<tr><td>Name</td><td>Delay $x$</td></tr>");
  expect(text).toContain("片段 2/2");
  expect(text).not.toContain("不合格返回");
  expect(localStorage.getItem(key)).toBe(JSON.stringify(draft));
  expect(translator).not.toHaveBeenCalled();
});

it("shows missing legacy returns without putting the English source into the translation box", () => {
  const source = "A lost candidate.";
  const draft = blankDraft();
  const [entry] = prepareReview(source, {}, []).entries;
  draft.progress[entry.key] = remember(entry, {text:source, failed:true, review:true});
  show(source, draft, false);
  expect(host.textContent).toContain("无法确定失败原因");
  expect(host.querySelector<HTMLTextAreaElement>('textarea[lang="en"]')?.value).toBe(source);
  expect(host.querySelector<HTMLTextAreaElement>(".mw-lit-comparison textarea:not([readonly])")?.value).toBe("");
  expect(button("下载 Markdown").disabled).toBe(true);
  expect(translator).not.toHaveBeenCalled();
});

it("displays a pause as resumable work, separate from a validation failure", async () => {
  const source = "<tr><td>Name</td><td>Time</td></tr>";
  const review = prepareReview(source, {}, []);
  const draft = blankDraft();
  const request = vi.fn().mockResolvedValueOnce("名称").mockRejectedValueOnce(new Error("offline"));
  await expect(runTranslation({review, draft, request, signal:new AbortController().signal, onProgress:vi.fn()})).rejects.toThrow("offline");
  const download = show(source, draft);
  expect(host.textContent).toContain("有 1 段尚未译完");
  expect(host.querySelector(".mw-lit-failed")).toBeNull();
  button("导出校订稿").click();
  expect(download.mock.calls[0][0]).toContain("本段已保存 1 / 2 个片段");
  expect(translator).not.toHaveBeenCalled();
});

it("repairs exact retained sentences only after opt-in, keeping the surrounding edits and failed results", async () => {
  const first = "We test task scheduling under different constraints. ".repeat(12);
  const tail = "Our approach generates more valid schedules than earlier methods. ".repeat(5).trim();
  const other = "Another method produces fewer plans under the same time constraints.";
  const source = first + tail + "\n\n" + other;
  const [mixed, kept] = prepareReview(source, {}, []).entries;
  const draft = blankDraft();
  draft.progress[mixed.key] = remember(mixed, { text: "保留我的校订。 " + tail, manual:true, review:false });
  draft.progress[kept.key] = remember(kept, { text: other, manual:true, review:false });
  const translated = "本方法比以前的方法生成了更多有效的调度方案。".repeat(5);
  const request = vi.fn().mockResolvedValueOnce(translated).mockResolvedValue(other);
  vi.mocked(translator).mockResolvedValueOnce(request);
  const download = show(source, draft, true, "test model");
  const action = button("补译保留的英文");
  expect(action.disabled).toBe(true);
  expect(host.textContent).toContain("保留了 2 处英文原句");
  expect(translator).not.toHaveBeenCalled();
  flushSync(() => host.querySelector<HTMLInputElement>("details input[type=checkbox]")!.click());
  flushSync(() => action.click());
  await vi.waitFor(() => expect(host.textContent).toContain("已补译 1 处"));
  expect(request.mock.calls.map(([task]) => task.text)).toEqual([tail, other, other]);
  button("下载 Markdown").click();
  expect(download.mock.calls[0][0]).toBe("保留我的校订。 " + translated + "\n\n" + other);
  expect(button("补译保留的英文").disabled).toBe(true);
});

it("fills six outstanding paragraphs in one consented action without opening the manual editor", async () => {
  const source = ["Confirmed.", "Already done.", ...Array(6).fill("More evidence is required.")].join("\n\n");
  const review = prepareReview(source, {}, []);
  const draft = blankDraft();
  review.entries.forEach((e,i) => {
    draft.progress[e.key] = remember(e, i < 2
      ? {text: i ? "已有译文。" : "人工确认。", manual: i === 0, review:false}
      : {text:e.part.source, review:true, failed:true});
  });
  const request = vi.fn().mockResolvedValue("需要更多证据。");
  vi.mocked(translator).mockResolvedValueOnce(request);
  const download = show(source,draft,true,"test model");
  const start = button("自动补译剩余 6 段");
  const manual = host.querySelector<HTMLDetailsElement>(".mw-lit-failed")!;
  expect(manual.open).toBe(false);
  expect(start.compareDocumentPosition(manual) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(start.disabled).toBe(true);
  expect(translator).not.toHaveBeenCalled();
  flushSync(() => host.querySelector<HTMLInputElement>(":scope > label.mw-lit-check input")!.click());
  expect(start.disabled).toBe(false);
  flushSync(() => start.click());
  await vi.waitFor(() => expect(host.textContent).toContain("已完成 8 段"));
  expect(request).toHaveBeenCalledTimes(6);
  expect(request.mock.calls.every(([task]) => task.text === "More evidence is required.")).toBe(true);
  expect(host.querySelector(".mw-lit-failed")).toBeNull();
  button("下载 Markdown").click();
  expect(download.mock.calls[0][0]).toMatch(/^人工确认。\n\n已有译文。/);
});
