export interface ReadingPair { original: string; text: string }
export interface PageRun { text: string; x: number; y: number; width: number; height: number }
export interface PageLine extends PageRun { translation: string; pair: number }

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase()
    .replace(/\b\d+(?:\.\d+)?\s*(?:[kmgt]?i?b(?:ps|\/s)?|[μµunm]s|[kmg]hz)\b/g, "")
    .replace(/[^a-z]/g, "");
}

// Group on baselines, then split at wide gutters. PDF text items can arrive
// in drawing order (two columns interleaved), not in reading order.
export function groupRuns(runs: PageRun[]) {
  const rows: PageRun[][] = [];
  for (const item of [...runs].sort((a, b) => a.y - b.y || a.x - b.x)) {
    if (!item.text.trim() || item.width <= 0 || item.height < 4) continue;
    const last = rows.at(-1);
    if (!last || item.y - last[0].y > Math.min(item.height, last[0].height) * 0.26) rows.push([item]);
    else last.push(item);
  }
  const lines: PageRun[] = [];
  for (const row of rows) {
    let current: PageRun | undefined;
    for (const item of row.sort((a, b) => a.x - b.x)) {
      const gap = current ? item.x - current.x - current.width : Infinity;
      if (!current || gap > 0.83 * current.height || gap < -1.5 ||
          Math.abs(item.height - current.height) > current.height * 0.3) {
        current = { ...item };
        lines.push(current);
      } else {
        current.width = item.x + item.width - current.x;
        current.text += (gap > item.height * 0.12 ? " " : "") + item.text;
      }
    }
  }
  return lines;
}

const windowSize = 10;
type Hit = { pair: number; offset: number };
function indexPairs(pairs: ReadingPair[]) {
  const index = new Map<string, Hit | null>();
  for (const [pair, { original }] of pairs.entries()) {
    const text = normalize(original);
    for (let i = 0; i <= text.length - windowSize; i++) {
      const key = text.slice(i, i + windowSize);
      const previous = index.get(key);
      if (previous === undefined) index.set(key, { pair, offset: i });
      else if (previous && previous.pair !== pair) index.set(key, null);
    }
  }
  return (text: string): Hit | undefined => {
    const letters = normalize(text);
    const votes = new Map<number, { count: number; start: number }>();
    for (let i = 0; i <= letters.length - windowSize; i++) {
      const hit = index.get(letters.slice(i, i + windowSize));
      if (!hit) continue;
      const item = votes.get(hit.pair) ?? { count: 0, start: hit.offset - i };
      item.count++;
      votes.set(hit.pair, item);
    }
    const [first, next] = [...votes].sort((a,b) => b[1].count - a[1].count);
    if (!first || first[1].count < (letters.length - windowSize + 1) * 0.34 ||
      (next && first[1].count <= next[1].count * 2)) return;
    return { pair: first[0], offset: first[1].start };
  };
}

// Use source offsets to order the two columns. Allocate complete target text
// across the matched lines only, including paragraphs crossing a page break.
function distribute(text: string, lines: PageLine[]) {
  const units = text.match(/\s+|\[[\d, –-]+\]|[A-Za-z0-9_.%+×–-]{1,24}|[^\s]/gu) ?? [];
  const weights = units.map(unit => /^[\x00-\x7f]+$/.test(unit) ? unit.length * 0.54 : 1);
  const capacity = lines.reduce((sum, l) => sum + l.width / l.height, 0);
  const total = weights.reduce((sum, n) => sum + n, 0);
  if (total > capacity * 1.48 || units.length < lines.length) return false;
  let limit = 0, consumed = 0, i = 0;
  for (const [k, line] of lines.entries()) {
    limit += total * (line.width / line.height) / capacity;
    const from = i;
    while (i < units.length && (k === lines.length - 1 || i === from ||
        consumed + weights[i] / 2 <= limit || /^[。！？，、）；：]/.test(units[i]))) {
      consumed += weights[i++];
    }
    line.translation = units.slice(from, i).join("");
    if (!line.translation) return false;
  }
  return true;
}

export function alignPages(pages: PageRun[][], pairs: ReadingPair[]) {
  const locate = indexPairs(pairs);
  const sources = pairs.map(p => normalize(p.original));
  const lookup = new Map<string, number[]>();
  for (const [i, text] of sources.entries()) {
    const ids = lookup.get(text) ?? [];
    ids.push(i);
    lookup.set(text, ids);
  }
  const matches = new Map<number, { offset: number; line: PageLine; page: number }[]>();
  const result = pages.map(() => [] as PageLine[]);
  for (const [page, runs] of pages.entries()) {
    const lines = groupRuns(runs);
    const tokens = lines.map(line => normalize(line.text));
    const hits = tokens.map((letters, i): Hit | undefined => {
      if (letters.length < 4) return;
      const exact = lookup.get(letters);
      if (exact?.length === 1) return { pair: exact[0], offset: 0 };
      if (letters.length < windowSize) return;
      // Entire lines remain distinctive even when the shorter phrases in
      // them are common across several paragraphs of the same paper.
      let only: Hit | undefined;
      for (const [pair, source] of sources.entries()) {
        const offset = source.indexOf(letters);
        if (offset < 0) continue;
        if (only || source.indexOf(letters, offset + 1) >= 0) return;
        only = { pair, offset };
      }
      return only ?? locate(lines[i].text);
    });
    // Resolve repeated phrases and short final lines by the next expected
    // character in a confirmed run. Never bridge a gutter or a figure.
    for (const step of [1, -1]) {
      for (let i = step === 1 ? 0 : lines.length - 1; lines[i]; i += step) {
        const current = lines[i], hit = hits[i];
        if (!hit) continue;
        for (let j = i + step; lines[j]; j += step) {
          const other = lines[j];
          const gap = Math.abs(current.y - other.y) / current.height;
          if (gap > 1.65) break;
          if (gap < 0.65 || Math.abs(current.x - other.x) > current.height * 2.5 ||
            Math.abs(current.height - other.height) > current.height * 0.2) continue;
          const expected = step === 1 ? hit.offset + tokens[i].length : hit.offset - tokens[j].length;
          const source = sources[hit.pair];
          const offset = source.indexOf(tokens[j], Math.max(0, expected - 3));
          if (tokens[j].length >= 2 && offset >= 0 && Math.abs(offset - expected) <= 3) {
            hits[j] = { pair: hit.pair, offset };
          }
          break;
        }
      }
    }
    for (const [i, line] of lines.entries()) {
      const hit = hits[i];
      if (!hit) continue;
      if (tokens[i].length < 18 && sources[hit.pair].length > 60 &&
          !hits.some((other,j) => j !== i && other?.pair === hit.pair &&
            Math.abs(lines[j].x - line.x) < line.height * 3 && Math.abs(lines[j].y - line.y) < line.height * 1.7)) continue;
      const group = matches.get(hit.pair) ?? [];
      group.push({ offset: hit.offset, line: { ...line, pair: hit.pair, translation: "" }, page });
      matches.set(hit.pair, group);
    }
  }
  const mapped = new Set<number>();
  for (const [id, group] of matches) {
    const { original, text } = pairs[id];
    const count = normalize(original).length;
    if (!count || !/\p{Script=Han}/u.test(text)) continue;
    // A paper title often occurs on the cover and the first research page.
    const whole = group.filter(({ line }) => normalize(line.text) === normalize(original));
    if (whole.length) {
      for (const item of whole) {
        if (distribute(text, [item.line])) { result[item.page].push(item.line); mapped.add(id); }
      }
      continue;
    }
    // An illustration, header or bibliography can repeat a phrase from a
    // paragraph. Prefer verified contiguous lines over overlapping fuzzy hits.
    const claimed = new Uint8Array(count);
    const priority = (item: typeof group[number]) => {
      const token = normalize(item.line.text);
      return (sources[id].startsWith(token, item.offset) ? count : 0) + token.length;
    };
    group.sort((a,b) => priority(a) - priority(b));
    for (let i = group.length - 1; i >= 0; i--) {
      const item = group[i], token = normalize(item.line.text);
      const from = Math.max(0, item.offset), to = Math.min(count, item.offset + token.length);
      const covered = claimed.subarray(from, to);
      if (covered.reduce((a,b) => a + b, 0) > token.length * 0.15) group.splice(i, 1);
      else covered.fill(1);
    }
    group.sort((a,b) => a.offset - b.offset);
    let end = 0, hole = 0;
    for (const item of group) {
      hole = Math.max(hole, Math.abs(item.offset - end));
      end = item.offset + normalize(item.line.text).length;
    }
    // A fragment would superimpose the complete translation on part of the
    // source. Prefer an untranslated paragraph to interleaved duplicate text.
    if (Math.max(hole, Math.abs(count - end)) > Math.min(12, count * 0.12)) continue;
    if (!distribute(text, group.map(item => item.line))) continue;
    mapped.add(id);
    for (const item of group) result[item.page].push(item.line);
  }
  return { pages: result, mapped };
}
