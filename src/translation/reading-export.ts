import { PDFDocument, PDFName, beginText, endText, clip, endPath, rectangle, popGraphicsState, pushGraphicsState, rgb,
  setLineWidth, setStrokingRgbColor, setTextRenderingMode, TextRenderingMode, type PDFEmbeddedPage, type PDFPage } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { exportSheets } from "./reading-frame";
import type { InkLine } from "./reading-type";
import { drawPage, fontData, paint, type Book, type ReadingOptions, type Spread } from "./reading-render";

async function originalPages(out: PDFDocument, file: Blob, indices: number[], signal: AbortSignal) {
  const result = new Map<number, PDFEmbeddedPage>();
  try {
    const source = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false });
    const pages = source.getPages();
    for (const page of pages) {
      for (const key of ["Annots", "AA", "Metadata", "PieceInfo"]) page.node.delete(PDFName.of(key));
    }
    const valid = indices.filter(i => {
      const p = pages[i];
      if (!p || p.getRotation().angle || !p.node.Contents()) return false;
      const media = p.getMediaBox(), crop = p.getCropBox();
      return !media.x && !media.y && !crop.x && !crop.y && media.width === crop.width && media.height === crop.height;
    });
    signal.throwIfAborted();
    // A form XObject carries only page art. Do not clone the source catalog,
    // scripts, actions, annotations, attachments or author metadata.
    const embedded = await out.embedPages(valid.map(n => pages[n]));
    embedded.forEach((p, i) => result.set(valid[i], p));
  } catch { signal.throwIfAborted(); } // Fall back to the rendered artwork.
  return result;
}

export async function exportBook(book: Book, file: Blob, options: ReadingOptions, indices: number[],
    signal: AbortSignal, report: (count: number) => void) {
  const out = await PDFDocument.create();
  out.setCreator("MarkWeave");
  out.setTitle(options.mode === "translation" ? "MarkWeave · 中文译页" : "MarkWeave · 双语对照");
  out.registerFontkit(fontkit);
  const font = await out.embedFont(await fontData(), { subset: true, customName: "NotoSansSC" });
  const supported = new Set(font.getCharacterSet());
  const drawable = (s: string) => Array.from(s).every(c => supported.has(c.codePointAt(0)!));
  // Keep full-size originals as vector pages. Reassembled column views use
  // the clipped raster and their own text layer to avoid hidden duplicate text.
  const vectors = options.mode === "translation" || options.mode === "columns" || (options.mode === "vertical" && options.cut) ?
    new Map<number, PDFEmbeddedPage>() : await originalPages(out, file, indices, signal);

  async function surface(sheet: PDFPage, spread: Spread, x: number, language: "en" | "zh") {
    const { view } = spread;
    const isEnglish = language === "en";
    const image = isEnglish ? spread.original : spread.translated;
    const lines = isEnglish ? spread.english : spread.chinese;
    const raster: InkLine[] = [], visible: InkLine[] = [], hidden: InkLine[] = [];
    for (const line of lines) {
      if (isEnglish || line.pair === -1) hidden.push(line);
      else if (!drawable(line.text)) raster.push(line);
      else visible.push(line);
    }
    if (raster.length) paint(image, view, raster);
    const blob = await new Promise<Blob | null>(done => image.toBlob(done, "image/jpeg", 0.89));
    if (!blob) throw new Error("图像转换失败");
    const background = await out.embedJpg(await blob.arrayBuffer());
    sheet.drawImage(background, { x, y: 0, width: view.width, height: view.height });
    function write(line: InkLine, invisible: boolean) {
      const text = invisible ? line.text.normalize("NFKC").replace(/[\u0000-\u001f]/g, " ") : line.text;
      if (!text.trim() || line.width < 0.02 || (invisible && !drawable(text))) return;
      const natural = font.widthOfTextAtSize(text, line.height);
      if (!natural) return;
      const size = line.height * Math.min(invisible ? 1.25 : 1, line.width / natural);
      const left = x + line.x, y = view.height - line.y;
      if (line.bold && !invisible) {
        sheet.pushOperators(pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.FillAndOutline), endText());
        sheet.pushOperators(setStrokingRgbColor(0.08, 0.11, 0.16), setLineWidth(size * 0.021));
      }
      sheet.drawText(text, { x: left, y, size, font, color: rgb(0.08, 0.11, 0.16) });
      if (line.bold && !invisible) sheet.pushOperators(popGraphicsState());
    }
    for (const line of visible) write(line, false);
    sheet.pushOperators(pushGraphicsState(), beginText(), setTextRenderingMode(TextRenderingMode.Invisible), endText());
    for (const line of hidden) write(line, true);
    sheet.pushOperators(popGraphicsState());
  }

  for (const [n, index] of indices.entries()) {
    signal.throwIfAborted();
    report(n + 1);
    const spread = await drawPage(book, index, options, signal, true);
    const { width, height } = spread.view;
    for (const sides of exportSheets(options.mode, options.reverse)) {
      const gap = 12;
      const sheet = out.addPage([width * sides.length + gap * (sides.length - 1), height]);
      if (sides.length === 2) sheet.drawRectangle({ x: width, y: 0, width: gap, height, color: rgb(0.90, 0.92, 0.94) });
      for (const [pos, language] of sides.entries()) {
        signal.throwIfAborted();
        const x = pos * (width + gap);
        const vector = language === "en" && vectors.get(index);
        if (vector) {
          const box = spread.view.pieces[0];
          sheet.pushOperators(pushGraphicsState(), rectangle(x, 0, width, height), clip(), endPath());
          sheet.drawPage(vector, { x: x - box.x, y: height - vector.height + box.y });
          sheet.pushOperators(popGraphicsState());
        } else await surface(sheet, spread, x, language);
      }
    }
    spread.original.width = spread.translated.width = 0;
    await new Promise<void>(done => setTimeout(done, 0));
  }
  signal.throwIfAborted();
  return new Blob([new Uint8Array(await out.save())], { type: "application/pdf" });
}
