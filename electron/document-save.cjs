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

async function writeUniqueDocument(directory, name, content, inkBackup, backupDir = "") {
  while (true) {
    const target = await availableDocumentPath(directory, name);
    try {
      if (inkBackup) await writeDocumentContent(target, content, inkBackup, { exclusive: true, backupDir });
      else await fs.writeFile(target, content, { encoding: "utf8", flag: "wx" });
      return target;
    } catch (error) {
      if (error.code !== "EEXIST" || (inkBackup && error.dest !== target)) throw error;
    }
  }
}

async function saveDocumentFile(payload, showSaveDialog, fallbackDirectory, storageOptions = {}) {
  const content = payload.content ?? "";
  const isMw = payload.format === "mw";
  const backupDir = typeof storageOptions.backupDir === "string" ? storageOptions.backupDir : "";

  if (payload.path) {
    if (isMw && path.extname(payload.path).toLowerCase() !== ".mw") return null;
    await writeDocumentContent(payload.path, content, payload.inkBackup, { backupDir });
    return { path: payload.path };
  }

  const suggested = path.basename(payload.suggestedName || (isMw ? "Untitled.mw" : "Untitled.md"));
  const name = isMw && path.extname(suggested).toLowerCase() !== ".mw"
    ? `${path.parse(suggested).name}.mw`
    : suggested;

  const preferredMwDir =
    isMw
      ? (typeof payload.defaultMwDir === "string" && path.isAbsolute(payload.defaultMwDir)
          ? payload.defaultMwDir
          : typeof storageOptions.defaultMwDir === "string" && path.isAbsolute(storageOptions.defaultMwDir)
          ? storageOptions.defaultMwDir
          : "")
      : "";

  let defaultPath = name;
  if (isMw && preferredMwDir) {
    await fs.mkdir(preferredMwDir, { recursive: true }).catch(() => {});
    defaultPath = payload.uniqueSuggestedName
      ? await availableDocumentPath(preferredMwDir, name)
      : path.join(preferredMwDir, name);
  } else if (isMw && payload.sourceDocumentPath && path.isAbsolute(payload.sourceDocumentPath)) {
    defaultPath = path.join(path.dirname(payload.sourceDocumentPath), name);
  } else if (payload.uniqueSuggestedName) {
    const preferred = payload.defaultDirectory;
    const directory = typeof preferred === "string" && path.isAbsolute(preferred) &&
      (await fs.stat(preferred).catch(() => null))?.isDirectory()
      ? preferred
      : fallbackDirectory;
    defaultPath = await availableDocumentPath(directory, name);
  } else if (typeof payload.defaultDirectory === "string" && path.isAbsolute(payload.defaultDirectory) &&
      (await fs.stat(payload.defaultDirectory).catch(() => null))?.isDirectory()) {
    defaultPath = path.join(payload.defaultDirectory, name);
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
    const target = await writeUniqueDocument(path.dirname(selected.filePath), name, content, payload.inkBackup, backupDir);
    return { path: target };
  }
  await writeDocumentContent(selected.filePath, content, payload.inkBackup, { backupDir });
  return { path: selected.filePath };
}

// Derive the automatic destination here. The renderer can never choose a
// replacement path, even when a second translation finishes at the same time.
async function saveTranslation({ source, content, title, saveAs, reading }, showSaveDialog) {
  if (typeof content !== "string" || !content.trim()) throw new Error("译文为空");
  if (source && (typeof source !== "string" || !path.isAbsolute(source) || !/\.(?:md|markdown|mdown|mkd|mw|txt)$/i.test(source))) {
    throw new Error("无效的原文路径");
  }
  const stem = path.parse(source || title || "文献").name.replace(/[\\/:*?"<>|\r\n]/g, "-") || "文献";
  const name = stem + (reading === true ? "-阅读稿.md" : "-译文.md");
  if (saveAs || !source) {
    const selected = await showSaveDialog({
      title: "另存译文（自动避开重名）", defaultPath: name,
      filters: [{ name: "Markdown 文件", extensions: ["md"] }],
    });
    if (selected.canceled || !selected.filePath) return null;
    if (!/\.md$/i.test(selected.filePath)) throw new Error("请使用 Markdown 扩展名");
    const target = selected.filePath;
    if (source) await copyMineruAssets(content, source, target);
    return { path: await writeUniqueDocument(path.dirname(target), path.basename(target), content) };
  }
  if (!(await fs.stat(source)).isFile()) throw new Error("原文不存在");
  return { path: await writeUniqueDocument(path.dirname(source), name, content) };
}

module.exports = { saveDocumentFile, saveTranslation };
