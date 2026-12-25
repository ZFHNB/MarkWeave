// node scripts/test-cross-references.mjs <desktop dist or exe> [FuseLink Markdown path]
// Each run uses a new local profile and an isolated copy of the supplied paper.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import electron from "electron";
import puppeteer from "puppeteer-core";

const assets = resolve("test-artifacts");
await mkdir(assets, { recursive: true });
const tmp = await mkdtemp(resolve(assets, "xref-smoke-"));
const sample = resolve(tmp,"CrossRefs.md");
const original = process.argv[3];
if (original) {
  await copyFile(original, sample);
  await cp(resolve(dirname(original), ".markweave-assets"), resolve(tmp,".markweave-assets"), { recursive: true });
} else {
  const filler = "Body text with no other cross-references.\n\n".repeat(28);
  await writeFile(resolve(tmp,"fig.svg"), '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="260"><rect width="480" height="260" fill="teal"/></svg>');
  await writeFile(sample, [
    "# Demonstration", "## 4.3 Monitoring", filler, "Table 3: Overhead",
    "| Cost | Average |\n|---|---|\n| Requests | 2 ms |", filler,
    "See §4.3, Table 3, Figure 11a–11c and [5].", filler,
    "![](fig.svg)  \n(a) First", "![](fig.svg)  \n(b) Second", "![](fig.svg)  \n(c) Third",
    "Figure 11: Evaluation", filler, "## References", "[5] Reference item.",
  ].join("\n\n"));
}
const before = await readFile(sample,"utf8");
const packaged = /\.exe$/i.test(process.argv[2] ?? "");
if (!packaged) {
  await cp("electron", resolve(tmp,"electron"), { recursive: true });
  await cp(process.argv[2] || "dist", resolve(tmp,"dist"), { recursive: true });
  await writeFile(resolve(tmp,"package.json"), JSON.stringify({ name: "markweave-xref-test", main: "electron/main.cjs" }));
}
const socket = createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const port = socket.address().port;
await new Promise(done => socket.close(done));
const env = { ...process.env, TEMP: tmp, TMP: tmp, PORTABLE_EXECUTABLE_DIR: tmp, MARKWEAVE_DEV_URL: "" };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(packaged ? resolve(process.argv[2]) : electron, [...(packaged ? [] : [tmp]), "--headless", "--disable-gpu", "--disable-background-timer-throttling",
  "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=" + port, "--user-data-dir=" + resolve(tmp,"profile"), sample],
  { cwd: tmp, env, windowsHide: true, stdio: "ignore" });
const closed = once(child, "exit");
let browser, page;
const errors = [];
console.log("Isolated cross-reference run", tmp);
try {
  for (let i = 0; i < 120 && !browser; i++) {
    if (child.exitCode !== null) throw Error("Early exit " + child.exitCode);
    try { browser = await puppeteer.connect({ browserURL: "http://127.0.0.1:" + port, defaultViewport: null }); }
    catch { await delay(200); }
  }
  assert.ok(browser);
  page = await (await browser.waitForTarget(t => t.url().startsWith("app://markweave"))).page();
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(error.message));
  await page.setViewport({ width: 1320, height: 840 });
  await page.waitForFunction(() => document.title.includes("CrossRefs.md") && window.__MARKWEAVE_EDITOR__);
  await page.waitForFunction(() => [...document.querySelectorAll("#write img.md-image")].every(img => img.complete));
  const markdown = () => page.evaluate(() => window.__MARKWEAVE_EDITOR__.getMarkdown());
  const initial = await markdown();
  const scroller = "#editor-scroller-primary";
  const scroll = () => page.$eval(scroller, el => el.scrollTop);
  const stats = await page.$$eval("#write .mw-xref", els => {
    const keys = els.map(el => el.dataset.xref);
    return { total: keys.length, targets: [...new Set(keys)].sort() };
  });
  console.log("Links",stats.total,"unique targets",stats.targets.length);
  const imageSources = [];
  for (const key of ["table:3", "section:4.3", "figure:11a", "figure:11c", "citation:5"]) {
    const ref = '#write .mw-xref[data-xref="' + key + '"]';
    await page.mouse.move(1,1);
    await page.$eval(ref, el => el.scrollIntoView({ block: "center" }));
    await delay(100);
    const top = await scroll();
    await page.hover(ref);
    await page.waitForSelector(".mw-xref-preview", { visible: true });
    const preview = await page.$eval(".mw-xref-preview", card => {
      const r = card.getBoundingClientRect();
      const body = card.querySelector(".mw-xref-body");
      return { text: body.innerText.slice(0,95), image: body.querySelector("img")?.src,
        rows: body.querySelectorAll("tr").length, fits: r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight };
    });
    assert.equal(preview.fits,true);
    if (key.startsWith("figure:")) {
      assert.ok(preview.image);
      imageSources.push(preview.image);
    }
    if (key === "table:3") assert.ok(preview.rows >= 2);
    if (key === "citation:5") assert.match(preview.text, /^\[5\]/);
    assert.equal(await scroll(),top);
    await page.screenshot({ path: resolve(tmp,key.replace(":","-")+".png") });
    if (key === "section:4.3") {
      await page.hover(".mw-xref-body");
      await page.mouse.wheel({ deltaY: 150 });
      await delay(150);
      assert.equal(await scroll(),top);
      await page.click(".mw-xref-preview button");
    } else await page.click(ref);
    await page.waitForSelector(".mw-xref-hit", {visible:true});
    await delay(150);
    const hit = await page.$eval(".mw-xref-hit", n => {
      const r=n.getBoundingClientRect(), s=n.closest(".ty-editor-scroller").getBoundingClientRect();
      return { visible:r.bottom>s.top && r.top<s.bottom, node:n.tagName, text:n.textContent.slice(0,64), image:n.querySelector("img.md-image")?.src };
    });
    console.log(key,preview.text.slice(0,52),hit.node,hit.visible);
    assert.ok(hit.visible);
    if (key.startsWith("figure:")) assert.equal(hit.image,preview.image);
    if (key==="table:3") assert.equal(hit.node,"TABLE");
    if (key==="citation:5") assert.match(hit.text,/^\[5\]/);
    if (key==="section:4.3") assert.match(hit.text,/^4\.3 /);
    await page.screenshot({path:resolve(tmp,key.replace(":","-")+"-jump.png")});
    if (key==="figure:11a") {
      await page.keyboard.down("Alt");
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.up("Alt");
    } else await page.click(".mw-xref-back");
    await delay(80);
    assert.equal(await page.$(".mw-xref-back"),null);
    assert.ok(Math.abs(await scroll()-top)<3, "Lost source position for "+key);
  }
  if (original) assert.notEqual(imageSources[0],imageSources[1]);
  await page.setViewport({ width: 930, height: 640 });
  await page.evaluate(() => document.body.classList.add("theme-night"));
  const last = '#write .mw-xref[data-xref="figure:11c"]';
  await page.$eval(last, el => el.scrollIntoView({ block: "center" }));
  await delay(100);
  await page.hover(last);
  await page.waitForSelector(".mw-xref-body img");
  assert.ok(await page.$eval(".mw-xref-body img", img =>
    img.getBoundingClientRect().bottom <= img.closest(".mw-xref-preview").getBoundingClientRect().bottom));
  await page.screenshot({path:resolve(tmp,"night.png")});
  await page.keyboard.press("Escape");
  await page.waitForSelector(".mw-xref-preview", {hidden:true});
  await page.keyboard.down("Control");
  await page.click(last);
  await page.keyboard.up("Control");
  assert.equal(await page.$(".mw-xref-back"),null);
  assert.equal(await markdown(),initial);
  assert.equal(await readFile(sample,"utf8"),before);
  assert.deepEqual(errors,[]);
  console.log("PASS preview, jump, back, Markdown preservation");
} catch (err) {
  console.error(errors);
  await page?.screenshot({path:resolve(tmp,"error.png")}).catch(()=>{});
  throw err;
} finally {
  await page?.evaluate(()=>window.close()).catch(()=>{});
  browser?.disconnect();
  if (child.exitCode===null) {
    await Promise.race([closed,delay(3500)]);
    if (child.exitCode===null) child.unref();
  }
}
