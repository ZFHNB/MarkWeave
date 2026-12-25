import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const baseUrl = process.env.MARKWEAVE_E2E_URL || "http://127.0.0.1:5173/";
const executablePath = process.env.MARKWEAVE_CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const endpoint = new URL("_mock-ai-chat/v1", baseUrl).href;
const longModel = `custom/${"very-long-model-name-".repeat(9)}chat`;
const otherModel = "alternate-chat";
const question = "能看到文档吗？";
const panel = "#markweave-ai-sidebar";
const resizer = `${panel} [role="separator"][data-panel="ai"]`;
const toolbar = `${panel} .ai-chat-toolbar`;
const input = "#ai-composer-input";
const modelTrigger = `${toolbar} button[aria-label="选择模型和推理强度"]`;
const submit = `${toolbar} .ai-chat-submit > button`;

async function dragToWidth(page, width) {
  const handle = await page.waitForSelector(resizer, { visible: true });
  const previousWidth = await handle.evaluate((element) => Number(element.getAttribute("aria-valuenow")));
  if (previousWidth === width) return;
  const { x, y, width: handleWidth, height } = await handle.boundingBox();
  const startX = Math.round(x + handleWidth / 2);
  const startY = Math.round(y + height / 2);
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + previousWidth - width, startY, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction((selector, size) => document.querySelector(selector).getAttribute("aria-valuenow") === String(size), {}, resizer, width);
}

async function checkLayout(page, expectedWidth, expectedRows, sending = false, expectEllipsis = true) {
  const layout = await page.$eval(toolbar, (bar) => {
    const bounds = bar.getBoundingClientRect();
    const controls = [...bar.querySelectorAll("button")].map((button) => {
      const { top, left, right, width, height } = button.getBoundingClientRect();
      const label = [...button.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
      const range = document.createRange();
      if (label) range.selectNodeContents(label);
      return {
        name: button.getAttribute("aria-label") || button.textContent.trim(), top, left, right, height,
        lineCount: label ? range.getClientRects().length : 0,
        inBounds: left >= bounds.left - 0.5 && right <= bounds.right + 0.5,
        hitTarget: button.contains(document.elementFromPoint(left + width / 2, top + height / 2)),
      };
    });
    const modelName = bar.querySelector(".ai-model-trigger [title] .truncate");
    return {
      panelWidth: bar.closest(".mw-ai-host").getBoundingClientRect().width,
      viewportWidth: window.innerWidth,
      toolbarWidth: bounds.width,
      controls,
      modelName: {
        width: modelName.clientWidth,
        overflow: modelName.scrollWidth > modelName.clientWidth,
        textOverflow: getComputedStyle(modelName).textOverflow,
        title: modelName.parentElement.title,
      },
    };
  });
  const message = JSON.stringify(layout);
  const [diagram, report, model, send] = layout.controls;
  assert.deepEqual(layout.controls.map(({ name }) => name), ["生成图表", "综合研报", "选择模型和推理强度", sending ? "停止" : "发送"]);
  assert.equal(layout.panelWidth, expectedWidth, message);
  assert.equal(new Set(layout.controls.map(({ top }) => top)).size, expectedRows, message);
  assert.ok(diagram.top === report.top && diagram.right <= report.left, message);
  assert.ok(model.top === send.top && model.right <= send.left, message);
  assert.ok(expectedRows === 2 ? report.top < model.top : report.right <= model.left, message);
  assert.ok(layout.controls.every((control) => control.inBounds && control.hitTarget && control.height === send.height), message);
  assert.ok(send.height >= 32 && [diagram, report, send].every(({ lineCount }) => lineCount === 1), message);
  assert.ok(layout.modelName.width >= 24, message);
  assert.equal(layout.modelName.overflow, expectEllipsis, message);
  if (expectEllipsis) {
    assert.equal(layout.modelName.textOverflow, "ellipsis", message);
    assert.ok(layout.modelName.title.includes(longModel), message);
  }
  console.log(`${layout.viewportWidth}px viewport, ${layout.panelWidth}px sidebar, ${layout.toolbarWidth}px toolbar: ${expectedRows} row(s), ${send.height}px controls (${send.name})`);
}

const browser = await puppeteer.launch({ executablePath, headless: true, pipe: true });
try {
  const page = await browser.newPage();
  const desktop = { width: 1440, height: 900 };
  await page.setViewport(desktop);
  await page.emulateMediaFeatures([{ name: "prefers-reduced-motion", value: "reduce" }]);
  await page.evaluateOnNewDocument(({ endpoint, longModel, otherModel }) => {
    localStorage.setItem("markweave-ai-config", JSON.stringify({ providerMode: "custom", endpoint, model: longModel, reasoningEffort: "high" }));
    const content = "# Chat toolbar\n\nDrag the sidebar to resize the chat toolbar. Narrow sidebars place Send on the second row.";
    const doc = { id: "chat-toolbar", title: "Chat toolbar.md", dirty: false, content, savedContent: content, updatedAt: 1 };
    const other = { ...doc, id: "other", title: "Other.md", content: "Not selected.", savedContent: "Not selected." };
    localStorage.setItem("markweave.workspace.v1", JSON.stringify({ version: 1, activeDocId: doc.id, documents: [doc, other], savedAt: 1 }));
    const fetchOriginal = window.fetch.bind(window);
    window.fetch = (url, options) => {
      if (String(url) === `${endpoint}/models`) {
        return Promise.resolve(Response.json({ data: [{ id: longModel }, { id: otherModel }] }));
      }
      if (String(url) === `${endpoint}/chat/completions`) {
        window.__chatToolbarRequest = JSON.parse(options.body);
        return new Promise((_, reject) => options.signal.addEventListener("abort", () => {
          window.__chatToolbarRequestAborted = true;
          reject(options.signal.reason);
        }, { once: true }));
      }
      return fetchOriginal(url, options);
    };
  }, { endpoint, longModel, otherModel });
  await page.goto(baseUrl);
  await page.click("#btn-ai-assistant");
  await page.waitForSelector(`${input}:enabled`);
  const selected = () => page.$$eval(".cite-chip", chips => chips.map(el => el.textContent.trim()).sort());
  await page.waitForSelector(".cite-chip");
  assert.deepEqual(await selected(), ["Chat toolbar.md"]);
  const picker = '[aria-controls="cite-picker"]';
  await page.click(picker);
  await page.waitForFunction(() => document.querySelectorAll(".cite-option input").length >= 2);
  const current = () => page.$eval(".cite-option input:checked", el => el.parentElement.textContent);
  assert.match(await current(), /Chat toolbar.md/);
  await page.evaluate(() => Array.from(document.querySelectorAll(".cite-option")).find(el => el.textContent.includes("Other.md")).click());
  assert.deepEqual(await selected(), ["Chat toolbar.md", "Other.md"]);
  await page.click('[aria-label="不再引用 Other.md"]');
  assert.deepEqual(await selected(), ["Chat toolbar.md"]);
  await page.click('[aria-label="不再引用 Chat toolbar.md"]');
  assert.deepEqual(await selected(), []);
  await page.click('#cite-picker [role="radio"]');
  assert.deepEqual(await selected(), ["Chat toolbar.md"]);
  await page.click(picker);
  await page.type(input, question);
  await page.waitForSelector(`${submit}:enabled`);

  for (const [width, rows] of [[300, 2], [345, 2], [360, 2], [420, 1], [700, 1]]) {
    await dragToWidth(page, width);
    await checkLayout(page, width, rows);
  }
  await page.setViewport({ width: 320, height: 720 });
  await page.waitForFunction((selector) => document.querySelector(selector).getBoundingClientRect().width === 320, {}, panel);
  await checkLayout(page, 320, 2);
  await page.setViewport(desktop);
  await dragToWidth(page, 345);

  await page.focus(input);
  for (const label of ["生成图表", "综合研报", "选择模型和推理强度"]) {
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.getAttribute("aria-label") || document.activeElement.textContent.trim()), label);
  }
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.activeElement.id === "ai-chat-model");
  assert.equal(await page.$eval(modelTrigger, (button) => button.getAttribute("aria-expanded")), "true");
  assert.equal(await page.$eval("#ai-chat-model", (button) => button.title), longModel);
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.activeElement.id === "ai-chat-model-list" && document.querySelectorAll('#ai-chat-model-list [role="option"]').length === 2);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForFunction((model) => document.activeElement.id === "ai-chat-model" && document.activeElement.title === model, {}, otherModel);
  await page.keyboard.press("Escape");
  await page.waitForFunction((selector) => document.activeElement === document.querySelector(selector) && document.activeElement.getAttribute("aria-expanded") === "false", {}, modelTrigger);
  await page.keyboard.press("Tab");
  assert.equal(await page.$eval(submit, (button) => button === document.activeElement), true);
  await page.keyboard.press("Enter");
  await page.waitForFunction((model) => window.__chatToolbarRequest?.model === model, {}, otherModel);
  const context = await page.evaluate(() => window.__chatToolbarRequest.messages.at(-1).content);
  assert.ok(context.includes(question) && context.includes("Drag the sidebar"));
  assert.ok(!context.includes("Not selected."));
  await checkLayout(page, 345, 2, true, false);
  await page.click(submit);
  await page.waitForFunction((selector) => window.__chatToolbarRequestAborted && document.querySelector(selector).textContent.trim() === "发送", {}, submit);
  console.log("Keyboard model selection, focus return, Send and Stop passed.");
} finally {
  await browser.close();
}
