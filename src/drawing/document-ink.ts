import type { Node as PMNode } from "prosemirror-model";
import { isMwCanvasPoint, type MwCanvasPoint } from "./mw-canvas";

export const MW_INK_LANGUAGE = "mw-ink";

export interface MwInkSegment {
  block: number;
  signature: string;
  points: MwCanvasPoint[];
}

export interface MwInkStroke {
  id: string;
  segments: MwInkSegment[];
  style?: MwInkStyle;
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
      (stroke.style !== undefined && !isInkStyle(stroke.style))) return false;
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
