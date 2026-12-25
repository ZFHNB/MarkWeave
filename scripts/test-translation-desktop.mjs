// Exercise the real menu, preload, local assets and exclusive file writes.
// Run with node scripts/test-translation-desktop.mjs <built desktop directory>.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import puppeteer from "puppeteer-core";
import electron from "electron";
import { PDFDocument } from "pdf-lib";

const artifacts = resolve("test-artifacts");
await mkdir(artifacts, { recursive: true });
const folder = await mkdtemp(resolve(artifacts, "translation-run-"));
const profile = resolve(folder, "profile");
await mkdir(profile);
const source = resolve(folder, "paper.md");
const existing = resolve(folder, "paper-译文.md");
const translated = resolve(folder, "paper-译文 (1).md");
const exported = resolve(folder, "offline-bilingual.pdf");
const pdf = resolve(folder, "private.pdf");
const parsed = resolve(folder, "parsed", "article-1.md");
const journals = ["Nature", "Journal of Network Systems"];
const parsedText = '---\nsource_file: ' + JSON.stringify(pdf) + '\n---\n\nUSENIX\n\nISBN 978-1-939133-47-2\n\n'
  + journals.join("\n\n") + "\n\nMore evidence.\n";
await mkdir(resolve(folder, "parsed"));
await writeFile(pdf, "%PDF-mock");
const rows = [
  ["Language models", "语言模型"],
  ["The first generated unit is short.", "模型输出的首个令牌很短。"],
  ["The second generated unit is a word.", "模型输出的第二个令牌表示一个词。"],
  ["The credential authenticates the user.", "身份认证段的令牌用来认证用户。"],
  ["Name", "名称"], ["Value", "取值"], ["Size", "尺寸"],
  ["More evidence.", "更多证据。"],
];
const article = [
  '---\nsource_file: "D:/private/original.pdf"\n---',
  "# " + rows[0][0], ...rows.slice(1, 4).map(r => r[0]),
  "![plot](plot.png)", "![diagram](chart.uml.json)", "```mermaid\ngraph TD\n  A --> B\n```",
  "$$\nx^2 + 1\n$$", "| Name | Value |\n| --- | --- |\n| Size | 42 |",
  "```python\nprint('private code')\n```", ...Array(10).fill("More evidence."),
].join("\n\n") + "\n";
await writeFile(source, article);
await writeFile(existing, "older edition");
await writeFile(resolve(folder, "plot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX0AAAAASUVORK5CYII=", "base64"));
await writeFile(resolve(folder, "chart.uml.json"), JSON.stringify({ version: 1, width: 300, height: 160, nodes: [
  { id: "a", kind: "rectangle", x: 0, y: 0, width: 120, height: 80, text: "Panel" },
], edges: [] }));
await cp("electron", resolve(folder, "electron"), { recursive: true });
await cp(process.argv[2] || "dist", resolve(folder, "dist"), { recursive: true });
// Drive the native menu in this isolated window, substituting the chooser and cloud parser.
const entry = resolve(folder, "fixture.cjs");
await writeFile(entry, `
const { app, dialog, Menu, ipcMain } = require("electron");
app.setPath("userData", ${JSON.stringify(profile)});
let selectedSource = ${JSON.stringify(source)};
dialog.showOpenDialog = async (_win, options) => ({
  canceled: false, filePaths: [options.title === "导入文献并翻译" ? selectedSource : ${JSON.stringify(translated)}],
});
app.on("browser-window-created", (_, win) => {
  win.webContents.session.on("will-download", (event, item) => {
    if (item.getFilename().endsWith(".pdf")) item.setSavePath(${JSON.stringify(exported)});
    else event.preventDefault();
  });
  win.webContents.on("console-message", ({ message }) => {
    if (message === "test-pdf") {
      selectedSource = ${JSON.stringify(pdf)};
      Menu.getApplicationMenu().getMenuItemById("import-translate").click();
    }
    if (message === "test-import") Menu.getApplicationMenu().getMenuItemById("import-translate").click();
    if (message === "test-reopen") Menu.getApplicationMenu().getMenuItemById("open-file").click();
  });
});
require("./electron/main.cjs");
for (const name of ["mineru:detect-local", "mineru:load-key", "mineru:parse-cloud"]) ipcMain.removeHandler(name);
ipcMain.handle("mineru:detect-local", async () => ({ available: false }));
ipcMain.handle("mineru:load-key", async () => ({ present: true, apiKey: "mock-only" }));
ipcMain.handle("mineru:parse-cloud", async (_event, payload) => {
  if (payload.language !== "en" || payload.pdfPath !== ${JSON.stringify(pdf)}) throw Error("Unexpected PDF or language");
  const path = ${JSON.stringify(parsed)};
  await require("node:fs/promises").writeFile(path, ${JSON.stringify(parsedText)}, { flag: "wx" });
  return { ok: true, path };
});
`);
const calls = [], errors = [];
const server = createServer(async (req, res) => {
  if (req.url !== "/v1/chat/completions") return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req) body += chunk;
  const { messages } = JSON.parse(body);
  const data = JSON.parse(messages[1].content);
  calls.push(data);
  let content;
  if (data.paragraphs) {
    const row = data.paragraphs.find(p => p.text.includes("第二个"));
    content = JSON.stringify({ edits: [{ paragraphId: row?.paragraphId, before: "令牌", after: "词元", scope: "phrase" }] });
  } else content = journals.includes(data.text) ? data.text : rows.find(([en]) => en === data.text)?.[1] || "未识别。";
  await delay(160);
  res.writeHead(200, { "content-type": "text/event-stream" });
  res.end("data: " + JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] }) + "\n\ndata: [DONE]\n\n");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const endpoint = "http://127.0.0.1:" + server.address().port + "/v1";
const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(done => probe.close(done));
const env = { ...process.env, TEMP: folder, TMP: folder, MARKWEAVE_DEV_URL: "" };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [entry, "--headless", "--disable-gpu", "--disable-background-timer-throttling",
  "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port, "--user-data-dir=" + profile],
  { cwd: folder, windowsHide: true, stdio: ["ignore", "ignore", "pipe"], env });
const exit = once(child, "exit");
let browser, page, stderr = "";
child.stderr.on("data", data => stderr = (stderr + data).slice(-1500));
try {
  for (let i = 0; i < 140 && !browser; i++) {
    if (child.exitCode !== null) throw Error("Isolated app exited " + child.exitCode);
    try { browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:" + port, defaultViewport: null }); }
    catch { await delay(200); }
  }
  assert.ok(browser);
  const tab = await browser.waitForTarget(t => t.url().startsWith("app://markweave"));
  page = await tab.page();
  page.setDefaultTimeout(18000);
  page.on("pageerror", err => errors.push(err.message));
  const ready = () => page.waitForFunction(() => !!window.__MARKWEAVE_EDITOR__);
  const md = () => page.evaluate(() => window.__MARKWEAVE_EDITOR__.getMarkdown());
  const click = async label => {
    const btn = await page.waitForFunction(value => Array.from(document.querySelectorAll(
      ".mw-translation-tab button, #translation-status button, [role=tablist] button"))
      .find(b => b.textContent.trim() === value && !b.disabled), {}, label);
    await btn.evaluate(button => button.scrollIntoView({block: "center", behavior: "instant"}));
    await btn.asElement().click();
  };
  const checkAssets = async () => {
    await page.waitForFunction(() => document.querySelector("#write img.md-image")?.naturalWidth &&
      document.querySelector("#write .md-uml-preview svg") && document.querySelector("#write .md-diagram-preview svg")
      && document.querySelector("#write table") && document.querySelector("#write .katex"));
  };
  await ready();
  await page.evaluate(endpoint => localStorage.setItem("markweave-ai-config", JSON.stringify({
    providerMode: "custom", endpoint, model: "fixture", rememberKey: false,
  })), endpoint);
  await page.reload();
  await ready();
  await page.evaluate(() => console.log("test-import"));
  await page.waitForSelector(".mw-translation-tab .mw-lit-article");
  assert.equal(calls.length, 0);
  await page.select('.mw-translation-tab [aria-label="文章类型"]', "技术文档");
  await page.type('.mw-translation-tab [aria-label="专业方向"]', "专业翻译");
  await page.click(".mw-translation-tab .mw-lit > .mw-lit-check input");
  await page.screenshot({ path: resolve(artifacts, "translation-tab.png") });
  await click("开始全文翻译");
  await page.waitForFunction(() => document.querySelector("#translation-status progress")?.value >= 1);
  const footer = await page.$eval("#translation-status button", button => {
    const rect = button.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
    return { clickable: hit === button, overlay: hit?.closest("aside")?.className, right: innerWidth - rect.right };
  });
  assert.ok(footer.clickable && footer.right < 24, JSON.stringify(footer));
  await click("暂停");
  await page.waitForFunction(() => document.querySelector("#translation-status").innerText.includes("已暂停"));
  await page.setViewport({ width: 1320, height: 830 });
  await click("对话");
  await click("文献翻译");
  assert.equal(await page.$eval("#translation-status", el => Math.round(el.getBoundingClientRect().right)), 1320);
  await page.click("#btn-new-file");
  await page.evaluate(() => window.__MARKWEAVE_EDITOR__.setMarkdown("Different draft."));
  await click("续译");
  await page.screenshot({ path: resolve(artifacts, "translation-progress.png") });
  await page.waitForFunction(() => document.querySelector("#translation-status").textContent.includes("翻译完成"));
  assert.equal(await readFile(source, "utf8"), article);
  assert.equal(await readFile(existing, "utf8"), "older edition");
  const file = await readFile(translated, "utf8");
  const expected = rows.reduce((result, [en, zh]) => result.replaceAll(en, zh), article);
  assert.equal(file, expected);
  await checkAssets();
  await page.waitForSelector(".mw-proofread textarea");
  await page.click("#tab-strip .ty-tab.active .ty-tab-close");
  await page.waitForFunction(() => !window.__MARKWEAVE_EDITOR__.getMarkdown().includes("第二个令牌"));
  await page.evaluate(() => console.log("test-reopen"));
  await page.waitForFunction(() => window.__MARKWEAVE_EDITOR__.getMarkdown().includes("第二个令牌"));
  await checkAssets();
  // Verify the real app:// PDF worker and the on-disk document association.
  // The test PDF has a text layer. Opening it must not submit a MinerU job.
  const comparison = resolve(folder, "comparison.pdf");
  const booklet = await PDFDocument.create();
  for (const [text] of rows.slice(1, 3)) {
    const sheet = booklet.addPage([480, 700]);
    sheet.drawText(text, { x: 24, y: 630, size: 14 });
    // Maintain a scrollable page even when white margins are auto-cropped.
    sheet.drawText("MarkWeave", { x: 385, y: 38, size: 10 });
  }
  await writeFile(comparison, await booklet.save());
  const callsBeforeComparison = calls.length;
  await click("双语 PDF 对照与导出");
  await (await page.waitForSelector('[aria-label="选择对照 PDF"]')).uploadFile(comparison);
  await page.waitForSelector('.mw-bilingual canvas[data-page="1"]');
  assert.match(await page.$eval(".mw-bilingual", n => n.innerText), /已匹配 2 \//);
  await page.select('[aria-label="对照页码"]', "1");
  await page.waitForFunction(() => document.querySelectorAll('.mw-bilingual canvas[data-page="2"]').length === 2);
  assert.equal(await page.$$eval(".mw-bilingual canvas", ([a,b]) => a.toDataURL() !== b.toDataURL()), true);
  await page.select('[aria-label="双栏缩放"]', "200");
  await page.$eval('[aria-label="英文原页"]', pane => pane.scrollTo(0, 128));
  await page.waitForFunction(() => document.querySelector('[aria-label="中文对照页"]').scrollTop === 128);
  await page.screenshot({ path: resolve(artifacts, "bilingual-desktop.png") });
  await page.click('[aria-label="原译互换"]');
  assert.ok(await page.evaluate(() => document.querySelector('[aria-label="中文对照页"]').getBoundingClientRect().left <
    document.querySelector('[aria-label="英文原页"]').getBoundingClientRect().left));
  await page.click('[aria-label="查找原译段落"]');
  await page.type('[aria-label="在原文或译文中查找"]', "首个");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelectorAll(".mw-bilingual-pages > div:has(.mw-pair-active)").length === 2 &&
    document.querySelector('.mw-bilingual canvas[data-page="1"]'));
  assert.match(await page.$eval('[aria-label="中文对照页"] .mw-pair-active text', n => n.textContent), /首个令牌/);
  await page.click('[aria-label="关闭查找"]');
  await page.select('[aria-label="对照布局"]', "vertical");
  await page.waitForSelector('.mw-bilingual-pages[data-mode="vertical"][aria-busy="false"]');
  assert.ok(await page.evaluate(() => document.querySelector('[aria-label="中文对照页"]').getBoundingClientRect().top <
    document.querySelector('[aria-label="英文原页"]').getBoundingClientRect().top));
  await page.click(".mw-bilingual .mw-reader-tools .ty-btn-primary");
  let bytes;
  for (let i = 0; i < 100 && !bytes; i++) {
    await delay(200);
    const status = await page.$eval(".mw-bilingual", n => n.textContent);
    assert.doesNotMatch(status, /导出未完成/);
    bytes = await readFile(exported).catch(() => undefined);
  }
  assert.ok(bytes?.length, "missing exported PDF");
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const output = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: true }).promise;
  try {
    assert.equal(output.numPages, 4);
    for (const [i, phrase] of ["首个令牌", "first generated", "第二个令牌", "second generated"].entries()) {
      const content = await (await output.getPage(i + 1)).getTextContent();
      assert.ok(content.items.map(t => t.str).join("").includes(phrase), "missing selectable " + phrase);
    }
  } finally { await output.destroy(); }
  await page.click(".mw-lit-overlay .ty-modal-close");
  assert.equal(calls.length, callsBeforeComparison);
  console.log("Passed offline PDF matching, sync, paired search, reversal and searchable alternating-page export");
  const before = await md();
  assert.equal(await page.evaluate(() => {
    const range = window.__MARKWEAVE_EDITOR__.editTarget(() => true).selection;
    return range.end - range.start;
  }), 0, "the initial front matter node is not a text selection");
  const instruction = "把讲模型输出的第二段里的‘令牌’改成‘词元’，保留身份认证段的译法";
  await page.waitForSelector(".mw-proofread textarea");
  await page.type(".mw-proofread textarea", instruction);
  await click("预览修改");
  await page.waitForSelector(".mw-proofread del");
  assert.equal(await md(), before);
  await page.screenshot({ path: resolve(artifacts, "translation-review.png") });
  await click("应用此处修改");
  assert.equal(await md(), before.replace("第二个令牌", "第二个词元"));
  assert.equal(await page.evaluate(() => window.__MARKWEAVE_EDITOR__.getSelectionText()), "词元");
  await page.keyboard.down("Control");
  await page.keyboard.press("z");
  await page.keyboard.up("Control");
  assert.equal(await md(), before);
  assert.ok(calls.at(-1).paragraphs.some(p => p.original?.includes("second generated unit")));
  const propose = async () => {
    await page.type(".mw-proofread textarea", instruction);
    await click("预览修改");
    await page.waitForSelector(".mw-proofread del");
  };
  await propose();
  await page.evaluate(() => {
    const editor = window.__MARKWEAVE_EDITOR__;
    editor.setMarkdown(editor.getMarkdown() + "\n\n并发修改。");
  });
  await click("应用此处修改");
  await page.waitForFunction(() => document.querySelector(".mw-proofread")?.innerText.includes("版本已变更"));
  assert.match(await md(), /并发修改/);
  assert.doesNotMatch(await md(), /第二个词元/);
  await page.evaluate(text => window.__MARKWEAVE_EDITOR__.setMarkdown(text, { resetHistory: true }), before);
  await page.click("#btn-view-toggle");
  await page.waitForSelector("#source-editor.visible");
  const shortcut = async key => {
    await page.keyboard.down("Control");
    await page.keyboard.press(key);
    await page.keyboard.up("Control");
  };
  await page.$eval("#source-editor", el => {
    el.value += "\n\n保存测试。";
    el.dispatchEvent(new Event("input", { bubbles: true }));
    const from = el.value.indexOf("第二个令牌") + 3;
    el.setSelectionRange(from, from + 2);
  });
  await page.$eval(".mw-proofread textarea", el => { el.focus(); el.select(); });
  await page.keyboard.press("Backspace");
  await propose();
  assert.equal(calls.at(-1).paragraphs.length, 1);
  // Typing and undoing restores the bytes, but the pending suggestion must still expire.
  await page.focus("#source-editor");
  const reviewedSource = await page.$eval("#source-editor", el => el.value);
  await page.keyboard.type("x");
  await shortcut("z");
  assert.equal(await page.$eval("#source-editor", el => el.value), reviewedSource);
  await click("应用此处修改");
  await page.waitForFunction(() => document.querySelector(".mw-proofread")?.innerText.includes("版本已变更"));
  await page.$eval("#source-editor", el => {
    const from = el.value.indexOf("第二个令牌") + 3;
    el.setSelectionRange(from, from + 2);
  });
  await page.$eval(".mw-proofread textarea", el => { el.focus(); el.select(); });
  await page.keyboard.press("Backspace");
  await propose();
  // Saving the very same source changes file metadata, but not the reviewed text.
  await page.focus("#source-editor");
  await shortcut("s");
  for (let i = 0; i < 100 && !(await readFile(translated, "utf8")).includes("保存测试"); i++) await delay(80);
  assert.match(await readFile(translated, "utf8"), /保存测试/);
  await click("应用此处修改");
  assert.equal(await page.$eval(".mw-proofread [role=status]", el => el.textContent), "已修改并选中目标文字。按 Ctrl+Z 可撤销。");
  assert.match(await page.$eval("#source-editor", el => el.value), /第二个词元/);
  await shortcut("z");
  assert.match(await page.$eval("#source-editor", el => el.value), /第二个令牌/);
  await shortcut("y");
  assert.match(await page.$eval("#source-editor", el => el.value), /第二个词元/);
  await shortcut("s");
  for (let i = 0; i < 100 && !(await readFile(translated, "utf8")).includes("第二个词元"); i++) await delay(80);
  assert.match(await readFile(translated, "utf8"), /第二个词元/);
  await page.click("#btn-view-toggle");
  await page.click("#tab-strip .ty-tab.active .ty-tab-close");
  await page.waitForFunction(() => !window.__MARKWEAVE_EDITOR__.getMarkdown().includes("第二个词元"));
  await page.evaluate(() => console.log("test-reopen"));
  await page.waitForFunction(() => window.__MARKWEAVE_EDITOR__.getMarkdown().includes("第二个词元"));
  await checkAssets();
  assert.doesNotMatch(JSON.stringify(calls), /private|Different draft|\.png|\.json|\.pdf|source_file|graph TD/);
  assert.ok(calls.filter(c => c.text).every(c => c.articleType === "技术文档" && c.context === "专业翻译"));
  // The parser can choose another folder and deduplicate the filename. Only use its returned path.
  const priorCalls = calls.length;
  const importPdf = async () => {
    await page.evaluate(() => console.log("test-pdf"));
    await page.waitForSelector(".mw-pdf-file");
  };
  await importPdf();
  await page.click(".ty-modal-overlay:has(.mw-pdf-file) .ty-modal-close");
  await page.waitForSelector(".mw-pdf-file", { hidden: true });
  await page.waitForFunction(() => document.querySelector("#translation-status").hidden);
  await assert.rejects(readFile(parsed), { code: "ENOENT" });
  await importPdf();
  await page.click(".ty-modal-overlay:has(.mw-pdf-file) .ty-btn-primary");
  const consent = ".mw-translation-tab .mw-lit > .mw-lit-check input";
  await page.waitForSelector(consent);
  assert.equal(await page.$eval(consent, box => box.checked), false);
  assert.equal(calls.length, priorCalls);
  await page.click(consent);
  await click("开始全文翻译");
  await page.waitForSelector(".mw-lit-failed summary");
  assert.equal(calls.length, priorCalls + 5); // 2 journal names retried once, 1 sentence, 0 identifiers.
  assert.ok(calls.slice(priorCalls).every(c => [...journals, "More evidence."].includes(c.text)));
  await assert.rejects(readFile(resolve(folder, "parsed", "article-1-译文.md")), { code: "ENOENT" });
  await page.click(".mw-lit-failed summary");
  const original = ".mw-lit-failed textarea[readonly]";
  assert.equal(await page.$eval(original, el => el.value), journals[0]);
  assert.match(await page.$eval(".mw-lit-failed", el => el.innerText), /未检测到中文译文/);
  await page.click(".mw-lit-rejected summary");
  assert.equal(await page.$eval('.mw-lit-rejected textarea[readonly]', el => el.value), journals[0]);
  await page.click(".mw-lit-rejected summary");
  const draftExport = await page.evaluate(async () => {
    const link = HTMLAnchorElement.prototype.click;
    let file;
    try {
      HTMLAnchorElement.prototype.click = function () {
        file = { name: this.download, text: fetch(this.href).then(r => r.text()) };
      };
      Array.from(document.querySelectorAll(".mw-translation-tab button")).find(el => el.textContent === "导出校订稿").click();
      return { name: file.name, text: await file.text };
    } finally { HTMLAnchorElement.prototype.click = link; }
  });
  assert.match(draftExport.name, /-校订稿\.md$/);
  assert.ok(draftExport.text.startsWith(parsedText.replace("More evidence.", "更多证据。")));
  assert.match(draftExport.text, /## 校订清单[\s\S]*共 2 段保留英文原文/);
  assert.equal(calls.length, priorCalls + 5);
  await assert.rejects(readFile(resolve(folder, "parsed", "article-1-译文.md")), { code: "ENOENT" });
  await click("保留原文");
  await page.waitForFunction((sel, name) => document.querySelector(sel)?.value === name, {}, original, journals[1]);
  await page.type(".mw-lit-failed textarea:not([readonly])", journals[1]);
  await click("确认本段译文");
  await page.waitForSelector(".mw-lit-failed", { hidden: true });
  await click("保存并打开译文");
  await page.waitForFunction(() => document.title.includes("article-1-译文.md"));
  assert.equal(await readFile(parsed, "utf8"), parsedText);
  assert.equal(await readFile(resolve(folder, "parsed", "article-1-译文.md"), "utf8"),
    parsedText.replace("More evidence.", "更多证据。"));
  assert.equal(calls.length, priorCalls + 5);
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /private|\.pdf|source_file/);
  assert.deepEqual(errors, []);
  console.log("Passed Electron MD and PDF import, separate consents, translation tab, pause/resume across tabs, sibling save, assets, proofread preview, stale revisions, source selection, undo, redo, save and reopen.");
} catch (error) {
  console.error(folder, stderr, errors, calls.at(-1), await page?.evaluate(() => ({
    tab: document.querySelector(".mw-translation-tab")?.innerText,
    status: document.querySelector("#translation-status")?.textContent,
    title: document.title, assets: ["img.md-image", ".md-uml-preview svg", ".md-diagram-preview svg", "table", ".katex"]
      .map(s => !!document.querySelector("#write " + s)),
  })).catch(() => {}));
  await page?.screenshot({ path: resolve(artifacts, "translation-error.png") }).catch(() => {});
  throw error;
} finally {
  browser?.disconnect();
  if (child.exitCode === null) child.kill();
  await exit;
  server.close();
}
