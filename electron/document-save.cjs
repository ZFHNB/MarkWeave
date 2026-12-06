"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");
const { copyMineruAssets } = require("./mineru-output.cjs");
const { writeDocumentContent } = require("./document-ink-storage.cjs");

async function availableDocumentPath(directory, name) {
  const { name: stem, ext } = path.parse(name);
  const numbered = /^(新建文档) \(([1-9]\d*)\)$/.exec(stem);
  const base = numbered?.[1] ?? stem;
  let suffix = numbered ? Number(numbered[2]) : 0;
  while (true) {
    const candidate = path.join(directory, suffix ? `${base} (${suffix})${ext}` : name);
    try {
      await fs.lstat(candidate);
      suffix++;
    } catch (error) {
      if (error.code === "ENOENT") return candidate;
      throw error;
    }
  }
}

async function writeUniqueDocument(directory, name, content, inkBackup) {
  while (true) {
    const target = await availableDocumentPath(directory, name);
    try {
      if (inkBackup) await writeDocumentContent(target, content, inkBackup, { exclusive: true });
      else await fs.writeFile(target, content, { encoding: "utf8", flag: "wx" });
      return target;
    } catch (error) {
      if (error.code !== "EEXIST" || (inkBackup && error.dest !== target)) throw error;
    }
  }
}

async function saveDocumentFile(payload, showSaveDialog, fallbackDirectory) {
  const content = payload.content ?? "";
  const isMw = payload.format === "mw";
  if (payload.path) {
    if (isMw && path.extname(payload.path).toLowerCase() !== ".mw") return null;
    await writeDocumentContent(payload.path, content, payload.inkBackup);
    return { path: payload.path };
  }

  const suggested = path.basename(payload.suggestedName || (isMw ? "Untitled.mw" : "Untitled.md"));
  const name = isMw && path.extname(suggested).toLowerCase() !== ".mw"
    ? `${path.parse(suggested).name}.mw`
    : suggested;
  let defaultPath = isMw && payload.sourceDocumentPath && path.isAbsolute(payload.sourceDocumentPath)
    ? path.join(path.dirname(payload.sourceDocumentPath), name)
    : name;
  if (payload.uniqueSuggestedName) {
    const preferred = payload.defaultDirectory;
    const directory = typeof preferred === "string" && path.isAbsolute(preferred) &&
      (await fs.stat(preferred).catch(() => null))?.isDirectory()
      ? preferred
      : fallbackDirectory;
    defaultPath = await availableDocumentPath(directory, name);
  }
  const selected = await showSaveDialog({
    title: "保存文档",
    defaultPath,
    filters: isMw ? [{ name: "MarkWeave 文档", extensions: ["mw"] }] : [
      { name: "Markdown 文件", extensions: ["md", "markdown"] },
      { name: "文本文件", extensions: ["txt"] },
      { name: "所有文件", extensions: ["*"] },
    ],
  });
  if (selected.canceled || !selected.filePath) return null;
  if (isMw && path.extname(selected.filePath).toLowerCase() !== ".mw") return null;

  await copyMineruAssets(content, payload.sourceDocumentPath, selected.filePath);
  const chosenName = path.basename(selected.filePath).toLowerCase();
  if (payload.uniqueSuggestedName && (chosenName === path.basename(defaultPath).toLowerCase() ||
      chosenName === name.toLowerCase())) {
    const target = await writeUniqueDocument(path.dirname(selected.filePath), name, content, payload.inkBackup);
    return { path: target };
  }
  await writeDocumentContent(selected.filePath, content, payload.inkBackup);
  return { path: selected.filePath };
}

module.exports = { saveDocumentFile };
