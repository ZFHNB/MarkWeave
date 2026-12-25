/**
 * 编辑器分栏（标签组）的纯逻辑模型。
 *
 * 对标 VS Code：窗口可切成左右两个标签组，每个组有自己的标签列表与当前激活文档。
 * 标签可以在两个组之间移动；关闭最后一个标签时组自动折叠。
 *
 * 这里不接触 DOM 与 localStorage，调用方负责渲染与持久化。
 * 文档本身仍然只有一份（StoredDocument 在 `documents` 里），
 * 组只记录“哪个文档在哪个组打开、哪个是激活项”。
 */

export type PaneId = "primary" | "secondary";

export const PANE_IDS: PaneId[] = ["primary", "secondary"];

export interface PaneState {
  /** 该组内打开的文档 id，顺序即标签顺序 */
  tabs: string[];
  /** 当前激活的文档 id；空组为 null */
  activeDocId: string | null;
}

export interface TabGroupsState {
  /** 左侧（主）标签组 */
  primary: PaneState;
  secondary: PaneState;
  /** 当前获得焦点的组 */
  focused: PaneId;
}

export function emptyPane(): PaneState {
  return { tabs: [], activeDocId: null };
}

export function createTabGroupsState(primaryTabs: string[] = [], primaryActive: string | null = null): TabGroupsState {
  return {
    primary: { tabs: primaryTabs.slice(), activeDocId: primaryActive },
    secondary: emptyPane(),
    focused: "primary",
  };
}

export function paneOf(state: TabGroupsState, pane: PaneId): PaneState {
  return pane === "primary" ? state.primary : state.secondary;
}

/** 次要组是否已展开并至少有标签 */
export function isSplitOpen(state: TabGroupsState): boolean {
  return state.secondary.tabs.length > 0;
}

/** 某个文档当前在哪个组里打开；多个组同时打开时返回第一个 */
export function findPaneOfDoc(state: TabGroupsState, docId: string): PaneId | null {
  if (state.primary.tabs.includes(docId)) return "primary";
  if (state.secondary.tabs.includes(docId)) return "secondary";
  return null;
}

function setPane(state: TabGroupsState, pane: PaneId, next: PaneState): TabGroupsState {
  return pane === "primary" ? { ...state, primary: next } : { ...state, secondary: next };
}

function normalizePane(pane: PaneState): PaneState {
  const activeDocId = pane.activeDocId && pane.tabs.includes(pane.activeDocId)
    ? pane.activeDocId
    : pane.tabs.at(-1) ?? null;
  return { tabs: pane.tabs, activeDocId };
}

/**
 * 在指定组打开文档（或激活已打开的标签）并聚焦该组。
 *
 * 若文档已在另一组打开，默认把它移动到目标组，避免同一文档在两个编辑器实例里
 * 各自维护一份未提交的编辑状态。
 */
export function openDocInPane(
  state: TabGroupsState,
  pane: PaneId,
  docId: string,
  options: { move?: boolean } = {}
): TabGroupsState {
  let next = state;
  if (options.move !== false) {
    const elsewhere = findPaneOfDoc(state, docId);
    if (elsewhere && elsewhere !== pane) {
      next = closeDocInPane(next, elsewhere, docId);
    }
  }
  const target = paneOf(next, pane);
  const tabs = target.tabs.includes(docId) ? target.tabs : [...target.tabs, docId];
  return { ...setPane(next, pane, { tabs, activeDocId: docId }), focused: pane };
}

/**
 * 从一个组移除文档；组内还有其它标签时激活相邻项，空了就把 activeDocId 置空。
 */
export function closeDocInPane(state: TabGroupsState, pane: PaneId, docId: string): TabGroupsState {
  const current = paneOf(state, pane);
  const index = current.tabs.indexOf(docId);
  if (index < 0) return state;
  const tabs = current.tabs.filter((id) => id !== docId);
  let activeDocId = current.activeDocId;
  if (activeDocId === docId) activeDocId = tabs[Math.min(index, tabs.length - 1)] ?? null;
  return {
    ...setPane(state, pane, normalizePane({ tabs, activeDocId })),
    focused: tabs.length === 0 && state.focused === pane ? "primary" : state.focused,
  };
}

/** 把标签从一个组移动到另一个组（VS Code 的拖拽移动） */
export function moveDocBetweenPanes(
  state: TabGroupsState,
  from: PaneId,
  to: PaneId,
  docId: string,
  index?: number
): TabGroupsState {
  if (from === to) return reorderInPane(state, from, docId, index);
  const source = paneOf(state, from);
  if (!source.tabs.includes(docId)) return state;

  const next = closeDocInPane(state, from, docId);
  const target = paneOf(next, to);
  const tabs = target.tabs.filter((id) => id !== docId);
  const insertAt = index === undefined
    ? tabs.length
    : Math.max(0, Math.min(tabs.length, index));
  tabs.splice(insertAt, 0, docId);
  return { ...setPane(next, to, { tabs, activeDocId: docId }), focused: to };
}

/** 组内拖动排序 */
export function reorderInPane(state: TabGroupsState, pane: PaneId, docId: string, index?: number): TabGroupsState {
  const current = paneOf(state, pane);
  const from = current.tabs.indexOf(docId);
  if (from < 0 || index === undefined) return state;
  const tabs = current.tabs.slice();
  tabs.splice(from, 1);
  const to = Math.max(0, Math.min(tabs.length, index));
  tabs.splice(to, 0, docId);
  return setPane(state, pane, { tabs, activeDocId: docId });
}

export function activateDocInPane(state: TabGroupsState, pane: PaneId, docId: string): TabGroupsState {
  const current = paneOf(state, pane);
  if (!current.tabs.includes(docId)) return state;
  return { ...setPane(state, pane, { tabs: current.tabs, activeDocId: docId }), focused: pane };
}

export function setFocusedPane(state: TabGroupsState, pane: PaneId): TabGroupsState {
  if (state.focused === pane) return state;
  if (pane === "secondary" && state.secondary.tabs.length === 0) return state;
  return { ...state, focused: pane };
}

/**
 * 文档被删除 / 重命名后清理：从两个组里剔除已不存在的 id。
 */
export function pruneMissingDocs(state: TabGroupsState, exists: (docId: string) => boolean): TabGroupsState {
  const filter = (pane: PaneState): PaneState => {
    const tabs = pane.tabs.filter(exists);
    return normalizePane({ tabs, activeDocId: pane.activeDocId && tabs.includes(pane.activeDocId) ? pane.activeDocId : null });
  };
  const next = { ...state, primary: filter(state.primary), secondary: filter(state.secondary) };
  return next.focused === "secondary" && next.secondary.tabs.length === 0
    ? { ...next, focused: "primary" }
    : next;
}

/** 把整个组的所有标签移动到另一个组（用于折叠分栏） */
export function collapsePane(state: TabGroupsState, from: PaneId): TabGroupsState {
  if (from === "primary") return state;
  const moving = state.secondary.tabs;
  if (moving.length === 0) return { ...state, focused: state.focused === "secondary" ? "primary" : state.focused };
  let primary = state.primary;
  const tabs = [...primary.tabs];
  for (const id of moving) if (!tabs.includes(id)) tabs.push(id);
  primary = normalizePane({ tabs, activeDocId: state.secondary.activeDocId ?? primary.activeDocId });
  return { primary, secondary: emptyPane(), focused: "primary" };
}

/** 反向：某个组里已经没有任何标签时，若它是次要组则自动折叠 */
export function normalizeGroups(state: TabGroupsState): TabGroupsState {
  if (state.focused === "secondary" && state.secondary.tabs.length === 0) {
    return { ...state, focused: "primary" };
  }
  return state;
}

/** 可持久化的最小快照 */
export interface TabGroupsSnapshot {
  secondaryTabs: string[];
  secondaryActive: string | null;
  focused: PaneId;
}

export function snapshotGroups(state: TabGroupsState): TabGroupsSnapshot {
  return {
    secondaryTabs: state.secondary.tabs.slice(),
    secondaryActive: state.secondary.activeDocId,
    focused: state.focused,
  };
}

export function restoreGroups(
  snapshot: TabGroupsSnapshot | null | undefined,
  primaryTabs: string[],
  primaryActive: string | null
): TabGroupsState {
  const base: TabGroupsState = {
    primary: normalizePane({ tabs: primaryTabs.slice(), activeDocId: primaryActive }),
    secondary: emptyPane(),
    focused: "primary",
  };
  if (!snapshot) return base;
  const secondaryTabs = Array.isArray(snapshot.secondaryTabs)
    ? snapshot.secondaryTabs.filter((id) => typeof id === "string")
    : [];
  // 同一文档不能同时出现在两个组：保留在主组
  const tabs = secondaryTabs.filter((id) => !base.primary.tabs.includes(id));
  const secondary = normalizePane({
    tabs,
    activeDocId: snapshot.secondaryActive && tabs.includes(snapshot.secondaryActive) ? snapshot.secondaryActive : null,
  });
  return normalizeGroups({
    ...base,
    secondary,
    focused: snapshot.focused === "secondary" && secondary.tabs.length ? "secondary" : "primary",
  });
}
