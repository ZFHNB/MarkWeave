import { assemble, type Result } from "./document";
import { reusableFragment, splitRequests } from "./fragments";
import { maxBatchChars, maxBatchSize, needsModel, tableWarning, translateSegment, type Translate } from "./protocol";
import { remember, resultFor, retainedEnglish, reviewReason, type Draft, type Entry, type prepareReview } from "./review";

type Review = ReturnType<typeof prepareReview>;
export interface TranslationPlan {
  review: Review;
  draft: Draft;
  storageKey: string;
  request: Promise<Translate> | null; // null saves existing results offline.
}

function completedResult(entry: Entry, progress: Draft["progress"]) {
  const result = resultFor(entry, progress);
  if (result && !result.failed && !result.interrupted && result.text.trim()) return result;
}

export function translated(entry: Entry, progress: Draft["progress"]) {
  return !!completedResult(entry, progress);
}

export function translationOutput({ parts, entries }: Review, progress: Draft["progress"]) {
  if (!entries.length) return;
  const results: Record<number, Result> = {};
  for (const entry of entries) {
    const result = completedResult(entry, progress);
    if (!result) return;
    results[entry.part.start] = result;
  }
  return assemble(parts, results);
}

// Only use accepted fragments at their original offsets. The text of a failed
// checkpoint (including a suggestion or a rejected reply) is never a fallback.
function withOriginals({ part }: Entry, item: Result) {
  let text = part.source;
  if (item.fragments) for (const piece of (splitRequests(part) ?? []).reverse()) {
    const at = piece.start - part.start;
    const cached = item.fragments[at];
    if (piece.preservedRow || !reusableFragment(piece, cached)) continue;
    text = text.slice(0, at) + cached.text + text.slice(at + piece.source.length);
  }
  return text;
}

export interface Notice {
  number: number;
  original: string;
  text: string;
  label: string;
  reason: string;
}

// One classification for the sidebar, background, Web and queue. An attempted
// but unusable response is distinct from an interrupted or unsent paragraph.
export function translationReport({ parts, entries }: Review, progress: Draft["progress"]) {
  const items = new Map(entries.map(entry => [entry, resultFor(entry, progress)]));
  const results: Record<number, Result> = {};
  const notices: Notice[] = [];
  const fallback: number[] = [];
  const retained: ReturnType<typeof retainedEnglish> = [];
  let pending = 0, kept = 0, advised = 0, tables = 0, recovered = 0;
  let hasTranslation = false;
  for (const [index, entry] of entries.entries()) {
    const item = items.get(entry);
    const original = entry.part.source;
    if (!item || item.interrupted || (!item.failed && !item.text.trim())) {
      pending++;
      continue;
    }
    const text = item.failed ? withOriginals(entry, item) : item.text;
    const english = retainedEnglish(entry, item);
    retained.push(...english);
    if (item.recovered) recovered++;
    const table = item.issues?.includes(tableWarning);
    if (table) tables++;
    if (item.failed) fallback.push(index + 1);
    if (text === original || item.failed) kept++;
    else if (item.review) advised++;
    if (text !== original && (item.manual || /\p{Script=Han}/u.test(text))) hasTranslation = true;
    results[entry.part.start] = { text, review: item.review };
    if (item.failed || item.review || english.length) {
      const label = item.failed ? "保留原文，可补译" : table ? "表格可能有断词"
        : english.length ? "人工校订保留了英文" : "建议复核译意";
      const reason = [
        item.failed || item.review ? reviewReason(item) : "",
        english.length ? "人工校订中保留了 " + english.length + " 处英文原句" : "",
      ].filter(Boolean).join(" ");
      notices.push({ number: index + 1, original, text, label, reason });
    }
  }
  const total = entries.length;
  const done = total - pending - fallback.length;
  const translated = total - pending - kept - advised;
  let content: string | undefined;
  // A model/connection failure must never produce a purported translation
  // consisting only of the source and local identifiers.
  if (total && !pending && (!fallback.length || hasTranslation)) {
    content = assemble(parts, results);
    if (fallback.length) {
      const nl = parts.some(p => p.source.includes("\r\n")) ? "\r\n" : "\n";
      const numbers = fallback.slice(0, 12).join("、") + (fallback.length > 12 ? " 等" : "");
      content += nl + nl + "> 原稿第 " + numbers + " 段含保留的原文，可回到原稿补译。" + nl;
    }
  }
  return { total, done, translated, advised, kept, pending, tables, retained, recovered, fallback, notices, items, content };
}

export type TranslationReport = ReturnType<typeof translationReport>;

export function progressLabel(report: TranslationReport) {
  const { total, translated, advised, kept, pending } = report;
  if (total === pending) return "待译 " + total + " 段";
  return [translated && "已译 " + translated + " 段", advised && "建议复核 " + advised + " 段",
    kept && "保留原文 " + kept + " 段", pending && "未处理 " + pending + " 段"].filter(Boolean).join(" · ");
}

// This is an explicit local draft, never used by automatic save or alignment.
// Use original text at unresolved positions. A separate checklist keeps markers
// out of table cells, formulas, YAML, and other Markdown structures.
export function translationDraft({ parts, entries }: Review, progress: Draft["progress"]) {
  const results: Record<number, Result> = {};
  const pending: string[] = [];
  const warnings: string[] = [];
  let line = 1, index = 0;
  for (const part of parts) {
    if (part.task) {
      const entry = entries[index++];
      const done = completedResult(entry,progress);
      const label = "- [ ] 第 " + index + " 段（原稿第 " + line + " 行）";
      if (done) {
        results[part.start] = done;
        if (done.review) warnings.push(label + reviewReason(done));
      }
      else {
        const result = resultFor(entry,progress);
        const reason = result?.failed ? reviewReason(result) : "尚未翻译";
        pending.push(label + reason);
      }
    }
    line += part.source.match(/\r\n|\r|\n/g)?.length ?? 0;
  }
  const nl = parts.some(p => p.source.includes("\r\n")) ? "\r\n" : "\n";
  const body = assemble(parts,results);
  return !pending.length && !warnings.length ? body : body + [ "", "", "## 校订清单", "",
    (pending.length ? "共 " + pending.length + " 段保留英文原文。" : "") + "以下段号和行号对应原稿。", "",
    ...pending, ...warnings, "" ].join(nl);
}

// The caller owns a snapshot of the plan. Update that draft before reporting each
// checkpoint so cancellation, transport errors and disk retries keep all valid work.
export async function runTranslation({ review, draft, request, signal, onProgress, only, autoRepair }: {
  review: Review;
  draft: Draft;
  request: Translate;
  signal: AbortSignal;
  onProgress: (index: number, completed: number) => void;
  only?: Entry;
  autoRepair?: boolean;
}) {
  const { entries } = review;
  const pending: number[] = [];
  let completed = 0;
  for (const [index, entry] of entries.entries()) {
    const item = resultFor(entry, draft.progress);
    const done = item && !item.failed && !item.interrupted && !!item.text.trim();
    if (done) completed++;
    if (item?.manual || (only ? only !== entry : done)) continue;
    pending.push(index);
  }

  async function save(index: number, attempt?: string) {
    const entry = entries[index];
    const prior = resultFor(entry, draft.progress);
    const checkpoint = (fragments: NonNullable<Result["fragments"]>, total: number) => {
      // A manual retry of a finished paragraph leaves that translation in
      // place until a complete result arrives. Do not count partial work.
      if (prior && !prior.failed) return;
      const partial: Result = prior?.failed && !prior.interrupted ? { ...prior, fragments } : {
        text: entry.part.source, review: false, failed: true, interrupted: true, fragments,
        issues: ["本段已保存 " + Object.keys(fragments).length + " / " + total + " 个片段，续译时只处理剩余片段"],
      };
      draft.progress[entry.key] = remember(entry, partial);
      onProgress(index, completed);
    };
    const result = await translateSegment(entry.part, request, signal, attempt, prior?.failed ? prior : undefined, checkpoint, autoRepair);
    signal.throwIfAborted();
    if (only && prior && !prior.failed && !prior.interrupted && prior.text.trim() && result.failed) {
      throw new Error("本次重试未通过完整性检查，已保留原译文。");
    }
    if (translated(entry, draft.progress)) completed--;
    draft.progress[entry.key] = remember(entry, result);
    if (translated(entry, draft.progress)) completed++;
    onProgress(index, completed);
  }

  let batch = request.batch;
  if (!batch && (request.parallelism ?? 1) > 1 && pending.length >= 12) {
    let cursor = 0;
    let stopped = false;
    async function worker() {
      try {
        while (!stopped && cursor < pending.length) {
          signal.throwIfAborted();
          await save(pending[cursor++]);
        }
      } catch (error) {
        stopped = true;
        throw error;
      }
    }
    // Drain work already in flight before exposing resume. Completed siblings
    // retain their checkpoints and cannot race the next invocation.
    const results = await Promise.allSettled(Array.from({ length: Math.min(3, request.parallelism!) }, worker));
    const error = results.find(r => r.status === "rejected");
    if (error) throw error.reason;
    return;
  }
  for (let cursor = 0; cursor < pending.length;) {
    signal.throwIfAborted();
    const indices: number[] = [];
    let chars = 0, bytes = 0;
    while (batch && cursor < pending.length && indices.length < maxBatchSize) {
      const index = pending[cursor];
      const task = entries[index].part.task!;
      if (!needsModel(task)) { await save(index); cursor++; continue; }
      if (splitRequests(entries[index].part)) break;
      chars += task.text.length;
      bytes += new TextEncoder().encode(JSON.stringify(task)).length;
      if (chars > maxBatchChars || bytes > 120 * 1024) break;
      indices.push(index);
      cursor++;
    }
    if (!indices.length) {
      if (cursor < pending.length) await save(pending[cursor++]);
    } else if (indices.length === 1) await save(indices[0]);
    else {
      signal.throwIfAborted();
      const texts = await batch!(indices.map(i => entries[i].part.task!), signal);
      // If the model cannot produce the JSON format, use single requests for this run.
      if (!texts.some(Boolean)) batch = undefined;
      // Save intact rows before requesting any retry that could fail offline.
      for (const present of [true, false]) {
        for (const [i, index] of indices.entries()) {
          if (!!texts[i] === present) await save(index, texts[i]);
        }
      }
    }
  }
}
