import { buildTask, tableIdentifiers, tableTag, type Fragment, type Lock, type Segment } from "./document.ts";
import { copiedEnglish } from "./validation.ts";

// Check a cached cell against the exact slice before resume, local recovery
// or assembly of a partially translated paragraph.
export function reusableFragment(piece: Segment, cached?: Fragment): cached is Fragment {
  return cached?.source === piece.source && !!cached.text.trim() && !copiedEnglish(piece.task, cached.text);
}

// The glossary can lock each side of a model ID separately. Keep an
// identifier like CA-EDF or ModelName\ER in one piece on the wire, unless
// that would override a translation or cross a local-only literal.
function joinNames(source: string, original: Lock[]) {
  let locks = original;
  for (const m of source.matchAll(/\b(?:[A-Z][A-Z\d]+(?:-[A-Z][A-Z\d]+)+|[A-Za-z][A-Za-z\d]*\\[A-Z][A-Z\d]*)\b/g)) {
    const start = m.index, end = start + m[0].length;
    const inside = locks.filter(l => l.start < end && l.start + l.source.length > start);
    if (!inside.length || inside.some(l => l.start < start || l.start + l.source.length > end ||
        l.literal || l.review || l.source !== l.target || l.source === m[0])) continue;
    const merged: Lock = { id: "", sense: "标识符", target: m[0], source: m[0], start, review: false };
    locks = locks.flatMap(l => l === inside[0] ? [merged] : inside.includes(l) ? [] : [l]);
  }
  return locks;
}

type Piece = Segment & { preservedRow?: boolean };

// Checkpoint boundaries describe the original document. Only the transport
// layer sees these smaller pieces, so changing a request cannot invalidate a
// completed paragraph or shift a later annotation.
export function splitRequests(part: Segment): Piece[] | undefined {
  const { task, source } = part;
  if (!task || task.verbatim) return;
  const locks = joinNames(source,part.locks);
  const tags = locks.filter(l => l.literal && tableTag.test(l.source));
  if (!tags.length && locks === part.locks && source.length < 850 && locks.length < 10) return;

  const pieces: Piece[] = [];
  function emit(start: number, end: number) {
    const text = source.slice(start, end);
    const body = text.trim();
    if (!body) return;
    const at = start + text.length - text.trimStart().length;
    const group = locks.filter(l => l.start >= at && l.start < at + body.length)
      .map((l,i) => ({ ...l, id: "⟦" + i + "⟧", start: l.start - at }));
    if (tags.length && tableIdentifiers(body) && group.every(l => !l.review && l.target === l.source)) return;
    const sub = buildTask(body, group, task!.context, task!.articleType);
    if (!sub || sub.verbatim) return;
    pieces.push({ source: body, start: part.start + at, locks: group, task: sub, prose: part.prose });
  }

  function prose(start: number, end: number) {
    // Locate boundaries on the original string. A cut must lie between
    // protected runs. Never cut a decimal, abbreviation or a formula.
    const range = locks.filter(l => l.start >= start && l.start < end);
    if (end - start < 850 && range.length < 10) { emit(start,end); return; }
    const candidates: { pos: number; sentence: boolean; count: number }[] = [];
    let index = 0;
    for (const m of source.slice(start,end).matchAll(/[.!?;,]\s+/g)) {
      const pos = start + m.index + 1;
      while (index < range.length && range[index].start < pos) index++;
      const prior = range[index-1];
      if (prior && prior.start + prior.source.length >= pos) continue;
      if (/\b(?:Fig|Figs|Eq|Eqs|Sec|No|Dr|Mr|Ms|Prof|et al|e\.g|i\.e|vs|[a-z])\.$/i.test(source.slice(Math.max(start,pos-12),pos))) continue;
      candidates.push({ pos, sentence: m[0][0] !== ",", count: index });
    }
    let left = start, used = 0;
    while (end-left > 680 || range.length-used > 9) {
      const fit = candidates.filter(c => c.pos >= left+55 && c.pos <= left+680 &&
        c.count-used <= 9 && end-c.pos >= 40);
      const cut = fit.findLast(c => c.sentence) ?? fit.at(-1)
        ?? candidates.find(c => c.pos >= left+55 && end-c.pos >= 40);
      if (!cut) break;
      emit(left,cut.pos);
      left = cut.pos;
      used = cut.count;
    }
    emit(left,end);
  }

  // Broken PDF extraction can distribute a single word over several table
  // cells. Avoid translating suffixes as separate words or inventing a layout.
  let rowStart = 0, start = 0;
  let cells: [number,number][] = [];
  function flush(end: number) {
    const text = cells.map(([a,b]) => source.slice(a,b).trim()).filter(Boolean);
    const fragments = text.filter(s => /^[b-hj-z](?:,|\s+[a-z])/.test(s));
    // A compact group label can absorb the initials of adjacent metric
    // names. A lowercase suffix followed by a direction arrow is strong
    // evidence of a broken row. Do not invent a new column layout.
    const merged = text.some((s, i) => /^[A-Z]{2}[a-z]{2,}[A-Z]{1,3}$/.test(s) &&
      /^[a-z]{2,}\s*[↑↓]/.test(text[i+1] ?? ""));
    if (merged || fragments.length && text.some(s => /^[a-z]{2,}\s+[a-z]/.test(s) || /^[a-z]\s+[a-z]/.test(s)) &&
        text.filter(s => /^[a-z]/.test(s) && s.length < 45).length >= 2) {
      pieces.push({ source: source.slice(rowStart,end), start: part.start + rowStart, locks: [], preservedRow: true });
    } else {
      for (const [left,right] of cells) prose(left,right);
    }
    cells = [];
    rowStart = end;
  }
  for (const tag of tags) {
    cells.push([start,tag.start]);
    start = tag.start + tag.source.length;
    if (/^<\/tr\b/i.test(tag.source)) flush(start);
  }
  cells.push([start,source.length]);
  flush(source.length);
  return !tags.length && locks === part.locks && pieces.length <= 1 ? undefined : pieces;
}
