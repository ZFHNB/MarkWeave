// Run after npm run build. Exercise Ctrl+F in an isolated browser profile.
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
    defaultViewport: { width: 1100, height: 600 },
  });
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.goto(server.resolvedUrls.local[0]);
  await page.waitForSelector("#tab-strip .ty-tab.active");
  await page.click("#btn-new-file");
  const settle = () => page.evaluate(() =>
    new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.evaluate(() => {
    const toggle = document.querySelector("#btn-toggle-source");
    toggle.click();
    const source = document.querySelector("#source-editor");
    const gap = "Network bandwidth and latency.\n\n".repeat(45);
    source.value = [gap, "First RDMA", gap, "Second RDMA", gap, "Third RDMA", gap].join("\n\n");
    source.dispatchEvent(new Event("input", { bubbles: true }));
    toggle.click();
  });
  await settle();
  await page.focus("#write .ProseMirror");
  await page.keyboard.down("Control");
  await page.keyboard.press("f");
  await page.keyboard.up("Control");
  await page.waitForSelector(".md-search-input", { visible: true });
  await page.keyboard.type("RDMA");
  await page.waitForSelector(".md-search-match.is-current");

  async function check(label, index) {
    await settle();
    const result = await page.evaluate(() => {
      const hit = document.querySelector(".md-search-match.is-current");
      const line = hit.getBoundingClientRect();
      const viewport = hit.closest(".ty-editor-scroller").getBoundingClientRect();
      return {
        text: hit.parentElement.textContent,
        counter: document.querySelector(".md-search-panel:not(.md-source-search) .md-search-counter").textContent,
        y: Math.round(line.top),
        visible: line.top >= viewport.top && line.bottom <= viewport.bottom,
        focused: document.activeElement.matches(".md-search-input"),
        bubble: !!document.querySelector(".md-selection-bubble")?.getClientRects().length,
      };
    });
    console.log(label, result);
    assert.equal(result.text, label + " RDMA");
    assert.equal(result.counter, index + "/3");
    assert.ok(result.visible, "The highlighted line must be visible");
    assert.ok(result.focused, "Find must keep keyboard focus");
    assert.ok(!result.bubble, "Find must not pop up the formatting toolbar");
  }
  await check("First", 1);
  await page.click('.md-search-btn[title*="(Enter)"]');
  await check("Second", 2);
  await page.keyboard.press("Enter");
  await check("Third", 3);
  await page.keyboard.press("Enter");
  await check("First", 1);
  await page.click('.md-search-btn[title*="Shift+Enter"]');
  await check("Third", 3);
  await page.keyboard.down("Shift");
  await page.keyboard.press("Enter");
  await page.keyboard.up("Shift");
  await check("Second", 2);

  // Start Find before the two-frame source-to-preview position restore.
  await page.keyboard.press("Escape");
  await page.evaluate(() => {
    const toggle = document.querySelector("#btn-toggle-source");
    toggle.click();
    document.querySelector("#source-editor").scrollTop = 0;
    toggle.click();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
    const input = document.querySelector(".md-search-panel:not(.md-source-search) .md-search-input");
    input.value = "RDMA";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await check("First", 1);
} finally {
  await browser?.close();
  await server.close();
}
