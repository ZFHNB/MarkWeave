import { toLocalAppUrl } from "../platform/local-file-url";

const han = (s: string) => s.match(/\p{Script=Han}/gu)?.length ?? 0;
const words = (s: string) => s.match(/[A-Za-z]{3,}/g)?.length ?? 0;
const prose = /\b(?:[A-Za-z][\w'-]*[\s,.:;()“”"’—-]+){13}[A-Za-z]{2,}\b/;
const bibliography = /^(?:#+\s*)?(?:\d+[.)]?\s*)?(?:references|bibliography|works cited|参考文献)\s*[：:]?$/i;
const nextSection = /^(?:#+\s*)?(?:附录(?=\s|$|[：:A-Z0-9Ⅰ-Ⅻ一二三四五六七八九十])|(?:appendi(?:x|ces)|supplementary material|补充材料|(?:neurips\s*)?(?:paper checklist|论文检查清单|论文核对清单|论文清单))(?:\s|$|[：:]))/i;

// PDF.js can join a diagram's repeated node labels into one apparent
// sentence. Collapse repeated acronym labels and runs of numbered model IDs.
function hasEnglishProse(text: string) {
  const labels = /\b([A-Z]{2,16}(?:[ -][A-Z][a-z]{1,15})?)(?:\s+\1\b){2,}/g;
  const series = /\b([A-Za-z][\w-]{1,40})-\d{1,5}(?:\s+\1-\d{1,5}){2,}\b/g;
  return prose.test(text.replace(series, "$1").replace(labels, "$1"));
}

function percentages(text: string) {
  // PDF text runs sometimes split the decimal point, sign and percent symbol.
  const normalized = text.normalize("NFKC").replace(/(\d)\s*\.\s*(?=\d)/g, "$1.").replace(/\u2212/g, "-");
  const result = new Map<number, string>();
  for (const match of normalized.matchAll(/(-?\d+(?:\.\d+)?)\s*%|百分之\s*(-?\d+(?:\.\d+)?)/g)) {
    const literal = match[1] ?? match[2];
    result.set(Number(literal), literal + "%");
  }
  return result;
}

function inBibliography(line: string, previous: boolean) {
  const title = line.trim().replace(/\*\*/g, "");
  return bibliography.test(title) || (previous && !nextSection.test(title));
}

interface NumberContext { original: string; translated: string }
export interface PageIssue { page: number; message: string; anchors: string[]; numbers?: NumberContext }

// A missing number has no offset. Pair sentences only when the same source
// sentence also contains percentages that survived on the translated page.
function numberContext(source: string, page: string, missing: number[]): NumberContext | undefined {
  const english = source.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+/).filter(s => {
    const values = percentages(s);
    return missing.every(value => values.has(value));
  });
  if (english.length !== 1 || english[0].length > 800) return;
  const shared = [...percentages(english[0]).keys()].filter(n => !missing.includes(n));
  if (!shared.length) return;
  const chinese = page.split(/[。！？]/).filter(s => {
    const values = percentages(s);
    return shared.every(value => values.has(value));
  });
  if (chinese.length !== 1 || han(chinese[0]) < 6 || chinese[0].length > 800) return;
  return { original: english[0], translated: chinese[0].trim() };
}

export function matchingSentence(md: string, context: NumberContext) {
  // Preserve the note's own punctuation and offsets. Do not offer a replacement
  // for a partial match, duplicated sentence, code, table or link.
  const key = (s: string) => s.normalize("NFKC").replace(/\s/g, "");
  const expected = key(context.translated);
  let hit: { start: number; text: string; line: number } | undefined;
  for (const { visible, line, offset } of proseLines(md)) {
    for (const part of visible.matchAll(/[^。！？]+/g)) {
      const text = part[0].trim();
      if (/[|<>$\x60\[\]*_\\]/.test(text) || key(text) !== expected) continue;
      if (hit) return;
      hit = { start: offset + part.index! + part[0].indexOf(text), text, line };
    }
  }
  return hit;
}
export interface PaperCheck {
  pages: number; chars: number; review: number[]; percentageWarning?: string;
  issues?: PageIssue[];
}

// Page breaks and paragraph offsets change after the PDF is laid out again.
// Verify the PDF pair first, then look for long English passages and loss of
// Chinese text at the Markdown stage. These are coverage hints, not proof of accuracy.
export function inspectPages(original: string[], translated: string[]): PaperCheck {
  if (!original.length || original.length !== translated.length) throw Error("译文页数与原件不符，请检查中文 PDF。");
  const review: number[] = [];
  const missing: string[] = [];
  const issues: PageIssue[] = [];
  let chars = 0, references = false;
  for (const [i, page] of translated.entries()) {
    const count = han(page);
    chars += count;
    // PDF text extraction puts a line break at the right margin. Join the
    // lines before testing for prose, and use the source to locate the end
    // of a bibliography even if its following heading was translated.
    if (references && original[i].split("\n").slice(0, 6).some(line => nextSection.test(line.trim()))) references = false;
    const body: string[] = [];
    for (const line of page.split(/\n/)) {
      references = inBibliography(line, references);
      if (!references) body.push(line);
    }
    const text = body.join(" ");
    const reasons: string[] = [];
    let numbers: NumberContext | undefined;
    if (!references || words(text) >= 70) {
      const found = percentages(page);
      const absent = [...percentages(original[i])].filter(([number]) => !found.has(number));
      if (absent.length) {
        numbers = numberContext(original[i], page, absent.map(([number]) => number));
        const values = absent.slice(0, 4).map(([, value]) => value).join("、");
        reasons.push("中文版未检出原文中的 " + values + (absent.length > 4 ? " 等" : "") + "，请核对数值。");
        missing.push("第 " + (i + 1) + " 页的 " + values + (absent.length > 4 ? " 等" : ""));
      }
    }
    if (hasEnglishProse(text) || (words(original[i]) >= 70 && count < 15 && (!references || words(text) >= 70))) {
      review.push(i + 1);
      reasons.push("译页可能仍含英文正文，或缺少中文内容。");
    }
    if (reasons.length) {
      const english = text.match(prose)?.[0].trim();
      const anchors = [...text.matchAll(/\p{Script=Han}{8,}/gu)].map(m => m[0])
        .sort((a, b) => b.length - a.length).slice(0, 6);
      if (english) anchors.unshift(english);
      issues.push({ page: i + 1, message: reasons.join(" "), anchors, ...(numbers && { numbers }) });
    }
  }
  if (!chars) throw Error("中文 PDF 没有可识别的中文，请先核对译文。");
  const percentageWarning = missing.length ? "中文 PDF 未检出原文" + missing.slice(0, 4).join("，")
    + (missing.length > 4 ? " 等" : "") + "，请核对数值。" : "";
  return { pages: original.length, chars, review, ...(issues.length && { issues }), ...(percentageWarning && { percentageWarning }) };
}

function* proseLines(md: string) {
  let references = false, inHeader = false, fence = "";
  let i = -1;
  for (const item of md.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)) {
    i++;
    const text = item[1];
    if (!i && /^\uFEFF?---\s*$/.test(text)) { inHeader = true; continue; }
    if (inHeader) { if (text.trim() === "---") inHeader = false; continue; }
    if (fence) { if (text.trimStart().startsWith(fence)) fence = ""; continue; }
    const code = /^ {0,3}(\x60{3,}|~{3,})/.exec(text);
    if (code) { fence = code[1]; continue; }
    references = inBibliography(text, references);
    if (references) continue;
    // Preserve offsets when masking markup. Never offer an edit to a URL,
    // inline code, image destination or HTML attribute.
    const visible = text.replace(/<[^>]+>|\x60[^\x60]*\x60|!?\[[^\]]*\]\([^)]*\)/g, s => "|".repeat(s.length));
    yield { visible, line: i + 1, offset: item.index! };
  }
}

export function englishPassages(md: string) {
  const found: { line: number; start: number; text: string }[] = [];
  for (const { visible, line, offset } of proseLines(md)) {
    if (!hasEnglishProse(visible)) continue;
    // The detection threshold is fourteen words, but an editable excerpt
    // must include the rest of the phrase as well.
    for (const match of visible.matchAll(/\b[A-Za-z][\w'-]*(?:[ \t,.:;()“”"’—]+[A-Za-z][\w'-]*){13,}\b/g)) {
      if (hasEnglishProse(match[0])) found.push({ line, start: offset + match.index!, text: match[0] });
    }
  }
  return found;
}

export function checkMarkdown(md: string, check: PaperCheck) {
  const lines = [...new Set(englishPassages(md).map(match => match.line))];
  const list = (items: number[]) => items.slice(0, 10).join("、") + (items.length > 10 ? " 等" : "");
  return [
    check.review.length ? "中文 PDF 第 " + list(check.review) + " 页可能有漏译。" : "",
    check.percentageWarning ?? "",
    lines.length ? "Markdown 第 " + list(lines) + " 行含较长英文。" : "",
    han(md) < check.chars * 0.65 ? "中文正文比 PDF 少得多，请检查解析范围。" : "",
  ].filter(Boolean);
}

async function readPages(file: string) {
  const { openPDF } = await import("./reading-render");
  const res = await fetch(toLocalAppUrl(file), { cache: "no-store" });
  if (!res.ok) throw Error("无法读取 PDF，请确认文件位置。");
  const task = openPDF(new Uint8Array(await res.arrayBuffer()));
  try {
    const pdf = await task.promise;
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const layer = await page.getTextContent();
      pages.push(layer.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join(""));
      page.cleanup();
    }
    return pages;
  } finally { await task.destroy(); }
}

export async function checkPaper(source: string, mono: string) {
  return inspectPages(await readPages(source), await readPages(mono));
}
