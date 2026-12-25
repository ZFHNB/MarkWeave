import type { MwInkStyle } from "./document-ink";
import type { InkShapeKind } from "./document-ink-geometry";

/**
 * 正文绘图工具栏的可配置模型（纯逻辑，便于单测）。
 *
 * 与 Typora 不同，这里对标 drawboard / rnote：
 * - 工具顺序可自定义并持久化；
 * - 支持新增自定义画笔（颜色 / 粗细 / 不透明度 / 笔头）；
 * - 笔侧键、笔尾橡皮与键盘快捷键可映射到任意工具（默认橡皮擦）。
 *
 * 所有函数都不直接接触 DOM 或 localStorage，调用方负责存取。
 */

export type InkToolKind = "pen" | "eraser" | "select" | "lasso" | "shape" | "hand";

export interface InkToolDefinition {
  id: string;
  kind: InkToolKind;
  label: string;
  style: MwInkStyle;
  /** kind === "shape" 时绘制的默认图形 */
  shape?: InkShapeKind;
  /** 内置工具不可删除，只可调整顺序 */
  builtin?: boolean;
}

export interface InkToolConfig {
  /** 工具的显示顺序（存 id）；未知 id 会被忽略，缺失的内置工具会补在末尾 */
  order: string[];
  /** 用户新增的自定义工具 */
  custom: InkToolDefinition[];
  /**
   * 内置工具被用户改过的样式（颜色 / 粗细 / 不透明度 / 笔形）与图形种类。
   *
   * 内置工具每次由默认值重建，若只改「临时副本」，下一笔仍会用默认样式
   * （审查 P0：图标显示 #e91755，写入却是 #e84d59）。这里按工具 ID 持久化覆盖。
   */
  builtinOverrides?: Record<string, { style?: MwInkStyle; shape?: InkShapeKind; label?: string }>;
}

export type PenButtonAction = "eraser" | "select" | "lasso" | "shape" | "hand" | "pen" | "none";
export type PenButtonMode = "temporary" | "toggle";

export interface PenButtonBinding {
  action: PenButtonAction;
  mode: PenButtonMode;
}

export interface InkPenBindings {
  /** 笔杆侧键（或数位板 barrel button） */
  barrel: PenButtonBinding;
  /** 笔尾橡皮（pointerdown button === 5） */
  eraserTip: PenButtonBinding;
  /** 鼠标右键（绘图模式下） */
  mouseSecondary: PenButtonBinding;
  /** 键盘快捷键切换橡皮（默认 Ctrl+Space） */
  keyboardToggleEnabled: boolean;
}

const INK_TOOL_STORAGE_KEY = "markweave_ink_tools_v1";
const INK_PEN_STORAGE_KEY = "markweave_ink_pen_v1";

export { INK_TOOL_STORAGE_KEY, INK_PEN_STORAGE_KEY };

export const MAX_CUSTOM_INK_TOOLS = 20;
export const MAX_INK_TOOL_LABEL = 24;

export const DEFAULT_INK_TOOLS: InkToolDefinition[] = [
  { id: "pen-1", kind: "pen", label: "画笔 1", style: { color: "#e84d59", width: 3, opacity: 1, cap: "round" }, builtin: true },
  { id: "pen-2", kind: "pen", label: "画笔 2", style: { color: "#2599ed", width: 4, opacity: 1, cap: "round" }, builtin: true },
  { id: "eraser", kind: "eraser", label: "橡皮", style: { color: "#a0a4ad", width: 18, opacity: 1, cap: "round" }, builtin: true },
  { id: "select", kind: "select", label: "矩形框选", style: { color: "#7661db", width: 2, opacity: 1, cap: "round" }, builtin: true },
  { id: "lasso", kind: "lasso", label: "套索框选", style: { color: "#0d9488", width: 2, opacity: 1, cap: "round" }, builtin: true },
  { id: "hand", kind: "hand", label: "手形", style: { color: "#0ea5e9", width: 2, opacity: 1, cap: "round" }, builtin: true },
  { id: "shape", kind: "shape", label: "图形", style: { color: "#28af64", width: 3, opacity: 1, cap: "round" }, shape: "rectangle", builtin: true },
];

export const BUILTIN_INK_TOOL_IDS = DEFAULT_INK_TOOLS.map((tool) => tool.id);

export const DEFAULT_PEN_BINDINGS: InkPenBindings = {
  // 与 rnote 一致：笔侧键临时切到橡皮；松开笔即恢复原工具。
  barrel: { action: "eraser", mode: "temporary" },
  eraserTip: { action: "eraser", mode: "temporary" },
  mouseSecondary: { action: "eraser", mode: "temporary" },
  keyboardToggleEnabled: true,
};

const SHAPES: InkShapeKind[] = ["line", "rectangle", "ellipse", "arrow"];
const KINDS: InkToolKind[] = ["pen", "eraser", "select", "lasso", "shape", "hand"];
const ACTIONS: PenButtonAction[] = ["eraser", "select", "lasso", "shape", "hand", "pen", "none"];
const MODES: PenButtonMode[] = ["temporary", "toggle"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isInkStyleLike(value: unknown): value is MwInkStyle {
  return isRecord(value) &&
    typeof value.color === "string" && /^#[0-9a-f]{6}$/i.test(value.color) &&
    typeof value.width === "number" && Number.isFinite(value.width) && value.width >= 1 && value.width <= 32 &&
    typeof value.opacity === "number" && Number.isFinite(value.opacity) && value.opacity >= 0 && value.opacity <= 1 &&
    (value.cap === "round" || value.cap === "square");
}

function normalizeLabel(raw: unknown, fallback: string): string {
  const label = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  return (label || fallback).slice(0, MAX_INK_TOOL_LABEL);
}

export function isInkToolDefinition(value: unknown): value is InkToolDefinition {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || !value.id.trim()) return false;
  if (!KINDS.includes(value.kind as InkToolKind)) return false;
  if (typeof value.label !== "string" || !value.label.trim()) return false;
  if (!isInkStyleLike(value.style)) return false;
  // 只有图形工具带 shape 字段；其它工具出现该字段即视为非法
  if (value.shape !== undefined) {
    if (value.kind !== "shape" || !SHAPES.includes(value.shape as InkShapeKind)) return false;
  }
  return true;
}

/** 去重并剔除未知 id，同时把缺失的内置工具补到末尾 */
export function normalizeInkToolOrder(order: unknown, tools: InkToolDefinition[]): string[] {
  const valid = new Set(tools.map((tool) => tool.id));
  const seen = new Set<string>();
  const result: string[] = [];
  if (Array.isArray(order)) {
    for (const id of order) {
      if (typeof id !== "string" || !valid.has(id) || seen.has(id)) continue;
      seen.add(id);
      result.push(id);
    }
  }
  for (const tool of tools) {
    if (!seen.has(tool.id)) result.push(tool.id);
  }
  return result;
}

/** 自定义工具：只接受合法的 pen/shape 定义，且 id 不得与内置冲突 */
export function normalizeCustomInkTools(raw: unknown): InkToolDefinition[] {
  if (!Array.isArray(raw)) return [];
  const builtin = new Set(BUILTIN_INK_TOOL_IDS);
  const seen = new Set<string>();
  const result: InkToolDefinition[] = [];
  for (const entry of raw) {
    if (result.length >= MAX_CUSTOM_INK_TOOLS) break;
    if (!isInkToolDefinition(entry)) continue;
    if (builtin.has(entry.id) || seen.has(entry.id)) continue;
    if (entry.kind !== "pen" && entry.kind !== "shape") continue;
    seen.add(entry.id);
    result.push({
      ...entry,
      label: normalizeLabel(entry.label, "自定义画笔"),
      style: { ...entry.style },
      ...(entry.kind === "shape" ? { shape: entry.shape ?? "rectangle" } : {}),
    });
  }
  return result;
}

export function mergeInkTools(custom: InkToolDefinition[]): InkToolDefinition[] {
  return [...DEFAULT_INK_TOOLS.map((tool) => ({ ...tool, style: { ...tool.style } })), ...custom];
}

/** 只保留内置工具 ID，且只接受合法样式 / 图形，避免脏数据污染 */
export function normalizeBuiltinOverrides(raw: unknown): Record<string, { style?: MwInkStyle; shape?: InkShapeKind; label?: string }> {
  if (!isRecord(raw)) return {};
  const builtin = new Set(BUILTIN_INK_TOOL_IDS);
  const out: Record<string, { style?: MwInkStyle; shape?: InkShapeKind; label?: string }> = {};
  for (const [id, value] of Object.entries(raw)) {
    if (!builtin.has(id) || !isRecord(value)) continue;
    const entry: { style?: MwInkStyle; shape?: InkShapeKind; label?: string } = {};
    if (isInkStyleLike(value.style)) entry.style = { ...(value.style as MwInkStyle) };
    if (id === "shape" && SHAPES.includes(value.shape as InkShapeKind)) entry.shape = value.shape as InkShapeKind;
    if (typeof value.label === "string" && value.label.trim()) {
      entry.label = value.label.trim().slice(0, MAX_INK_TOOL_LABEL);
    }
    if (Object.keys(entry).length) out[id] = entry;
  }
  return out;
}

export function parseInkToolConfig(raw: unknown): InkToolConfig {
  if (!isRecord(raw)) {
    return { order: normalizeInkToolOrder(undefined, DEFAULT_INK_TOOLS), custom: [] };
  }
  const custom = normalizeCustomInkTools(raw.custom);
  return {
    order: normalizeInkToolOrder(raw.order, mergeInkTools(custom)),
    custom,
    builtinOverrides: normalizeBuiltinOverrides(raw.builtinOverrides),
  };
}

/** 把内置工具的覆盖合并到默认定义上（导出供工具面板与单测共用） */
export function applyBuiltinOverrides(
  overrides: InkToolConfig["builtinOverrides"],
): InkToolDefinition[] {
  return DEFAULT_INK_TOOLS.map((tool) => {
    const override = overrides?.[tool.id];
    if (!override) return { ...tool, style: { ...tool.style } };
    return {
      ...tool,
      ...(override.label ? { label: override.label } : {}),
      ...(override.shape ? { shape: override.shape } : {}),
      style: { ...tool.style, ...(override.style ?? {}) },
    };
  });
}

/** 把顺序数组中的 id 上移/下移一位；越界时保持不变 */
export function moveInkTool(order: string[], id: string, delta: -1 | 1): string[] {
  const index = order.indexOf(id);
  if (index < 0) return order;
  const target = index + delta;
  if (target < 0 || target >= order.length) return order;
  const next = order.slice();
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** 拖动排序：把 id 移动到 index 位置 */
export function reorderInkTool(order: string[], id: string, index: number): string[] {
  const from = order.indexOf(id);
  if (from < 0) return order;
  const to = Math.max(0, Math.min(order.length - 1, index));
  if (to === from) return order;
  const next = order.slice();
  next.splice(from, 1);
  next.splice(to, 0, id);
  return next;
}

export interface NewInkToolInput {
  label: string;
  color: string;
  width: number;
  opacity: number;
  cap: "round" | "square";
  kind?: "pen" | "shape";
  shape?: InkShapeKind;
}

export interface AddInkToolResult {
  ok: boolean;
  error?: string;
  id?: string;
  custom?: InkToolDefinition[];
  order?: string[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** 新增自定义工具；id 由调用方注入，便于测试与稳定持久化 */
export function addCustomInkTool(
  config: InkToolConfig,
  input: NewInkToolInput,
  id: string
): AddInkToolResult {
  if (config.custom.length >= MAX_CUSTOM_INK_TOOLS) {
    return { ok: false, error: `最多支持 ${MAX_CUSTOM_INK_TOOLS} 个自定义工具` };
  }
  const label = normalizeLabel(input.label, "自定义画笔");
  if (config.custom.some((tool) => tool.label === label) || DEFAULT_INK_TOOLS.some((tool) => tool.label === label)) {
    return { ok: false, error: "已存在同名工具" };
  }
  if (!/^#[0-9a-f]{6}$/i.test(input.color)) {
    return { ok: false, error: "颜色格式无效" };
  }
  if (!Number.isFinite(input.width)) {
    return { ok: false, error: "粗细无效" };
  }
  const kind = input.kind === "shape" ? "shape" : "pen";
  const tool: InkToolDefinition = {
    id,
    kind,
    label,
    style: {
      color: input.color,
      width: clamp(input.width, 1, 32),
      opacity: clamp(Number.isFinite(input.opacity) ? input.opacity : 1, 0, 1),
      cap: input.cap === "square" ? "square" : "round",
    },
    ...(kind === "shape" ? { shape: input.shape ?? "rectangle" } : {}),
  };
  return {
    ok: true,
    id,
    custom: [...config.custom, tool],
    order: [...config.order, id],
  };
}

/** 删除自定义工具；内置工具不可删除 */
export function removeCustomInkTool(config: InkToolConfig, id: string): InkToolConfig {
  if (BUILTIN_INK_TOOL_IDS.includes(id)) return config;
  const custom = config.custom.filter((tool) => tool.id !== id);
  if (custom.length === config.custom.length) return config;
  return {
    custom,
    order: config.order.filter((entry) => entry !== id),
  };
}

export function updateInkToolStyle(
  config: InkToolConfig,
  id: string,
  patch: Partial<MwInkStyle>,
  tool: InkToolDefinition | undefined
): InkToolConfig {
  if (!tool) return config;
  if (tool.builtin) return config;
  const style: MwInkStyle = {
    color: patch.color && /^#[0-9a-f]{6}$/i.test(patch.color) ? patch.color : tool.style.color,
    width: typeof patch.width === "number" && Number.isFinite(patch.width) ? clamp(patch.width, 1, 32) : tool.style.width,
    opacity: typeof patch.opacity === "number" && Number.isFinite(patch.opacity) ? clamp(patch.opacity, 0, 1) : tool.style.opacity,
    cap: patch.cap === "square" || patch.cap === "round" ? patch.cap : tool.style.cap,
  };
  return {
    ...config,
    custom: config.custom.map((entry) =>
      entry.id === id ? { ...entry, style } : entry
    ),
  };
}

function normalizeBinding(raw: unknown, fallback: PenButtonBinding): PenButtonBinding {
  if (!isRecord(raw)) return { ...fallback };
  const action = ACTIONS.includes(raw.action as PenButtonAction) ? (raw.action as PenButtonAction) : fallback.action;
  const mode = MODES.includes(raw.mode as PenButtonMode) ? (raw.mode as PenButtonMode) : fallback.mode;
  return { action, mode };
}

export function parseInkPenBindings(raw: unknown): InkPenBindings {
  if (!isRecord(raw)) {
    return {
      barrel: { ...DEFAULT_PEN_BINDINGS.barrel },
      eraserTip: { ...DEFAULT_PEN_BINDINGS.eraserTip },
      mouseSecondary: { ...DEFAULT_PEN_BINDINGS.mouseSecondary },
      keyboardToggleEnabled: DEFAULT_PEN_BINDINGS.keyboardToggleEnabled,
    };
  }
  return {
    barrel: normalizeBinding(raw.barrel, DEFAULT_PEN_BINDINGS.barrel),
    eraserTip: normalizeBinding(raw.eraserTip, DEFAULT_PEN_BINDINGS.eraserTip),
    mouseSecondary: normalizeBinding(raw.mouseSecondary, DEFAULT_PEN_BINDINGS.mouseSecondary),
    keyboardToggleEnabled: raw.keyboardToggleEnabled !== false,
  };
}

/**
 * 把一次指针按下映射到某个工具，返回 null 表示使用工具栏当前选中的工具。
 *
 * - 笔尾橡皮（button === 5）优先；
 * - 笔侧键 / 鼠标右键（button === 2）次之；
 * - 仅当已处于绘图模式且命中绑定才返回结果，避免误伤文字选择。
 */
export function resolvePenButtonTool(
  input: { pointerType: string; button: number },
  bindings: InkPenBindings,
  tools: InkToolDefinition[]
): { action: PenButtonAction; mode: PenButtonMode } | null {
  let binding: PenButtonBinding | null = null;
  if (input.pointerType === "pen" && input.button === 5) binding = bindings.eraserTip;
  else if (input.pointerType === "pen" && input.button === 2) binding = bindings.barrel;
  else if (input.pointerType === "mouse" && input.button === 2) binding = bindings.mouseSecondary;
  if (!binding || binding.action === "none") return null;
  // 没有对应工具（例如自定义工具被删）时退回橡皮
  const matched = tools.some((tool) => tool.kind === binding!.action);
  if (!matched && binding.action !== "pen") return { action: "eraser", mode: binding.mode };
  return { ...binding };
}
