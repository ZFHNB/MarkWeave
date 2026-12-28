// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { choosePaperOutput, originDirectory } from "../src/translation/paper-output";
import { englishPassages, inspectPages } from "../src/translation/paper-check";
import { viewPaperReview } from "../src/translation/paper-review";
import { detectParseMode } from "../src/platform/mineru-mode";

const source = "D:\\books\\<test>.pdf", note = "D:\\notes\\1.md";
const options = { source, note, total: 38, reparse: false, preferred: () => "local" as const, settings: vi.fn() };
const api = (local: boolean, cloud: boolean) => ({
  mineruDetectLocal: async () => ({ available: local, command: null, version: null, detail: "CLI" }),
  mineruLoadKey: async () => ({ present: cloud, apiKey: cloud ? "mock" : null, source: "env" as const }),
  chooseDirectory: vi.fn(async () => "D:\\custom"),
});
const el = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
const submit = () => el(".ty-modal-footer .ty-btn-primary");
const click = (text: string) => Array.from(document.querySelectorAll("button")).find(b => b.textContent === text)!.click();
afterEach(() => {
  while (document.querySelector(".ty-modal-close")) el(".ty-modal-close").click();
  vi.unstubAllGlobals();
});

it("uses the invoking folder including drive roots, then lets one picker redirect all results", async () => {
  expect(originDirectory(source)).toBe("D:\\books");
  expect(originDirectory(source, "D:\\note.md")).toBe("D:\\");
  expect(originDirectory("/paper.pdf")).toBe("/");
  const desktop = api(false, true);
  vi.stubGlobal("markweave", desktop);
  const promise = choosePaperOutput(options);
  await vi.waitFor(() => expect(submit().disabled).toBe(false));
  expect(el("bdi").textContent).toBe("D:\\notes");
  expect(el(".mw-paper-file strong").textContent).toBe("<test>.pdf");
  expect(el("[role=status]").textContent).toContain("使用 MinerU 云端");
  el('[value=columns]').click();
  el("[data-folder]").click();
  await vi.waitFor(() => expect(el("bdi").textContent).toEqual("D:\\custom"));
  expect(desktop.chooseDirectory).toHaveBeenCalledWith("paper", "D:\\notes");
  submit().click();
  expect(await promise).toEqual({ mode: "cloud", output: {
    directory: "D:\\custom", formats: ["dual", "columns", "mono"], markdown: true,
  } });
});

it("lets the reader save PDF only when neither parser is configured and forbids empty output", async () => {
  vi.stubGlobal("markweave", api(false, false));
  const promise = choosePaperOutput(options);
  await vi.waitFor(() => expect(el('[name="markdown"]').disabled).toBe(true));
  expect(el('[name="markdown"]').checked).toBe(false);
  el("[value=dual]").click();
  el("[value=mono]").click();
  expect(submit().disabled).toBe(true);
  el("[value=mono]").click();
  submit().click();
  expect(await promise).toMatchObject({ mode: null, output: { formats: ["mono"], markdown: false } });
});

it("uses only Markdown for a reparse and never treats a dismissed prompt as consent", async () => {
  vi.stubGlobal("markweave", api(true, true));
  const result = choosePaperOutput({ ...options, reparse: true });
  await vi.waitFor(() => expect(submit().disabled).toBe(false));
  submit().click();
  expect(await result).toMatchObject({ mode: "local", output: { formats: [], markdown: true } });
  const dismissed = choosePaperOutput(options);
  document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(await dismissed).toBeNull();
});

it("keeps the available route when the other environment probe rejects", async () => {
  expect((await detectParseMode({ ...api(false, true), mineruDetectLocal: async () => { throw Error(); } },
    "local")).decision.mode).toBe("cloud");
  expect((await detectParseMode({ ...api(true, false), mineruLoadKey: async () => { throw Error(); } },
    "cloud")).decision.mode).toBe("local");
});

const english = "This is a complete sentence which contains many English words that were not translated after extraction";
const md = "---\r\nsource_file: demo.pdf\r\n---\r\n# 中文\r\n\r\n" + english + ".\r\n";
const review = { source, mono: "D:\\mono.pdf", file: note, check: inspectPages(["3.4%"], ["一段中文文字，用于核对"]) };

it("targets the actual text and line on CRLF files, skipping examples and references", () => {
  const samples = md + "~~~\n" + english + "\n~~~\n# References\n" + english;
  expect(englishPassages(samples)).toEqual([{ text: english, line: 6, start: md.indexOf(english) }]);
  expect(review.check.issues?.[0]).toMatchObject({ page: 1, message: expect.stringContaining("3.4%") });
});

it("applies one explicit correction to the active note and blocks a stale proposal", () => {
  let live = false;
  const apply = vi.fn(() => true);
  const host = { target: () => ({ markdown: md, current: () => live, apply }), jump: vi.fn() };
  viewPaperReview([review], host);
  click("直接修改");
  expect(el("[role=status]").textContent).toContain("已变更");
  expect(apply).not.toHaveBeenCalled();
  live = true;
  click("直接修改");
  el("textarea").value = "改好的中文段落";
  click("应用到译文");
  expect(apply).toHaveBeenCalledWith({ start: md.indexOf(english), before: english, after: "改好的中文段落" });
  expect(document.querySelector(".mw-review")).toBeNull();
});

it("jumps to a chosen occurrence without editing or inferring a missing number", () => {
  const jump = vi.fn(), apply = vi.fn();
  viewPaperReview([review], { target: () => ({ markdown: md + english, current: () => true, apply }), jump });
  const all = Array.from(document.querySelectorAll("button")).filter(b => b.textContent === "定位修改");
  expect(all).toHaveLength(2);
  all[1].click();
  expect(jump).toHaveBeenCalledWith(md.length, english);
  expect(apply).not.toHaveBeenCalled();
});

it("reflects the user's decision to skip Markdown, including when a cloud key is configured", async () => {
  vi.stubGlobal("markweave", api(false, true));
  const promise = choosePaperOutput({ ...options, retryDirectory: "D:/other" });
  await vi.waitFor(() => expect(submit().disabled).toBe(false));
  expect(el("bdi").textContent).toBe("D:/other");
  el('[name="markdown"]').click();
  expect(el("[role=status]").textContent).toContain("不上传");
  submit().click();
  expect(await promise).toMatchObject({ mode: null, output: { markdown: false } });
});

it("offers the exact Chinese sentence next to the original with the omitted percentage", () => {
  const original = "Prior work. The proposed model schedules 164.10% more tasks in 3.83% of the time. Further work.";
  const text = "该模型可多分配164.10%的任务";
  const body = "摘要。\r\n" + text + "。下一句。";
  const check = inspectPages([original], ["摘要。该模型可多分配 164.10% 的任务。下一句。"]);
  const apply = vi.fn(() => true);
  const host = { target: () => ({ markdown: body, current: () => true, apply }), jump: vi.fn() };
  viewPaperReview([{ ...review, check }], host);
  expect(el(".mw-issue-pair").textContent).toContain("3.83% of the time.");
  click("直接修改");
  expect(el("textarea").value).toBe(text);
  const after = text + "，用时仅为原来的 3.83%";
  el("textarea").value = after;
  click("应用到译文");
  expect(apply).toHaveBeenCalledWith({ start: body.indexOf(text), before: text, after });
  viewPaperReview([{ ...review, check }], { ...host, target: () => ({ ...host.target(), markdown: body + body }) });
  expect(el(".mw-review").textContent).not.toContain("直接修改");
});
