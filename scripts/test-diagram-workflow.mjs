import assert from "node:assert/strict";
import puppeteer from "puppeteer-core";

const baseUrl = process.env.MARKWEAVE_E2E_URL || "http://127.0.0.1:5173/";
const executablePath = process.env.MARKWEAVE_CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const browser = await puppeteer.launch({ executablePath, headless: true, pipe: true });

try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewport({ width: 1280, height: 900 });

  const label = "Mermaid 浮动控制条（拖拽 / 模式切换 / 连线与缩放）与 Markdown Editor Integration Layer ";
  const architecture = [
    "flowchart TB",
    '  subgraph ui["交互与展现层 UI and Interaction Layer"]',
    `    client_a["${label.repeat(3).trim()}"]`,
    `    client_b["${label.repeat(2).trim()}"]`,
    "  end",
    '  client_a -->|"渲染请求 Render Request"| output["Output"]',
    "  client_b --> output",
  ].join("\n");
  const wide = ["flowchart LR", ...Array.from({ length: 7 }, (_, index) =>
    `  w${index}["${label.trim()}"] --> w${index + 1}`)].join("\n");
  const content = `# Diagram workflow\n\n\`\`\`mermaid\n${architecture}\n\`\`\`\n\n\`\`\`mermaid\n${wide}\n\`\`\`\n`;
  await page.evaluateOnNewDocument((markdown) => {
    const doc = { id: "diagram-workflow", title: "Diagram workflow.md", dirty: false, content: markdown, savedContent: markdown, updatedAt: 1 };
    localStorage.setItem("markweave.workspace.v1", JSON.stringify({ version: 1, activeDocId: doc.id, documents: [doc], savedAt: 1 }));
    localStorage.setItem("markweave_mermaid_default_mode", "custom");
  }, content);
  await page.goto(baseUrl);
  const previews = ".md-mermaid-block .md-diagram-preview";
  await page.waitForFunction((selector) => document.querySelectorAll(`${selector} svg g.root`).length >= 2, {}, previews);
  const originalMarkdown = await page.evaluate(() => window.__MARKWEAVE_EDITOR__.getMarkdown());

  const geometry = await page.evaluate((selector) => {
    const [first, second] = document.querySelectorAll(selector);
    const svg = first.querySelector("svg");
    const a = svg.querySelector('g.node[id*="flowchart-client_a-"]');
    const b = svg.querySelector('g.node[id*="flowchart-client_b-"]');
    const output = svg.querySelector('g.node[id*="flowchart-output-"]');
    const frame = svg.querySelector("g.cluster rect").getBoundingClientRect();
    const left = a.getBoundingClientRect();
    const right = b.getBoundingClientRect();
    const target = output.getBoundingClientRect();
    const path = svg.querySelector("path.flowchart-link");
    const p0 = path.getPointAtLength(0).matrixTransform(path.getScreenCTM());
    const p1 = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
    const longSvg = second.querySelector("svg");
    return {
      labelWidth: Number(a.querySelector("foreignObject").getAttribute("width")),
      labelHeight: Number(a.querySelector("foreignObject").getAttribute("height")),
      gap: Math.max(right.left - left.right, left.left - right.right),
      clusterContainsNodes: frame.left < Math.min(left.left, right.left) && frame.right > Math.max(left.right, right.right)
        && frame.top < Math.min(left.top, right.top) && frame.bottom > Math.max(left.bottom, right.bottom),
      attachedEdges: Math.abs(p0.y - left.bottom) < 12 && Math.abs(p1.y - target.top) < 12,
      widthRatio: longSvg.getBoundingClientRect().width / longSvg.viewBox.baseVal.width,
      hasHorizontalScroll: second.scrollWidth > second.clientWidth,
    };
  }, previews);
  assert.ok(geometry.labelWidth <= 235.5 && geometry.labelHeight > 48, JSON.stringify(geometry));
  assert.ok(geometry.gap > 12 && geometry.clusterContainsNodes && geometry.attachedEdges, JSON.stringify(geometry));
  assert.ok(geometry.widthRatio >= 0.84 && geometry.hasHorizontalScroll, JSON.stringify(geometry));

  const clickFirstToolbar = (match) => page.evaluate((selector, text) => {
    const buttons = document.querySelector(selector).querySelectorAll(".md-diagram-toolbar button");
    [...buttons].find((button) => button.textContent.includes(text)).click();
  }, previews, match);
  const dialogPreview = "#ai-diagram-preview";
  const cancel = ".ai-diagram-overlay [data-action-index='0']";
  const previewWidth = () => page.$eval(`${dialogPreview} svg`, (svg) => svg.getBoundingClientRect().width);
  const checkZoomButtons = async () => {
    await page.$eval(".ai-diagram-overlay", (overlay) => Promise.all(overlay.getAnimations().map((animation) => animation.finished)));
    const width = await previewWidth();
    await page.click("#ai-diagram-zoom");
    const zoomedWidth = await previewWidth();
    assert.ok(zoomedWidth > width * 1.15, JSON.stringify({ width, zoomedWidth }));
    await page.click("#ai-diagram-zoom-out");
    const restoredWidth = await previewWidth();
    assert.ok(Math.abs(restoredWidth - width) < 1, JSON.stringify({ width, zoomedWidth, restoredWidth }));
  };
  const currentSvg = () => page.$eval(`${previews} svg`, (svg) => svg.id);
  const customId = await currentSvg();
  await clickFirstToolbar("兼容");
  await page.waitForFunction((selector, id) => document.querySelector(`${selector} svg`)?.id !== id, {}, previews, customId);
  assert.equal(await page.$eval(`${previews} svg style`, (style) => style.textContent.includes("overflow-wrap:anywhere")), false);
  assert.equal(await page.evaluate(() => window.__MARKWEAVE_EDITOR__.getMarkdown()), originalMarkdown);
  await page.setViewport({ width: 1120, height: 800 });
  await clickFirstToolbar("AI 重构");
  await page.waitForSelector(`${dialogPreview}.is-standard-mode svg`);
  await checkZoomButtons();
  await page.click(cancel);

  const standardId = await currentSvg();
  await clickFirstToolbar("增强");
  await page.waitForFunction((selector, id) => document.querySelector(`${selector} svg`)?.id !== id, {}, previews, standardId);

  await clickFirstToolbar("AI 重构");
  await page.waitForSelector(`${dialogPreview}.is-custom-mode svg`);
  const originalPreviewId = await page.$eval(`${dialogPreview} svg`, (svg) => svg.id);
  const apply = ".ai-diagram-overlay [data-action-index='1']";
  assert.equal(await page.$eval(apply, (button) => button.disabled), true);

  const prompt = "#ai-diagram-prompt";
  await page.setViewport({ width: 540, height: 440 });
  await page.$eval(prompt, (input) => input.scrollIntoView({ block: "center" }));
  const promptLayout = await page.$eval(prompt, (input) => {
    const style = getComputedStyle(input);
    const rect = input.getBoundingClientRect();
    const body = input.closest(".ty-dialog-body");
    const footer = input.closest(".ty-modal-card").querySelector(".ty-modal-footer");
    const code = body.querySelector("#ai-diagram-code");
    const preview = body.querySelector("#ai-diagram-preview");
    return {
      x: rect.right - 4,
      y: rect.bottom - 4,
      height: rect.height,
      lines: (input.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)) / parseFloat(style.lineHeight),
      fontSize: parseFloat(style.fontSize),
      canScroll: body.scrollHeight > body.clientHeight && body.scrollWidth <= body.clientWidth + 1,
      usablePanes: code.clientHeight >= 240 && preview.clientHeight >= 240 && code.getBoundingClientRect().bottom < preview.getBoundingClientRect().top,
      footerVisible: footer.getBoundingClientRect().bottom <= window.innerHeight,
    };
  });
  assert.ok(promptLayout.lines >= 3 && promptLayout.fontSize >= 13, JSON.stringify(promptLayout));
  assert.ok(promptLayout.canScroll && promptLayout.usablePanes && promptLayout.footerVisible, JSON.stringify(promptLayout));
  await page.mouse.move(promptLayout.x, promptLayout.y);
  await page.mouse.down();
  await page.mouse.move(promptLayout.x, promptLayout.y + 36, { steps: 4 });
  await page.mouse.up();
  assert.ok(await page.$eval(prompt, (input) => input.getBoundingClientRect().height) > promptLayout.height + 12);

  await page.setViewport({ width: 1120, height: 800 });
  await page.focus(prompt);
  const widthBeforeTyping = await previewWidth();
  await page.keyboard.type("+-");
  assert.ok(await page.$eval(prompt, (input) => input.value.includes("+-")));
  assert.equal(await previewWidth(), widthBeforeTyping);
  await page.select("#ai-diagram-engine", "local");
  await page.select("#ai-diagram-template", "architecture");
  await page.click("#ai-diagram-regen");
  await page.waitForFunction((selector) => document.querySelector(selector)?.disabled === false, {}, apply);
  const candidate = await page.$eval("#ai-diagram-code", (code) => code.value);
  assert.match(candidate, /flowchart LR\n {2}subgraph/);
  assert.equal(await page.$eval(`${dialogPreview} svg`, (svg) => svg.querySelectorAll("g.node").length), 3);
  const candidateId = await page.$eval(`${dialogPreview} svg`, (svg) => svg.id);
  await page.click("#ai-diagram-before");
  assert.equal(await page.$eval(`${dialogPreview} svg`, (svg) => svg.id), originalPreviewId);
  await page.click("#ai-diagram-after");
  assert.equal(await page.$eval(`${dialogPreview} svg`, (svg) => svg.id), candidateId);

  const setCandidate = (source) => page.$eval("#ai-diagram-code", (input, code) => {
    input.value = code;
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
  }, source);
  await setCandidate(wide);
  await page.waitForFunction((selector) => document.querySelector(selector)?.disabled === false, {}, apply);
  await page.click("#ai-diagram-fit");
  await page.$eval(dialogPreview, (preview) => preview.scrollIntoView({ block: "nearest" }));
  const zoomGeometry = () => page.$eval(dialogPreview, (preview) => {
    const { left, top, width, height } = preview.querySelector("svg").getBoundingClientRect();
    return { left, top, width, height, scrollLeft: preview.scrollLeft, pageScale: [devicePixelRatio, visualViewport.scale] };
  });
  const beforeZoom = await zoomGeometry();
  const x = Math.round(beforeZoom.left + beforeZoom.width * 0.6);
  const y = Math.round(beforeZoom.top + beforeZoom.height * 0.5);
  await page.mouse.move(x, y);
  await page.keyboard.down("Control");
  await page.mouse.wheel({ deltaY: -100 });
  await page.keyboard.up("Control");
  const afterZoom = await zoomGeometry();
  assert.ok(afterZoom.width > beforeZoom.width * 1.15);
  assert.deepEqual(afterZoom.pageScale, beforeZoom.pageScale);
  assert.ok(Math.abs(afterZoom.left + afterZoom.width * (x - beforeZoom.left) / beforeZoom.width - x) < 2);
  assert.ok(Math.abs(afterZoom.top + afterZoom.height * (y - beforeZoom.top) / beforeZoom.height - y) < 2);
  await page.mouse.wheel({ deltaX: 32 });
  await page.waitForFunction((selector, left) => document.querySelector(selector).scrollLeft > left, {}, dialogPreview, afterZoom.scrollLeft);
  assert.equal(await previewWidth(), afterZoom.width);
  await page.focus(dialogPreview);
  await page.keyboard.press("-");
  assert.ok(await previewWidth() < afterZoom.width);
  await page.keyboard.press("+");
  assert.ok(Math.abs(await previewWidth() - afterZoom.width) < 1);
  await page.click("#ai-diagram-fit");
  assert.ok(Math.abs(await previewWidth() - beforeZoom.width) < 1);
  assert.equal((await zoomGeometry()).scrollLeft, 0);

  await setCandidate('flowchart TD\nA["unterminated');
  await page.waitForSelector("#ai-diagram-status.is-error");
  assert.equal(await page.$eval(apply, (button) => button.disabled), true);
  assert.equal(await page.evaluate(() => window.__MARKWEAVE_EDITOR__.getMarkdown()), originalMarkdown);
  await setCandidate(candidate);
  await page.waitForFunction((selector) => document.querySelector(selector)?.disabled === false, {}, apply);
  await page.click(apply);
  await page.waitForSelector(".ai-diagram-overlay", { hidden: true });
  const updated = await page.evaluate(() => window.__MARKWEAVE_EDITOR__.getMarkdown());
  assert.ok(updated.includes(candidate), updated);
  assert.ok(updated.includes(wide), updated);

  for (const [kind, diagram] of [
    ["sequence", /^sequenceDiagram/],
    ["class", /^classDiagram/],
    ["state", /^stateDiagram-v2/],
    ["er", /^erDiagram/],
    ["uml", /^\{/],
  ]) {
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("markweave-open-ai-diagram", { detail: { text: "客户；服务接口；订单数据库" } })));
    await page.select("#ai-diagram-engine", "local");
    await page.select("#ai-diagram-kind", kind);
    await page.click("#ai-diagram-regen");
    await page.waitForFunction((selector) => document.querySelector(selector)?.disabled === false
      || document.querySelector("#ai-diagram-status.is-error"), {}, apply);
    const status = await page.$eval("#ai-diagram-status", (element) => element.textContent);
    assert.equal(await page.$eval(apply, (button) => button.disabled), false, `${kind}: ${status}`);
    assert.match(await page.$eval("#ai-diagram-code", (field) => field.value), diagram);
    await page.waitForSelector(`${dialogPreview} svg`);
    if (kind === "uml") {
      await checkZoomButtons();
      await page.click("#ai-diagram-fit");
      assert.equal(await page.$eval(dialogPreview, (preview) => preview.scrollWidth <= preview.clientWidth + 1), true);
    }
    await page.click(cancel);
  }

  assert.deepEqual(errors, []);
  console.log("Mermaid geometry, responsive diagram dialog, preview zoom, UML generation, and validated replacement passed.");
} finally {
  await browser.close();
}
