/**
 * 文件树、侧栏目录收纳、拖拽排序与快速打开所需的纯逻辑（不依赖 DOM / Electron），便于单元测试。
 */
import { fuzzyTextScore } from "../search/fuzzy";

export interface FileTreeNode {
  name: string;
  path: string;
  type: "file" | "folder";
  children?: FileTreeNode[];
  size?: number;
  mtime?: number;
  diskPath?: string;
  fileCount?: number;
}

export interface FlatFile {
  name: string;
  path: string;
  relativePath: string;
  size?: number;
  mtime?: number;
}

export type SortMode =
  | "name-asc"
  | "name-desc"
  | "mtime-asc"
  | "mtime-desc"
  | "natural-asc"
  | "natural-desc";

export const DOC_ORGANIZER_STORAGE_KEY = "markweave.doc_organizer.v1";
export const WORKSPACE_TREE_ORDER_STORAGE_KEY = "markweave.workspace_tree_order.v1";

export interface DocFolderGroup {
  id: string;
  name: string;
  docIds: string[];
}

export interface DocOrganizerState {
  groups: DocFolderGroup[];
  /** 根层级有序条目 token：`group:<groupId>` 或 `doc:<docId>` */
  rootOrder: string[];
  /** 被折叠的键值：`ws:<relPath>` / `group:<groupId>` / `sec:workspace` / `sec:docs` */
  collapsedKeys: string[];
}

export type OrganizerPlacement = "before" | "after" | "inside";

function defaultCompareNodes(a: FileTreeNode, b: FileTreeNode): number {
  if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
  return a.name.localeCompare(b.name, "zh-Hans-CN", { numeric: true });
}

function sortFolderChildren(
  nodes: FileTreeNode[],
  parentPath: string,
  customOrder?: Record<string, string[]>
): FileTreeNode[] {
  const preferred = customOrder?.[parentPath];
  const rank = new Map<string, number>();
  if (Array.isArray(preferred)) {
    preferred.forEach((key, index) => {
      if (typeof key === "string" && !rank.has(key)) rank.set(key, index);
    });
  }

  return [...nodes].sort((a, b) => {
    const ra = rank.get(a.path);
    const rb = rank.get(b.path);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return defaultCompareNodes(a, b);
  });
}

function finalizeTree(
  nodes: FileTreeNode[],
  parentPath: string,
  customOrder?: Record<string, string[]>
): { sorted: FileTreeNode[]; totalFiles: number } {
  let totalFiles = 0;
  const processed = nodes.map((node) => {
    if (node.type === "folder") {
      const { sorted, totalFiles: subFiles } = finalizeTree(
        node.children ?? [],
        node.path,
        customOrder
      );
      totalFiles += subFiles;
      return {
        ...node,
        children: sorted,
        fileCount: subFiles,
      };
    }
    totalFiles += 1;
    return node;
  });

  return {
    sorted: sortFolderChildren(processed, parentPath, customOrder),
    totalFiles,
  };
}

/** 把扁平的路径列表构建成可折叠的文件树（可选支持同级自定义拖拽排序） */
export function buildFileTree(
  files: FileTreeNode[],
  customOrder?: Record<string, string[]>
): FileTreeNode[] {
  const root: FileTreeNode[] = [];
  const folders = new Map<string, FileTreeNode>();

  const sorted = [...files].sort(defaultCompareNodes);

  for (const entry of sorted) {
    const parts = entry.path.replace(/\\/g, "/").split("/").filter(Boolean);
    if (!parts.length) continue;
    let current = root;
    let prefix = "";

    for (let i = 0; i < parts.length - 1; i++) {
      prefix = prefix ? `${prefix}/${parts[i]}` : parts[i];
      let folder = folders.get(prefix);
      if (!folder) {
        folder = { name: parts[i], path: prefix, type: "folder", children: [] };
        folders.set(prefix, folder);
        current.push(folder);
      }
      current = folder.children!;
    }

    current.push({ ...entry, name: parts[parts.length - 1] });
  }

  return finalizeTree(root, "", customOrder).sorted;
}

/** 把打开磁盘目录扫描得到的 FlatFile[] 构建为可折叠树 */
export function buildWorkspaceFolderTree(
  files: readonly FlatFile[],
  customOrder?: Record<string, string[]>
): FileTreeNode[] {
  const nodes: FileTreeNode[] = files.map((file) => ({
    name: file.name,
    path: file.relativePath || file.name,
    diskPath: file.path,
    type: "file",
    size: file.size,
    mtime: file.mtime,
  }));
  return buildFileTree(nodes, customOrder);
}

/** 在同一层级数组内把 draggedKey 移到 targetKey 的前面或后面 */
export function reorderSiblingKeys(
  currentKeys: readonly string[],
  draggedKey: string,
  targetKey: string,
  placement: "before" | "after"
): string[] {
  if (draggedKey === targetKey) return [...currentKeys];
  const from = currentKeys.indexOf(draggedKey);
  const targetIdx = currentKeys.indexOf(targetKey);
  if (from < 0 || targetIdx < 0) return [...currentKeys];

  const remaining = currentKeys.filter((key) => key !== draggedKey);
  const newTargetIdx = remaining.indexOf(targetKey);
  const insertAt = placement === "before" ? newTargetIdx : newTargetIdx + 1;
  remaining.splice(insertAt, 0, draggedKey);
  return remaining;
}

export function createEmptyOrganizerState(): DocOrganizerState {
  return {
    groups: [],
    rootOrder: [],
    collapsedKeys: [],
  };
}

function generateGroupId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `grp-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `grp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** 归一化侧栏目录收纳状态，剔除无效 docId 并补充新出现的文档 */
export function normalizeDocOrganizerState(
  raw: unknown,
  validDocIds: readonly string[]
): DocOrganizerState {
  const validSet = new Set(validDocIds);
  const assignedDocs = new Set<string>();
  const source = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Partial<DocOrganizerState>;

  const groups: DocFolderGroup[] = [];
  const seenGroupIds = new Set<string>();
  if (Array.isArray(source.groups)) {
    for (const rawGroup of source.groups) {
      if (!rawGroup || typeof rawGroup !== "object") continue;
      const id = typeof rawGroup.id === "string" ? rawGroup.id.trim() : "";
      const name = typeof rawGroup.name === "string" ? rawGroup.name.trim() : "";
      if (!id || !name || seenGroupIds.has(id)) continue;
      seenGroupIds.add(id);
      const docIds: string[] = [];
      if (Array.isArray(rawGroup.docIds)) {
        for (const docId of rawGroup.docIds) {
          if (typeof docId === "string" && validSet.has(docId) && !assignedDocs.has(docId)) {
            assignedDocs.add(docId);
            docIds.push(docId);
          }
        }
      }
      groups.push({ id, name, docIds });
    }
  }

  const rootOrder: string[] = [];
  const seenTokens = new Set<string>();
  if (Array.isArray(source.rootOrder)) {
    for (const token of source.rootOrder) {
      if (typeof token !== "string" || seenTokens.has(token)) continue;
      if (token.startsWith("group:")) {
        const gid = token.slice("group:".length);
        if (seenGroupIds.has(gid)) {
          seenTokens.add(token);
          rootOrder.push(token);
        }
      } else if (token.startsWith("doc:")) {
        const did = token.slice("doc:".length);
        if (validSet.has(did) && !assignedDocs.has(did)) {
          seenTokens.add(token);
          rootOrder.push(token);
        }
      }
    }
  }

  for (const group of groups) {
    const token = `group:${group.id}`;
    if (!seenTokens.has(token)) {
      seenTokens.add(token);
      rootOrder.push(token);
    }
  }

  for (const docId of validDocIds) {
    if (assignedDocs.has(docId)) continue;
    const token = `doc:${docId}`;
    if (!seenTokens.has(token)) {
      seenTokens.add(token);
      rootOrder.push(token);
    }
  }

  const collapsedKeys: string[] = [];
  const seenCollapsed = new Set<string>();
  if (Array.isArray(source.collapsedKeys)) {
    for (const key of source.collapsedKeys) {
      if (typeof key !== "string" || !key || seenCollapsed.has(key)) continue;
      seenCollapsed.add(key);
      collapsedKeys.push(key);
    }
  }

  return { groups, rootOrder, collapsedKeys };
}

export function parseDocOrganizerState(
  rawJson: string | null,
  validDocIds: readonly string[]
): DocOrganizerState {
  if (!rawJson) return normalizeDocOrganizerState(null, validDocIds);
  try {
    return normalizeDocOrganizerState(JSON.parse(rawJson), validDocIds);
  } catch {
    return normalizeDocOrganizerState(null, validDocIds);
  }
}

export function parseWorkspaceOrderMap(rawJson: string | null): Record<string, Record<string, string[]>> {
  if (!rawJson) return {};
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, Record<string, string[]>> = {};
    for (const [rootKey, map] of Object.entries(parsed)) {
      if (!map || typeof map !== "object" || Array.isArray(map)) continue;
      const folderMap: Record<string, string[]> = {};
      for (const [parentRel, items] of Object.entries(map as Record<string, unknown>)) {
        if (!Array.isArray(items)) continue;
        folderMap[parentRel] = items.filter((item): item is string => typeof item === "string");
      }
      out[rootKey] = folderMap;
    }
    return out;
  } catch {
    return {};
  }
}

export function createDocFolderGroup(
  state: DocOrganizerState,
  validDocIds: readonly string[],
  name: string,
  initialDocIds: readonly string[] = [],
  customId?: string
): { state: DocOrganizerState; group: DocFolderGroup } {
  const cleanName = name.trim() || "未命名目录";
  const base = normalizeDocOrganizerState(state, validDocIds);
  let id = customId?.trim() || generateGroupId();
  while (base.groups.some((g) => g.id === id)) {
    id = generateGroupId();
  }

  const initialSet = new Set(initialDocIds.filter((docId) => validDocIds.includes(docId)));
  const cleanGroups = base.groups.map((g) => ({
    ...g,
    docIds: g.docIds.filter((docId) => !initialSet.has(docId)),
  }));
  const newGroup: DocFolderGroup = {
    id,
    name: cleanName,
    docIds: validDocIds.filter((docId) => initialSet.has(docId)),
  };
  const nextRootOrder = base.rootOrder.filter(
    (token) => !token.startsWith("doc:") || !initialSet.has(token.slice("doc:".length))
  );
  const token = `group:${id}`;
  // 新建收纳目录插入到文档区最前，便于用户立刻看见并拖入文件
  const firstInitialIdx = initialDocIds.length
    ? base.rootOrder.findIndex((item) => item === `doc:${initialDocIds[0]}`)
    : -1;
  if (firstInitialIdx >= 0 && firstInitialIdx <= nextRootOrder.length) {
    nextRootOrder.splice(firstInitialIdx, 0, token);
  } else {
    nextRootOrder.unshift(token);
  }

  const next = normalizeDocOrganizerState(
    {
      groups: [...cleanGroups, newGroup],
      rootOrder: nextRootOrder,
      collapsedKeys: base.collapsedKeys.filter((k) => k !== token && k !== "sec:docs"),
    },
    validDocIds
  );

  return {
    state: next,
    group: next.groups.find((g) => g.id === id)!,
  };
}

export function renameDocFolderGroup(
  state: DocOrganizerState,
  groupId: string,
  name: string
): DocOrganizerState {
  const clean = name.trim();
  if (!clean) return state;
  return {
    ...state,
    groups: state.groups.map((g) => (g.id === groupId ? { ...g, name: clean } : g)),
  };
}

export function dissolveDocFolderGroup(
  state: DocOrganizerState,
  validDocIds: readonly string[],
  groupId: string
): DocOrganizerState {
  const target = state.groups.find((g) => g.id === groupId);
  if (!target) return state;
  const groupToken = `group:${groupId}`;
  const docTokens = target.docIds.map((id) => `doc:${id}`);
  const nextRootOrder: string[] = [];
  for (const token of state.rootOrder) {
    if (token === groupToken) nextRootOrder.push(...docTokens);
    else nextRootOrder.push(token);
  }
  return normalizeDocOrganizerState(
    {
      groups: state.groups.filter((g) => g.id !== groupId),
      rootOrder: nextRootOrder,
      collapsedKeys: state.collapsedKeys.filter((k) => k !== groupToken),
    },
    validDocIds
  );
}

export function findGroupOfDoc(state: DocOrganizerState, docId: string): DocFolderGroup | undefined {
  return state.groups.find((g) => g.docIds.includes(docId));
}

export function assignDocToGroup(
  state: DocOrganizerState,
  validDocIds: readonly string[],
  docId: string,
  groupId: string | null
): DocOrganizerState {
  const base = normalizeDocOrganizerState(state, validDocIds);
  if (!validDocIds.includes(docId)) return base;

  const groups = base.groups.map((g) => ({
    ...g,
    docIds: g.docIds.filter((id) => id !== docId),
  }));
  let rootOrder = base.rootOrder.filter((token) => token !== `doc:${docId}`);
  let collapsedKeys = base.collapsedKeys;

  if (groupId && groups.some((g) => g.id === groupId)) {
    groups.forEach((g) => {
      if (g.id === groupId) g.docIds.push(docId);
    });
    collapsedKeys = collapsedKeys.filter((k) => k !== `group:${groupId}`);
  } else {
    rootOrder = [...rootOrder, `doc:${docId}`];
  }

  return normalizeDocOrganizerState({ groups, rootOrder, collapsedKeys }, validDocIds);
}

export function moveOrganizerItem(
  state: DocOrganizerState,
  validDocIds: readonly string[],
  draggedToken: string,
  targetToken: string,
  placement: OrganizerPlacement
): DocOrganizerState {
  const base = normalizeDocOrganizerState(state, validDocIds);
  if (draggedToken === targetToken) return base;

  const isDraggedGroup = draggedToken.startsWith("group:");
  const isDraggedDoc = draggedToken.startsWith("doc:");
  if (!isDraggedGroup && !isDraggedDoc) return base;

  const draggedId = isDraggedGroup
    ? draggedToken.slice("group:".length)
    : draggedToken.slice("doc:".length);

  if (isDraggedDoc && !validDocIds.includes(draggedId)) return base;
  if (isDraggedGroup && !base.groups.some((g) => g.id === draggedId)) return base;

  const groups = base.groups.map((g) => ({
    ...g,
    docIds: isDraggedDoc ? g.docIds.filter((id) => id !== draggedId) : [...g.docIds],
  }));
  const rootOrder = base.rootOrder.filter((token) => token !== draggedToken);
  let collapsedKeys = [...base.collapsedKeys];

  if (placement === "inside" && isDraggedDoc && targetToken.startsWith("group:")) {
    const targetGroupId = targetToken.slice("group:".length);
    const group = groups.find((g) => g.id === targetGroupId);
    if (!group) return base;
    group.docIds.push(draggedId);
    collapsedKeys = collapsedKeys.filter((k) => k !== targetToken);
    return normalizeDocOrganizerState({ groups, rootOrder, collapsedKeys }, validDocIds);
  }

  // 把分组拖向分组内某篇文档时，对齐到该分组本身所在根层级位置
  let resolvedTarget = targetToken;
  if (isDraggedGroup && resolvedTarget.startsWith("doc:")) {
    const owner = base.groups.find((g) => g.docIds.includes(resolvedTarget.slice("doc:".length)));
    if (owner) resolvedTarget = `group:${owner.id}`;
  }

  if (isDraggedDoc && resolvedTarget.startsWith("doc:")) {
    const targetDocId = resolvedTarget.slice("doc:".length);
    const targetGroup = groups.find((g) => g.docIds.includes(targetDocId));
    if (targetGroup) {
      const idx = targetGroup.docIds.indexOf(targetDocId);
      const insertAt = placement === "before" ? idx : idx + 1;
      targetGroup.docIds.splice(insertAt, 0, draggedId);
      return normalizeDocOrganizerState({ groups, rootOrder, collapsedKeys }, validDocIds);
    }
  }

  const rootTargetIdx = rootOrder.indexOf(resolvedTarget);
  if (rootTargetIdx >= 0) {
    const insertAt = placement === "before" ? rootTargetIdx : rootTargetIdx + 1;
    rootOrder.splice(insertAt, 0, draggedToken);
  } else {
    rootOrder.push(draggedToken);
  }

  return normalizeDocOrganizerState({ groups, rootOrder, collapsedKeys }, validDocIds);
}

/** 按侧栏目录收纳后的展示顺序展开文档 ID 列表 */
export function orderedDocIdsFromOrganizer(
  state: DocOrganizerState,
  validDocIds: readonly string[]
): string[] {
  const normalized = normalizeDocOrganizerState(state, validDocIds);
  const result: string[] = [];
  const groupMap = new Map(normalized.groups.map((g) => [g.id, g]));
  for (const token of normalized.rootOrder) {
    if (token.startsWith("group:")) {
      const g = groupMap.get(token.slice("group:".length));
      if (g) result.push(...g.docIds);
    } else if (token.startsWith("doc:")) {
      result.push(token.slice("doc:".length));
    }
  }
  return result;
}

/** 保持未出现在 orderedIds 中的空白临时文档不丢失 */
export function reorderDocumentsByIds<T extends { id: string }>(
  docs: readonly T[],
  orderedIds: readonly string[]
): T[] {
  const byId = new Map(docs.map((d) => [d.id, d]));
  const result: T[] = [];
  const seen = new Set<string>();
  for (const id of orderedIds) {
    const found = byId.get(id);
    if (found && !seen.has(id)) {
      seen.add(id);
      result.push(found);
    }
  }
  for (const doc of docs) {
    if (!seen.has(doc.id)) {
      seen.add(doc.id);
      result.push(doc);
    }
  }
  return result;
}

export function isOrganizerKeyCollapsed(state: DocOrganizerState, key: string): boolean {
  return state.collapsedKeys.includes(key);
}

export function toggleOrganizerKeyCollapsed(
  state: DocOrganizerState,
  key: string
): DocOrganizerState {
  const exists = state.collapsedKeys.includes(key);
  return {
    ...state,
    collapsedKeys: exists
      ? state.collapsedKeys.filter((k) => k !== key)
      : [...state.collapsedKeys, key],
  };
}

export function collectWorkspaceFolderKeys(nodes: readonly FileTreeNode[]): string[] {
  const keys: string[] = [];
  const walk = (items: readonly FileTreeNode[]) => {
    for (const node of items) {
      if (node.type === "folder") {
        keys.push(`ws:${node.path}`);
        if (node.children?.length) walk(node.children);
      }
    }
  };
  walk(nodes);
  return keys;
}

export function collectAllCollapsibleKeys(
  workspaceTree: readonly FileTreeNode[],
  organizer: DocOrganizerState,
  hasWorkspaceSection: boolean,
  hasDocsSection: boolean
): string[] {
  const keys: string[] = [];
  if (hasWorkspaceSection) {
    keys.push("sec:workspace");
    keys.push(...collectWorkspaceFolderKeys(workspaceTree));
  }
  if (hasDocsSection) {
    keys.push("sec:docs");
  }
  for (const group of organizer.groups) {
    keys.push(`group:${group.id}`);
  }
  return Array.from(new Set(keys));
}

export function setAllOrganizerKeysCollapsed(
  state: DocOrganizerState,
  keys: readonly string[],
  collapsed: boolean
): DocOrganizerState {
  if (collapsed) {
    return {
      ...state,
      collapsedKeys: Array.from(new Set([...state.collapsedKeys, ...keys])),
    };
  }
  const keySet = new Set(keys);
  return {
    ...state,
    collapsedKeys: state.collapsedKeys.filter((k) => !keySet.has(k)),
  };
}

/** 自然排序比较（数字按数值） */
export function naturalCompare(a: string, b: string): number {
  return a.localeCompare(b, "en", { numeric: true, sensitivity: "base" });
}

export function sortFiles(files: FlatFile[], mode: SortMode): FlatFile[] {
  const sorted = [...files];
  sorted.sort((a, b) => {
    switch (mode) {
      case "name-asc":
        return a.name.localeCompare(b.name);
      case "name-desc":
        return b.name.localeCompare(a.name);
      case "natural-asc":
        return naturalCompare(a.name, b.name);
      case "natural-desc":
        return naturalCompare(b.name, a.name);
      default:
        return naturalCompare(a.name, b.name);
    }
  });
  return sorted;
}

/** 模糊匹配：按顺序包含字符即命中，返回评分（越小越靠前） */
export function fuzzyScore(query: string, target: string): number | null {
  if (!query.trim()) return 0;
  const score = fuzzyTextScore(query, target);
  return score > 0 ? 100 - score + Math.min(target.length, 100) * 0.03 : null;
}

export interface QuickOpenOptions {
  limit?: number;
}

export function quickOpen(
  files: FlatFile[],
  query: string,
  options: QuickOpenOptions = {}
): FlatFile[] {
  const limit = options.limit ?? 50;
  if (!query.trim()) {
    return files.slice(0, limit);
  }

  const scored: { file: FlatFile; score: number }[] = [];
  for (const file of files) {
    const byName = fuzzyScore(query, file.name);
    const byPath = fuzzyScore(query, file.relativePath);
    const score = Math.min(byName ?? Infinity, byPath === null ? Infinity : byPath + 8);
    if (Number.isFinite(score)) scored.push({ file, score });
  }

  scored.sort((a, b) => a.score - b.score || naturalCompare(a.file.name, b.file.name));
  return scored.slice(0, limit).map((entry) => entry.file);
}

export interface RecentEntry {
  path: string;
  title: string;
  openedAt: number;
}

const MAX_RECENT = 20;

export function addRecent(list: RecentEntry[], entry: RecentEntry): RecentEntry[] {
  const filtered = list.filter((item) => item.path !== entry.path);
  return [entry, ...filtered].slice(0, MAX_RECENT);
}

export function clearRecent(): RecentEntry[] {
  return [];
}
