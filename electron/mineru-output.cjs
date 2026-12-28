"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { inflateRawSync } = require("node:zlib");
const { randomUUID } = require("node:crypto");

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".bmp", ".avif", ".ico"]);
const MANAGED_ASSETS = ".markweave-assets";
const MAX_ENTRY_BYTES = 256 * 1024 * 1024;

function imagePath(name) {
  return IMAGE_EXTENSIONS.has(path.posix.extname(name).toLowerCase());
}

function safeRelativeName(name) {
  const parts = name.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "").split("/");
  if (parts.some((part) => !part || /[. ]$|[\x00-\x1f:<>|"*?]|^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(part))) return null;
  return parts.join("/");
}

function markdownPriority(name) {
  const base = path.posix.basename(name).toLowerCase();
  if (base === "full.md") return 0;
  if (base === "markdown.md") return 1;
  return 2;
}

// Link crops only by an exact, unambiguous HTML match in the same result.
// Image names never come from the PDF or an absolute path in the manifest.
const isTableList = name => /(?:^|[/_])content_list\.json$/i.test(name);
const maxListBytes = 16 * 1024 * 1024;
function tableImages(json, images) {
  const tables = new Map();
  try {
    const list = JSON.parse(json);
    if (!Array.isArray(list)) return tables;
    for (const row of list) {
      if (row?.type !== "table" || typeof row.table_body !== "string") continue;
      const key = row.table_body.trim();
      const name = row.img_path;
      const ok = typeof name === "string" && /^images\/[\w.-]+\.(?:png|jpe?g|webp)$/i.test(name)
        && images.has(name) && Number.isSafeInteger(row.page_idx) && row.page_idx >= 0 && row.page_idx < 100000;
      tables.set(key, !tables.has(key) && ok ? { name, page: row.page_idx + 1 } : null);
    }
  } catch { /* Optional metadata. Keep the original Markdown if unavailable. */ }
  return tables;
}

/** Only read the note, its images and optional table index. Never unpack archive paths directly. */
function extractMineruZip(buffer, maxEntryBytes = MAX_ENTRY_BYTES) {
  let eocd = -1;
  for (let index = buffer.length - 22; index >= Math.max(0, buffer.length - 65557); index--) {
    if (buffer.readUInt32LE(index) === 0x06054b50
      && index + 22 + buffer.readUInt16LE(index + 20) === buffer.length) {
      eocd = index;
      break;
    }
  }
  if (eocd < 0) throw new Error("MinerU 结果包不是有效 ZIP");

  const entries = new Map();
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  for (let index = 0; index < count; index++) {
    if (offset + 46 > eocd || buffer.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("MinerU 结果包的 ZIP 目录已损坏");
    }
    const flags = buffer.readUInt16LE(offset + 8);
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const size = buffer.readUInt32LE(offset + 24);
    const nameEnd = offset + 46 + buffer.readUInt16LE(offset + 28);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = safeRelativeName(buffer.toString("utf8", offset + 46, nameEnd));
    offset = nameEnd + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    if (offset > eocd) throw new Error("MinerU 结果包的 ZIP 目录已损坏");
    if (name && !entries.has(name) && (/\.md$/i.test(name) || imagePath(name) || (isTableList(name) && size <= maxListBytes))) {
      entries.set(name, () => {
        if ((flags & 1) || (method !== 0 && method !== 8) || size > maxEntryBytes
          || localOffset + 30 > eocd || buffer.readUInt32LE(localOffset) !== 0x04034b50) {
          throw new Error(`无法读取 MinerU 结果包文件：${name}`);
        }
        const start = localOffset + 30 + buffer.readUInt16LE(localOffset + 26) + buffer.readUInt16LE(localOffset + 28);
        const end = start + compressedSize;
        if (end > eocd) throw new Error(`MinerU 结果包文件不完整：${name}`);
        const raw = buffer.subarray(start, end);
        const result = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: Math.max(1, size) });
        if (result.length !== size) throw new Error(`MinerU 结果包文件不完整：${name}`);
        return result;
      });
    }
  }

  const markdownName = [...entries.keys()].filter((name) => /\.md$/i.test(name))
    .sort((left, right) => markdownPriority(left) - markdownPriority(right))[0];
  if (!markdownName) throw new Error("MinerU 结果包中没有 Markdown 文件");

  const directory = path.posix.dirname(markdownName);
  const prefix = directory === "." ? "" : `${directory}/`;
  const images = new Map([...entries]
    .filter(([name]) => name.startsWith(prefix) && imagePath(name))
    .map(([name, read]) => [name.slice(prefix.length), read]));
  const output = { markdown: entries.get(markdownName)().toString("utf8"), images };
  const lists = [...entries.keys()].filter(n => isTableList(n) && path.posix.dirname(n) === directory);
  if (lists.length === 1) {
    try { output.tables = tableImages(entries.get(lists[0])().toString("utf8"), images); }
    catch { /* The optional index must not prevent opening a valid note. */ }
  }
  return output;
}

async function readLocalMineruOutput(directory, base) {
  const markdownFiles = [];
  const imageFiles = [];
  const lists = [];
  async function list(folder) {
    for (const item of await fs.readdir(folder, { withFileTypes: true })) {
      const fullPath = path.join(folder, item.name);
      if (item.isDirectory()) await list(fullPath);
      else if (item.isFile() && /\.md$/i.test(item.name)) markdownFiles.push(fullPath);
      else if (item.isFile() && imagePath(item.name)) imageFiles.push(fullPath);
      else if (item.isFile() && isTableList(item.name)) lists.push(fullPath);
    }
  }
  await list(directory);

  const canonicalNames = [
    path.join(directory, `${base}.md`),
    path.join(directory, base, "auto", `${base}.md`),
    path.join(directory, base, "ocr", `${base}.md`),
    path.join(directory, base, `${base}.md`),
  ];
  const markdownPath = canonicalNames.find((candidate) => markdownFiles.includes(candidate))
    ?? markdownFiles.find((candidate) => path.basename(candidate, ".md") === base)
    ?? markdownFiles[0];
  if (!markdownPath) throw new Error("解析完成但未找到 Markdown 输出");

  const images = new Map();
  for (const file of imageFiles) {
    const relative = safeRelativeName(path.relative(path.dirname(markdownPath), file));
    if (relative) images.set(relative, () => fs.readFile(file));
  }
  const output = { markdown: await fs.readFile(markdownPath, "utf8"), images };
  const nearby = lists.filter(f => path.dirname(f) === path.dirname(markdownPath));
  if (nearby.length === 1) {
    try {
      if ((await fs.stat(nearby[0])).size <= maxListBytes)
        output.tables = tableImages(await fs.readFile(nearby[0], "utf8"), images);
    } catch { /* Optional table index. */ }
  }
  return output;
}

function buildMineruLocalArgs(command, version, input, directory, base, zipOutput = true) {
  if (command === "mineru-kit") {
    return zipOutput
      ? ["parse", input, "-o", path.join(directory, "mineru.zip"), "--format", "zip"]
      : ["parse", input, "-o", path.join(directory, `${base}.md`)];
  }
  if (command === "magic-pdf") return ["-p", input, "-o", directory, "-m", "auto"];
  if (/^[0-3]\./.test(version || "")) return ["-p", input, "-o", directory];
  return ["parse", input, "--pages", "all", "-o", path.join(directory, `${base}.md`)];
}

function decodeImageReference(value) {
  const unescaped = value.replace(/\\([()[\]#&])/g, "$1").replace(/&amp;/g, "&");
  try {
    return decodeURIComponent(unescaped);
  } catch {
    return unescaped;
  }
}

function rewriteMineruImages(markdown, images, prefix) {
  const used = new Set();
  const missing = new Set();
  function rewritten(value) {
    if (/^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(value)) return null;
    const relative = safeRelativeName(decodeImageReference(value)) ?? safeRelativeName(value);
    if (!relative) return null;
    const image = images.has(relative) ? relative : safeRelativeName(value);
    if (!image || !images.has(image)) {
      if (/^images\//i.test(relative) && imagePath(relative)) missing.add(relative);
      return null;
    }
    used.add(image);
    if (typeof prefix === "function") return prefix(image);
    const urlPath = image.split("/").map((part) =>
      encodeURIComponent(part).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)
    ).join("/");
    return `${prefix}/${urlPath}`;
  }

  // MinerU emits inline Markdown images and <img> tags inside visual HTML.
  const references = /(!\[(?:\\.|\[[^\]\r\n]*\]|[^\]\\\r\n])*\]\([ \t]*|^[ \t]{0,3}\[[^\]\r\n]+\]:[ \t]*)(?:<([^>\r\n]+)>|((?:\\.|[^\s()<>]|\([^\s()<>]*\))+))|(<img\b[^>]*?\s+src\s*=\s*)(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gim;
  const updated = markdown.replace(references, (match, mdPrefix, angle, plain, htmlPrefix, double, single, bare) => {
    const next = rewritten(angle ?? plain ?? double ?? single ?? bare);
    if (!next) return match;
    if (mdPrefix) return `${mdPrefix}${angle ? `<${next}>` : next}`;
    const quote = single ? "'" : '"';
    return `${htmlPrefix}${quote}${next}${quote}`;
  });
  return { markdown: updated, used, missing: missing.size };
}

function withOriginalSource(markdown, sourcePath, pdfFolder) {
  const source = [`source_file: ${JSON.stringify(sourcePath)}`];
  if (pdfFolder) {
    for (const type of ["mono", "dual"]) source.push(`${type}_pdf: "${MANAGED_ASSETS}/${pdfFolder}/${type}.pdf"`);
  }
  const clean = markdown.replace(/^\uFEFF/, "");
  const marker = /^---(\r?\n)/.exec(clean);
  if (marker && /^---[ \t]*\r?$/m.test(clean.slice(marker[0].length))) {
    return `${marker[0]}${source.join(marker[1])}${marker[1]}${clean.slice(marker[0].length)}`;
  }
  return `---\n${source.join("\n")}\n---\n\n${clean}`;
}

// Use blank continuation cells for spans. Never guess missing columns, drop
// nested content or expand an unbounded span from a remote document.
function mineruGrid(body) {
  const source = body.split(/<\/tr>\s*<tr>/i);
  if (source.length < 2 || source.length > 4096) return;
  const grid = source.map(() => []);
  let area = 0;
  for (const [y, row] of source.entries()) {
    let x = 0, offset = 0;
    for (const m of row.matchAll(/<(td|th)((?:\s+(?:rowspan|colspan)="\d{1,3}")*)>([^<>]*)<\/\1>/gi)) {
      if (row.slice(offset, m.index).trim()) return;
      offset = m.index + m[0].length;
      const height = Number(m[2].match(/rowspan="(\d+)"/i)?.[1] ?? 1);
      const width = Number(m[2].match(/colspan="(\d+)"/i)?.[1] ?? 1);
      while (grid[y][x] !== undefined) x++;
      area += height * width;
      if (!height || !width || height + y > grid.length || x + width > 128 || area > 32768) return;
      for (let r = y; r < y + height; r++) {
        for (let c = x; c < x + width; c++) {
          if (grid[r][c] !== undefined) return;
          grid[r][c] = "";
        }
      }
      grid[y][x] = m[3].trim().replace(/&amp;/gi, "&").replace(/\|/g, "\\|");
      x += width;
    }
    if (row.slice(offset).trim()) return;
  }
  if (grid[0].length >= 2 && grid.every(row => row.length === grid[0].length && !row.includes(undefined))) return grid;
}

// MinerU emits ordinary tables as a single HTML line. The editor renders GFM tables.
function normalizeMineruTables(markdown, tables) {
  if (!/<table>/i.test(markdown)) return markdown;
  const eol = markdown.includes("\r\n") ? "\r\n" : "\n";
  const lines = markdown.split(eol);
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (fence) {
      if (line.trim().startsWith(fence)) fence = "";
      continue;
    }
    const opening = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (opening) { fence = opening[1]; continue; }
    if (i === 0 && line.trim() === "---") { fence = "---"; continue; }
    const table = /^ {0,3}<table>\s*<tr>(.*)<\/tr>\s*<\/table>\s*$/i.exec(line);
    if (!table) continue;
    const normalized = table[1].replace(/(\s(?:rowspan|colspan))=(\d{1,3})(?=\s|>)/gi, '$1="$2"');
    const rows = mineruGrid(normalized);
    const crop = tables?.get(line.trim());
    // Broken grids and several decimals fused into one number are common
    // on sideways pages. Never fabricate columns by splitting numeric text.
    if (crop && (!rows || /\d+\.\d{3,}\.\d+/.test(line))) {
      lines[i] = ["", "![中文 PDF 第 " + crop.page + " 页表格原图](" + crop.name + ")", ""].join(eol);
      continue;
    }
    if (!rows) continue;
    const width = rows[0].length;
    rows.splice(1, 0, Array(width).fill("---"));
    const result = rows.map(row => "| " + row.join(" | ") + " |");
    if (crop && width > 10 && rows.some(row => row.some(cell => (cell.match(/\d+\.\d+/g) || []).length > 2)))
      result.push("", "![中文 PDF 第 " + crop.page + " 页表格原图，供核对](" + crop.name + ")");
    if (lines[i - 1]?.trim()) result.unshift("");
    if (lines[i + 1]?.trim()) result.push("");
    lines[i] = result.join(eol);
  }
  return lines.join(eol);
}

/** Save the assets before publishing the Markdown. A repeat import receives a new name. */
async function saveMineruOutput(result, inputPath, targetPath, { overwrite = false, pdfFolder } = {}) {
  if (!path.isAbsolute(targetPath) || !/\.(?:md|markdown|mdown|mkd)$/i.test(targetPath)) {
    throw new Error("请选择 Markdown 保存路径");
  }
  const directory = path.dirname(targetPath);
  await fs.mkdir(directory, { recursive: true });
  let assetDirectory;
  let stagedFile;
  try {
    const body = normalizeMineruTables(result.markdown, pdfFolder ? result.tables : undefined);
    let output = rewriteMineruImages(body, result.images, MANAGED_ASSETS);
    if (output.used.size) {
      const assetsRoot = path.join(directory, MANAGED_ASSETS);
      await fs.mkdir(assetsRoot, { recursive: true });
      assetDirectory = await fs.mkdtemp(path.join(assetsRoot, "mineru-"));
      output = rewriteMineruImages(body, result.images, `${MANAGED_ASSETS}/${path.basename(assetDirectory)}`);
      for (const image of output.used) {
        const target = path.join(assetDirectory, image);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, await result.images.get(image)(), { flag: "wx" });
      }
    }
    const markdown = withOriginalSource(output.markdown, inputPath, pdfFolder);
    if (overwrite) {
      stagedFile = path.join(directory, `.${path.basename(targetPath)}.${randomUUID()}.tmp`);
      await fs.writeFile(stagedFile, markdown, { flag: "wx" });
      await fs.rename(stagedFile, targetPath);
      return { path: targetPath, missingImages: output.missing };
    }
    const { name, ext } = path.parse(targetPath);
    for (let index = 0; ; index++) {
      const candidate = index ? path.join(directory, `${name}-${index}${ext}`) : targetPath;
      try {
        await fs.writeFile(candidate, markdown, { flag: "wx" });
        return { path: candidate, missingImages: output.missing };
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    }
  } catch (error) {
    if (stagedFile) await fs.unlink(stagedFile).catch(() => {});
    if (assetDirectory) await fs.rm(assetDirectory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

async function saveTranslatedPaper(result, paper) {
  if (!/\p{Script=Han}/u.test(result.markdown)) throw Error("解析结果没有中文正文，请核对中文 PDF。");
  const { name } = path.parse(paper.source);
  const dir = paper.directory ?? path.dirname(paper.source);
  const pdfFolder = path.basename(path.dirname(paper.pdfPath));
  if (!/^mw-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(pdfFolder) ||
      paper.pdfPath !== path.join(dir, MANAGED_ASSETS, pdfFolder, "mono.pdf"))
    throw Error("中文 PDF 与原件路径不匹配。");
  return { ok: true, ...await saveMineruOutput(result, paper.source, path.join(dir, name + "-译文.md"), { pdfFolder }) };
}

async function copyMineruAssets(markdown, sourceDocumentPath, targetDocumentPath) {
  if (!sourceDocumentPath) return;
  const from = path.dirname(sourceDocumentPath);
  const to = path.dirname(targetDocumentPath);
  if (path.resolve(from) === path.resolve(to)) return;
  const assetIds = new Set([...markdown.matchAll(/(?:^|[\s(<"'])\.markweave-assets\/(mineru-[a-zA-Z0-9]{6})\//g)]
    .map((match) => match[1]));
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown)?.[1] || "";
  const folder = /^mono_pdf: "\.markweave-assets\/(mw-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\/mono\.pdf"\r?$/im.exec(header)?.[1];
  if (folder && header.includes('dual_pdf: ".markweave-assets/' + folder + '/dual.pdf"')) assetIds.add(folder);
  for (const assetId of assetIds) {
    const source = path.join(from, MANAGED_ASSETS, assetId);
    const target = path.join(to, MANAGED_ASSETS, assetId);
    if (!(await fs.lstat(source).catch(() => null))?.isDirectory()) continue;
    await fs.cp(source, target, { recursive: true, force: false, filter: async (entry) => {
      const info = await fs.lstat(entry);
      if (assetId === folder) return entry === source ? info.isDirectory()
        : info.isFile() && path.dirname(entry) === source && ["mono.pdf", "dual.pdf"].includes(path.basename(entry));
      return info.isDirectory() || (info.isFile() && imagePath(entry));
    } });
  }
}

module.exports = { buildMineruLocalArgs, copyMineruAssets, extractMineruZip, normalizeMineruTables, readLocalMineruOutput, rewriteMineruImages, saveMineruOutput, saveTranslatedPaper };
