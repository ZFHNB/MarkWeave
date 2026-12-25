import type { Node as PMNode } from "prosemirror-model";
import { isMwCanvasPoint, type MwCanvasPoint } from "./mw-canvas";
import type { InkRect } from "./document-ink-geometry";

export const MW_INK_LANGUAGE = "mw-ink";

export interface MwInkSegment {
  block: number;
  signature: string;
  points: MwCanvasPoint[];
}

/**
 * 笔迹的仿射变换（手形工具拖动 / 缩放 / 旋转后写入）。
 *
 * 以笔画包围盒中心为基准：把原始点集按 `scale` 缩放、`rotation`（弧度）旋转、
 * 再平移 `dx/dy`。保留变换而不是直接烘焙到点上，是为了让后续再次变换不累积
 * 浮点误差，也便于「还原」把变换清空。
 */
export interface MwInkTransform {
  dx: number;
  dy: number;
  scale: number;
  rotation: number;
  /**
   * 非均匀伸缩（边中点手柄）：缺省时等于 scale。
   * 参考图里左右手柄只改宽度、上下手柄只改高度。
   */
  scaleX?: number;
  scaleY?: number;
}

export interface MwInkStroke {
  id: string;
  segments: MwInkSegment[];
  style?: MwInkStyle;
  /** 缺省表示未变换 */
  transform?: MwInkTransform;
}

export interface MwInkStyle {
  color: string;
  width: number;
  opacity: number;
  cap: "round" | "square";
}

export interface MwDocumentInk {
  version: 1;
  strokes: MwInkStroke[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInkSegment(value: unknown): value is MwInkSegment {
  return isRecord(value) && typeof value.block === "number" &&
    Number.isSafeInteger(value.block) && value.block >= 0 &&
    typeof value.signature === "string" && value.signature.trim().length > 0 &&
    Array.isArray(value.points) && value.points.length > 0 && value.points.every(isMwCanvasPoint);
}

export function isInkTransform(value: unknown): value is MwInkTransform {
  return isRecord(value) &&
    typeof value.dx === "number" && Number.isFinite(value.dx) && Math.abs(value.dx) <= 100000 &&
    typeof value.dy === "number" && Number.isFinite(value.dy) && Math.abs(value.dy) <= 100000 &&
    typeof value.scale === "number" && Number.isFinite(value.scale) && value.scale >= 0.05 && value.scale <= 20 &&
    typeof value.rotation === "number" && Number.isFinite(value.rotation) && Math.abs(value.rotation) <= Math.PI * 4 &&
    (value.scaleX === undefined || (typeof value.scaleX === "number" && Number.isFinite(value.scaleX) && value.scaleX >= 0.05 && value.scaleX <= 20)) &&
    (value.scaleY === undefined || (typeof value.scaleY === "number" && Number.isFinite(value.scaleY) && value.scaleY >= 0.05 && value.scaleY <= 20));
}

function isInkStyle(value: unknown): value is MwInkStyle {
  return isRecord(value) && typeof value.color === "string" && /^#[0-9a-f]{6}$/i.test(value.color) &&
    typeof value.width === "number" && Number.isFinite(value.width) && value.width >= 1 && value.width <= 32 &&
    typeof value.opacity === "number" && Number.isFinite(value.opacity) && value.opacity >= 0 && value.opacity <= 1 &&
    (value.cap === "round" || value.cap === "square");
}

function isDocumentInk(value: unknown): value is MwDocumentInk {
  if (!isRecord(value) || value.version !== 1 || !Array.isArray(value.strokes)) return false;
  const ids = new Set<string>();
  return value.strokes.every((stroke: unknown) => {
    if (!isRecord(stroke) || typeof stroke.id !== "string" || !stroke.id.trim() || ids.has(stroke.id) ||
      !Array.isArray(stroke.segments) || !stroke.segments.length || !stroke.segments.every(isInkSegment) ||
      (stroke.style !== undefined && !isInkStyle(stroke.style)) ||
      (stroke.transform !== undefined && !isInkTransform(stroke.transform))) return false;
    ids.add(stroke.id);
    return true;
  });
}

export function parseMwDocumentInk(source: string): MwDocumentInk | null {
  try {
    const value: unknown = JSON.parse(source);
    return isDocumentInk(value) ? value : null;
  } catch {
    return null;
  }
}

export function serializeMwDocumentInk(ink: MwDocumentInk): string {
  if (!isDocumentInk(ink)) throw new TypeError("Invalid mw-ink document data");
  return JSON.stringify(ink, null, 2);
}

export function getDocumentInk(doc: PMNode): MwDocumentInk | null {
  return doc.attrs.mwInk ?? null;
}

export const IDENTITY_INK_TRANSFORM: MwInkTransform = { dx: 0, dy: 0, scale: 1, rotation: 0 };

export function isIdentityInkTransform(t: MwInkTransform | undefined): boolean {
  if (!t) return true;
  return t.dx === 0 && t.dy === 0 && t.scale === 1 && t.rotation === 0 &&
    (t.scaleX === undefined || t.scaleX === 1) && (t.scaleY === undefined || t.scaleY === 1);
}

/**
 * 按笔画包围盒中心做仿射变换（缩放 → 旋转 → 平移）。
 * 纯函数，便于单测，也与渲染端使用同一套几何。
 */
export function applyInkTransform(
  paths: MwCanvasPoint[][],
  transform: MwInkTransform | undefined,
): MwCanvasPoint[][] {
  if (!transform || isIdentityInkTransform(transform)) return paths;
  // 包围盒中心作为变换基准
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const points of paths) {
    for (const p of points) {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (!Number.isFinite(minX)) return paths;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const cos = Math.cos(transform.rotation);
  const sin = Math.sin(transform.rotation);
  const sx = transform.scaleX ?? transform.scale;
  const sy = transform.scaleY ?? transform.scale;
  return paths.map((points) =>
    points.map((p) => {
      const rx = (p.x - cx) * sx;
      const ry = (p.y - cy) * sy;
      return {
        x: cx + rx * cos - ry * sin + transform.dx,
        y: cy + rx * sin + ry * cos + transform.dy,
        pressure: p.pressure,
      };
    }),
  );
}

/** 包围盒（视口坐标），供选中框绘制与命中测试使用 */
export function inkPathsBounds(paths: readonly MwCanvasPoint[][]): InkRect | null {
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const points of paths) {
    for (const p of points) {
      if (p.x < left) left = p.x;
      if (p.y < top) top = p.y;
      if (p.x > right) right = p.x;
      if (p.y > bottom) bottom = p.y;
    }
  }
  return Number.isFinite(left) ? { left, top, right, bottom } : null;
}

export function inkBlockSignature(node: PMNode): string {
  const text = node.textBetween(0, node.content.size, " ", " ").normalize("NFC").replace(/\s+/g, " ").trim();
  const source = text || JSON.stringify(node.toJSON());
  let hash = 2166136261;
  for (let i = 0; i < source.length; i++) hash = Math.imul(hash ^ source.charCodeAt(i), 16777619);
  return `${node.type.name}:${(hash >>> 0).toString(36)}`;
}

export function remapDocumentInk(
  ink: MwDocumentInk,
  resolve: (segment: MwInkSegment) => Pick<MwInkSegment, "block" | "signature">,
): MwDocumentInk {
  let inkChanged = false;
  const strokes = ink.strokes.map((stroke) => {
    let strokeChanged = false;
    const segments = stroke.segments.map((segment) => {
      const anchor = resolve(segment);
      if (segment.block === anchor.block && segment.signature === anchor.signature) return segment;
      strokeChanged = inkChanged = true;
      return { ...segment, ...anchor };
    });
    return strokeChanged ? { ...stroke, segments } : stroke;
  });
  return inkChanged ? { ...ink, strokes } : ink;
}

/** Source edits can move blocks before this metadata is parsed. Prefer the closest matching block. */
export function reanchorDocumentInk(ink: MwDocumentInk, doc: PMNode): MwDocumentInk {
  if (!ink.strokes.length || !doc.childCount) return ink;
  const signatures: string[] = [];
  const bySignature = new Map<string, number[]>();
  doc.forEach((node, _offset, index) => {
    const signature = inkBlockSignature(node);
    signatures.push(signature);
    const indices = bySignature.get(signature);
    if (indices) indices.push(index);
    else bySignature.set(signature, [index]);
  });
  return remapDocumentInk(ink, (segment) => {
    if (signatures[segment.block] === segment.signature) return segment;
    let block = Math.min(segment.block, signatures.length - 1);
    let distance = Infinity;
    // Retain the previous ordinal if its signature changed and there is no matching block.
    for (const index of bySignature.get(segment.signature) ?? []) {
      const nextDistance = Math.abs(index - segment.block);
      if (nextDistance >= distance) continue;
      distance = nextDistance;
      block = index;
    }
    return { block, signature: signatures[block] };
  });
}

export interface InkClipboardEntry {
  stroke: MwInkStroke;
  /** 各 segment 相对复制组基准块顶边的纵向偏移（CSS px），供跨文档粘贴保持多段/多笔形态 */
  segmentOffsetsY: number[];
  /** 若源笔迹因 transform.dy 移离了锚点块，记录折算到视觉所在块的 dy 修正量 */
  visualDyAdjust: number;
}

/**
 * 构造粘贴进目标文档的笔迹集合（纯函数，便于单测）。
 *
 * - 同文档：保留原 `block`/`signature` 锚点，整体叠加递增 `offset`。
 * - 跨文档：将各段重锚到目标落点块 `(targetBlock, targetSignature)`，
 *   保留复制时记录的相对纵向偏移与 `scale`/`rotation` 样式，生成全新 `id`。
 */
export function buildPastedInkStrokes(
  entries: readonly InkClipboardEntry[],
  options: {
    sameDoc: boolean;
    offset: number;
    targetBlock: number;
    targetSignature: string;
    createId: () => string;
  },
): MwInkStroke[] {
  const { sameDoc, offset, targetBlock, targetSignature, createId } = options;
  return entries.map((entry) => {
    const clone = JSON.parse(JSON.stringify(entry.stroke)) as MwInkStroke;
    const base = clone.transform ?? { dx: 0, dy: 0, scale: 1, rotation: 0 };
    if (sameDoc) {
      return {
        ...clone,
        id: createId(),
        transform: { ...base, dx: base.dx + offset, dy: base.dy + offset },
      };
    }
    const segments = clone.segments.map((segment, index) => {
      const shiftY = entry.segmentOffsetsY[index] ?? 0;
      const points = shiftY
        ? segment.points.map((p) => ({
            ...p,
            y: Math.round((p.y + shiftY) * 100) / 100,
          }))
        : segment.points;
      return {
        block: targetBlock,
        signature: targetSignature,
        points,
      };
    });
    return {
      ...clone,
      id: createId(),
      segments,
      transform: {
        ...base,
        dx: base.dx + offset,
        dy: base.dy + entry.visualDyAdjust + offset,
      },
    };
  });
}
