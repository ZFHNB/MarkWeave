import { buildTask, planDocument, type Lock, type Result, type Segment } from "./document";
import { copiedEnglish, copiedEnglishIssue, recheckSuggestion } from "./validation";
import { splitRequests } from "./fragments";
import { recoverRejected } from "./protocol";
import type { GlossaryEntry, TermOptions } from "./terms";

export type Scope = "one" | "paper" | "domain";
export interface Correction extends GlossaryEntry {
  sense: string;
  scope: Scope;
  position?: number;
  paragraph?: string;
  context?: string;
}
export interface Progress extends Result {
  source: string;
  version: string;
}
export interface Draft {
  options: TermOptions;
  corrections: Correction[];
  progress: Record<string, Progress>;
}

export interface Entry { part: Segment; key: string; version: string; priorVersion?: string; display?: Entry }
export const blankDraft = (): Draft => ({ options: {}, corrections: [], progress: {} });

export function readDraft(key: string): Draft {
  const draft = localRead<Draft>(key, blankDraft());
  const { tokenStyle, ...options } = draft.options as TermOptions & { tokenStyle?: string };
  // Older drafts stored a dedicated selector. Explicit CSV entries and corrections take precedence.
  if ((tokenStyle === "词元" || tokenStyle === "token") && !options.glossary?.some(row =>
    /^token$/i.test(row.source) && (!row.sense || row.sense === "语言模型"))) {
    options.glossary = [...(options.glossary ?? []), { source: "token", sense: "语言模型", target: tokenStyle }];
  }
  return { ...draft, options };
}

function matches(rule: Correction, part: Segment, lock: Lock, context: string) {
  if (rule.source.toLowerCase() !== lock.source.toLowerCase() || rule.sense !== lock.sense) return false;
  switch (rule.scope) {
    case "one": return rule.position === part.start + lock.start && part.source === rule.paragraph;
    case "paper": return true;
    case "domain": return !!context && rule.context === context;
  }
}

export function ruleFor(part: Segment, lock: Lock, target: string, scope: Scope, context = ""): Correction {
  return { source: lock.source, target: target.trim(), sense: lock.sense, scope,
    ...(scope === "one" ? { position: part.start + lock.start, paragraph: part.source } : {}),
    ...(scope === "domain" ? { context: context.trim() } : {}),
  };
}

export function prepareReview(source: string, options: TermOptions, rules: Correction[], localHints: string[] = [],
    display?: string) {
  const parts = planDocument(source, options, localHints);
  const entries: Entry[] = [];
  const seen = new Map<string, number>();
  for (const part of parts) {
    if (!part.task) continue;
    const context = options.context?.trim() ?? "";
    for (const lock of part.locks) {
      if (lock.literal) continue;
      for (const scope of ["one", "paper", "domain"]) {
        const rule = rules.findLast(r => r.scope === scope && matches(r, part, lock, context));
        if (!rule) continue;
        delete lock.addedByDictionary;
        lock.target = rule.target;
        lock.review = false;
        break;
      }
    }
    const { context: hint, articleType } = part.task;
    part.task = buildTask(part.source, part.locks, hint, articleType)!;
    // Duplicate paragraphs have separate progress. Check the actual source before reuse.
    const order = seen.get(part.source) ?? 0;
    seen.set(part.source, order + 1);
    const key = JSON.stringify([order, part.source]);
    // Keep existing untyped checkpoints usable. A genre change affects even prose without locked terms.
    const version = JSON.stringify([hint, part.task.terms, part.locks.map(l => !!l.review), ...(articleType ? [articleType] : [])]);
    const entry: Entry = { part, key, version };
    // Expanding the built-in dictionary should not resend an unchanged paper.
    // Reconstruct the precise prior signature, including literal marker numbers.
    if (part.locks.some(l => l.addedByDictionary)) {
      const old = part.locks.filter(l => !l.addedByDictionary).map((l, i) => ({ ...l, id: "⟦" + i + "⟧" }));
      const task = buildTask(part.source, old, hint, articleType);
      if (task) entry.priorVersion = JSON.stringify([hint, task.terms, old.map(l => !!l.review), ...(articleType ? [articleType] : [])]);
    }
    entries.push(entry);
  }
  // Some earlier runs were keyed to the editor serialization. Compare only
  // the paired display of this exact file, never another document or selection.
  if (display && source !== display) {
    const rendered = prepareReview(display, options, rules, localHints).entries;
    if (rendered.length === entries.length) {
      for (const [i, entry] of entries.entries()) {
        if (entry.key !== rendered[i].key) entry.display = rendered[i];
      }
    }
  }
  return { parts, entries };
}

// Reapply the source spelling of intact, unique spans. Reject any difference
// outside editor autolinks, escaped stars and collapsed spaces in inline math.
function displayResult(entry: Entry, progress: Draft["progress"]) {
  const other = entry.display!;
  const saved = progress[other.key];
  if (!saved || saved.source !== other.part.source || saved.version !== other.version ||
      saved.failed || saved.interrupted || !saved.text.trim() || saved.rejected || saved.suggestion ||
      JSON.parse(entry.key)[0] !== JSON.parse(other.key)[0]) return;
  const terms = (part: Segment) => part.locks.filter(l => !l.literal).map(l => [l.source, l.target, l.sense, !!l.review]);
  if (JSON.stringify(terms(entry.part)) !== JSON.stringify(terms(other.part))) return;
  const source = entry.part.source;
  let display = saved.source, text = saved.text;
  function restore(from: string, to: string) {
    if (from === to || display.indexOf(from) < 0 || display.indexOf(from) !== display.lastIndexOf(from) ||
        text.indexOf(from) < 0 || text.indexOf(from) !== text.lastIndexOf(from)) return;
    display = display.replace(from, () => to);
    text = text.replace(from, () => to);
  }
  for (const [link, label, destination] of saved.source.matchAll(/\[([^\s\[\]]+)\]\(([^()\s]+)\)/g)) {
    const identity = /^(?:https?:)?\/\//i.test(label) && destination === label.replaceAll("\\", "%5C");
    const email = /^[^\s@]+@[^\s@]+$/.test(label) && destination === "mailto:" + label;
    if ((identity || email) && !source.includes(link)) restore(link, label);
  }
  for (const lock of entry.part.locks) {
    if (!lock.literal) continue;
    if (lock.source === "\\*") restore("*", lock.source);
    if (/^\$[^$]+\$$/.test(lock.source)) restore(lock.source.replace(/ {2,}/g, " "), lock.source);
  }
  if (display !== source || (!saved.manual && copiedEnglish(entry.part.task, text))) return;
  return remember(entry, { text, review: saved.review, recovered: true,
    ...(saved.manual ? { manual: true } : {}), ...(saved.issues ? { issues: saved.issues } : {}) });
}

export function resultFor(entry: Entry, progress: Draft["progress"]): Progress | undefined {
  const result = progress[entry.key];
  // Earlier editors could persist an empty textarea as a completed manual edit.
  if (result?.manual && !result.text.trim()) return;
  // Old machine checkpoints could pass the Chinese-character check while
  // retaining a whole English sentence. Never reset a user's own edits.
  if (result && !result.failed && !result.manual && result.source === entry.part.source &&
      (entry.version === result.version || entry.priorVersion === result.version) &&
      copiedEnglish(entry.part.task, result.text)) {
    // Table reconstruction can intentionally retain broken OCR rows.
    const pieces = splitRequests(entry.part);
    if (!pieces?.some(p => p.preservedRow) || pieces.some(p => copiedEnglish(p.task, result.text))) {
      return { ...result, failed: true, review: true, issues: [copiedEnglishIssue] };
    }
  }
  if (entry.priorVersion && result?.version === entry.priorVersion && result.source === entry.part.source &&
      !result.manual && !result.failed && result.text.trim()) {
    return { ...result, review: true, issues: [...(result.issues ?? []), "词库已更新，沿用原有译文，请核对新增术语"] };
  }
  const current = result?.source === entry.part.source && (result.manual || entry.version === result.version)
    ? result : undefined;
  if (!current && entry.display) {
    const restored = displayResult(entry, progress);
    if (restored) return restored;
  }
  // Older drafts can have a failed checkpoint for a correctly copied identifier.
  // Resolve it locally, even offline, without overwriting the stored draft.
  if (entry.part.task?.verbatim && !current?.manual && (!current || current.failed)) {
    return remember(entry, { text: entry.part.source, review: false, ...(current?.failed ? { recovered: true } : {}) });
  }
  if (current?.failed && current.rejected && !current.manual) {
    const restored = recoverRejected(entry.part, current);
    if (restored) return remember(entry, restored);
    // Old split drafts could contain the untranslated source of a failed
    // fragment. Never offer that placeholder as a confirmed translation.
    if (current.fragments && current.suggestion) return { ...current, suggestion: undefined };
  }
  if (current?.failed && !current.interrupted && current.suggestion && !current.manual &&
      !current.fragments && !current.rejected && current.text === entry.part.source) {
    const recovered = recheckSuggestion(entry.part, current.suggestion, current.issues);
    if (recovered) return remember(entry, recovered);
  }
  return current;
}

// An older confirmation can contain a mix of hand-edited Chinese and a
// failed fragment. Only offer a replacement for an exact, unique original
// span, using its existing protected task. Never send the surrounding edit.
export function retainedEnglish(entry: Entry, result?: Progress) {
  if (!result?.manual || result.failed || !copiedEnglish(entry.part.task, result.text)) return [];
  const pieces = splitRequests(entry.part) ?? [entry.part];
  return pieces.flatMap(piece => {
    if (!copiedEnglish(piece.task, piece.source)) return [];
    const offset = result.text.indexOf(piece.source);
    if (offset < 0 || offset !== result.text.lastIndexOf(piece.source) ||
        entry.part.source.indexOf(piece.source) !== entry.part.source.lastIndexOf(piece.source)) return [];
    return [{ entry, piece, offset }];
  }).sort((a, b) => b.offset - a.offset);
}

export function remember(entry: Entry, result: Result): Progress {
  return { ...result, source: entry.part.source, version: entry.version };
}

// Include the specific fragment checks in both the sidebar and the offline
// checklist. Never copy rejected model text into a Markdown export.
export function reviewReason(item: Result) {
  if (item.issues?.length) return item.issues.join("。");
  if (item.suggestion) return "术语次序有变化，请核对术语、数值和语义";
  if (!item.failed && item.review) return "部分术语的含义未确定，请对照原文核对";
  return "没有保存本段的模型返回，无法确定失败原因";
}

export function localRead<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? "null") ?? fallback; }
  catch { return fallback; }
}

export function localWrite(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; }
  catch { return false; }
}
