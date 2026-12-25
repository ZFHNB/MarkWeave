export interface ReadingPair { original: string; text: string }
export interface PageRun {
  text: string; x: number; y: number; width: number; height: number;
  // Extents in em, including superscripts and subscripts on this baseline.
  above?: number; below?: number;
}
export interface PageLine extends PageRun { translation: string; pair: number }

function normalize(value: string) {
  return value.normalize("NFKC").toLowerCase()
    .replace(/\b\d+(?:\.\d+)?\s*(?:[kmgt]?i?b(?:ps|\/s)?|[μµunm]s|[kmg]hz)\b/g, "")
    .replace(/[^a-z]/g, "");
}

// PDF.js often emits a bold lead-in, the body and each script on separate
// baselines. Establish baselines from larger glyphs first, then sort all
// items on each row by x before concatenating. Joining body text too early
// leaves its scripts stranded at the end of the line.
export function groupRuns(runs: PageRun[]) {
  const lines = runs.filter(item => item.text.trim() && item.width > 0 && item.height >= 4);
  const rows: PageRun[][] = [];
  for (const part of lines.sort((a,b) => b.height - a.height || b.width - a.width)) {
    let row: PageRun[] | undefined, best = Infinity;
    for (const candidate of rows) {
      const base = candidate[0], dy = Math.abs(part.y - base.y);
      if (dy >= best || part.height < base.height * 0.49) continue;
      if (dy > base.height * (part.height <= base.height * 0.88 ? 0.52 : 0.23)) continue;
      best = dy;
      row = candidate;
    }
    if (row) row.push(part);
    else rows.push([part]);
  }
  const result: PageRun[] = [];
  for (const row of rows) {
    let line: PageRun | undefined;
    for (const part of row.sort((a,b) => a.x - b.x)) {
      const gap = line ? part.x - line.x - line.width : Infinity;
      const h = Math.max(part.height, line?.height ?? 0);
      const step = line && /^\d{1,3}:$/.test(line.text.trim());
      const label = line && /(?:[:：]|^Appendix [A-Z]|^[A-Z]\.\d+)$/.test(line.text.trim()) && line.width < 34 * h &&
        part.width > 3 * h && Math.abs(part.y - line.y) < 0.2 * h;
      const script = line && (part.height < 0.85 * h || (gap < 0 && /[=|πατ]/.test(line.text) && part.width < 8 * h));
      if (!line || gap > h * (step ? 5 : label ? 1.35 : 0.8) || (!script && gap < -0.5 * h)) {
        line = { ...part };
        result.push(line);
        continue;
      }
      const y = part.height > line.height ? part.y : line.y;
      const top = Math.min(line.y - (line.above ?? 0.84) * line.height, part.y - 0.84 * part.height);
      const bottom = Math.max(line.y + (line.below ?? 0.265) * line.height, part.y + 0.265 * part.height);
      line.above = (y - top) / h;
      line.below = (bottom - y) / h;
      line.height = h;
      line.y = y;
      line.width = Math.max(line.width, part.x + part.width - line.x);
      line.text += (gap > h * 0.12 ? " " : "") + part.text;
    }
  }
  return result.sort((a,b) => a.y - b.y || a.x - b.x);
}

const windowSize = 10;
type Hit = { pair: number; offset: number; candidates?: number[] };
function indexPairs(lookup: Map<string, number[]>) {
  const index = new Map<string, Hit | null>();
  for (const [text, [pair]] of lookup) {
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

type Located = { line: PageRun; page: number; token: string };

// A formula is masked in the saved source, but PDF text often contains
// its Latin subscripts. Only allow extra letters at those exact boundaries.
// Return the number of confirmed source letters, or -1 for a contradiction.
function coveredPrefix(chunks: string[], text: string) {
  let at = 0, covered = 0;
  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (!chunk) continue;
    const limit = Math.min(text.length, at + (i ? 32 : 0));
    let found = false;
    for (let start = at; start <= limit; start++) {
      if (text.startsWith(chunk, start)) {
        at = start + chunk.length;
        covered += chunk.length;
        found = true;
        break;
      }
      if (start + chunk.length > text.length && chunk.startsWith(text.slice(start))) {
        return covered + text.length - start;
      }
    }
    if (!found) return -1;
  }
  return at === text.length || (!chunks.at(-1) && text.length - at <= 32) ? covered : -1;
}

// Verify a whole paragraph, including short end lines lacking any unique
// search hits. A page break can interrupt it with a footer, figure or table.
// A jump requires substantial evidence from the next source phrase.
function completeParagraphs(original: string, pages: Located[][], starts: Map<string, Located[]>,
    anchors: Set<PageRun>) {
  const chunks = original.split(/⟦…⟧/).map(normalize);
  const length = chunks.reduce((n, s) => n + s.length, 0);
  if (length < 20 || chunks[0].length < 4) return [];
  const candidates = starts.get(chunks[0].slice(0, 4)) ?? [];
  const complete: Located[][] = [];
  for (const first of candidates) {
    let text = first.token, score = coveredPrefix(chunks, text);
    if (score < 4) continue;
    const path = [first];
    while (score < length && path.length < 96) {
      const last = path.at(-1)!;
      const { x, y, height } = last.line;
      let next: Located | undefined, best = score;
      for (let p = last.page; p <= last.page + 1 && pages[p] && !next; p++) {
        for (const row of pages[p]) {
          const dy = (row.line.y - y) / height;
          if (!row.token || (p === last.page && dy < 0.55)) continue;
          const indent = /^Appendix\b/i.test(last.line.text) ? 8 : 3.2;
          const local = p === last.page && dy < 1.85 && Math.abs(row.line.x - x) < indent * height;
          if (!local && row.token.length < 16) continue;
          const value = coveredPrefix(chunks, text + row.token);
          if (value <= best || (!local && value - score < 16)) continue;
          best = value;
          next = row;
          if (local) break;
        }
      }
      if (!next) break;
      path.push(next);
      text += next.token;
      score = best;
    }
    if (score === length && text.length <= length * 1.5 && path.some(r => anchors.has(r.line))) {
      complete.push(path);
    }
  }
  return complete;
}

export function alignPages(pages: PageRun[][], pairs: ReadingPair[]) {
  const sources = pairs.map(p => normalize(p.original));
  const lookup = new Map<string, number[]>();
  const steps = new Map<string, number[]>();
  for (const [i, text] of sources.entries()) {
    const n = pairs[i].text.match(/^\s*(\d{1,3})(?:\s*[:：]|\s+)/)?.[1];
    if (n && /^\s*(?:⟦…⟧|\d+)\s*:/.test(pairs[i].original)) {
      const ids = steps.get(n) ?? [];
      ids.push(i);
      steps.set(n,ids);
    }
    const ids = lookup.get(text) ?? [];
    ids.push(i);
    lookup.set(text, ids);
  }
  const locate = indexPairs(lookup);
  const matches = new Map<number, { offset: number; line: PageLine; page: number }[]>();
  const result = pages.map(() => [] as PageLine[]);
  const starts = new Map<string, Located[]>();
  const positions: Located[][] = [];
  for (const [page, runs] of pages.entries()) {
    const lines = groupRuns(runs);
    const tokens = lines.map(line => normalize(line.text));
    positions.push(lines.map((line,i) => {
      const row = { page, line, token: tokens[i] };
      const key = row.token.slice(0,4);
      const list = starts.get(key) ?? [];
      list.push(row);
      starts.set(key,list);
      return row;
    }));
    const hits = tokens.map((letters, i): Hit | undefined => {
      if (letters.length < 4) return;
      // Numbers normally carry no search weight, but line numbers in
      // pseudocode disambiguate repeated short statements ("end for").
      const step = lines[i].text.match(/^\s*(\d{1,3})\s*:/)?.[1];
      if (step && steps.has(step)) {
        const possible = steps.get(step)!.filter(id => {
          const chunks = pairs[id].original.replace(/^\s*(?:⟦…⟧|\d+)\s*:/, "").split("⟦…⟧").map(normalize);
          return coveredPrefix(chunks, letters) === sources[id].length;
        });
        if (possible.length) {
          // A trailing mask in a shorter instruction can absorb the body of
          // another step. Prefer the more complete literal match.
          const longest = Math.max(...possible.map(id => sources[id].length));
          const candidates = possible.filter(id => sources[id].length >= longest - 3);
          return { pair: candidates[0], offset: 0, candidates };
        }
      }
      const exact = lookup.get(letters);
      if (exact) return { pair: exact[0], offset: 0 };
      if (letters.length < windowSize) return;
      // Entire lines remain distinctive even when the shorter phrases in
      // them are common across several paragraphs of the same paper.
      let only: Hit | undefined;
      for (const [source, [pair]] of lookup) {
        const offset = source.indexOf(letters);
        if (offset < 0) continue;
        if (only || source.indexOf(letters, offset + 1) >= 0) return;
        only = { pair, offset };
      }
      return only ?? locate(lines[i].text);
    });
    // A methods paragraph may recur verbatim in an appendix, with two
    // different translations. Require nearby independent anchors to choose.
    const anchors = hits.flatMap((hit, i) => hit && (hit.candidates ?? lookup.get(sources[hit.pair])!).length === 1 &&
      tokens[i].length >= 12 ? [{ pair: hit.pair, i }] : []);
    for (const [i, hit] of hits.entries()) {
      if (!hit) continue;
      const step = lines[i].text.match(/^\s*(\d{1,3})\s*:/)?.[1];
      const candidates = hit.candidates ?? lookup.get(sources[hit.pair])!.filter(id =>
        !step || !steps.has(step) || steps.get(step)!.includes(id));
      if (!candidates.length) { hits[i] = undefined; continue; }
      if (candidates.length === 1) { hit.pair = candidates[0]; continue; }
      const near = anchors.filter(a => Math.abs(a.i - i) <= 18);
      const choices = candidates.map(id => {
        const neighbors = near.filter(a => Math.abs(a.pair - id) <= 6 && (a.i < i ? a.pair < id : a.pair > id));
        const distance = Math.min(...neighbors.map(a => Math.abs(a.pair - id)));
        return { id, distance, support: new Set(neighbors.map(a => a.pair)).size };
      }).filter(c => c.support).sort((a, b) => a.distance - b.distance || b.support - a.support);
      const [first, second] = choices;
      hits[i] = first && (first.distance !== second?.distance || first.support > second.support)
        ? { pair: first.id, offset: hit.offset } : undefined;
    }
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
      group.push({ offset: hit.offset, line: Object.assign(line, { pair: hit.pair, translation: "" }), page });
      matches.set(hit.pair, group);
    }
  }
  const mapped = new Set<number>();
  const used = new Set<PageRun>();
  function place(id: number, path: Located[]) {
    if (path.some(row => used.has(row.line))) return;
    const lines = path.map(({ line }) => ({ ...line, pair: id, translation: "" }));
    if (!distribute(pairs[id].text, lines)) return;
    for (const [i, row] of path.entries()) {
      result[row.page].push(lines[i]);
      used.add(row.line);
    }
    mapped.add(id);
  }
  for (const [id, group] of matches) {
    const { original, text } = pairs[id];
    if (mapped.has(id) || !/\p{Script=Han}/u.test(text)) continue;
    const paths = completeParagraphs(original, positions, starts, new Set(group.map(item => item.line)));
    if (paths.length === 1) { place(id, paths[0]); continue; }
    // A repeated passage can have two translations in the same section.
    // Use reading order only for fully accounted, non-overlapping copies in
    // one column. Never infer order across columns or masked quantities.
    const ids = lookup.get(sources[id])!;
    if (paths.length < 2 || paths.length !== ids.length ||
        ids.some(i => /⟦…⟧|\d/.test(pairs[i].original) || !/\p{Script=Han}/u.test(pairs[i].text))) continue;
    const start = paths[0][0];
    if (paths.every((path, i) => path.at(-1)!.page === start.page &&
        Math.abs(path[0].line.x - start.line.x) < start.line.height &&
        (!i || paths[i-1].at(-1)!.line.y < path[0].line.y))) {
      paths.forEach((path, i) => place(ids[i], path));
    }
  }
  for (const [id, group] of matches) {
    if (mapped.has(id) || group.some(r => used.has(r.line))) continue;
    const { original, text } = pairs[id];
    const count = normalize(original).length;
    if (!count || !/\p{Script=Han}/u.test(text)) continue;
    // A paper title often occurs on the cover and the first research page.
    const whole = group.filter(({ line }) => normalize(line.text) === sources[id] ||
      (/^\s*⟦…⟧\s*:/.test(original) && /^\s*\d+:/.test(line.text) &&
        coveredPrefix(original.replace(/^\s*⟦…⟧\s*:/, "").split("⟦…⟧").map(normalize), normalize(line.text)) === count));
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
