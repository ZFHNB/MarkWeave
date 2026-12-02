"use strict";

const fs = require("node:fs");
const path = require("node:path");

/**
 * 把旧数据目录里的文件复制到新位置。
 *
 * 只补缺、不覆盖：新位置已有的文件优先（说明用户已经在用新位置了）。
 * 迁移完不删除旧目录，万一有遗漏用户还能自己找回来。
 */
function migrateLegacyData(legacyDir, targetDir) {
  if (!fs.existsSync(legacyDir)) return;
  if (path.resolve(legacyDir) === path.resolve(targetDir)) return;

  const entries = fs.readdirSync(legacyDir, { withFileTypes: true });
  if (entries.length === 0) return;

  fs.mkdirSync(targetDir, { recursive: true });

  let copied = 0;
  const copyEntry = (from, to) => {
    const stat = fs.statSync(from);
    if (stat.isDirectory()) {
      fs.mkdirSync(to, { recursive: true });
      for (const child of fs.readdirSync(from)) {
        copyEntry(path.join(from, child), path.join(to, child));
      }
      return;
    }
    // 新位置已有同名的就不动
    if (fs.existsSync(to)) return;
    fs.copyFileSync(from, to);
    copied += 1;
  };

  // Chromium 数据库是一组文件，不能从另一个资料目录补齐数据库内部文件。
  const profileStores = new Set(["Local Storage", "Session Storage", "IndexedDB", "Service Worker"]);
  for (const entry of entries) {
    const dest = path.join(targetDir, entry.name);
    if (profileStores.has(entry.name) && fs.existsSync(dest)) continue;
    copyEntry(path.join(legacyDir, entry.name), dest);
  }

  if (copied > 0) {
    console.log(`Migrated ${copied} legacy data file(s) to ${targetDir}`);
  }
}

module.exports = { migrateLegacyData };
