/**
 * Web 端（无 Electron 桌面文件系统）与临时草稿下的 UML 图形存储。
 *
 * 将 `.uml.json` 以相对路径键（如 `diagrams/diagram.uml.json`）暂存于内存
 * 并在可用时同步写入 localStorage，使 Web 用户也能零门槛创建、预览、编辑与重开 UML 画布。
 */

const WEB_UML_STORAGE_KEY = "markweave.web.uml.v1";

const memoryStore = new Map<string, string>();

function normalizeKey(rawPath: string): string {
  return rawPath.replace(/\\/g, "/").replace(/^\.\//, "").trim();
}

function readPersistedMap(): Record<string, string> {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(WEB_UML_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, string>)
      : {};
  } catch {
    return {};
  }
}

function writePersistedMap(map: Record<string, string>): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(WEB_UML_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 忽略配额异常，至少保留内存态可用
  }
}

export function isWebUmlPath(src: string): boolean {
  return /\.uml\.json(?:[?#].*)?$/i.test((src || "").trim());
}

export function readWebUmlDiagram(relativePath: string): string | null {
  const key = normalizeKey(relativePath);
  if (!key) return null;
  const mem = memoryStore.get(key);
  if (typeof mem === "string") return mem;
  const persisted = readPersistedMap()[key];
  if (typeof persisted === "string") {
    memoryStore.set(key, persisted);
    return persisted;
  }
  return null;
}

export function writeWebUmlDiagram(relativePath: string, content: string): void {
  const key = normalizeKey(relativePath);
  if (!key) return;
  memoryStore.set(key, content);
  const next = readPersistedMap();
  next[key] = content;
  writePersistedMap(next);
}

export function hasWebUmlDiagram(relativePath: string): boolean {
  return readWebUmlDiagram(relativePath) !== null;
}
