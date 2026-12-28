// @vitest-environment node
import { createRequire } from "node:module";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, readFile, writeFile, mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { expect, it, vi } from "vitest";
import { savedPaperPdfs } from "../src/translation/linked-pdf";
import { checkMarkdown, inspectPages } from "../src/translation/paper-check";

const require = createRequire(import.meta.url);
const { createPdf2zh } = require("../electron/pdf2zh.cjs");
const { parseCloud } = require("../electron/mineru-cloud.cjs");
const { saveTranslatedPaper, copyMineruAssets } = require("../electron/mineru-output.cjs");
const health = { version: "4.3.6", status: "ok", engines: ["pdf2zh_next"], chatProviders: ["hymt-local"] };
const hash = (buffer: Buffer) => createHash("sha256").update(buffer).digest("hex");
const widths = async (bytes: Buffer) => (await PDFDocument.load(bytes)).getPages().map(p => p.getWidth());

async function pdf(sizes: number[], title: string) {
  const doc = await PDFDocument.create();
  doc.setTitle(title);
  sizes.forEach(w => doc.addPage([w, 200]));
  return Buffer.from(await doc.save());
}

async function setup(count = 1) {
  await mkdir("test-artifacts", { recursive: true });
  const dir = await mkdtemp(path.resolve("test-artifacts", "pdf-unit-"));
  const file = path.join(dir, "private.pdf");
  const sizes = Array.from({ length: count }, (_, i) => 310 + i);
  const original = await pdf(sizes, "English");
  await writeFile(file, original);
  const history: any[] = [];
  const downloads = new Map<string, Buffer>();
  const submissions: number[][] = [];
  const confirm = vi.fn(async (prompt: { kind: string }): Promise<string> => prompt.kind === "cloud" ? "cloud" : "local");
  const store = () => path.join(dir, "store");
  const api = { loseResponse: false, processing: false, light: false, failed: 0 };
  const request = vi.fn(async (url: string, init: RequestInit) => {
    if (url === "http://127.0.0.1:8891/health" && api.light)
      return Response.json({ model: "mw-argos-en-zh-v3", failed: api.failed });
    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:8890\//);
    expect(init.redirect).toBe("error");
    const route = new URL(url).pathname;
    if (route === "/health") return Response.json(health);
    if (route === "/api/history") return Response.json({ history: api.processing ? [] : history });
    if (route === "/api/tasks") return Response.json({ tasks: history.map(h => ({ ...h, progress: 94 })) });
    if (route === "/api/task/cancel") {
      expect(JSON.parse(String(init.body)).taskId).toBe(history.at(-1).taskId);
      history.at(-1).status = "cancelled";
      api.processing = false;
      return Response.json({ status: "success" });
    }
    if (route === "/translate") {
      const data = JSON.parse(String(init.body));
      if (data.service === "openai" && api.light) {
        expect(data.llm_api).toEqual({ apiKey: "local-only", apiUrl: "http://127.0.0.1:8891/v1",
          configMode: "replace", model: "mw-argos-en-zh-v3" });
      } else expect(data.service).toBe("hymt-local");
      expect(data).toMatchObject({ engine: "pdf2zh_next", asyncJob: true,
        mono: true, dual: true, dualMode: "LR", sourceLang: "en", targetLang: "zh-CN" });
      expect(data.fileName).toMatch(/^mw-[\da-f-]+\.pdf$/);
      const pages = await widths(Buffer.from(data.fileContent, "base64"));
      submissions.push(pages);
      const taskId = randomUUID();
      const stem = data.fileName.slice(0, -4) + ".no_watermark.zh-CN";
      const fileList = [stem + ".LR_dual.pdf", stem + ".mono.pdf"];
      downloads.set(fileList[0], await pdf(pages.map(w => w * 2), "dual"));
      downloads.set(fileList[1], await pdf(pages, "mono"));
      history.push({ taskId, fileName: data.fileName, engine: data.engine, service: data.service, modelName: data.llm_api?.model, status: "success", fileList });
      if (api.loseResponse) throw Error("connection lost");
      return Response.json({ status: "accepted", taskId });
    }
    const bytes = downloads.get(route.slice("/translatedFile/".length));
    if (bytes) return new Response(bytes);
    throw Error(route);
  });
  const parse = vi.fn(async ({ pdfPath, source, hash: expected }) => {
    expect(source).toBe(file);
    expect(path.basename(pdfPath)).toBe("mono.pdf");
    const bytes = await readFile(pdfPath);
    expect(hash(bytes)).toBe(expected);
    expect(await widths(bytes)).toEqual(sizes);
    const output = path.join(dir, "译文.md");
    await writeFile(output, "中文");
    return { ok: true, path: output };
  });
  const connect = () => createPdf2zh({ store, confirm, request, parse });
  const run = connect();
  return { file, api, original, sizes, submissions, store, history, downloads, confirm, request, parse, connect, run };
}

it("requires explicit local and cloud approval, and only parses the verified mono file", async () => {
  const { file, original, confirm, run, parse, submissions, request } = await setup();
  expect((await run("state", file)).active).toBe(false);
  expect(request).not.toHaveBeenCalled();
  confirm.mockResolvedValueOnce("cancel");
  expect((await run("start", file)).canceled).toBe(true);
  expect(submissions).toEqual([]);
  expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ kind: "translate", source: file, total: 1, completed: 0 }));
  await run("start", file);
  const ready = await run("poll", file);
  expect(ready).toMatchObject({ ready: true, active: false, total: 1, completed: 1 });
  confirm.mockResolvedValueOnce("cancel");
  expect((await run("parse", file, "cloud")).canceled).toBe(true);
  expect(confirm).toHaveBeenLastCalledWith({ kind: "cloud", source: file, total: 1 });
  expect(parse).not.toHaveBeenCalled();
  expect((await run("parse", file, "cloud")).markdown).toBeTruthy();
  expect(parse).toHaveBeenCalledTimes(1);
  expect(await readFile(file)).toEqual(original);
  expect((await run("start", file)).markdown).toBeTruthy();
  expect(submissions).toHaveLength(1);
});

it("rejects mismatched consent choices and never asks to submit unreadable input", async () => {
  const { file, run, confirm, submissions, parse } = await setup();
  confirm.mockResolvedValueOnce("cloud");
  expect((await run("start", file)).canceled).toBe(true);
  expect(submissions).toHaveLength(0);
  await run("start", file);
  await run("poll", file);
  confirm.mockResolvedValueOnce("local");
  expect((await run("parse", file, "cloud")).canceled).toBe(true);
  expect(parse).not.toHaveBeenCalled();
  confirm.mockClear();
  await writeFile(file, "%PDF-1.7\\ninvalid\\n%%EOF");
  expect(await run("start", file)).toMatchObject({ failed: true, message: expect.stringMatching(/无法读取 PDF 页|没有可读取的页面/) });
  expect(confirm).not.toHaveBeenCalled();
});

it("binds the note to this edition, copies only its PDF pair, and never uses note paths for upload", async () => {
  const { file, run, parse } = await setup();
  await run("start", file);
  const ready = await run("poll", file);
  const notes = { markdown: "这是一篇中文论文。", images: new Map() };
  parse.mockImplementation(paper => saveTranslatedPaper(notes, paper));
  const result = { path: (await run("parse", file, "local")).markdown };
  const paper = parse.mock.calls[0][0];
  expect(await readFile(paper.pdfPath)).toEqual(await readFile(ready.mono));
  const content = await readFile(result.path, "utf8");
  expect(content).toContain("source_file: " + JSON.stringify(file));
  expect(savedPaperPdfs(content, result.path)?.mono).toBe(paper.pdfPath.replace(/\\/g, "/"));
  expect(savedPaperPdfs(content.replace("mw-", "../"), result.path)).toBeUndefined();
  await expect(saveTranslatedPaper(notes, { ...paper, pdfPath: ready.dual })).rejects.toThrow(/路径/);
  const dest = path.join(path.dirname(file), "moved", "copy.md");
  await writeFile(path.join(path.dirname(paper.pdfPath), "extra.pdf"), "private");
  await copyMineruAssets(content, result.path, dest);
  const copied = savedPaperPdfs(content, dest)!;
  expect(await readdir(path.dirname(copied.mono))).toEqual(["dual.pdf", "mono.pdf"]);
  expect(await readFile(copied.dual)).toEqual(await readFile(ready.dual));
  const duplicate = await saveTranslatedPaper(notes, paper);
  expect(result.path).not.toBe(duplicate.path);
  expect(await readFile(result.path, "utf8")).toBe(content);
});

it("resumes by anonymous name even after losing the POST response, without using misleading server percentages", async () => {
  const { file, api, run, connect, submissions } = await setup();
  api.loseResponse = true;
  expect((await run("start", file)).failed).toBe(true);
  api.processing = true;
  expect(await connect()("start", file)).toMatchObject({ active: true });
  expect(await connect()("poll", file)).toMatchObject({ active: true, progress: 0 });
  api.processing = false;
  expect((await connect()("poll", file)).ready).toBe(true);
  expect(submissions).toHaveLength(1);
});

it("resumes a failed middle group after restart and merges pages in original order", async () => {
  const { file, run, history, connect, submissions, sizes } = await setup(14);
  await run("start", file);
  expect(await run("poll", file)).toMatchObject({ completed: 6, current: 6, total: 14 });
  history[1].warnings = ["[HYMT_MEMORY] Low RAM stopped Hy-MT3. PDF kept, check for untranslated passages."];
  expect(await run("poll", file)).toMatchObject({ failed: true, ready: false, completed: 6, message: expect.stringContaining("内存") });
  const resume = connect();
  await resume("start", file);
  expect(await resume("poll", file)).toMatchObject({ completed: 12, current: 2, ready: false });
  const result = await resume("poll", file);
  expect(result).toMatchObject({ completed: 14, ready: true, progress: 100 });
  expect(submissions).toEqual([sizes.slice(0, 6), sizes.slice(6, 12), sizes.slice(6, 12), sizes.slice(12)]);
  expect(await widths(await readFile(result.mono))).toEqual(sizes);
  expect(await widths(await readFile(result.dual))).toEqual(sizes.map(w => w * 2));
});

it("rejects a nominally successful partial translation and never advances the queue", async () => {
  const { file, run, history, submissions, parse } = await setup(7);
  await run("start", file);
  history[0].warnings = ["[HYMT_PARTIAL] Hy-MT3 returned a PDF after inference errors."];
  expect(await run("poll", file)).toMatchObject({ failed: true, ready: false, completed: 0 });
  await run("parse", file, "cloud");
  expect(submissions).toHaveLength(1);
  expect(parse).not.toHaveBeenCalled();
});

it.each(["swapped", "ambiguous", "wrong-pages", "traversal", "duplicate", "truncated", "service"])(
  "rejects unsafe or incomplete PDF output (%s)", async problem => {
    const { file, run, history, downloads, parse } = await setup();
    await run("start", file);
    const names = history[0].fileList;
    if (problem === "swapped") names[1] = "somebody-else.mono.pdf";
    if (problem === "ambiguous") names.push(names[1]);
    if (problem === "wrong-pages") downloads.set(names[0], await pdf([110, 120], "bad"));
    if (problem === "traversal") names[1] = names[1].replace(".mono", "/../.mono");
    if (problem === "duplicate") downloads.set(names[0], downloads.get(names[1])!);
    if (problem === "truncated") downloads.set(names[0], Buffer.from("%PDF-fake"));
    if (problem === "service") history[0].service = "external";
    expect(await run("poll", file)).toMatchObject({ failed: true, ready: false });
    expect((await run("parse", file, "cloud")).failed).toBe(true);
    expect(parse).not.toHaveBeenCalled();
  });

it("keeps verified pages when retrying invalid output and skips redownloading completed jobs", async () => {
  const { file, run, history, submissions, sizes, request } = await setup(7);
  await run("start", file);
  await run("poll", file);
  history.at(-1).fileList = [];
  expect(await run("poll", file)).toMatchObject({ active: false, failed: true, completed: 6 });
  await run("start", file);
  expect((await run("poll", file)).ready).toBe(true);
  expect(submissions).toEqual([sizes.slice(0, 6), [316], [316]]);
  request.mockClear();
  expect((await run("start", file)).ready).toBe(true);
  expect(request).not.toHaveBeenCalled();
});

it("uses the local lightweight model only on explicit selection and refuses its partial responses", async () => {
  const { api, history, file, run, confirm, parse } = await setup();
  await run("start", file);
  history[0].warnings = ["[HYMT_MEMORY]"];
  await run("poll", file);
  api.light = true;
  confirm.mockResolvedValueOnce("light");
  await run("start", file);
  expect(history[1].modelName).toBe("mw-argos-en-zh-v3");
  api.failed++;
  expect(await run("poll", file)).toMatchObject({ failed: true, ready: false, completed: 0 });
  expect(parse).not.toHaveBeenCalled();
  await run("start", file);
  expect(history[2].service).toBe("hymt-local");
  expect(await run("poll", file)).toMatchObject({ ready: true });
});

it("cancels the active segment without starting another one", async () => {
  const { file, run, submissions, api } = await setup(8);
  api.processing = true;
  await run("start", file);
  await run("cancel", file);
  expect(await run("poll", file)).toMatchObject({ canceled: true, active: false });
  expect(submissions).toHaveLength(1);
});

it("refuses to parse an edited rendition or to continue after a source change", async () => {
  const { file, run, parse, original } = await setup();
  await run("start", file);
  const result = await run("poll", file);
  await writeFile(file, await pdf([320], "other"));
  expect((await run("parse", file, "cloud")).failed).toBe(true);
  await writeFile(file, original);
  await writeFile(result.mono, original);
  expect((await run("parse", file, "cloud")).failed).toBe(true);
  expect(parse).not.toHaveBeenCalled();
});

it("retains a MinerU batch ID on polling failure and never sends the PDF or key a second time", async () => {
  const { file, run, parse, store, connect, submissions } = await setup();
  await run("start", file);
  const { mono } = await run("poll", file);
  const cloud = vi.fn(async (url: string, init: RequestInit) => {
    if (url.endsWith("/file-urls/batch")) {
      expect(JSON.parse(String(init.body))).toMatchObject({ files: [{ name: "translated.pdf" }], language: "ch" });
      return Response.json({ code: 0, data: { batch_id: "batch-1", file_urls: ["https://fixture.test/object"] } });
    }
    if (init.method === "PUT") {
      expect(init.headers).toBeUndefined();
      expect(Buffer.from(init.body as Buffer)).toEqual(await readFile(mono));
      return new Response("");
    }
    expect(url).toMatch(/extract-results\/batch\/batch-1$/);
    throw Error("fetch failed");
  });
  parse.mockImplementation(async paper => parseCloud({ paper, payload: { pdfPath: paper.pdfPath, pollIntervalMs: 1 },
    apiKey: "test-secret", request: cloud }));
  expect(await run("parse", file, "cloud")).toMatchObject({ failed: true, waitingForMineru: true });
  expect(await connect()("parse", file, "cloud")).toMatchObject({ failed: true, waitingForMineru: true });
  expect(cloud.mock.calls.map(([url]) => url.split("/").pop())).toEqual(["batch", "object", "batch-1", "batch-1"]);
  const index = (await readdir(store())).find(s => s.endsWith(".json"))!;
  expect(await readFile(path.join(store(), index), "utf8")).not.toMatch(/test-secret|fixture\.test/);
  expect(submissions).toHaveLength(1);
});

it("lists percentages missing from the translated page and accepts equivalent typography", () => {
  const report = inspectPages(["164.10% in 3.83 % of the time, 0.01% and 0.03%"], ["提高 164.1％"]);
  expect(report.percentageWarning).toContain("第 1 页的 3.83%、0.01%、0.03%");
  expect(report.review).toEqual([]);
  expect(checkMarkdown("译文", report)[0]).toContain("请核对数值");
  expect(inspectPages(["3.83% and 50%"], ["耗时为 3 . 83 ％，提升百分之50"]).percentageWarning).toBeUndefined();
});

it("flags long English prose and missing text while excluding references and checking appendices", () => {
  const text = "This is an entire paragraph with at least sixteen English words that still needs translation after conversion.";
  const result = inspectPages(["a", text, text, "appendix"], ["中文".repeat(100), text, "References\n" + text, "附录 A\n" + text]);
  expect(result.review).toEqual([2, 4]);
  expect(checkMarkdown("中文\n# References\n" + text + "\n# Appendix B\n" + text, result)).toHaveLength(3);
  const wrapped = text.replace("paragraph ", "paragraph\n").replace("sixteen ", "sixteen\n");
  expect(inspectPages(["a", "NeurIPS Paper Checklist\n" + text], ["中文\nReferences", wrapped]).review).toEqual([2]);
  const methods = "R TARGETNET MILP Solver HetGAT-10 HetGAT-11 HetGAT-12 Res-HetGAT-10 Res-HetGAT-11 Res-HetGAT-12 Seq-TARGETNET";
  expect(inspectPages(["a"], ["表 4\n" + methods]).review).toEqual([]);
  expect(inspectPages(["a"], [methods + "\n" + text + "\n表 4"]).review).toEqual([1]);
  const chart = "HGT Edge\n".repeat(12);
  expect(inspectPages(["a"], ["流程图\n" + chart]).review).toEqual([]);
  expect(inspectPages(["a"], ["流程图\n" + chart + text]).review).toEqual([1]);
  expect(checkMarkdown("# 参考文献\n" + text + "\n## 附录H 演示\n" + text, { pages: 2, chars: 0, review: [] }))
    .toEqual(["Markdown 第 4 行含较长英文。"]);
  expect(() => inspectPages(["a"], [])).toThrow(/页数/);
  expect(() => inspectPages(["a"], [text])).toThrow(/中文/);
});

it("keeps results in cache, exports only requested layouts and saves a portable note in another folder", async () => {
  const { file, run, connect, parse, submissions, original } = await setup(2);
  await run("start", file);
  const ready = await run("poll", file);
  expect(await readdir(path.dirname(file))).not.toContain(".markweave-assets");
  const directory = path.join(path.dirname(file), "自选目录");
  await mkdir(directory);
  const old = path.join(directory, "private-中文.pdf");
  await writeFile(old, "my own old file");
  const request = { directory, formats: ["mono"], markdown: true };
  const result = await run("export", file, request);
  expect(result.saved.files).toEqual([path.join(directory, "private-中文-1.pdf")]);
  expect(await readFile(old, "utf8")).toBe("my own old file");
  expect(await readFile(result.saved.files[0])).toEqual(await readFile(ready.mono));
  expect((await connect()("export", file, request)).saved).toEqual(result.saved);
  expect(await readdir(directory)).toHaveLength(2);
  expect(parse).not.toHaveBeenCalled();
  parse.mockImplementation(paper => saveTranslatedPaper({ markdown: "中文笔记", images: new Map() }, paper));
  const parsed = await connect()("parse", file, "local");
  expect(path.dirname(parsed.markdown)).toBe(directory);
  const body = await readFile(parsed.markdown, "utf8");
  expect(body).toContain(JSON.stringify(file));
  const attachments = savedPaperPdfs(body, parsed.markdown)!;
  expect(await readFile(attachments.mono)).toEqual(await readFile(ready.mono));
  expect(await readFile(attachments.dual)).toEqual(await readFile(ready.dual));
  expect(submissions).toHaveLength(1);
  expect(await readFile(file)).toEqual(original);
});

it("requires valid format, local folder, verified artifacts and complete column boundaries", async () => {
  const { file, run } = await setup();
  await run("start", file);
  const task = await run("poll", file);
  const directory = path.dirname(file);
  const base = { directory, formats: ["dual"], markdown: false };
  for (const extra of [{ directory: "../x" }, { formats: ["../invalid"] }, { formats: [] },
    { formats: ["columns"], columns: [] },
    { formats: ["columns"], columns: [{ seam: .5, bands: [{ top: .04, bottom: 1, split: true }] }] }])
    expect((await run("export", file, { ...base, ...extra })).failed).toBe(true);
  await writeFile(task.dual, "damaged");
  expect((await run("export", file, base)).failed).toBe(true);
  expect(await readdir(directory)).not.toContain("private-双语对照.pdf");
});

it("pairs the first column with its translation, followed by the second, without cutting spanning bands", async () => {
  const { columns } = require("../electron/paper-pages.cjs");
  const make = async (label: string, wide = false) => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 2; i++) {
      const page = doc.addPage([wide ? 1200 : 600, 800]);
      page.drawText(label + " header", { x: 230, y: 740, size: 14 });
      page.drawText(label + " left", { x: 20, y: 580, size: 14 });
      page.drawText(label + " right", { x: 330, y: 580, size: 14 });
    }
    return Buffer.from(await doc.save());
  };
  const en = await make("English"), zh = await make("translated"), pair = await make("dual", true);
  const plan = { seam: .5, bands: [{ top: 0, bottom: .2, split: false },
    { top: .2, bottom: .9, split: true }, { top: .9, bottom: 1, split: false }] };
  const { bytes, divided } = await columns(en, zh, pair, [plan, null], 2);
  expect(divided).toBe(1);
  const pages = (await PDFDocument.load(bytes)).getPages();
  expect(pages.map(p => p.getWidth())).toEqual([626, 626, 1200]);
  expect(pages.map(p => Math.round(p.getHeight()))).toEqual([661, 621, 800]);
  expect((await columns(en, zh, pair, [null, null], 2)).bytes).toBe(pair);
});
