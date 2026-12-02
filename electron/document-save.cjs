"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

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

async function writeUniqueDocument(directory, name, content) {
  while (true) {
    const target = await availableDocumentPath(directory, name);
    try {
      await fs.writeFile(target, content, { encoding: "utf8", flag: "wx" });
      return target;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
}

async function saveDocumentFile(payload, showSaveDialog, fallbackDirectory) {
  const content = payload.content ?? "";
  if (payload.path) {
    await fs.writeFile(payload.path, content, "utf8");
    return { path: payload.path };
  }

  const name = path.basename(payload.suggestedName || "Untitled.md");
  let defaultPath = name;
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
    filters: [
      { name: "Markdown 文件", extensions: ["md", "markdown"] },
      { name: "文本文件", extensions: ["txt"] },
      { name: "所有文件", extensions: ["*"] },
    ],
  });
  if (selected.canceled || !selected.filePath) return null;

  const chosenName = path.basename(selected.filePath).toLowerCase();
  if (payload.uniqueSuggestedName && (chosenName === path.basename(defaultPath).toLowerCase() ||
      chosenName === name.toLowerCase())) {
    return { path: await writeUniqueDocument(path.dirname(selected.filePath), name, content) };
  }
  await fs.writeFile(selected.filePath, content, "utf8");
  return { path: selected.filePath };
}

module.exports = { saveDocumentFile };
