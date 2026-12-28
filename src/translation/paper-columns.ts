import type { PDFPageProxy } from "pdfjs-dist";
import type { PaperColumnPlan } from "../platform/desktop";
import { toLocalAppUrl } from "../platform/local-file-url";
import { groupRuns, type PageRun } from "./page-layout";
import { analyzeFrame, findSeam } from "./reading-frame";
import { openPDF } from "./reading-render";

// Check the two actual page images together. The translated paragraph may
// extend into a gap that was empty in the original, especially near figures.
async function layout(en: PDFPageProxy, zh: PDFPageProxy): Promise<PaperColumnPlan | null> {
  const size = en.getViewport({ scale: 1 }), other = zh.getViewport({ scale: 1 });
  if (size.rotation || other.rotation || Math.abs(size.width - other.width) > 1 ||
      Math.abs(size.height - other.height) > 1) return null;
  const runs: PageRun[] = [];
  for (const item of (await en.getTextContent()).items) {
    if (!("str" in item) || !item.str.trim() || Math.abs(item.transform[1]) > 0.3) continue;
    const [x, y] = size.convertToViewportPoint(item.transform[4], item.transform[5]);
    runs.push({ x, y, width: item.width, height: item.height, text: item.str });
  }
  const lines = groupRuns(runs);
  if (!findSeam(lines, size.width)) return null;
  const scale = Math.min(2, 1500 / Math.max(size.width, size.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(size.width * scale);
  canvas.height = Math.ceil(size.height * scale);
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  const render = async (page: PDFPageProxy) => {
    await page.render({ canvas, viewport: page.getViewport({ scale }) }).promise;
    return context.getImageData(0, 0, canvas.width, canvas.height);
  };
  try {
    const ink = await render(en), translated = await render(zh);
    for (let i = 0; i < ink.data.length; i += 4) {
      ink.data[i] = Math.min(ink.data[i], translated.data[i], translated.data[i + 1], translated.data[i + 2]);
    }
    const { seam, bands } = analyzeFrame(size, lines, ink);
    if (!bands.some(b => b.split)) return null;
    return {
      seam: seam / size.width,
      bands: bands.map((band, i) => ({
        top: i ? band.top / size.height : 0,
        bottom: i === bands.length - 1 ? 1 : band.bottom / size.height,
        split: band.split,
      })),
    };
  } finally { canvas.width = canvas.height = 0; }
}

export async function columnPlans(source: string, mono: string, progress: (n: number, total: number) => void) {
  const tasks: ReturnType<typeof openPDF>[] = [];
  const load = async (file: string) => {
    const response = await fetch(toLocalAppUrl(file), { cache: "no-store" });
    if (!response.ok) throw Error("无法读取分栏所需的 PDF。");
    const task = openPDF(new Uint8Array(await response.arrayBuffer()));
    tasks.push(task);
    return task.promise;
  };
  try {
    const original = await load(source), translated = await load(mono);
    if (original.numPages !== translated.numPages) throw Error("原件与译文的页数不一致。");
    const result: (PaperColumnPlan | null)[] = [];
    for (let n = 1; n <= original.numPages; n++) {
      progress(n, original.numPages);
      const en = await original.getPage(n), zh = await translated.getPage(n);
      try { result.push(await layout(en, zh)); }
      finally { en.cleanup(); zh.cleanup(); }
    }
    return result;
  } finally { await Promise.all(tasks.map(task => task.destroy())); }
}
