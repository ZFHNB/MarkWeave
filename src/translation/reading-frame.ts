import type { PageRun } from "./page-layout";

export type ReaderMode = "spread" | "columns" | "vertical" | "translation";
export interface Size { width: number; height: number }
export interface Box extends Size { x: number; y: number }
export interface Band { top: number; bottom: number; split: boolean }
export interface Frame { page: Box; content: Box; seam: number; bands: Band[] }
export interface Piece extends Box { offset: number; scale: number; column: "left" | "right" | "full" }
export interface Composition extends Size { pieces: Piece[]; divided: boolean }

export function findSeam(lines: PageRun[], width: number) {
  // A gutter needs repeated left line endings and right line starts. Blank
  // space in a one-column document or a cover isn't sufficient evidence.
  const large = lines.filter(l => l.width > width * 0.16 && l.width < width * 0.51);
  let best = 0, score = 0;
  for (let i = 42; i <= 58; i++) {
    const x = width * i / 100;
    const left = large.filter(l => l.x + l.width < x - 1 && l.x + l.width > x - width * 0.060);
    const right = large.filter(l => l.x > x + 1 && l.x < x + width * 0.060);
    if (Math.min(left.length, right.length) < 4) continue;
    const l = Math.max(...left.map(row => row.x + row.width)), r = Math.min(...right.map(row => row.x));
    const middle = (l + r) / 2;
    const support = Math.min(left.length, right.length) - Math.abs(middle - width / 2) / width;
    if (support > score) { best = middle; score = support; }
  }
  return best;
}

// Examine a small raster as well as text geometry. A figure, equation or rule
// across the gutter has to stay full width even if it has no extractable text.
export function analyzeFrame(size: Size, lines: PageRun[], raster: Size & { data: Uint8ClampedArray }): Frame {
  const { width: w, height: h, data } = raster;
  const page = { ...size, x: 0, y: 0 };
  const sx = w / size.width, sy = h / size.height;
  const seam = findSeam(lines, size.width);
  const rows = new Uint8Array(h);
  let first = h, last = 0, left = w, right = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0, pos = y * w * 4; x < w; x++, pos += 4) {
      if (data[pos + 3] < 24 || Math.min(data[pos], data[pos + 1], data[pos + 2]) >= 241) continue;
      first = Math.min(first, y); last = y;
      left = Math.min(left, x); right = Math.max(right, x);
      if (seam && Math.abs(x - seam * sx) < Math.max(2, 1.5 * sx)) rows[y] = 2;
      else if (!rows[y]) rows[y] = 1;
    }
  }
  if (first === h) return { page, content: page, seam: 0, bands: [] };
  const x = Math.max(0, left / sx - 12), y = Math.max(0, first / sy - 12);
  const content = { x, y, width: Math.min(size.width, (right + 1) / sx + 12) - x,
    height: Math.min(size.height, (last + 1) / sy + 12) - y };
  if (!seam) return { page, content, seam, bands: [] };
  // Only change bands on a whitespace row. Text bounding boxes catch
  // superscripts and narrow strokes that disappeared during downsampling.
  for (const line of lines) {
    if (line.x >= seam || line.x + line.width <= seam) continue;
    rows.fill(2, Math.max(0, Math.floor((line.y - line.height * 0.8) * sy)), Math.ceil((line.y + 1) * sy));
  }
  const bands: Band[] = [];
  for (let i = 0; i < h;) {
    if (!rows[i]) { i++; continue; }
    const top = i;
    let split = true;
    while (i < h && rows[i]) { if (rows[i++] === 2) split = false; }
    if (bands.length && bands.at(-1)!.split === split) bands.at(-1)!.bottom = i / sy;
    else bands.push({ top: top / sy, bottom: i / sy, split });
  }
  for (const band of bands) {
    if (!band.split) continue;
    const inside = lines.filter(l => l.y >= band.top && l.y <= band.bottom + 2 && l.width > size.width * 0.12);
    band.split = band.bottom - band.top > 52 && inside.filter(l => l.x < seam).length >= 3 &&
      inside.filter(l => l.x > seam).length >= 3;
  }
  const merged: Band[] = [];
  for (const band of bands) {
    const prev = merged.at(-1);
    if (prev?.split === band.split) prev.bottom = band.bottom;
    else merged.push({ ...band });
  }
  // Very fragmented layouts are more legible at their original aspect ratio.
  if (merged.length > 9) return { page, content, seam, bands: [] };
  for (let i = 1; i < merged.length; i++) {
    merged[i - 1].bottom = merged[i].top = (merged[i - 1].bottom + merged[i].top) / 2;
  }
  return { page, content, seam, bands: merged };
}

export function composeFrame(frame: Frame, columns: boolean, trim: boolean): Composition {
  const box = trim ? frame.content : frame.page;
  const { bands, seam } = frame;
  if (!columns || !seam || !bands.some(b => b.split) || seam <= box.x || seam >= box.x + box.width) {
    return { width: box.width, height: box.height, divided: false,
      pieces: [{ ...box, scale: 1, offset: 0, column: "full" }] };
  }
  const width = box.width;
  const pieces: Piece[] = [];
  let offset = 0;
  function add(rect: Box, column: Piece["column"]) {
    const scale = width / rect.width;
    if (pieces.length) offset += 10;
    pieces.push({ ...rect, scale, offset, column });
    offset += rect.height * scale;
  }
  for (const [i, band] of bands.entries()) {
    const y = i === 0 ? box.y : band.top;
    const bottom = i === bands.length - 1 ? box.y + box.height : band.bottom;
    const part = { ...box, y, height: bottom - y };
    if (!band.split) add(part, "full");
    else {
      add({ ...part, width: seam - box.x }, "left");
      add({ ...part, x: seam, width: box.x + box.width - seam }, "right");
    }
  }
  return { width, height: offset, pieces, divided: true };
}

export function project<T extends PageRun>(line: T, view: Composition): T {
  const piece = view.pieces.find(p => line.y - line.height * 0.3 >= p.y &&
    line.y - line.height * 0.3 < p.y + p.height && line.x + line.width / 2 >= p.x &&
    line.x + line.width / 2 < p.x + p.width) ?? view.pieces[0];
  return { ...line, x: (line.x - piece.x) * piece.scale, y: (line.y - piece.y) * piece.scale + piece.offset,
    width: line.width * piece.scale, height: line.height * piece.scale };
}

export function exportSheets(mode: ReaderMode, reverse: boolean) {
  const order = reverse ? ["zh", "en"] as const : ["en", "zh"] as const;
  if (mode === "translation") return [["zh"]] as const;
  return mode === "vertical" ? [[order[0]], [order[1]]] : [order];
}
