import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import notoUrl from "@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf?url";
import { alignPages, groupRuns, type PageRun, type ReadingPair } from "./page-layout";
import { analyzeFrame, composeFrame, project, type Frame, type ReaderMode, type Size } from "./reading-frame";
import { typeset, type InkLine } from "./reading-type";
import { readingMath } from "./reading-math";

GlobalWorkerOptions.workerSrc = workerUrl;
export interface ReadingOptions { mode: ReaderMode; reverse: boolean; trim: boolean; translatedOnly: boolean; cut: boolean }
export interface Book extends ReturnType<typeof alignPages> {
  pdf: PDFDocumentProxy;
  originals: PageRun[][];
  frames: Map<number, Frame>;
  fingerprint: string;
}
export const openPDF = (data: Uint8Array) => getDocument({ data, useSystemFonts: true });
let fontTask: Promise<ArrayBuffer> | undefined;
export function fontData() {
  if (!fontTask) fontTask = fetch(notoUrl).then(async response => {
    if (!response.ok) throw new Error("无法载入本地字体");
    const bytes = await response.arrayBuffer();
    const face = await new FontFace("MarkWeave Noto", bytes.slice(0)).load();
    document.fonts.add(face);
    return bytes;
  }).catch(error => { fontTask = undefined; throw error; });
  return fontTask;
}
const family = '"MarkWeave Noto", "Microsoft YaHei", sans-serif';

export async function matchBook(pdf: PDFDocumentProxy, pairs: ReadingPair[], signal: AbortSignal,
    report: (message: string) => void): Promise<Book> {
  const originals: PageRun[][] = [];
  const fonts = fontData().catch(() => undefined);
  for (let i = 1; i <= pdf.numPages; i++) {
    signal.throwIfAborted();
    report("正在本机匹配第 " + i + " / " + pdf.numPages + " 页");
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const text = await page.getTextContent();
    const runs: PageRun[] = [];
    for (const item of text.items) {
      if (!("str" in item) || !item.str.trim() || Math.abs(item.transform[1]) > 0.3 || viewport.rotation !== 0) continue;
      const [x,y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
      runs.push({ x, y, width: item.width, height: item.height, text: item.str });
    }
    originals.push(runs);
  }
  await fonts;
  signal.throwIfAborted();
  const matches = alignPages(originals, pairs.map(p => ({ ...p, text: readingMath(p.text) })));
  return { ...matches, pdf, originals: originals.map(groupRuns), frames: new Map(),
    fingerprint: pdf.fingerprints[0] || crypto.randomUUID() };
}

function canvas(w: number, h: number) {
  const result = document.createElement("canvas");
  result.width = Math.max(1, Math.ceil(w));
  result.height = Math.max(1, Math.ceil(h));
  return result;
}

function frameFor(source: HTMLCanvasElement, size: Size, lines: PageRun[]) {
  const scale = Math.min(1.85, 1480 / Math.max(size.width, size.height));
  const small = canvas(size.width * scale, size.height * scale);
  const c = small.getContext("2d")!;
  c.drawImage(source, 0, 0, small.width, small.height);
  const frame = analyzeFrame(size, lines, c.getImageData(0, 0, small.width, small.height));
  small.width = 0;
  return frame;
}

export function paint(canvas: HTMLCanvasElement, size: Size, rows: InkLine[]) {
  const c = canvas.getContext("2d")!;
  c.save();
  c.scale(canvas.width / size.width, canvas.height / size.height);
  c.fillStyle = "#131923";
  for (const row of rows) {
    c.font = (row.bold ? "bold " : "") + row.height + "px " + family;
    c.fillText(row.text, row.x, row.y, row.width);
  }
  c.restore();
}

export async function drawPage(book: Book, index: number, options: ReadingOptions, signal: AbortSignal, forExport = false) {
  const page = await book.pdf.getPage(index + 1);
  signal.throwIfAborted();
  const { width, height } = page.getViewport({ scale: 1 });
  const columns = options.mode === "columns" || (options.mode !== "spread" && options.cut);
  const scale = Math.min(columns ? 4 : 2.8, 3800 / Math.max(width, height));
  const viewport = page.getViewport({ scale });
  const source = canvas(viewport.width, viewport.height);
  const task = page.render({ canvas: source, viewport });
  const stop = () => task.cancel();
  signal.addEventListener("abort", stop, { once: true });
  try { await task.promise; } finally { signal.removeEventListener("abort", stop); }
  signal.throwIfAborted();
  const originals = book.originals[index], masks = book.pages[index];
  const frame = book.frames.get(index) ?? frameFor(source, { width, height }, originals);
  book.frames.set(index, frame);
  const view = composeFrame(frame, columns, options.trim);
  // The split layout has already doubled both dimensions of a column.
  // Keep about 220 dpi in original page units, without upsampling its JPEG.
  const factor = Math.min(scale, forExport ? (view.divided ? 1.55 : 2.65) : 4,
    7200 / view.height, Math.sqrt(10_000_000 / (view.width * view.height)));
  const original = canvas(view.width * factor, view.height * factor);
  const translated = canvas(original.width, original.height);
  const context = original.getContext("2d")!;
  context.fillStyle = "#e2e6ec";
  context.fillRect(0, 0, original.width, original.height);
  for (const p of view.pieces) {
    context.drawImage(source, p.x * scale, p.y * scale, p.width * scale, p.height * scale,
      0, p.offset * factor, original.width, p.height * p.scale * factor);
  }
  source.width = 0;
  const copy = translated.getContext("2d")!;
  copy.drawImage(original, 0, 0);
  copy.save();
  copy.scale(factor, factor);
  copy.fillStyle = "#fff";
  // Erase all matched lines before drawing any new baselines. A Chinese line
  // may now occupy parts of two old baselines.
  for (const line of masks) {
    const { x, y, height: h, width: w } = project(line, view);
    const above = line.above ?? 0.84, below = line.below ?? 0.265;
    copy.fillRect(x - 0.065 * h, y - h * above, w + 0.13 * h, h * (above + below));
  }
  copy.restore();
  copy.font = "100px " + family;
  const metrics = new Map<string, number>();
  function measure(text: string) {
    const cached = metrics.get(text);
    if (cached !== undefined) return cached;
    const w = copy.measureText(text).width / 100;
    metrics.set(text, w);
    return w;
  }
  const ink = typeset(masks, measure, originals).map(row => project(row, view));
  if (!forExport) paint(translated, view, ink);
  const hits = new Map(masks.map(l => [l.x + "/" + l.y, l.pair]));
  const english = originals.map(line => {
    const pair = hits.get(line.x + "/" + line.y) ?? -1;
    return project({ ...line, pair, bold: false }, view);
  });
  const chinese = [...english.filter(l => l.pair === -1), ...ink];
  // Iterate in reading order for selections that cover multiple lines.
  const order = (a: InkLine, b: InkLine) => {
    if (view.divided || !frame.seam) return a.y - b.y || a.x - b.x;
    const region = (line: InkLine) => {
      const y = line.y + view.pieces[0].y - line.height * 0.35;
      const i = frame.bands.findIndex(band => y < band.bottom);
      if (i < 0) return frame.bands.length * 2;
      return 2 * i + Number(frame.bands[i].split && line.x + view.pieces[0].x > frame.seam);
    };
    return region(a) - region(b) || a.y - b.y || a.x - b.x;
  };
  return { original, translated, english: english.sort(order), chinese: chinese.sort(order), view };
}
export type Spread = Awaited<ReturnType<typeof drawPage>>;

// Transparent selectable text follows the same geometry as the paper. Only
// the translated side's new text is selectable where English was replaced.
export function pageLayer(image: HTMLCanvasElement, lines: InkLine[], size: Size, page: number) {
  const paper = document.createElement("div");
  paper.className = "mw-paper";
  image.dataset.page = String(page + 1);
  image.setAttribute("aria-hidden", "true");
  paper.append(image);
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 " + size.width + " " + size.height);
  svg.setAttribute("preserveAspectRatio", "none");
  for (const l of lines) {
    if (l.width <= 0 || !l.text.trim()) continue;
    const group = document.createElementNS(ns, "g");
    if (l.pair >= 0) {
      group.setAttribute("data-pair", String(l.pair));
      const rect = document.createElementNS(ns, "rect");
      rect.setAttribute("x", String(l.x - 1));
      rect.setAttribute("y", String(l.y - l.height * 0.92));
      rect.setAttribute("width", String(l.width + 2));
      rect.setAttribute("height", String(l.height * 1.17));
      rect.setAttribute("rx", "1.3");
      group.append(rect);
    }
    const row = document.createElementNS(ns, "text");
    row.setAttribute("x", String(l.x));
    row.setAttribute("y", String(l.y));
    row.setAttribute("font-size", String(l.height));
    row.setAttribute("textLength", String(l.width));
    row.setAttribute("lengthAdjust", "spacingAndGlyphs");
    row.textContent = l.text;
    group.append(row);
    svg.append(group);
  }
  paper.append(svg);
  return paper;
}
