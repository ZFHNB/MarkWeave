// @vitest-environment node
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const fs = require("node:fs/promises") as typeof import("node:fs/promises");
const { saveDocumentFile } = require("../electron/document-save.cjs");
const { inkBackupPaths, readInkCompanion, renameDocumentWithInk } = require("../electron/document-ink-storage.cjs");

let folder: string;
beforeEach(async () => {
  folder = await fs.mkdtemp(path.join(process.env.MARKWEAVE_INK_TEST_TMP ?? os.tmpdir(), "markweave-ink-"));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(folder, { recursive: true, force: true });
});

function snapshot(text: string) {
  const markdown = "# " + text + "\n";
  const annotated = markdown + "\n```mw-ink\n" + JSON.stringify({ version: 1, strokes: [] }) + "\n```\n";
  return { markdown, annotated };
}

function save(file: string, inkBackup: ReturnType<typeof snapshot>, dialog = vi.fn(), format?: "mw") {
  return saveDocumentFile({
    path: file, content: format === "mw" ? inkBackup.annotated : inkBackup.markdown, inkBackup, format,
  }, dialog, folder);
}

function saveUnnamed(inkBackup: ReturnType<typeof snapshot>, dialog: ReturnType<typeof vi.fn>) {
  return saveDocumentFile({
    content: inkBackup.annotated, inkBackup, format: "mw", suggestedName: "新建文档.mw", uniqueSuggestedName: true,
  }, dialog, folder);
}

describe("native ink backups", () => {
  it("publishes concurrent saves in order without asking for another file path", async () => {
    const target = path.join(folder, "笔记.md");
    const dialog = vi.fn();
    const first = snapshot("第一次保存");
    const latest = snapshot("自动保存");
    const write = fs.rename.bind(fs);
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    let firstReady!: () => void;
    const firstReachedPrimary = new Promise<void>((resolve) => { firstReady = resolve; });
    let paused = false;
    vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (to === target && !paused) {
        paused = true;
        firstReady();
        await blocked;
      }
      await write(from, to);
    });

    const initialSave = save(target, first, dialog);
    const timedSave = save(target, latest, dialog);
    const settled = Promise.allSettled([initialSave, timedSave]);
    try {
      await Promise.race([firstReachedPrimary, initialSave]);
      expect(await readInkCompanion(target)).toBe(first.annotated);
    } finally {
      release();
      for (const result of await settled) {
        if (result.status === "rejected") throw result.reason;
      }
    }

    const { markdown, annotated } = inkBackupPaths(target);
    expect(path.relative(folder, annotated)).toBe(path.join(".markweave-history", "笔记.md.mw"));
    expect(await fs.readFile(target, "utf8")).toBe(latest.markdown);
    expect(await fs.readFile(markdown, "utf8")).toBe(latest.markdown);
    expect(await readInkCompanion(target)).toBe(latest.annotated);
    expect(dialog).not.toHaveBeenCalled();
  });

  it("restores both backups when replacing the primary fails after publishing the companions", async () => {
    const target = path.join(folder, "notes.md");
    const original = snapshot("原文");
    await save(target, original);
    const rename = fs.rename.bind(fs);
    let attempts = 0;
    vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (to === target) {
        attempts++;
        throw Object.assign(new Error("locked"), { code: "EPERM" });
      }
      await rename(from, to);
    });
    await expect(save(target, snapshot("新文"))).rejects.toThrow("locked");
    expect(attempts).toBe(process.platform === "win32" ? 5 : 1);
    expect(await fs.readFile(target, "utf8")).toBe(original.markdown);
    expect(await fs.readFile(inkBackupPaths(target).markdown, "utf8")).toBe(original.markdown);
    expect(await readInkCompanion(target)).toBe(original.annotated);
  });

  it.runIf(process.platform === "win32")("recovers from a transient sharing lock on the annotated backup", async () => {
    const target = path.join(folder, "notes.md");
    const history = inkBackupPaths(target);
    const original = snapshot("原文");
    const updated = snapshot("自动保存");
    await save(target, original);
    const rename = fs.rename.bind(fs);
    let attempts = 0;
    vi.spyOn(fs, "rename").mockImplementation(async (from, to) => {
      if (to === history.annotated && ++attempts <= 2) {
        throw Object.assign(new Error("sharing violation"), { code: "EPERM" });
      }
      await rename(from, to);
    });

    await expect(save(target, updated)).resolves.toEqual({ path: target });
    expect(attempts).toBe(3);
    expect(await fs.readFile(target, "utf8")).toBe(updated.markdown);
    expect(await fs.readFile(history.markdown, "utf8")).toBe(updated.markdown);
    expect(await readInkCompanion(target)).toBe(updated.annotated);
  });

  it("keeps a standalone .mw and its plain and annotated backups in sync", async () => {
    const target = path.join(folder, "笔记.mw");
    const saved = snapshot("独立绘图文档");
    await save(target, saved, undefined, "mw");
    const { markdown, annotated } = inkBackupPaths(target);
    expect(await fs.readFile(target, "utf8")).toBe(saved.annotated);
    expect(await fs.readFile(annotated, "utf8")).toBe(saved.annotated);
    expect(await fs.readFile(markdown, "utf8")).toBe(saved.markdown);
    expect(await readInkCompanion(target)).toBeNull();
  });

  it("leaves no first-save .mw when its history directory cannot be created", async () => {
    const target = path.join(folder, "新建文档.mw");
    const historyBlocker = path.dirname(inkBackupPaths(target).markdown);
    await fs.writeFile(historyBlocker, "existing file", "utf8");
    const dialog = vi.fn().mockResolvedValue({ canceled: false, filePath: target });

    await expect(saveUnnamed(snapshot("首次保存"), dialog)).rejects.toThrow();
    expect(await fs.readdir(folder)).toEqual([path.basename(historyBlocker)]);
    expect(await fs.readFile(historyBlocker, "utf8")).toBe("existing file");
    expect(dialog).toHaveBeenCalledOnce();
  });

  it("retries an occupied first-save name without replacing the competing document or its history", async () => {
    const target = path.join(folder, "新建文档.mw");
    const numbered = path.join(folder, "新建文档 (1).mw");
    const existing = snapshot("先占用同名文件");
    const incoming = snapshot("新文档及批注");
    const existingHistory = inkBackupPaths(target);
    await fs.mkdir(existingHistory.directory);
    await fs.writeFile(existingHistory.annotated, existing.annotated, "utf8");
    await fs.writeFile(existingHistory.markdown, existing.markdown, "utf8");
    const copyFile = fs.copyFile.bind(fs);
    vi.spyOn(fs, "copyFile").mockImplementation(async (from, to, mode) => {
      if (to === target) await fs.writeFile(target, existing.annotated, { encoding: "utf8", flag: "wx" });
      return copyFile(from, to, mode);
    });
    const dialog = vi.fn().mockResolvedValue({ canceled: false, filePath: target });

    await expect(saveUnnamed(incoming, dialog)).resolves.toEqual({ path: numbered });
    expect(await fs.readFile(target, "utf8")).toBe(existing.annotated);
    expect(await fs.readFile(existingHistory.annotated, "utf8")).toBe(existing.annotated);
    expect(await fs.readFile(existingHistory.markdown, "utf8")).toBe(existing.markdown);
    const numberedHistory = inkBackupPaths(numbered);
    expect(await fs.readFile(numbered, "utf8")).toBe(incoming.annotated);
    expect(await fs.readFile(numberedHistory.annotated, "utf8")).toBe(incoming.annotated);
    expect(await fs.readFile(numberedHistory.markdown, "utf8")).toBe(incoming.markdown);
    expect(dialog).toHaveBeenCalledOnce();
  });

  it("moves the companion and the plain copy when the app moves the document", async () => {
    const original = path.join(folder, "notes.md");
    const otherDirectory = path.join(folder, "renamed");
    const target = path.join(otherDirectory, "renamed.md");
    const saved = snapshot("移动后的笔记");
    await fs.mkdir(otherDirectory);
    await save(original, saved);
    await renameDocumentWithInk(original, target);
    expect(await fs.readFile(target, "utf8")).toBe(saved.markdown);
    expect(await fs.readFile(inkBackupPaths(target).markdown, "utf8")).toBe(saved.markdown);
    expect(await readInkCompanion(target)).toBe(saved.annotated);
    expect(await readInkCompanion(original)).toBeNull();
  });

  it("stores bound ink companions in configured backupDir without creating sibling .markweave-history", async () => {
    const { writeDocumentContent } = require("../electron/document-ink-storage.cjs");
    const docsA = path.join(folder, "dirA");
    const docsB = path.join(folder, "dirB");
    const backupRoot = path.join(folder, "central-backups");
    const noteA = path.join(docsA, "README.md");
    const noteB = path.join(docsB, "README.md");
    const snapA = snapshot("目录A的笔记");
    const snapB = snapshot("目录B的笔记");

    await writeDocumentContent(noteA, snapA.markdown, snapA, { backupDir: backupRoot });
    await writeDocumentContent(noteB, snapB.markdown, snapB, { backupDir: backupRoot });

    // .md 所在目录完全干净，不再产生 .markweave-history 或杂散 .mw 文件
    expect(await fs.readdir(docsA)).toEqual(["README.md"]);
    expect(await fs.readdir(docsB)).toEqual(["README.md"]);

    const boundA = inkBackupPaths(noteA, { backupDir: backupRoot });
    const boundB = inkBackupPaths(noteB, { backupDir: backupRoot });
    expect(boundA.directory).not.toBe(boundB.directory);
    expect(JSON.parse(await fs.readFile(boundA.bindingMetaPath, "utf8")).sourcePath).toBe(noteA);
    expect(JSON.parse(await fs.readFile(boundB.bindingMetaPath, "utf8")).sourcePath).toBe(noteB);
    expect(await readInkCompanion(noteA, { backupDir: backupRoot })).toBe(snapA.annotated);
    expect(await readInkCompanion(noteB, { backupDir: backupRoot })).toBe(snapB.annotated);
  });

  it("falls back to reading legacy sibling .markweave-history companions and defaults new .mw saves to defaultMwDir", async () => {
    const legacyDoc = path.join(folder, "legacy", "note.md");
    const backupRoot = path.join(folder, "central-backups");
    const mwStore = path.join(folder, "mw-store");
    const legacySnap = snapshot("旧版同级历史笔迹");

    await save(legacyDoc, legacySnap);
    expect(await readInkCompanion(legacyDoc, { backupDir: backupRoot })).toBe(legacySnap.annotated);

    const movedDoc = path.join(folder, "legacy", "migrated.md");
    await renameDocumentWithInk(legacyDoc, movedDoc, { backupDir: backupRoot });
    expect(await readInkCompanion(movedDoc, { backupDir: backupRoot })).toBe(legacySnap.annotated);
    expect(await fs.readFile(inkBackupPaths(movedDoc, { backupDir: backupRoot }).markdown, "utf8")).toBe(
      legacySnap.markdown
    );

    const dialog = vi.fn().mockResolvedValue({ canceled: true });
    await saveDocumentFile(
      {
        content: legacySnap.annotated,
        inkBackup: legacySnap,
        format: "mw",
        suggestedName: "画布.mw",
        sourceDocumentPath: legacyDoc,
      },
      dialog,
      folder,
      { defaultMwDir: mwStore, backupDir: backupRoot }
    );
    expect(dialog).toHaveBeenCalledWith(
      expect.objectContaining({ defaultPath: path.join(mwStore, "画布.mw") })
    );
  });
});
