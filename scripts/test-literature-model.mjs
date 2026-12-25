// Run against a staged or installed directory build. The profile, credential
// and local chat server are unique to this run. No provider account is used.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import puppeteer from "puppeteer-core";

const exe = resolve(process.argv[2]);
const artifacts = resolve("test-artifacts");
await mkdir(artifacts, { recursive: true });
const profile = await mkdtemp(resolve(artifacts, "literature-model-"));
const key = randomUUID();
const calls = [];
const server = createServer(async (req, res) => {
  if (req.method !== "POST" || req.url !== "/fixture/v1/chat/completions" || req.headers.authorization !== "Bearer " + key) {
    res.writeHead(401).end();
    return;
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  const data = JSON.parse(body);
  calls.push(data);
  const content = "⟦0⟧可以预测下一个⟦1⟧。";
  res.writeHead(200, { "content-type": "text/event-stream" });
  for (const piece of [content.slice(0, 2), content.slice(2)]) {
    res.write("data: " + JSON.stringify({ choices: [{ delta: { content: piece } }] }) + "\n\n");
  }
  res.end("data: [DONE]\n\n");
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const endpoint = "http://127.0.0.1:" + server.address().port + "/fixture/v1";
const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise(done => probe.close(done));
let browser, page, child, exit;
async function launch() {
  child = spawn(exe, ["--headless", "--disable-gpu", "--disable-background-timer-throttling",
  "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port, "--user-data-dir=" + profile],
  { cwd: profile, windowsHide: true, stdio: "ignore",
    env: { ...process.env, TEMP: profile, TMP: profile, PORTABLE_EXECUTABLE_DIR: profile, MARKWEAVE_DEV_URL: "" } });
  exit = once(child, "exit");
  for (let i = 0; i < 120 && !browser; i++) {
    if (child.exitCode !== null) throw Error("Application exited " + child.exitCode);
    try { browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:" + port, defaultViewport: null }); }
    catch { await delay(200); }
  }
  assert.ok(browser);
  const tab = await browser.waitForTarget(t => t.url().startsWith("app://markweave"));
  page = await tab.page();
  page.setDefaultTimeout(15000);
  page.on("pageerror", err => errors.push(err.message));
}
const errors = [];
try {
  await launch();
  const click = async label => {
    const button = await page.waitForFunction(value => Array.from(document.querySelectorAll(".mw-lit button"))
      .find(b => b.textContent.trim() === value && !b.disabled), {}, label);
    await button.asElement().click();
  };
  const input = async (selector, value) => {
    await page.$eval(selector, el => { el.focus(); el.select(); });
    await page.keyboard.press("Backspace");
    await page.keyboard.type(value);
    await page.keyboard.press("Tab");
  };
  const sample = "The LLM can predict the next token.";
  async function selectText() {
    await page.waitForFunction(() => !!window.__MARKWEAVE_EDITOR__);
    await page.click("#btn-new-file");
    await page.evaluate(text => window.__MARKWEAVE_EDITOR__.setMarkdown(text + "\n\nOther private text."), sample);
    await page.click(".ProseMirror p");
    await page.keyboard.press("Home");
    await page.keyboard.down("Shift");
    await page.keyboard.press("End");
    await page.keyboard.up("Shift");
    const bubble = '[data-bubble-action="ai-translate"]';
    await page.waitForSelector(bubble, { visible: true });
    await page.click(bubble);
    await page.waitForSelector(".mw-lit-comparison textarea");
    assert.equal(await page.$eval(".mw-lit-comparison textarea", el => el.value), sample);
  }
  await selectText();
  await click("模型设置");
  const form = "#setting-llm .mw-ai-settings ";
  await page.waitForSelector(form + '[name="mode"]');
  await page.select(form + '[name="mode"]', "custom");
  await page.click(form + '[data-model-provider="deepseek"]');
  assert.equal(await page.$eval(form + "[name=endpoint]", el => el.value), "https://api.deepseek.com");
  assert.equal(await page.$eval(form + "[name=model]", el => el.value), "deepseek-flash");
  await input(form + "[name=endpoint]", endpoint);
  await input(form + "[name=key]", key);
  await page.click(form + "[name=remember]");
  await page.click("#btn-save-settings");
  await page.waitForSelector("#setting-llm", { hidden: true });
  const modelSelected = () => page.waitForFunction(() => document.querySelector('[aria-label="翻译服务"]')
    ?.selectedOptions[0].textContent.includes("deepseek-flash"));
  await modelSelected();
  const encrypted = await readFile(resolve(profile, "MarkWeaveData", "ai-model-credential.bin"));
  assert.ok(encrypted.length && !encrypted.includes(key));
  await page.click(".mw-lit-overlay .ty-modal-close");
  // Clear the synthetic scratch buffer before closing this isolated instance.
  await page.evaluate(() => window.__MARKWEAVE_EDITOR__.setMarkdown(""));
  await delay(500);
  await page.evaluate(() => window.close()).catch(() => {});
  browser.disconnect();
  browser = undefined;
  await Promise.race([exit, delay(4000)]);
  assert.notEqual(child.exitCode, null, "isolated app should close cleanly");
  await launch();
  await selectText();
  await modelSelected();
  assert.equal(calls.length, 0);
  const genre = '[aria-label="文章类型"]';
  await page.select(genre, "研究论文");
  await input('[aria-label="专业方向"]', "自然语言处理");
  await page.click(".mw-lit > .mw-lit-check input");
  const translate = async () => {
    await click("开始翻译");
    await page.waitForFunction(() => document.querySelector(".mw-lit progress")?.value === 1);
    return page.$eval(".mw-lit-comparison textarea:not([readonly])", el => el.value);
  };
  assert.equal(await translate(), "大语言模型（LLM）可以预测下一个 token。");
  await page.$eval(".mw-lit-overlay .ty-dialog-body", el => { el.scrollTop = 0; });
  await page.screenshot({ path: resolve(artifacts, "literature-model.png") });
  await page.select(genre, "科普文章");
  assert.equal(await translate(), "大语言模型可以预测下一个词元。");
  assert.equal(calls.length, 2);
  for (const [i, payload] of calls.entries()) {
    assert.equal(payload.model, "deepseek-flash");
    assert.equal(payload.stream, true);
    assert.doesNotMatch(JSON.stringify(payload), /Other private text/);
    const task = JSON.parse(payload.messages[1].content);
    assert.equal(task.articleType, ["研究论文", "科普文章"][i]);
    assert.equal(task.context, "自然语言处理");
  }
  const translation = ".mw-lit-comparison textarea:not([readonly])";
  await input(translation, "人工校订");
  await page.select(genre, "技术文档");
  assert.equal(await page.$eval(translation, el => el.value), "人工校订");
  await click("新建译文笔记");
  await page.waitForFunction(() => window.__MARKWEAVE_EDITOR__.getMarkdown().includes("人工校订"));
  assert.equal(await page.evaluate(value => JSON.stringify(localStorage).includes(value), key), false);
  assert.deepEqual(errors, []);
  console.log("Electron: saved language-model settings, reloaded encrypted key, two streamed translations, manual edit and new note passed");
} catch (error) {
  console.error("Model requests:", calls.length, await page?.evaluate(() =>
    document.querySelector("[data-model-status]")?.textContent || document.querySelector(".mw-lit [role=status]")?.textContent));
  throw error;
} finally {
  browser?.disconnect();
  if (child.exitCode === null) child.kill();
  await exit;
  server.close();
}
