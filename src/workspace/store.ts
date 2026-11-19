export const WORKSPACE_STORAGE_KEY = "markweave.workspace.v1";

export interface StoredDocument {
  id: string;
  title: string;
  content: string;
  updatedAt: number;
  dirty: boolean;
  filePath?: string;
  /**
   * 上次与磁盘一致时的编辑器内容（归一化后）。
   *
   * 不能用 `content` 直接和磁盘原文比较：Markdown 往返序列化会规范化
   * 末尾换行、列表缩进等写法，字符串必然不相等，文档一打开就被标成
   * "有未保存修改"。这里记录"载入那一刻编辑器给出的内容"作为基线，
   * 只有真正偏离基线才算脏。
   */
  savedContent?: string;
}

export interface WorkspaceStateV1 {
  version: 1;
  documents: StoredDocument[];
  activeDocId: string;
  savedAt: number;
}

function generateId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `doc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createDocument(
  title?: string,
  content?: string,
  now?: number,
  filePath?: string
): StoredDocument {
  const initialContent = content ?? "";
  return {
    id: generateId(),
    title: title ?? "未命名.md",
    content: initialContent,
    updatedAt: now ?? Date.now(),
    dirty: false,
    ...(filePath !== undefined ? { filePath } : {}),
    // 建立基线：内置示例文档（欢迎页等）自带内容但没有磁盘路径，
    // 若没有基线，关窗时会被当成"未保存的新文档"而反复弹提示。
    savedContent: initialContent,
  };
}

export function createWorkspace(
  documents: StoredDocument[],
  activeDocId: string,
  now?: number
): WorkspaceStateV1 {
  return {
    version: 1,
    documents,
    activeDocId,
    savedAt: now ?? Date.now(),
  };
}

export function serializeWorkspace(state: WorkspaceStateV1): string {
  return JSON.stringify(state);
}

export function parseWorkspace(raw: string | null): WorkspaceStateV1 | null {
  if (!raw || typeof raw !== "string") {
    return null;
  }
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return null;
    }
    if (data.version !== 1) {
      return null;
    }
    if (!Array.isArray(data.documents)) {
      return null;
    }
    if (typeof data.activeDocId !== "string") {
      return null;
    }
    if (typeof data.savedAt !== "number") {
      return null;
    }
    for (const doc of data.documents) {
      if (!doc || typeof doc !== "object" || Array.isArray(doc)) {
        return null;
      }
      if (
        typeof doc.id !== "string" ||
        typeof doc.title !== "string" ||
        typeof doc.content !== "string" ||
        typeof doc.updatedAt !== "number" ||
        typeof doc.dirty !== "boolean"
      ) {
        return null;
      }
      if (doc.filePath !== undefined && typeof doc.filePath !== "string") {
        return null;
      }
      if (doc.savedContent !== undefined && typeof doc.savedContent !== "string") {
        return null;
      }
    }
    return data as WorkspaceStateV1;
  } catch {
    return null;
  }
}

export function loadWorkspace(
  storage: Storage,
  fallback: WorkspaceStateV1
): WorkspaceStateV1 {
  try {
    const raw = storage.getItem(WORKSPACE_STORAGE_KEY);
    const parsed = parseWorkspace(raw);
    return parsed !== null ? parsed : fallback;
  } catch {
    return fallback;
  }
}

export function saveWorkspace(
  state: WorkspaceStateV1,
  storage: Storage
): void {
  const serialized = serializeWorkspace(state);
  storage.setItem(WORKSPACE_STORAGE_KEY, serialized);
}

export function uniqueTitle(
  documents: StoredDocument[],
  baseTitle: string
): string {
  const existingTitles = new Set(documents.map((d) => d.title));
  if (!existingTitles.has(baseTitle)) {
    return baseTitle;
  }

  const hasMdExt = /\.md$/i.test(baseTitle);
  const baseName = hasMdExt ? baseTitle.slice(0, -3) : baseTitle;
  let index = 2;
  while (true) {
    const candidate = `${baseName} (${index}).md`;
    if (!existingTitles.has(candidate)) {
      return candidate;
    }
    index++;
  }
}
