"use strict";
const path = require("node:path");
const fs = require("node:fs");

// The desktop package excludes node_modules. Use pdf-lib's self-contained
// distribution there and the same dependency from npm during development.
function pdf() {
  // The UMD distribution must run as CommonJS even inside type:module app.asar.
  try {
    const lib = fs.existsSync(path.join(__dirname, "pdf-lib.min.cjs"))
      ? require("./pdf-lib.min.cjs") : require("pdf-lib");
    if (typeof lib.PDFDocument?.load === "function") return lib;
  } catch { /* report component errors separately from document errors */ }
  throw Error("PDF 读页组件未能加载，请检查 MarkWeave 安装文件。");
}

async function load(bytes, expected) {
  const { PDFDocument, EncryptedPDFError } = pdf();
  let doc, count;
  try {
    doc = await PDFDocument.load(bytes, { updateMetadata: false });
    count = doc.getPageCount();
  } catch (error) {
    if (EncryptedPDFError && error instanceof EncryptedPDFError)
      throw Error("原 PDF 已加密，请使用已解密的副本。");
    throw Error("无法读取 PDF 页，请确认文件完整且能在阅读器中打开。");
  }
  if (!count) throw Error("PDF 中没有可读取的页面。");
  if (expected && count !== expected) {
    throw Error("PDF2zh 返回的页数与原件不符，已停止合并。");
  }
  return doc;
}

async function append(target, doc, from, length) {
  const indices = doc.getPageIndices().slice(from, from + length);
  for (const page of await target.copyPages(doc, indices)) target.addPage(page);
}

const groupSize = 6;
async function slice(bytes, start, total) {
  const doc = await load(bytes, total);
  const pages = doc.getPageCount();
  if (pages <= groupSize) return { pages, length: pages, bytes };
  const part = await pdf().PDFDocument.create();
  const length = Math.min(groupSize, pages - start);
  await append(part, doc, start, length);
  return { pages, length, bytes: Buffer.from(await part.save()) };
}

async function merge(parts, total, readPart) {
  const doc = await pdf().PDFDocument.create();
  for (const part of parts) {
    const source = await load(await readPart(part), part.length);
    if (part.start !== doc.getPageCount()) throw Error("翻译页序不连续，无法合并。");
    await append(doc, source, 0, part.length);
  }
  if (doc.getPageCount() !== total) throw Error("译文页数不完整，无法合并。");
  return Buffer.from(await doc.save());
}

// A sheet shows the exact same region from the original and the Chinese PDF.
// Keep spanning material once, before the next left column or after the last right.
function columnSheets(plan) {
  if (plan === null) return [];
  const { seam, bands } = plan || {};
  if (!Number.isFinite(seam) || seam < 0.35 || seam > 0.65 ||
      !Array.isArray(bands) || !bands.length || bands.length > 9 || bands.at(-1)?.bottom !== 1)
    throw Error("单列对照的分栏数据无效。");
  const sheets = [], spanning = [];
  let position = 0;
  for (const band of bands) {
    if (!band || band.top !== position || !Number.isFinite(band.bottom) || band.bottom <= position ||
        band.bottom > 1 || typeof band.split !== "boolean") throw Error("单列对照的页段不连续。");
    position = band.bottom;
    if (band.split) {
      sheets.push([...spanning, { ...band, left: 0, right: seam }], [{ ...band, left: seam, right: 1 }]);
      spanning.length = 0;
    } else spanning.push({ ...band, left: 0, right: 1 });
  }
  if (sheets.length) sheets.at(-1).push(...spanning);
  return sheets;
}

async function columns(original, mono, dual, plans, total) {
  if (!Array.isArray(plans) || plans.length !== total) throw Error("分栏页数与原件不一致。");
  const sheets = plans.map(columnSheets);
  if (!sheets.some(row => row.length)) return { bytes: dual, divided: 0 };
  const { PDFDocument, PDFName, rgb } = pdf();
  const out = await PDFDocument.create();
  const en = (await load(original, total)).getPages(), zh = (await load(mono, total)).getPages();
  const fallback = [], regions = [], order = [];
  for (let i = 0; i < total; i++) {
    const pair = [en[i], zh[i]];
    if (!sheets[i].length || pair.some(p => p.getRotation().angle || !p.node.Contents())) {
      order.push({ full: fallback.length });
      fallback.push(i);
      continue;
    }
    for (const p of pair) {
      for (const key of ["Annots", "AA", "Metadata", "PieceInfo"]) p.node.delete(PDFName.of(key));
    }
    for (const sheet of sheets[i]) {
      order.push({ cuts: sheet.map(region => regions.push({ i, ...region }) - 1) });
    }
  }
  const whole = fallback.length ? await out.copyPages(await load(dual, total), fallback) : [];
  const embed = pages => out.embedPages(regions.map(r => pages[r.i]), regions.map(r => {
    const { x, y, width, height } = pages[r.i].getCropBox();
    return { left: x + width * r.left, right: x + width * r.right,
      bottom: y + height * (1 - r.bottom), top: y + height * (1 - r.top) };
  }));
  // Embed once per document to share the fonts and keep diagrams and text sharp.
  const paired = [await embed(en), await embed(zh)];
  const pad = 7, gap = 12;
  for (const sheet of order) {
    if (sheet.full !== undefined) { out.addPage(whole[sheet.full]); continue; }
    const cuts = sheet.cuts;
    const width = en[regions[cuts[0]].i].getCropBox().width / 2;
    const heights = cuts.map(n => Math.max(...paired.map(side => side[n].height * width / side[n].width)));
    const height = heights.reduce((sum, h) => sum + h + pad, pad);
    const page = out.addPage([width * 2 + pad * 2 + gap, height]);
    page.drawRectangle({ x: width + pad + gap / 2, y: pad, width: 0.6, height: height - pad * 2, color: rgb(.79, .82, .86) });
    let top = height - pad;
    for (const [k, n] of cuts.entries()) {
      for (const [j, side] of paired.entries()) {
        const h = side[n].height * width / side[n].width;
        page.drawPage(side[n], { x: pad + j * (width + gap), y: top - h, width, height: h });
      }
      top -= heights[k] + pad;
    }
  }
  return { bytes: Buffer.from(await out.save()), divided: total - fallback.length };
}

module.exports = { load, slice, merge, columns };
