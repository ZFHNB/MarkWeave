"use strict";

const fs = require("node:fs/promises");
const { COPYFILE_EXCL } = require("node:fs").constants;
const path = require("node:path");
const { createHash } = require("node:crypto");
const { setTimeout: wait } = require("node:timers/promises");

const saves = new Map();
const missing = (error) => error.code === "ENOENT";
const renameRetryDelays = [15, 40, 85, 160];
const sharingErrors = new Set(["EPERM", "EBUSY", "EACCES"]);

function inkBackupPaths(filePath) {
  if (!path.isAbsolute(filePath) || !/\.(?:md|markdown|mdown|mkd|txt|mw)$/i.test(filePath)) return null;
  const directory = path.join(path.dirname(filePath), ".markweave-history");
  const name = path.basename(filePath);
  const stem = name.length <= 200
    ? name
    : name.slice(0, 168) + "-" + createHash("sha256").update(name).digest("hex").slice(0, 16);
  return {
    directory,
    markdown: path.join(directory, stem + ".saved.md"),
    annotated: path.join(directory, stem + (/\.mw$/i.test(filePath) ? ".saved.mw" : ".mw")),
  };
}

async function readInkCompanion(filePath) {
  if (typeof filePath !== "string" || /\.mw$/i.test(filePath)) return null;
  const names = inkBackupPaths(filePath);
  if (!names) return null;
  try {
    return await fs.readFile(names.annotated, "utf8");
  } catch (error) {
    if (missing(error)) return null;
    throw error;
  }
}

async function replaceInkFile(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(from, to);
      return;
    } catch (error) {
      const delay = renameRetryDelays[attempt];
      if (delay === undefined || process.platform !== "win32" || !sharingErrors.has(error.code)) throw error;
      // A reader may briefly hold the destination open without sharing delete access on Windows.
      await wait(delay);
    }
  }
}

async function commitInkFiles(filePath, content, backup, exclusive) {
  const names = inkBackupPaths(filePath);
  if (!names || typeof backup.markdown !== "string" || typeof backup.annotated !== "string") {
    throw new TypeError("Invalid document ink backup");
  }
  await fs.mkdir(names.directory, { recursive: true });
  const stage = await fs.mkdtemp(path.join(names.directory, ".ink-save-"));
  const entries = [[names.annotated, backup.annotated], [names.markdown, backup.markdown], [filePath, content]]
    .map(([target, data], i) => ({
      target, data, next: path.join(stage, "next-" + i), previous: path.join(stage, "previous-" + i),
      existed: false, exclusive: exclusive && target === filePath,
    }));
  const committed = [];
  let preserveStage = false;
  try {
    for (const entry of entries) {
      if (!entry.exclusive) {
        try {
          await fs.copyFile(entry.target, entry.previous);
          entry.existed = true;
        } catch (error) {
          if (!missing(error)) throw error;
        }
      }
      await fs.writeFile(entry.next, entry.data, "utf8");
    }
    for (const entry of entries) {
      if (entry.exclusive) await fs.copyFile(entry.next, entry.target, COPYFILE_EXCL);
      else await replaceInkFile(entry.next, entry.target);
      committed.push(entry);
    }
  } catch (error) {
    const errors = [error];
    for (const entry of committed.reverse()) {
      try {
        if (entry.existed) await replaceInkFile(entry.previous, entry.target);
        else await fs.unlink(entry.target);
      } catch (restoreError) {
        errors.push(restoreError);
      }
    }
    if (errors.length > 1) {
      preserveStage = true;
      throw new AggregateError(errors, "保存回滚不完整，原文件副本留在 " + stage);
    }
    throw error;
  } finally {
    if (!preserveStage) {
      await Promise.allSettled(entries.flatMap((entry) => [fs.unlink(entry.next), fs.unlink(entry.previous)]));
      await fs.rmdir(stage).catch(() => {});
    }
  }
}

/** Saves and application renames that touch a path publish in call order. */
async function queueDocumentWrite(paths, write) {
  const keys = new Set(paths.map((filePath) => {
    const normalized = path.resolve(filePath);
    return process.platform === "win32" ? normalized.toLowerCase() : normalized;
  }));
  const before = [...keys].flatMap((key) => saves.has(key) ? [saves.get(key).catch(() => {})] : []);
  const task = Promise.all(before).then(write);
  for (const key of keys) saves.set(key, task);
  try {
    return await task;
  } finally {
    for (const key of keys) {
      if (saves.get(key) === task) saves.delete(key);
    }
  }
}

function writeDocumentContent(filePath, content, backup, { exclusive = false } = {}) {
  return queueDocumentWrite([filePath], async () => {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    if (backup) await commitInkFiles(filePath, content, backup, exclusive);
    else await fs.writeFile(filePath, content, "utf8");
  });
}

function statIfPresent(target) {
  return fs.lstat(target, { bigint: true }).catch((error) => {
    if (missing(error)) return null;
    throw error;
  });
}

async function checkRenameTarget(from, to, source) {
  const target = await statIfPresent(to);
  const caseOnly = from.toLowerCase() === to.toLowerCase();
  const same = target && caseOnly && source.ino && target.ino === source.ino && target.dev === source.dev;
  if (target && !same) throw Object.assign(new Error("目标文件已存在"), { code: "EEXIST" });
}

function renameDocumentWithInk(from, to) {
  return queueDocumentWrite([from, to], async () => {
    const source = await fs.lstat(from, { bigint: true });
    await checkRenameTarget(from, to, source);
    const oldNames = source.isFile() ? inkBackupPaths(from) : null;
    const newNames = oldNames ? inkBackupPaths(to) : null;
    const moves = [];
    if (oldNames && newNames) {
      for (const kind of ["annotated", "markdown"]) {
        const oldPath = oldNames[kind];
        const newPath = newNames[kind];
        const stat = oldPath === newPath ? null : await statIfPresent(oldPath);
        if (!stat?.isFile()) continue;
        await checkRenameTarget(oldPath, newPath, stat);
        moves.push([oldPath, newPath]);
      }
      if (moves.length) await fs.mkdir(newNames.directory, { recursive: true });
    }
    const moved = [];
    try {
      for (const [oldPath, newPath] of moves) {
        await fs.rename(oldPath, newPath);
        moved.push([oldPath, newPath]);
      }
      await fs.rename(from, to);
    } catch (error) {
      for (const [oldPath, newPath] of moved.reverse()) {
        try {
          await fs.rename(newPath, oldPath);
        } catch (restoreError) {
          console.error("恢复笔迹备份文件名失败:", restoreError);
        }
      }
      throw error;
    }
  });
}

module.exports = { readInkCompanion, writeDocumentContent, renameDocumentWithInk, inkBackupPaths };
