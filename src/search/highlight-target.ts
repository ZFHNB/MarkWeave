import { normalizeSearch } from "./fuzzy";
import { locatePassage, passageHighlightEnd, searchTerms, type Passage } from "./passages";

/** 剥离常见 Markdown 块级前缀与行内语法标记，便于与渲染后的 DOM 文本比对 */
export function stripMarkdownInlineSyntax(raw: string): string {
  return raw
    .replace(/^\s*(?:>{1,3}\s*|#{1,6}\s+|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+|\d+[.)]\s+)/, "")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__|~~|==|\*|_)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildSearchNeedles(query?: string): string[] {
  const q = normalizeSearch(query ?? "");
  if (!q) return [];
  const terms = [...new Set(searchTerms(q))].slice(0, 24);
  return [q, ...terms.filter((term) => term !== q).sort((a, b) => b.length - a.length)];
}

const graphemes = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;

function* sourceSegments(text: string) {
  if (graphemes) {
    yield* graphemes.segment(text);
    return;
  }
  for (const match of text.matchAll(/.\p{M}*/gsu)) {
    yield { segment: match[0], index: match.index };
  }
}

/** 把规范化文本中的命中区间映回 textarea 使用的原始 UTF-16 偏移。 */
function sourceRange(text: string, start: number, end: number): { from: number; to: number } {
  let cursor = 0;
  let from = -1;
  let space = true; // normalizeSearch 会去掉开头空白，并把连续空白折叠为一个空格。
  for (const { segment, index } of sourceSegments(text)) {
    for (const char of segment.normalize("NFKC").toLowerCase()) {
      const whitespace = /\s/.test(char);
      if (whitespace && space) continue;
      space = whitespace;
      cursor += char.length;
      if (from < 0 && cursor > start) from = index;
      if (cursor >= end) return { from, to: index + segment.length };
    }
  }
  return { from: Math.max(0, from), to: text.length };
}

function findQueryMatch(markdown: string, start: number, end: number, query?: string) {
  const from = Math.max(0, Math.min(start, markdown.length));
  const to = Math.max(from, Math.min(end, markdown.length));
  const needles = buildSearchNeedles(query);
  if (needles.length && from < to) {
    const slice = markdown.slice(from, to);
    const normalized = normalizeSearch(slice);
    for (const needle of needles) {
      const index = normalized.indexOf(needle);
      if (index < 0) continue;
      const match = sourceRange(slice, index, index + needle.length);
      return { from: from + match.from, to: from + match.to, matched: true };
    }
  }
  return { from, to, matched: false };
}

/**
 * 在可能跨越多块的检索片段 [offset, endOffset] 内，定位与用户查询词最匹配的子区间。
 * 典型场景：检索片断由“标题 + 多个列表项”合并而成时，把跳转锚点从标题精准推进到含关键词的列表项。
 */
export function resolveQueryJumpRange(
  markdown: string,
  offset: number,
  endOffset: number,
  query?: string
): { targetOffset: number; highlightEnd: number } {
  const { from, to, matched } = findQueryMatch(markdown, offset, endOffset, query);
  if (!matched) return { targetOffset: from, highlightEnd: to };
  const nextNl = markdown.indexOf("\n", to);
  return {
    targetOffset: Math.max(offset, markdown.lastIndexOf("\n", from) + 1),
    highlightEnd: Math.min(endOffset, nextNl < 0 ? markdown.length : nextNl),
  };
}

/** 磁盘上的列表标记等可能在打开后被规范化，此时首个可定位的锚点常常只是标题。 */
export function locateSearchPassage(markdown: string, passage: Passage, query?: string) {
  const offset = locatePassage(markdown, passage);
  if (offset === null) return null;
  const end = passageHighlightEnd(markdown, offset, { ...passage, highlight: true }) ?? offset + 1;
  if (!query || end > offset + 1 || passage.text.length <= 1) return { offset, end };

  // 只在锚点附近核对原命中行的完整可见文本，避免误选其他段落中相同的关键词。
  const { targetOffset, highlightEnd } = resolveQueryJumpRange(passage.text, 0, passage.text.length, query);
  const visible = (line: string) => normalizeSearch(stripMarkdownInlineSyntax(line));
  const expected = visible(passage.text.slice(targetOffset, highlightEnd));
  if (!expected) return { offset, end };
  const radius = passage.text.length + 80;
  const start = Math.max(0, offset - radius);
  const window = markdown.slice(start, offset + radius);
  let best = { offset, end };
  let distance = Infinity;
  for (const match of window.matchAll(/[^\r\n]+/g)) {
    const pos = start + match.index;
    if ((pos > 0 && markdown[pos - 1] !== "\n") || visible(match[0]) !== expected) continue;
    const stop = pos + match[0].length;
    if (stop < markdown.length && !/[\r\n]/.test(markdown[stop])) continue;
    if (Math.abs(pos - offset) < distance) {
      best = { offset: pos, end: stop };
      distance = Math.abs(pos - offset);
    }
  }
  return best;
}

/**
 * 在复合块（列表、引用、表格等）的多个子块 DOM 文本中，挑选最命中检索结果的那一项下标。
 */
export function pickBestNestedBlockIndex(
  candidateTexts: readonly string[],
  passageSlice: string,
  query?: string,
  relativeRatio = 0
): number {
  if (!candidateTexts.length) return -1;
  const needles = buildSearchNeedles(query);
  const fullQuery = needles[0] ?? "";
  const cleanedLines = passageSlice
    .split(/\r?\n/)
    .map(stripMarkdownInlineSyntax)
    .map(normalizeSearch)
    .filter((line) => line.length >= 2);
  const queryLines = fullQuery
    ? cleanedLines.filter((line) => needles.some((needle) => line.includes(needle)))
    : [];
  const targetRatio = Math.max(0, Math.min(1, relativeRatio));

  let bestIndex = 0;
  let bestScore = -Infinity;
  let overlapTerms: string[] | undefined;

  candidateTexts.forEach((rawText, index) => {
    const cand = normalizeSearch(rawText);
    let score = 0;

    if (cand) {
      if (fullQuery && cand.includes(fullQuery)) {
        score += 1200;
      }
      for (const needle of needles) {
        if (needle.length >= 2 && cand.includes(needle)) {
          score += 180;
        }
      }
      for (const line of queryLines) {
        if (cand.includes(line) || (cand.length >= 4 && line.includes(cand))) {
          score += 750;
        }
      }
      for (const line of cleanedLines) {
        if (line.length >= 4 && (cand.includes(line) || (cand.length >= 6 && line.includes(cand)))) {
          score += 320;
        }
      }
      // 没有整行命中时计算片段短词重叠度，提升局部编辑后的容错
      if (score === 0 && cleanedLines.length > 0) {
        overlapTerms ??= searchTerms(cleanedLines.join(" "));
        let overlap = 0;
        for (const term of overlapTerms) {
          if (term.length >= 2 && cand.includes(term)) overlap += 1;
        }
        score += Math.min(160, overlap * 28);
      }
    }

    const posRatio = candidateTexts.length === 1 ? 0 : index / (candidateTexts.length - 1);
    score += Math.max(0, 10 - Math.abs(posRatio - targetRatio) * 10);

    if (score > bestScore) {
      bestScore = score;
      bestIndex = index;
    }
  });

  return bestIndex;
}

/** 源码模式下精确计算高亮选区 [from, to] */
export function locateQueryRangeInSlice(
  markdown: string,
  start: number,
  end: number,
  query?: string
): { from: number; to: number } {
  const { from, to } = findQueryMatch(markdown, start, end, query);
  return { from, to };
}
