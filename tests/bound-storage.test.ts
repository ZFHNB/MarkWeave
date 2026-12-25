import { describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  boundFolderNameForDocument,
  computePathBindingHash,
  normalizeBindingPath,
  resolveBoundBackupDir,
} from "../src/workspace/bound-storage";

const require = createRequire(import.meta.url);
const cjs = require("../electron/storage-config.cjs");

describe("bound storage path binding & config persistence", () => {
  it("matches CJS and TS path normalization and hash outputs bit-for-bit", () => {
    const samples = [
      "D:\\Notes\\项目规划\\设计.md",
      "d:/notes/项目规划/设计.md/",
      "/Users/alice/notes/readme.md",
      "C:\\Workspace\\Folder A\\README.md",
      "C:\\Workspace\\Folder B\\README.md",
    ];
    for (const sample of samples) {
      expect(normalizeBindingPath(sample)).toBe(cjs.normalizeBindingPath(sample));
      expect(computePathBindingHash(sample)).toBe(cjs.computePathBindingHash(sample));
      expect(boundFolderNameForDocument(sample)).toBe(cjs.boundFolderNameForDocument(sample));
    }
  });

  it("canonicalizes Windows drive casing and slashes to the same binding folder", () => {
    const a = boundFolderNameForDocument("D:\\Notes\\Demo.md");
    const b = boundFolderNameForDocument("d:/notes/Demo.md");
    expect(a).toBe(b);
  });

  it("isolates same-named documents in different folders cleanly", () => {
    const dirA = resolveBoundBackupDir("D:/projA/README.md", "D:/Backups");
    const dirB = resolveBoundBackupDir("D:/projB/README.md", "D:/Backups");
    expect(dirA).not.toBe(dirB);
    expect(dirA.startsWith("D:/Backups/readme-")).toBe(true);
    expect(dirB.startsWith("D:/Backups/readme-")).toBe(true);
  });

  it("persists customDefaultMwDir and customBackupDir and resolves defaults cleanly", async () => {
    const tmpUserData = await fs.mkdtemp(path.join(os.tmpdir(), "mw-storage-cfg-"));
    try {
      const initial = cjs.loadStorageConfigSync(tmpUserData);
      expect(initial.defaultMwDir).toBe(path.join(tmpUserData, "mw-documents"));
      expect(initial.backupDir).toBe(path.join(tmpUserData, "document-backups"));

      const customMw = path.join(tmpUserData, "my-drawings");
      const customBak = path.join(tmpUserData, "my-backups");
      const saved = await cjs.saveStorageConfig(tmpUserData, {
        customDefaultMwDir: customMw,
        customBackupDir: customBak,
      });
      expect(saved.defaultMwDir).toBe(customMw);
      expect(saved.backupDir).toBe(customBak);

      const reloaded = cjs.loadStorageConfigSync(tmpUserData);
      expect(reloaded.customDefaultMwDir).toBe(customMw);
      expect(reloaded.customBackupDir).toBe(customBak);

      // Reset to defaults
      const reset = await cjs.saveStorageConfig(tmpUserData, {
        customDefaultMwDir: "",
        customBackupDir: "",
      });
      expect(reset.defaultMwDir).toBe(initial.defaults.defaultMwDir);
      expect(reset.backupDir).toBe(initial.defaults.backupDir);
    } finally {
      await fs.rm(tmpUserData, { recursive: true, force: true });
    }
  });
});
