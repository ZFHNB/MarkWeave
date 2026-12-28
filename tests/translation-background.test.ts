import { expect, it, vi } from "vitest";
import { createTranslationStatus } from "../src/translation/background";
import { prepareReview, blankDraft, readDraft, remember } from "../src/translation/review";

it("unlocks the sidebar after validation failures and saves confirmed edits offline", async () => {
  const root = document.createElement("div");
  const review = prepareReview("Article.", {}, []);
  const source = { id: "review-source", title: "paper.md" };
  const status = createTranslationStatus(root);
  const save = vi.fn().mockResolvedValue({ path: "D:/a/ready.md" });
  const open = vi.fn().mockResolvedValue(true);
  const request = vi.fn().mockResolvedValue("invalid");
  const storageKey = "manual-review";
  status.start(source, { review, draft: blankDraft(), storageKey, request: Promise.resolve(request) }, save, open);
  await vi.waitFor(() => expect(root.textContent).toContain("未生成译文"));
  expect(status.busy).toBe(false);
  expect(save).not.toHaveBeenCalled();
  const draft = readDraft(storageKey);
  const entry = review.entries[0];
  expect(draft.progress[entry.key].failed).toBe(true);
  draft.progress[entry.key] = remember(entry, { text: "人工校订稿。", review: false, manual: true });
  status.start(source, { review, draft, storageKey, request: null }, save, open);
  await vi.waitFor(() => expect(open).toHaveBeenCalledWith("D:/a/ready.md"));
  expect(save.mock.calls[0][0].content).toBe("人工校订稿。");
  expect(request).toHaveBeenCalledTimes(3);
  localStorage.removeItem(storageKey);
});

it("pins the source, retries writes without retranslating, and retries opening without creating another file", async () => {
  const root = document.createElement("div");
  const original = { id: "paper", title: "paper.md", source: "D:/a/paper.md" };
  const request = vi.fn().mockResolvedValue("全文。");
  const save = vi.fn().mockRejectedValueOnce(Error("read only")).mockResolvedValue({ path: "D:/a/paper-译文.md" });
  const open = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  const status = createTranslationStatus(root);
  status.start(original, { review: prepareReview("Article.", {}, []), draft: blankDraft(), storageKey: "job", request: Promise.resolve(request) }, save, open);
  original.source = "D:/b/other.md";
  await vi.waitFor(() => expect(root.textContent).toContain("重试保存"));
  expect(save.mock.calls[0][0]).toMatchObject({ source: "D:/a/paper.md", content: "全文。" });
  root.querySelector("button")!.click();
  await vi.waitFor(() => expect(root.textContent).toContain("重新打开"));
  root.querySelector("button")!.click();
  await vi.waitFor(() => expect(status.busy).toBe(false));
  expect(open).toHaveBeenLastCalledWith("D:/a/paper-译文.md");
  expect(request).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledTimes(2);
  expect(root.textContent).toContain("翻译完成");
});
