import type { PageLine, PageRun } from "./page-layout";

export interface InkLine extends PageRun { pair: number; bold: boolean }
type Measure = (s: string) => number;
const opening = /[（【《「『“‘(]$/;
const closing = /^[。，、；：！？）】》」』”’…,.!?:;%×)\]]/;
const segmenter = new Intl.Segmenter("zh", { granularity: "word" });

// Keep citations, decimals, identifiers, Latin words and their units intact.
// The original text remains available for copying even across a visual wrap.
function words(text: string) {
  const chunks = text.match(/\[[\d,; –-]+\]|\d+(?:\.\d+)?(?:[~–—-]\d+(?:\.\d+)?)?(?:\s?(?:[%×倍]|[kmgt]?i?b(?:ps|\/s)?\b|[μµunm]s\b|[kmg]hz\b))?|[a-z][a-z0-9]*(?:[./_-][a-z0-9]+)*|\p{Script=Han}+|\s+|./giu) ?? [];
  const units: string[] = [];
  for (const chunk of chunks) {
    if (/^\p{Script=Han}/u.test(chunk)) {
      for (const part of segmenter.segment(chunk)) units.push(part.segment);
    } else units.push(chunk);
  }
  const result: string[] = [];
  for (const unit of units) {
    if (result.length && (closing.test(unit) || /^\s+$/.test(unit) || opening.test(result.at(-1)!))) {
      result[result.length - 1] += unit;
    } else result.push(unit);
  }
  return result;
}

function paragraph(group: PageLine[], measure: Measure): InkLine[] {
  const first = group[0], last = group.at(-1)!;
  const text = group.map(l => l.translation).join("").trim();
  if (!text) return [];
  const bold = first.height >= 12 || (group.length === 1 && first.text.length < 42 && !/[.?!]$/.test(first.text));
  const tokens = words(text);
  const sizes = tokens.map(measure);
  const x = Math.min(...group.map(l => l.x));
  const right = Math.max(...group.map(l => l.x + l.width));
  const h = first.height;
  // End short titles on their original baseline. Center standalone headings
  // instead of pinning a short translated title to the original left edge.
  if (group.length === 1) {
    const height = h * (bold ? 0.99 : 0.94);
    const width = Math.min(first.width, measure(text) * height * (bold ? 1.025 : 1));
    const center = bold && (h > 13 || /^(?:abstract|references|acknowledg\w+)$/i.test(first.text.trim()));
    return [{ x: x + (center ? (first.width - width) / 2 : 0), y: first.y, width, height, bold, text, pair: first.pair }];
  }
  const lead = (last.y - first.y) / (group.length - 1);
  const available = last.y - first.y + h;
  const maxFont = Math.min(h * 1.13, available / 1.25);
  // Compose within a connected paragraph only. New baselines fit inside the
  // original bounding box, so whitespace can improve leading and type size.
  let rows: { text: string; x: number; width: number }[] = [];
  let font = maxFont;
  for (let step = 0; step <= 24; step++) {
    font = Math.max(h * 0.63, maxFont - h * step * 0.024);
    rows = [];
    let i = 0;
    while (i < tokens.length) {
      const from = i;
      const start = rows.length ? x : first.x;
      const lineWidth = right - start;
      let measured = 0;
      while (i < tokens.length && (from === i || (measured + sizes[i]) * font <= lineWidth)) measured += sizes[i++];
      const str = tokens.slice(from, i).join("").trim();
      if (str) rows.push({ text: str, x: start, width: Math.min(lineWidth, measure(str) * font) });
    }
    if (rows.length && rows.length <= group.length && (rows.length - 1) * font * 1.23 + font <= available + h * 0.04) break;
  }
  if (!rows.length || rows.length > group.length) {
    // Unusually long strings or strings without wrap points.
    return group.filter(line => line.translation.trim()).map(line => ({ ...line, bold: false,
      height: line.height * 0.92, text: line.translation.trim() }));
  }
  const spacing = rows.length > 1 ? Math.min(lead * 1.6, (available - font) / (rows.length - 1)) : 0;
  return rows.map((row, i) => ({ ...row, pair: first.pair, bold: false,
    y: first.y + 0.78 * (font - h) + spacing * i, height: font }));
}

export function typeset(lines: PageLine[], measure: Measure, originals: PageRun[] = []) {
  const groups: PageLine[][] = [];
  // A formula, inline image or another text fragment can occupy the rest of
  // a line. End the paragraph at that obstacle rather than drawing over it.
  const occupied = new Set(lines.filter(line => originals.some(run =>
    Math.abs(run.y - line.y) < line.height * 0.45 && run.x > line.x + line.width + 0.5 &&
    run.x < line.x + line.width + line.height * 1.6)));
  for (const line of lines) {
    const last = groups.at(-1)?.at(-1);
    if (last && last.pair === line.pair && Math.abs(last.height - line.height) < line.height * 0.2 &&
        Math.abs(last.x - line.x) < line.height * 2.5 && line.y - last.y > line.height * 0.7 &&
        line.y - last.y < line.height * 1.7 && !occupied.has(line) && !occupied.has(last)) {
      groups.at(-1)!.push(line);
    } else groups.push([line]);
  }
  return groups.flatMap(group => paragraph(group, measure));
}
