// Run after npm run build. Use an isolated browser profile and only the bundled sample notes.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import puppeteer from "puppeteer-core";
import { preview } from "vite";

const artifacts = path.resolve("test-artifacts");
mkdirSync(artifacts, { recursive: true });
process.env.TMP = process.env.TEMP = artifacts;
const server = await preview({ preview: { host: "127.0.0.1", open: false } });
let browser;
try {
  browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe",
    headless: true,
    defaultViewport: { width: 1280, height: 800 },
  });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForSelector("#tab-strip .ty-tab.active");
  const click = selector => page.click(selector);
  const settle = () => page.evaluate(() => Promise.allSettled(document.getAnimations()
    .filter(a => a.effect.getTiming().iterations !== Infinity).map(a => a.finished)));

  await click("#btn-new-file");
  await page.evaluate(() => window.__MARKWEAVE_EDITOR__.setMarkdown("# 工作区测试\n\n- 第二篇笔记"));
  const stable = await page.evaluate(() => {
    const items = Array.from(document.querySelectorAll("#tab-strip .ty-tab"));
    const [first, second] = items;
    first.click();
    second.click();
    return items.length === 2 && items.every(el => el.isConnected)
      && second.getAttribute("aria-current") === "page"
      && window.__MARKWEAVE_EDITOR__.getMarkdown().includes("第二篇笔记");
  });
  assert.ok(stable, "Tab switching should retain both nodes and the draft");
  await page.click("#tab-strip .ty-tab:first-child", { button: "right" });
  await click(".ty-menu-popup .ty-menu-item:first-child");
  await page.waitForSelector("#tab-strip-secondary .ty-tab.active");
  assert.equal(await page.$$eval(".ty-tab.active", tabs => tabs.length), 2);
  await click("#write .ProseMirror");
  assert.equal(await page.$eval("#editor-body-row", el => el.classList.contains("pane-focused-secondary")), false);
  await click("#write-secondary .ProseMirror");
  assert.equal(await page.$eval("#editor-body-row", el => el.classList.contains("pane-focused-secondary")), true);

  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "no-preference" }]);
  const sizes = await page.evaluate(async () => {
    const toggle = document.querySelector("#btn-toggle-sidebar");
    const main = document.querySelector(".ty-main-container");
    const widths = new Set();
    const sample = () => widths.add(main.offsetWidth);
    toggle.click();
    const animated = main.getAnimations().length > 0;
    const animation = main.getAnimations()[0];
    while (animation?.playState === "running") {
      sample();
      await new Promise(requestAnimationFrame);
    }
    sample();
    return { animated, widths: [...widths], collapsed: document.querySelector("#sidebar").inert };
  });
  assert.deepEqual(sizes, { animated: true, widths: [1280], collapsed: true });
  await page.evaluate(async () => {
    const button = document.querySelector("#btn-toggle-sidebar");
    button.click();
    await new Promise(requestAnimationFrame);
    button.click();
    await new Promise(requestAnimationFrame);
    button.click();
  });
  await settle();
  const edges = await page.evaluate(() => [
    document.querySelector("#sidebar").getBoundingClientRect().right,
    document.querySelector(".ty-main-container").getBoundingClientRect().left,
  ]);
  assert.deepEqual(edges, [260, 260]);

  await click("#btn-open-settings-quick");
  await click('[data-tab="editor"]');
  await page.keyboard.press("ArrowRight");
  assert.equal(await page.$eval(".ty-settings-tab-btn.active", el => el.dataset.tab), "appearance");
  await page.keyboard.press("Escape");
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.setViewport({ width: 840, height: 560 });
  await click("#btn-toggle-sidebar");
  assert.equal(await page.$eval(".ty-main-container", el => el.getAnimations().length), 0);
  await click("#btn-toggle-sidebar");
  await click("#btn-file-menu");
  const menu = await page.$eval(".ty-menu-popup", el => {
    const box = el.getBoundingClientRect();
    el.scrollTop = el.scrollHeight;
    return box.bottom <= innerHeight && box.top >= document.querySelector("#btn-file-menu").getBoundingClientRect().bottom
      && el.lastElementChild.getBoundingClientRect().bottom <= innerHeight;
  });
  assert.ok(menu, "The last menu action should be reachable in a short window");
  await page.keyboard.press("Escape");
  await click("#btn-ai-assistant");
  await page.waitForSelector(".mw-ai-host.is-open .app-ai", { visible: true });
  const layout = () => page.evaluate(() => {
    const panel = document.querySelector(".mw-ai-host").getBoundingClientRect();
    const button = document.querySelector("#btn-ai-assistant").getBoundingClientRect();
    const main = document.querySelector(".ty-main-container").getBoundingClientRect();
    return { right: panel.right, main: main.right, accessible: button.right <= innerWidth &&
      (button.bottom <= panel.top || button.right <= panel.left) };
  });
  assert.deepEqual(await layout(), { right: 840, main: 840, accessible: true });
  await page.setViewport({ width: 1280, height: 800 });
  const large = await layout();
  assert.ok(large.right === 1280 && large.main < large.right && large.accessible);
  await click("#btn-ai-assistant");
  await settle();
  assert.equal((await layout()).main, 1280);
  assert.deepEqual(errors, []);
  console.log("Passed tab reuse, split focus, sidebar animation, rapid reversal, settings keyboard, reduced motion, short menus and AI panel layout.");
} finally {
  await browser?.close();
  await server.close();
}
