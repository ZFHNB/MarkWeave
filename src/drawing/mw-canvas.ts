export const MW_CANVAS_LANGUAGE = "mw-canvas";
export const MW_CANVAS_MIN_ZOOM = 0.2;
export const MW_CANVAS_MAX_ZOOM = 6;
export const MW_CANVAS_DEFAULT_ZOOM = 1;

export type MwCanvasShapeKind = "rect" | "ellipse" | "line" | "arrow";

export interface MwCanvasPoint {
  x: number;
  y: number;
  pressure: number;
}

export interface MwCanvasCamera {
  x: number;
  y: number;
  zoom: number;
}

export interface MwCanvasStroke {
  id: string;
  type: "stroke";
  points: MwCanvasPoint[];
  color?: string;
  width?: number;
  opacity?: number;
}

export interface MwCanvasText {
  id: string;
  type: "text";
  x: number;
  y: number;
  text: string;
  color?: string;
  fontSize?: number;
}

export interface MwCanvasShape {
  id: string;
  type: "shape";
  kind: MwCanvasShapeKind;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color?: string;
  width?: number;
  opacity?: number;
}

export type MwCanvasObject = MwCanvasStroke | MwCanvasText | MwCanvasShape;

export interface MwCanvas {
  version: 1;
  id: string;
  objects: MwCanvasObject[];
  camera?: MwCanvasCamera;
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

function isOptionalHexColor(value: unknown): boolean {
  return value === undefined || (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value));
}

function isOptionalStrokeWidth(value: unknown): boolean {
  return value === undefined || (isFiniteNumber(value) && value >= 1 && value <= 32);
}

function isOptionalOpacity(value: unknown): boolean {
  return value === undefined || (isFiniteNumber(value) && value >= 0 && value <= 1);
}

function isOptionalFontSize(value: unknown): boolean {
  return value === undefined || (isFiniteNumber(value) && value >= 10 && value <= 72);
}

function isShapeKind(value: unknown): value is MwCanvasShapeKind {
  return value === "rect" || value === "ellipse" || value === "line" || value === "arrow";
}

export function isMwCanvasPoint(value: unknown): value is MwCanvasPoint {
  return isRecord(value) && isFiniteNumber(value.x) && isFiniteNumber(value.y) &&
    isFiniteNumber(value.pressure) && value.pressure >= 0 && value.pressure <= 1;
}

export function isMwCanvasCamera(value: unknown): value is MwCanvasCamera {
  return isRecord(value) &&
    isFiniteNumber(value.x) &&
    isFiniteNumber(value.y) &&
    isFiniteNumber(value.zoom) &&
    value.zoom >= MW_CANVAS_MIN_ZOOM &&
    value.zoom <= MW_CANVAS_MAX_ZOOM;
}

function isCanvas(value: unknown): value is MwCanvas {
  if (!isRecord(value) || value.version !== 1 || !hasId(value.id) || !Array.isArray(value.objects)) {
    return false;
  }
  if (value.camera !== undefined && !isMwCanvasCamera(value.camera)) {
    return false;
  }
  const ids = new Set<string>();
  return value.objects.every((object: unknown) => {
    if (!isRecord(object) || !hasId(object.id) || ids.has(object.id)) return false;
    ids.add(object.id);
    switch (object.type) {
      case "stroke":
        return Array.isArray(object.points) &&
          object.points.length > 0 &&
          object.points.every(isMwCanvasPoint) &&
          isOptionalHexColor(object.color) &&
          isOptionalStrokeWidth(object.width) &&
          isOptionalOpacity(object.opacity);
      case "text":
        return isFiniteNumber(object.x) &&
          isFiniteNumber(object.y) &&
          typeof object.text === "string" &&
          isOptionalHexColor(object.color) &&
          isOptionalFontSize(object.fontSize);
      case "shape":
        return isShapeKind(object.kind) &&
          isFiniteNumber(object.x1) &&
          isFiniteNumber(object.y1) &&
          isFiniteNumber(object.x2) &&
          isFiniteNumber(object.y2) &&
          isOptionalHexColor(object.color) &&
          isOptionalStrokeWidth(object.width) &&
          isOptionalOpacity(object.opacity);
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
