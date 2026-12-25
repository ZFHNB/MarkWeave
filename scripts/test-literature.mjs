// Run with Node 22.18+ after building the two client targets described in server/README.md.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import puppeteer from "puppeteer-core";
import { preview } from "vite";
import { createBackend } from "../server/app.ts";
import { fixtureZip } from "../tests/fixtures/mineru-zip.ts";

const artifacts = resolve("test-artifacts");
process.env.TEMP = process.env.TMP = artifacts;
const article = "Use an access token to request up to 512 output tokens.";
const token = randomUUID();
const prompts = [];
let uploads = 0;
let language;
const servers = [];
const errors = [];
let browser, backend, page;
async function serve(outDir) {
  const server = await preview({
    configFile: false, build: { outDir: resolve(artifacts, outDir) },
    preview: { host: "127.0.0.1", port: 0, open: false },
  });
  servers.push(server);
  return new URL(server.resolvedUrls.local[0]).origin;
}

async function openPage(origin) {
  const view = await browser.newPage();
  view.setDefaultTimeout(12000);
  view.on("pageerror", error => errors.push(error.message));
  await view.setRequestInterception(true);
  view.on("request", request => {
    if (/^(data:|blob:|http:\/\/127\.0\.0\.1:)/.test(request.url())) void request.continue();
    else void request.abort();
  });
  await view.goto(origin + "/");
  return view;
}
async function click(text) {
  const el = await page.waitForFunction(label =>
    [...document.querySelectorAll(".mw-lit button")].find(node => node.textContent.trim() === label && !node.disabled),
    {}, text);
  await el.asElement().click();
}
async function upload(selector, name, text) {
  await page.$eval(selector, (node, name, text) => {
    const list = new DataTransfer();
    list.items.add(new File([text], name, { type: name.endsWith(".pdf") ? "application/pdf" : "text/markdown" }));
    node.files = list.files;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  }, name, text);
}
async function replace(selector, value) {
  await page.$eval(selector, el => { el.focus(); el.select(); });
  await page.keyboard.press("Backspace");
  await page.keyboard.type(value);
  await page.keyboard.press("Tab");
}
async function checkLayout() {
  await page.waitForSelector(".mw-lit-comparison textarea");
  const fits = await page.evaluate(() => {
    const body = document.querySelector(".mw-lit-overlay .ty-dialog-body");
    const rect = document.querySelector(".mw-lit-overlay .ty-modal-card").getBoundingClientRect();
    return rect.top >= -1 && rect.bottom <= innerHeight + 1 && body.scrollWidth <= body.clientWidth + 2;
  });
  assert.equal(fits, true, "dialog should fit the viewport");
}

try {
  const web = await serve(process.env.MARKWEAVE_TEST_WEB || "literature-web");
  const desktop = await serve(process.env.MARKWEAVE_TEST_DESKTOP || "literature-desktop");
  backend = createBackend({
    token, origins: [web, desktop], model: "fixture", endpoint: "https://model.invalid/v1", mineruKey: "mock-only",
    fetch: async (url, init) => {
      if (url.includes("mineru.net")) {
        if (init.method === "POST") {
          language = JSON.parse(init.body).language;
          return Response.json({ code: 0, data: { batch_id: "testing", file_urls: ["https://mock.invalid/upload"] } });
        }
        return Response.json({ code: 0, data: { extract_result: [{ state: "done", full_zip_url: "https://mock.invalid/archive" }] } });
      }
      const task = JSON.parse(JSON.parse(init.body).messages[1].content);
      prompts.push(task);
      if (task.tasks) {
        const translations = task.tasks.map(({ id }) => ({ id, text: id === 1 ? "invalid" : "第一段译文。" }));
        return Response.json({ choices: [{ message: { content: JSON.stringify({ translations }) } }] });
      }
      if (task.paragraphs) {
        const edits = [{ paragraphId: task.paragraphs[0].paragraphId, before: "译文", after: "译稿", scope: "phrase" }];
        return Response.json({ choices: [{ message: { content: JSON.stringify({ edits }) } }] });
      }
      const content = task.text.startsWith("Use ") ? "使用⟦0⟧，最多生成 ⟦1⟧ 个⟦2⟧。" :
        task.text === "The yield increased." ? "收益率上升。" : "这是下一段。";
      return Response.json({ choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 20 } });
    },
    transfer: async (url, _, kind) => {
      if (kind === "upload") uploads++;
      const bytes = kind === "archive" ? fixtureZip([
        { name: "result/full.md", data: article + "\n\n![figure](images/chart.png)", compress: true },
        { name: "result/images/chart.png", data: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aX0AAAAASUVORK5CYII=", "base64") },
      ]) : Buffer.from("<title>Example</title><article><p>A new article about high quality models and software engineering.</p><script>bad()</script></article>");
      return { bytes, finalUrl: url };
    },
  });
  const address = await backend.listen({ host: "127.0.0.1", port: 0 });
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true, defaultViewport: { width: 1240, height: 840 },
  });
  page = await openPage(web);
  await page.waitForFunction(() => window.__WM__);
  const initial = "---\nsource_file: D:/private/paper.pdf\n---\n\n" + article + "\n\nHere is another paragraph.\n";
  await upload("#note-file", "paper.md", initial);
  await page.waitForFunction(() => window.__WM__.getActive()?.title === "paper");
  const originalId = await page.evaluate(() => window.__WM__.getActive().id);
  await page.click("#literature-tools");
  await checkLayout();
  assert.doesNotMatch(await page.$eval(".mw-lit", el => el.innerText), /模型中的 token/);
  await page.select('[aria-label="文章类型"]', "技术文档");
  await replace('[aria-label="专业方向"]', "模型接口");
  await click("服务连接");
  await replace('.mw-lit input[type="url"]', address);
  await page.type('.mw-lit input[type="password"]', token);
  await click("验证并连接");
  await page.waitForFunction(() => document.querySelector(".mw-lit")?.innerText.includes("连接成功"));
  await click("专业翻译");
  await checkLayout();
  assert.equal(await page.$eval('[aria-label="文章类型"]', el => el.value), "技术文档");
  assert.equal(prompts.length, 0);
  assert.equal(await page.$eval(".mw-lit .ty-btn-primary", node => node.disabled), true);
  await replace(".mw-lit-term-list label:last-child input", "输出词元");
  await page.click(".mw-lit > .mw-lit-check input");
  await click("仅译本段");
  await page.waitForFunction(() => document.querySelector(".mw-lit-comparison textarea:not([readonly])").value.includes("输出词元"));
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].articleType, "技术文档");
  assert.equal(prompts[0].context, "模型接口");
  await page.click(".mw-lit-overlay .ty-modal-close");
  await page.click("#literature-tools");
  await checkLayout();
  await page.click(".mw-lit > .mw-lit-check input");
  await click("继续翻译");
  await page.waitForFunction(() => document.querySelector(".mw-lit progress").value === 2);
  assert.equal(prompts.length, 2);
  assert.equal(prompts[1].articleType, "技术文档");
  assert.doesNotMatch(JSON.stringify(prompts), /source_file|private/);
  assert.equal(await page.evaluate(value => JSON.stringify(localStorage).includes(value), token), false);
  await click("上一段");
  await page.screenshot({ path: resolve(artifacts, "literature-web.png") });
  await page.setViewport({ width: 415, height: 740 });
  await checkLayout();
  await page.select('[aria-label="文章类型"]', "custom");
  await replace('[aria-label="自定义文章类型"]', "产品白皮书");
  await checkLayout();
  assert.equal(await page.$eval(".mw-lit progress", el => el.value), 0);
  await page.select('[aria-label="文章类型"]', "技术文档");
  assert.equal(await page.$eval(".mw-lit progress", el => el.value), 2);
  await page.setViewport({ width: 1240, height: 840 });
  await click("新建译文笔记");
  await page.waitForFunction(id => window.__WM__.getActive()?.id !== id, {}, originalId);
  const notes = await page.evaluate(id => ({ translated: window.__WM__.getActive().content,
    original: window.__WM__.getNotes().find(n => n.id === id).content }), originalId);
  assert.equal(notes.original, initial);
  assert.match(notes.translated, /访问令牌，最多生成 512 个输出词元。/);
  assert.match(notes.translated, /这是下一段/);
  console.log("Web translation, term correction, pause/resume, responsive layout and original preserved");
  await page.click("#literature-tools");
  await click("网页剪藏");
  await page.type('.mw-lit input[type="url"]', "https://example.org/article");
  await click("剪藏为新笔记");
  await page.waitForFunction(() => window.__WM__.getActive().content.includes("https://example.org/article"));
  assert.doesNotMatch(await page.evaluate(() => window.__WM__.getActive().content), /bad\(\)/);
  await page.click("#literature-tools");
  await click("PDF 解析");
  await upload('.mw-lit input[accept*="pdf"]', "文献.pdf", "%PDF-mock");
  await page.waitForSelector(".mw-lit > .mw-lit-check input:enabled");
  assert.equal(await page.$eval(".mw-lit .ty-btn-primary", node => node.disabled), true);
  await page.click(".mw-lit-overlay .ty-modal-close");
  assert.equal(uploads, 0);
  await page.click("#literature-tools");
  await click("PDF 解析");
  await upload('.mw-lit input[accept*="pdf"]', "文献.pdf", "%PDF-mock");
  await page.click(".mw-lit > .mw-lit-check input");
  await click("上传并解析");
  await page.waitForFunction(() => window.__WM__.getActive()?.content.includes("data:image/png;base64,"));
  assert.equal(uploads, 1);
  assert.equal(language, "en");
  assert.equal(prompts.length, 2);
  console.log("Web clipping, cancelled PDF, explicit consent, parsed images, no automatic translation");
  await upload("#note-file", "batch.md", "First paragraph.\n\nAnother line.");
  await page.waitForFunction(() => window.__WM__.getActive()?.title === "batch");
  await page.click("#ai-assistant");
  await page.waitForSelector('[role=tablist][aria-label="AI 面板"]');
  await page.evaluate(() => Array.from(document.querySelectorAll("[role=tab]")).find(el => el.textContent === "文献翻译").click());
  await page.waitForSelector(".mw-translation-tab .mw-lit > .mw-lit-check input");
  await page.click(".mw-translation-tab .mw-lit > .mw-lit-check input");
  await click("开始翻译");
  await click("新建译文笔记");
  await page.waitForFunction(() => window.__WM__.getActive()?.content === "第一段译文。\n\n这是下一段。");
  assert.equal(prompts[2].tasks.length, 2);
  assert.equal(prompts[3].text, "Another line.");
  await page.waitForSelector(".mw-proofread textarea");
  await page.type(".mw-proofread textarea", "把‘译文’改成‘译稿’");
  await page.click(".mw-proofread button");
  await page.waitForSelector(".mw-proofread section button");
  assert.equal(prompts.at(-1).paragraphs[0].original, "First paragraph.");
  await page.click(".mw-proofread section button");
  await page.waitForFunction(() => window.__WM__.getActive()?.content.includes("第一段译稿。"));
  await page.click("#ai-assistant");
  console.log("Web translation tab, real backend batch, single fallback, local alignment and proofread passed");
  await upload("#note-file", "yields.md", "The yield increased.");
  await page.waitForFunction(() => window.__WM__.getActive()?.title === "yields");
  await page.click("#literature-tools");
  await checkLayout();
  await page.select('[aria-label="翻译服务"]', "custom");
  await click("模型设置");
  await page.waitForSelector(".mw-ai-settings");
  await page.select(".mw-ai-settings [name=mode]", "custom");
  await replace(".mw-ai-settings [name=endpoint]", address + "/api");
  await replace(".mw-ai-settings [name=model]", "fixture");
  await page.type(".mw-ai-settings [name=key]", token);
  await page.click(".ty-modal-overlay:has(.mw-ai-settings) .ty-modal-footer .ty-btn-primary");
  await page.waitForSelector(".mw-lit > .mw-lit-check input");
  await page.select('[aria-label="文章类型"]', "custom");
  await replace('[aria-label="自定义文章类型"]', "债券市场周报");
  await replace('[aria-label="专业方向"]', "固定收益");
  await page.click(".mw-lit > .mw-lit-check input");
  await click("开始翻译");
  await page.waitForFunction(() => document.querySelector(".mw-lit progress")?.value === 1);
  assert.equal(await page.$eval(".mw-lit-comparison textarea:not([readonly])", el => el.value), "收益率上升。");
  assert.equal(prompts.at(-1).articleType, "债券市场周报");
  assert.equal(prompts.at(-1).context, "固定收益");
  assert.equal(prompts.at(-1).text, "The yield increased.");
  assert.equal(await page.evaluate(value => JSON.stringify(localStorage).includes(value), token), false);
  await page.click(".mw-lit-overlay .ty-modal-close");
  await page.click("#literature-tools");
  await checkLayout();
  assert.equal(await page.$eval('[aria-label="翻译服务"]', el => el.value), "custom");
  assert.equal(await page.$eval('[aria-label="自定义文章类型"]', el => el.value), "债券市场周报");
  console.log("Web saved model, custom article type, plain unlisted word, configured model preferred over connected backend");
  await click("批量翻译");
  await page.waitForSelector(".mw-lit-queue");
  await page.select('[aria-label="翻译服务"]', "server");
  await page.$eval('[aria-label="批量选择文献"]', node => {
    const files = new DataTransfer();
    files.items.add(new File(["New paragraph."], "first-private.md"));
    files.items.add(new File(["Another paper."], "second-private.md"));
    node.files = files.files;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForSelector(".mw-lit-queue > .mw-lit-check input");
  const beforeQueue = prompts.length;
  await page.type('[aria-label="输入单价"]', "1");
  await page.type('[aria-label="输出单价"]', "10");
  await page.type('[aria-label="本批预算"]', "0.001");
  await page.click(".mw-lit-queue > .mw-lit-check input");
  await click("开始或继续批量翻译");
  await page.waitForFunction(() => document.querySelector(".mw-lit-queue").innerText.includes("剩余预算不足"));
  assert.equal(prompts.length, beforeQueue);
  await page.$eval('[aria-label="本批预算"]', el => el.select());
  await page.keyboard.type("1");
  await page.click(".mw-lit-queue > .mw-lit-check input");
  await click("开始或继续批量翻译");
  await page.waitForFunction(() => [...document.querySelectorAll(".mw-lit-files button")].filter(b => b.innerText === "下载译文").length === 2);
  assert.equal(prompts.length,beforeQueue+2);
  assert.match(await page.$eval(".mw-lit-spend",n=>n.innerText),/0\.000600/);
  assert.doesNotMatch(JSON.stringify(prompts.slice(beforeQueue)),/private/);
  await click("开始或继续批量翻译");
  assert.equal(prompts.length,beforeQueue+2);
  await page.click(".mw-lit-overlay .ty-modal-close");
  await upload("#note-file", "terms.md", "A network uses Cascade Routing (CR).");
  await page.waitForFunction(() => window.__WM__.getActive()?.title === "terms");
  await page.click("#literature-tools");
  await page.waitForSelector(".mw-lit-discovery summary");
  await page.click(".mw-lit-discovery summary");
  await replace('[aria-label="Cascade Routing 的候选译法"]', "级联路由");
  await page.$eval('[aria-label="Cascade Routing 的候选译法"]', el => el.nextElementSibling.click());
  await page.waitForFunction(() => document.querySelector(".mw-lit-term-list input")?.value === "级联路由");
  assert.equal(prompts.length,beforeQueue+2);
  console.log("Web multi-file budget, usage, resume and local term discovery passed");
  page = await openPage(desktop);
  await page.waitForFunction(() => window.__MARKWEAVE_EDITOR__);
  await page.click("#btn-new-file");
  await page.evaluate(md => window.__MARKWEAVE_EDITOR__.setMarkdown(md), article + "\n\nAnother paragraph.");
  await page.click(".ProseMirror p");
  // Home/End select a visual line and can miss part of a wrapped paragraph.
  await page.keyboard.down("Control");
  await page.keyboard.press("Home");
  await page.keyboard.up("Control");
  await page.keyboard.down("Shift");
  for (const _char of article) await page.keyboard.press("ArrowRight");
  await page.keyboard.up("Shift");
  assert.equal(await page.evaluate(() => window.getSelection().toString()), article);
  await page.waitForSelector('[data-bubble-action="ai-translate"]', { visible: true });
  await page.click('[data-bubble-action="ai-translate"]');
  await checkLayout();
  assert.equal(await page.$eval('select[aria-label="翻译范围"]', node => node.value), "selection");
  assert.equal(await page.$eval(".mw-lit-comparison textarea", node => node.value), article);
  await click("模型设置");
  await page.waitForSelector('#setting-llm .mw-ai-settings');
  await page.keyboard.press("Escape");
  await page.waitForSelector("#setting-llm", { hidden: true });
  assert.equal(await page.$eval(".mw-lit-comparison textarea", node => node.value), article);
  await page.click(".mw-lit-overlay .ty-modal-close");
  await page.evaluate(() => {
    const settings = window.__MARKWEAVE_SETTINGS__;
    settings.saveSettings({ ...settings.loadSettings(), theme: "night", editorTheme: "night" });
  });
  const theme = () => page.evaluate(() => ({
    dark: document.body.classList.contains("theme-night"),
    editor: document.body.dataset.markweaveTheme,
    stored: window.__MARKWEAVE_SETTINGS__.loadSettings().theme,
  }));
  const night = await theme();
  assert.equal(night.dark, true);
  await page.keyboard.down("Control");
  await page.keyboard.down("Shift");
  await page.keyboard.press("P");
  await page.keyboard.up("Shift");
  await page.keyboard.up("Control");
  await page.waitForSelector(".ty-cmd-palette-input");
  // Keep the pointer parked over the results while filtering replaces the rows.
  await page.hover(".ty-cmd-palette-item");
  await page.keyboard.type("wen");
  await page.waitForSelector(".ty-cmd-palette-item.is-active");
  assert.match(await page.$eval(".ty-cmd-palette-item.is-active", row => row.textContent), /Newsprint/);
  assert.deepEqual(await theme(), night);
  await page.keyboard.press("ArrowDown");
  assert.equal((await theme()).editor, "newsprint");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Backspace");
  assert.deepEqual(await theme(), night);
  const cdp = await page.createCDPSession();
  for (const text of ["we", "wen", "wen'xian"]) {
    await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
    assert.deepEqual(await theme(), night);
  }
  await cdp.send("Input.insertText", { text: "文献" });
  await cdp.detach();
  assert.deepEqual(await theme(), night);
  await page.keyboard.press("Enter");
  await checkLayout();
  assert.deepEqual(await theme(), night);
  assert.deepEqual(errors, []);
  console.log("Desktop selection, explicit preview, pinyin composition and translation without theme changes passed");
} catch (error) {
  if (page) {
    console.log(errors, await page.evaluate(() => document.querySelector(".mw-lit")?.innerText || document.title).catch(() => ""));
    await page.screenshot({ path: resolve(artifacts, "literature-failure.png") }).catch(() => {});
  }
  throw error;
} finally {
  await browser?.close();
  await backend?.close();
  for (const server of servers) await server.close();
}
