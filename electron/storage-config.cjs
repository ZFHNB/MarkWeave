"use strict";

const fsSync = require("node:fs");
const fs = require("node:fs/promises");
const path = require("node:path");

const STORAGE_CONFIG_FILE = "storage-config.json";

function normalizeBindingPath(filePath) {
  let cleaned = String(filePath || "").trim().replace(/\\/g, "/");
  if (!cleaned) return "";
  const isUnc = cleaned.startsWith("//");
  cleaned = cleaned.replace(/\/+/g, "/");
  if (isUnc && !cleaned.startsWith("//")) cleaned = `/${cleaned}`;
  if (cleaned.length > 1 && !/^[a-zA-Z]:\/$/.test(cleaned)) {
    cleaned = cleaned.replace(/\/+$/, "");
  }
  if (/^[a-zA-Z]:(?:\/|$)/.test(cleaned) || cleaned.startsWith("//")) {
    cleaned = cleaned.toLowerCase();
  }
  return cleaned;
}

function mix32(h) {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

function computePathBindingHash(filePath) {
  const canonical = normalizeBindingPath(filePath);
  const bytes = Buffer.from(canonical, "utf8");
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    h1 ^= b;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (h2 ^ (b + i)) >>> 0;
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  return mix32(h1).toString(16).padStart(8, "0") + mix32(h2).toString(16).padStart(8, "0");
}

function boundFolderNameForDocument(filePath) {
  const canonical = normalizeBindingPath(filePath);
  const base = path.posix.basename(canonical || "doc");
  const rawStem = base.replace(/\.(?:md|markdown|mdown|mkd|mw|txt)$/i, "");
  const safeStem =
    rawStem
      .replace(/[<>:"/\\|?*\x00-\x1f.\s]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32) || "doc";
  return `${safeStem}-${computePathBindingHash(filePath)}`;
}

function resolveBoundBackupDir(filePath, backupRootDir) {
  const cleanRoot = String(backupRootDir || "").trim();
  if (!cleanRoot) return "";
  return path.join(cleanRoot, boundFolderNameForDocument(filePath));
}

function defaultMwDirectory(userDataPath) {
  return path.join(userDataPath, "mw-documents");
}

function defaultBackupDirectory(userDataPath) {
  return path.join(userDataPath, "document-backups");
}

function sanitizeOptionalDir(value) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || !path.isAbsolute(trimmed)) return "";
  return path.normalize(trimmed);
}

function resolveStorageConfig(raw, userDataPath) {
  const defaults = {
    defaultMwDir: defaultMwDirectory(userDataPath),
    backupDir: defaultBackupDirectory(userDataPath),
  };
  const customDefaultMwDir = sanitizeOptionalDir(raw?.customDefaultMwDir);
  const customBackupDir = sanitizeOptionalDir(raw?.customBackupDir);
  return {
    defaultMwDir: customDefaultMwDir || defaults.defaultMwDir,
    backupDir: customBackupDir || defaults.backupDir,
    customDefaultMwDir,
    customBackupDir,
    defaults,
  };
}

function loadStorageConfigSync(userDataPath) {
  const configPath = path.join(userDataPath, STORAGE_CONFIG_FILE);
  try {
    const raw = JSON.parse(fsSync.readFileSync(configPath, "utf8"));
    return resolveStorageConfig(raw, userDataPath);
  } catch {
    return resolveStorageConfig(null, userDataPath);
  }
}

async function saveStorageConfig(userDataPath, patch) {
  const current = loadStorageConfigSync(userDataPath);
  const nextRaw = {
    customDefaultMwDir:
      patch && Object.prototype.hasOwnProperty.call(patch, "customDefaultMwDir")
        ? patch.customDefaultMwDir
        : current.customDefaultMwDir,
    customBackupDir:
      patch && Object.prototype.hasOwnProperty.call(patch, "customBackupDir")
        ? patch.customBackupDir
        : current.customBackupDir,
  };
  const resolved = resolveStorageConfig(nextRaw, userDataPath);
  const configPath = path.join(userDataPath, STORAGE_CONFIG_FILE);
  await fs.mkdir(userDataPath, { recursive: true });
  await fs.writeFile(
    configPath,
    JSON.stringify(
      {
        version: 1,
        customDefaultMwDir: resolved.customDefaultMwDir,
        customBackupDir: resolved.customBackupDir,
      },
      null,
      2
    ),
    "utf8"
  );
  return resolved;
}

module.exports = {
  STORAGE_CONFIG_FILE,
  boundFolderNameForDocument,
  computePathBindingHash,
  defaultBackupDirectory,
  defaultMwDirectory,
  loadStorageConfigSync,
  normalizeBindingPath,
  resolveBoundBackupDir,
  resolveStorageConfig,
  saveStorageConfig,
};
