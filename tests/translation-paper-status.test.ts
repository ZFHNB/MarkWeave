import { expect, it, vi } from "vitest";
import type { PaperSelection } from "../src/translation/paper-output";
import { createTranslationStatus } from "../src/translation/background";

vi.mock("../src/translation/paper-check", () => ({
  checkPaper: async () => ({ pages: 4, review: [], chars: 200 }),
  checkMarkdown: () => [],
}));
const select = vi.hoisted(() => vi.fn(async (options: { preferred: () => "local" | "cloud" }): Promise<PaperSelection | null> =>
  ({ output: { directory: "D:/notes", markdown: true, formats: [] }, mode: options.preferred() })));
vi.mock("../src/translation/paper-output", () => ({ choosePaperOutput: select }));
vi.mock("../src/ui/components", () => ({ toast: vi.fn(), confirmDialog: vi.fn(), alertDialog: vi.fn() }));

const output = { saved: { directory: "D:/notes", files: [], divided: 0 }, ready: true, active: false, mono: "mono.pdf", dual: "dual.pdf", markdown: "paper-译文.md" };
const file = "paper.pdf";

it("retries a failed open without repeating a requested reparse", async () => {
  const root = document.createElement("div");
  const status = createTranslationStatus(root);
  const run = vi.fn().mockResolvedValue(output);
  const open = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValue("正文");
  status.paper(run, file, "parse", () => "cloud", open, vi.fn());
  await vi.waitFor(() => expect(root.textContent).toContain("重试"));
  Array.from(root.querySelectorAll("button")).find(node => node.textContent === "重试")!.click();
  await vi.waitFor(() => expect(root.textContent).toContain("已打开译文"));
  expect(run.mock.calls.map(args => args[0])).toEqual(["state", "export", "parse", "start"]);
  expect(open).toHaveBeenCalledTimes(2);
});

it("deduplicates a batch, pins each source and respects the latest parser setting", async () => {
  const root = document.createElement("div");
  const status = createTranslationStatus(root);
  const run = vi.fn(async (action, file) => action === "parse" ? { ...output, markdown: file + ".md" }
    : { ...output, markdown: undefined });
  const open = vi.fn().mockResolvedValue("正文");
  const mode = vi.fn().mockReturnValueOnce("cloud").mockReturnValue("local");
  status.paper(run, [file, file, "next.pdf"], "start", mode, open, vi.fn());
  await vi.waitFor(() => expect(status.busy).toBe(false));
  expect(run.mock.calls).toEqual([["start", file], ["export", file, expect.anything()], ["parse", file, "cloud"],
    ["start", "next.pdf"], ["export", "next.pdf", expect.anything()], ["parse", "next.pdf", "local"]]);
  expect(open.mock.calls).toEqual([["paper.pdf.md"], ["next.pdf.md"]]);
});

it("a declined upload keeps the PDF and stops before the next source", async () => {
  const root = document.createElement("div");
  const status = createTranslationStatus(root);
  const run = vi.fn().mockResolvedValueOnce({ ...output, markdown: undefined })
    .mockResolvedValueOnce(output)
    .mockResolvedValueOnce({ ...output, markdown: undefined, canceled: true });
  const open = vi.fn();
  status.paper(run, [file, "second.pdf"], "start", () => "cloud", open, vi.fn());
  await vi.waitFor(() => expect(root.textContent).toContain("已保留中文 PDF"));
  expect(run).toHaveBeenCalledTimes(3);
  expect(open).not.toHaveBeenCalled();
  expect(status.busy).toBe(false);
});

it("never invokes MinerU when only PDFs are selected, even after an asynchronous tab switch", async () => {
  const status = createTranslationStatus(document.createElement("div"));
  const run = vi.fn().mockResolvedValueOnce({ ...output, saved: undefined, markdown: undefined })
    .mockResolvedValueOnce({ ...output, markdown: undefined, saved: { directory: "D:/fixed", files: ["D:/fixed/paper-中文.pdf"] } });
  select.mockResolvedValueOnce({ mode: null, output: { directory: "D:/fixed", formats: ["mono"], markdown: false } });
  const open = vi.fn();
  status.paper(run, { source: file, note: "D:/fixed/reading.md" }, "start", () => "local", open, vi.fn());
  await vi.waitFor(() => expect(status.busy).toBe(false));
  expect(select).toHaveBeenLastCalledWith(expect.objectContaining({ source: file, note: "D:/fixed/reading.md" }));
  expect(run.mock.calls.map(args => args[0])).toEqual(["start", "export"]);
  expect(open).not.toHaveBeenCalled();
});

it("keeps a submitted cloud job on its original service even if the preference changes", async () => {
  const status = createTranslationStatus(document.createElement("div"));
  const run = vi.fn().mockResolvedValueOnce({ ...output, markdown: undefined, waitingForMineru: true }).mockResolvedValue(output);
  status.paper(run, file, "start", () => "local", vi.fn().mockResolvedValue("正文"), vi.fn());
  await vi.waitFor(() => expect(status.busy).toBe(false));
  expect(run.mock.calls).toEqual([["start", file], ["parse", file, "cloud"]]);
});

it("returns to the result picker without translating a second time after a deferral", async () => {
  const root = document.createElement("div");
  const status = createTranslationStatus(root);
  const run = vi.fn().mockResolvedValue({ ...output, markdown: undefined, saved: undefined });
  select.mockResolvedValueOnce(null).mockResolvedValueOnce(null);
  status.paper(run, file, "start", () => "local", vi.fn(), vi.fn());
  await vi.waitFor(() => expect(root.textContent).toContain("保存成果"));
  Array.from(root.querySelectorAll("button")).find(b => b.textContent === "保存成果")!.click();
  await vi.waitFor(() => expect(status.busy).toBe(false));
  expect(run.mock.calls).toEqual([["start", file], ["state", file]]);
});
