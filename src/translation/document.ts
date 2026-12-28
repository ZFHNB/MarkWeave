import { createTermMatcher, type Term, type TermOptions } from "./terms.ts";
import { discoverTerms, inferFields } from "./discovery.ts";
import { maxArticleTypeLength } from "./article.ts";

export interface Lock extends Term { id: string; literal?: boolean }
export interface Task {
  text: string;
  context: string;
  repair?: "meaning" | "structure";
  verbatim?: true;
  articleType?: string;
  multipliers?: string[];
  quantities?: string[];
  terms: { id: string; source: string; sense: string; target: string }[];
}
export interface Segment { start: number; source: string; locks: Lock[]; task?: Task; prose?: "body" | "heading" }
export interface Fragment { source: string; text: string; review: boolean; issues?: string[] }
export interface Result {
  text: string; review: boolean; manual?: boolean; failed?: boolean; suggestion?: string; issues?: string[];
  rejected?: string; recovered?: boolean; interrupted?: true;
  fragments?: Record<number, Fragment>;
}

// Protect local paths and non-prose runs before splitting long paragraphs.
const literal = /!\[(?:\\.|[^\]\n])*\]\[[^\]\n]*\]|\]\[[^\]\n]*\]|\b(?:sk-|ghp_|github_pat_)[a-z0-9_-]{8,}|`+[^`\n]*`+|\$\$.*?\$\$|\$[^$\n]+\$|\\\(.+?\\\)|\\\[.+?\\\]|!\[(?:\\.|[^\]\\])*\]\([^()\n]*(?:\([^)\n]*\)[^()\n]*)*\)|\]\([^()\n]*(?:\([^)\n]*\)[^()\n]*)*\)|\[\[.*?\]\]|<[^>\n]+>|⟦[^⟧]*⟧|(?:https?|file|app):\/\/[^\s<>]*|data:[^\s]+|(?:[a-z]:[\\/]|\\\\|\/(?:home|Users|mnt|private|var|tmp)\/)[^\n]*|\b\d+(?:\.\d+)?(?:[ \t]*[-–—~][ \t]*\d+(?:\.\d+)?)?[ \t]*(?:[%×]|(?:[kmgt]?i?b(?:ps|\/s)?|[μµunm]s|[kmg]hz)\b)|\b\d+(?:[.,:]\d+)*(?:[eE][+-]?\d+)?(?:\s*\[[\d,; –—-]+\])*|\[[\d,; –—-]+\]|\[\^[^\]]+\]|\\[^\w]|\*+|~~|__|==|\||\[|\]/gi;

// An explicit heading and a numbered entry distinguish a bibliography from
// ordinary prose about references. A later heading (e.g. Appendix) ends it.
export const numberedReferences = /^#{1,6}[ \t]+(?:\d+(?:\.\d+)*\.?[ \t]+)?(?:references|bibliography|works cited|参考文献)[ \t]*(?:\r?\n[ \t]*)+\[\d+\][ \t]+/im;

export function maskedProse(value: string, references?: ReadonlyMap<string, string>) {
  if (!references?.size) return value.replace(literal, "⟦…⟧");
  return value.replace(literal, token => {
    // A quoted number can also locate that value with a unit. Preserve unit
    // case when specified: GBps and Gbps describe different rates.
    const numeric = token.match(/^\d+(?:[.,:]\d+)*/)?.[0];
    return references.get(token) ?? (numeric && references.get(numeric)) ?? "⟦…⟧";
  });
}

// Preserve identifiers such as 5G and ISO 9001 in user-entered subject and genre names.
export function cleanHint(value = "") {
  return value.replace(literal, s => /^\d/.test(s) ? s : " ").replace(/\s+/g, " ").trim();
}

function blocks(source: string) {
  const rows: { text: string; prose: boolean; section: string }[] = [];
  let fence = "", section = "";
  for (const m of source.matchAll(/[^\r\n]*(?:\r\n|\r|\n|$)/g)) {
    const text = m[0];
    if (!text) continue;
    // Recognize fenced blocks inside blockquotes without changing the saved prefix.
    const line = text.trim().replace(/^(?:>[ \t]*)+/, "");
    const marker = line.match(/^(`{3,}|~{3,})/)?.[0];
    let prose = false;
    if (fence) {
      if (/^[`~]/.test(fence) ? line.startsWith(fence) && /^[`~]+$/.test(line)
          : fence === "---" ? /^(?:---|\.\.\.)$/.test(line) : line.includes(fence)) fence = "";
    } else if (m.index === 0 && line === "---") fence = "---";
    else if (marker) fence = marker;
    else if (line.startsWith("$$")) { if (!line.slice(2).includes("$$")) fence = "$$"; }
    else if (line.startsWith("\\[")) { if (!line.includes("\\]")) fence = "\\]"; }
    else if (line.startsWith("<!--")) { if (!line.includes("-->")) fence = "-->"; }
    else if (line.startsWith("%%")) { if (!line.slice(2).includes("%%")) fence = "%%"; }
    else if (line && !/^(?: {4}|\t)/.test(text) &&
      !/^(?:source_file\s*:|\[[^\]]+\]:|(?:[-*:|=_]\s*)+$)/i.test(line)) {
      const header = line.match(/^#{1,6}\s+(.+)$/);
      if (header) section = header[1];
      prose = true;
    }
    rows.push({ text, prose, section });
  }
  return rows;
}

// PDF extraction sometimes places two measurements in one cell while
// dropping a row. Surface the source lines locally, without guessing their layout.
export function suspiciousTableLines(markdown: string) {
  const lines: number[] = [];
  const adjacent = /\b\d+(?:\.\d+)?[ \t]*(ms|[μµun]s|[kmgt]?i?b(?:ps|\/s)?|%)[ \t]+\d+(?:\.\d+)?[ \t]*\1(?=\s|\||$)/i;
  let inTable = false;
  for (const [i, row] of blocks(markdown).entries()) {
    const text = row.text.trim();
    if (/^\|(?:[ \t]*:?-+:?[ \t]*\|){2,}$/.test(text)) inTable = true;
    else if (!row.prose || !text.startsWith("|")) inTable = false;
    else if (inTable && adjacent.test(text)) lines.push(i + 1);
  }
  return lines;
}

// Inspect the complete source before numbers and Markdown are replaced by
// markers. A sentence mentioning an identifier still needs translation.
function standaloneIdentifier(source: string) {
  if (source.length > 256) return false;
  const value = source.replace(/^(\*\*?|__?)(.+)\1$/, "$2").trim();
  const code = value.match(/^(ISBN(?:[- ]?1[03])?|(?:[EP][- ]?)?ISSN)\s*[:：]?\s*(\d[\d\s‐‑‒–—-]*[\dX])$/i);
  if (code) {
    const digits = code[2].replace(/[\s‐‑‒–—-]/g, "");
    return /ISSN/i.test(code[1]) ? /^\d{7}[\dX]$/i.test(digits) : /^(?:\d{9}[\dX]|\d{13})$/i.test(digits);
  }
  if (/^(?:doi\s*[:：]?\s*)?(?:https?:\/\/(?:dx\.)?doi\.org\/)?10\.\d{4,9}\/\S+$/i.test(value)) return true;
  // Uppercase section labels and multi-word titles are prose, not acronyms.
  return /^[A-Z][A-Z0-9]{1,11}s?$/.test(value) &&
    !/^(?:ABSTRACT|INTRODUCTION|BACKGROUND|MOTIVATION|METHODS?|METHODOLOGY|RESULTS?|DISCUSSION|CONCLUSIONS?|SUMMARY|REFERENCES|BIBLIOGRAPHY|APPENDIX|CONTENTS|KEYWORDS|OVERVIEW|DESIGN|EVALUATION|LIMITATIONS|EXPERIMENTS?|ANALYSIS|ALGORITHM|FIGURE|TABLE|PROOF|NOTES?)$/.test(value);
}

export const tableTag = /^<\/?(?:table|thead|tbody|tfoot|tr|th|td|caption|colgroup|col)\b[^>]*>$/i;

// Only keep identifier lists in table cells. A caption, ordinary English
// heading, or explicit glossary override must still go through translation.
export function tableIdentifiers(source: string) {
  const cells = source.split(/<\/?(?:table|thead|tbody|tfoot|tr|th|td|caption|colgroup|col)\b[^>]*>/i);
  return cells.every(cell => {
    if (!cell.trim()) return true;
    const tokens = cell.trim().replace(/\s*\\\s*/g, "\\").split(/\s+/);
    // Repeated algorithm variants with separate run numbers, e.g. a
    // shared family prefix followed by a name, index, name, index.
    if (tokens.length >= 4 && tokens.length % 2 === 0 && /^[A-Z][a-z]+-/.test(tokens[0]) &&
        tokens.every((s, i) => i % 2 ? /^\d+$/.test(s) :
          /^[A-Z][a-z]+-[A-Z][a-zA-Z]*$/.test(s) && s.split("-")[0] === tokens[0].split("-")[0]) &&
        tokens.some(s => /-[A-Z]{2,}$/.test(s))) return true;
    return tokens.every(s =>
      /^(?:[A-Za-z]{1,12}-)?[A-Z][A-Z\d]{1,23}(?:\\[A-Z\d]+)?(?:[-_.]\d+)*$/.test(s) &&
        /(?:\\|[-_]|[A-Z]\d)/.test(s) ||
      // Mixed-case model lists sometimes lose the gap before their first
      // numbered variant. Require an acronym and a variant or group label.
      tokens.length > 1 && /^[A-Z][A-Za-z\d]*(?:[-_\\][A-Za-z\d]+)*$/.test(s) &&
        /[A-Z]{2,}/.test(s) && (/-\d+$/.test(s) || /[A-Z]{3,}$/.test(s) && /[a-z]/.test(s)));
  });
}

export function buildTask(source: string, locks: Lock[], context: string, articleType?: string): Task | undefined {
  let text = "", cursor = 0;
  const terms: Task["terms"] = [];
  const multipliers: string[] = [];
  const quantities: string[] = [];
  for (const lock of locks) {
    text += source.slice(cursor, lock.start) + lock.id;
    cursor = lock.start + lock.source.length;
    // A trailing × is a multiplier, but 8×7B and 32×32 denote model sizes or dimensions.
    if (lock.literal && /^\d.*×$/.test(lock.source) && !/^\s*\d/.test(source.slice(cursor))) multipliers.push(lock.id);
    if (lock.literal && /^\d/.test(lock.source) && !lock.source.includes("[")) quantities.push(lock.id);
    if (!lock.literal) terms.push({ id: lock.id, source: lock.source, sense: lock.sense, target: lock.target });
  }
  text += source.slice(cursor);
  if (!/[a-z]/i.test(text.replace(/⟦\d+⟧/g, "")) && !terms.length) return;
  const task: Task = { text, context, terms, ...(articleType ? { articleType } : {}), ...(multipliers.length ? { multipliers } : {}) };
  // A user-specified translation or an unresolved sense takes precedence.
  if (quantities.length) task.quantities = quantities;
  if ((standaloneIdentifier(source) || (locks.some(l => l.literal && tableTag.test(l.source)) && tableIdentifiers(source))) &&
      locks.every(l => !l.review && l.source === l.target)) task.verbatim = true;
  return task;
}

/** Local-only evidence. Nothing in the returned array is copied to a model request. */
export function selectionEvidence(markdown: string, start: number, length: number): string[] {
  const before = markdown.slice(0, start);
  const after = markdown.slice(start + length);
  const headings = [...before.matchAll(/^#{1,6}\s+(.+)$/gm)];
  const heading = headings.at(-1);
  const local = before.slice(Math.max(heading?.index ?? 0, before.length - 420))
    + " " + after.slice(0, 420).split(/^#{1,6}\s+/m)[0];
  return [heading?.[1] ?? "", local, headings[0]?.[1] ?? ""];
}

function proseRows(markdown: string, translateReferences = false) {
  const rows = blocks(markdown);
  if (!translateReferences) {
    const at = markdown.search(numberedReferences);
    if (at >= 0) {
      let inReferences = false, offset = 0;
      for (const row of rows) {
        if (row.prose && /^#{1,6}\s+/.test(row.text)) inReferences = offset === at;
        else if (inReferences) row.prose = false;
        offset += row.text.length;
      }
    }
  }
  return rows;
}

function paperClues(rows: ReturnType<typeof blocks>) {
  const front = rows.slice(0, 80).filter(row => row.prose);
  const lines = front.map(row => maskedProse(row.text).trim());
  const title = lines.find(s => /^# /.test(s))?.slice(2, 302) ?? "";
  const abstract = lines.filter((s, i) => !/^#/.test(s) &&
    /^(?:Abstract\b|摘要)/i.test(front[i].section || s)).join(" ").slice(0, 2400);
  const keywords = lines.flatMap((s, i) => {
    const m = s.replace(/⟦…⟧/g, "").match(/^#*\s*(?:key\s*words?|index terms|关键词)\s*[:：—-]?\s*(.*)/i);
    return m ? [m[1] || lines[i + 1] || ""] : [];
  }).join(" ").slice(0, 600);
  const fields = inferFields({ title, abstract, keywords, opening: lines.join(" ").slice(0, 6000) });
  return { title, abstract, keywords, fields };
}

export function analyzePaper(markdown: string) {
  const rows = proseRows(markdown);
  const { fields } = paperClues(rows);
  const terms = discoverTerms(rows.filter(r => r.prose).map(r => maskedProse(r.text).trim()).join("\n"));
  return { fields, terms };
}

export function planDocument(markdown: string, options: TermOptions = {}, localHints: string[] = []): Segment[] {
  const rows = proseRows(markdown, options.translateReferences);
  const articleType = cleanHint(options.articleType).slice(0, maxArticleTypeLength);
  const match = createTermMatcher({ ...options, articleType });
  const parts: Segment[] = [];
  const { title, abstract, keywords, fields } = paperClues(rows);
  const inferred = fields.filter(f => f.score * 2 >= fields[0].score).map(f => f.name).join("、");
  const context = cleanHint(options.context).slice(0, 500);
  let start = 0;
  function append(source: string, terms?: Term[], heading = false) {
    if (!source) return;
    const locks: Lock[] = (terms ?? []).map((t, i) => ({ ...t, id: `⟦${i}⟧` }));
    const task = terms ? buildTask(source, locks, context, articleType) : undefined;
    parts.push({ source, start, locks, task, prose: terms ? (heading ? "heading" : "body") : undefined });
    start += source.length;
  }
  let previous = "";
  for (const [i, row] of rows.entries()) {
    if (!row.prose) { append(row.text); continue; }
    const prefix = row.text.match(/^\s*(?:>\s*)*(?:#{1,6}\s+(?:\d+(?:\.\d+)*\.?[ \t]+)?|(?:[-+*•①-⑳]|\d+[.)])\s+)?(?:\[[ xX]\]\s+)?/)![0];
    const content = row.text.slice(prefix.length).trimEnd();
    let nextRow = i + 1;
    while (nextRow < rows.length && !rows[nextRow].text.trim()) nextRow++;
    const following = rows[nextRow]?.prose && rows[nextRow].section === row.section ? rows[nextRow].text.slice(0, 320) : "";
    const evidence = [row.section, context, ...localHints, previous, following, title, abstract, keywords, inferred];
    previous = /^#{1,6}\s+/.test(content) || /^#{1,6}\s+/.test(prefix) ? "" : content.slice(-320);
    append(prefix);
    const runs: (Term & { literal?: boolean })[] = [];
    let cursor = 0;
    function prose(end: number) {
      for (const term of match(content.slice(cursor, end), evidence)) {
        runs.push({ ...term, start: term.start + cursor });
      }
    }
    for (const m of content.matchAll(literal)) {
      prose(m.index);
      runs.push({ source: m[0], target: m[0], start: m.index, sense: "原文", literal: true });
      cursor = m.index + m[0].length;
    }
    prose(content.length);
    // Long images and other protected runs remain indivisible.
    let offset = 0, next = 0;
    while (offset < content.length) {
      let end = Math.min(content.length, offset + 3000);
      if (end < content.length) {
        let stop = content.lastIndexOf(". ", end - 1);
        if (stop < offset + 1500) stop = content.lastIndexOf(" ", end - 1);
        if (stop > offset + 1500) end = stop + 1;
        if (/[\uD800-\uDBFF]/.test(content[end - 1])) end--;
      }
      const group: Term[] = [];
      let opaque = false;
      while (next < runs.length && runs[next].start < end && group.length < 256) {
        const term = runs[next];
        // Never let the model redistribute text across table cells. Bulky
        // embedded images also stay out of both requests and review drafts.
        if (term.literal && (term.source.length > 3000 || term.source === "|" ||
            (term.source === "\\|" && content.startsWith("|")))) {
          if (term.start > offset) { end = term.start; break; }
          next++;
          opaque = true;
          end = offset + term.source.length;
          break;
        }
        next++;
        group.push({ ...term, start: term.start - offset });
        end = Math.max(end, term.start + term.source.length);
      }
      if (next < runs.length) end = Math.min(end, runs[next].start);
      const fragment = content.slice(offset, end);
      const trimmed = fragment.trimEnd();
      if (opaque) append(trimmed);
      else {
        const body = trimmed.trimStart();
        const spaces = trimmed.length - body.length;
        append(trimmed.slice(0, spaces));
        append(body, spaces ? group.map(t => ({ ...t, start: t.start - spaces })) : group, /#{1,6}\s+/.test(prefix));
      }
      append(fragment.slice(trimmed.length));
      offset = end;
    }
    append(row.text.slice(prefix.length + content.length));
  }
  return parts;
}

export function assemble(parts: Segment[], results: Record<number, Result>): string {
  return parts.map(part => results[part.start]?.text ?? part.source).join("");
}
