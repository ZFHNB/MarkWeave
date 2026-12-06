export const MW_CANVAS_LANGUAGE = "mw-canvas";

export interface MwCanvasPoint {
  x: number;
  y: number;
  pressure: number;
}

export interface MwCanvasStroke {
  id: string;
  type: "stroke";
  points: MwCanvasPoint[];
}

export interface MwCanvasText {
  id: string;
  type: "text";
  x: number;
  y: number;
  text: string;
}

export type MwCanvasObject = MwCanvasStroke | MwCanvasText;

export interface MwCanvas {
  version: 1;
  id: string;
  objects: MwCanvasObject[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function isMwCanvasPoint(value: unknown): value is MwCanvasPoint {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y) &&
    isFiniteNumber(value.pressure) && value.pressure >= 0 && value.pressure <= 1;
}

function isCanvas(value: unknown): value is MwCanvas {
  if (!isRecord(value) || value.version !== 1 || !hasId(value.id) || !Array.isArray(value.objects)) {
    return false;
  }
  const ids = new Set<string>();
  return value.objects.every((object: unknown) => {
    if (!isRecord(object) || !hasId(object.id) || ids.has(object.id)) return false;
    ids.add(object.id);
    switch (object.type) {
      case "stroke":
        return Array.isArray(object.points) && object.points.length > 0 && object.points.every(isMwCanvasPoint);
      case "text":
        return isFiniteNumber(object.x) && isFiniteNumber(object.y) && typeof object.text === "string";
      default:
        return false;
    }
  });
}

export function parseMwCanvas(source: string): MwCanvas | null {
  try {
    const value: unknown = JSON.parse(source);
    return isCanvas(value) ? value : null;
  } catch {
    return null;
  }
}

export function serializeMwCanvas(scene: MwCanvas): string {
  if (!isCanvas(scene)) throw new TypeError("Invalid mw-canvas scene");
  return JSON.stringify(scene, null, 2);
}
