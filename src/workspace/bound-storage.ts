/**
 * 与 electron/storage-config.cjs 严格对齐的文档绑定存储路径计算（纯逻辑，不依赖 Node fs）。
 */

export interface DesktopStorageConfig {
  defaultMwDir: string;
  backupDir: string;
  customDefaultMwDir: string;
  customBackupDir: string;
  defaults: {
    defaultMwDir: string;
    backupDir: string;
  };
}

export function normalizeBindingPath(filePath: string): string {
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

function mix32(h: number): number {
  let x = h >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x85ebca6b);
  x ^= x >>> 13;
  x = Math.imul(x, 0xc2b2ae35);
  x ^= x >>> 16;
  return x >>> 0;
}

export function computePathBindingHash(filePath: string): string {
  const canonical = normalizeBindingPath(filePath);
  const bytes = new TextEncoder().encode(canonical);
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

export function boundFolderNameForDocument(filePath: string): string {
  const canonical = normalizeBindingPath(filePath);
  const base = canonical.split("/").filter(Boolean).pop() || "doc";
  const rawStem = base.replace(/\.(?:md|markdown|mdown|mkd|mw|txt)$/i, "");
  const safeStem =
    rawStem
      .replace(/[<>:"/\\|?*\x00-\x1f.\s]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 32) || "doc";
  return `${safeStem}-${computePathBindingHash(filePath)}`;
}

export function resolveBoundBackupDir(filePath: string, backupRootDir: string): string {
  const cleanRoot = backupRootDir.trim().replace(/\\/g, "/").replace(/\/+$/, "");
  if (!cleanRoot) return "";
  return `${cleanRoot}/${boundFolderNameForDocument(filePath)}`;
}
