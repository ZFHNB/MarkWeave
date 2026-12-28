import type { Lock, Result, Segment, Task } from "./document.ts";
import { checkMeaning, matchesLegacyNegation } from "./quality.ts";

export const marker = /⟦\d+⟧/g;

// Compare ordinary prose against the masked source. A lone Chinese prefix
// must not turn a copied sentence into a successful translation. Keep
// acronyms, names, protected spans and short technical phrases intact.
export function copiedEnglish(task: Task | undefined, text: string): boolean {
  if (!task || task.verbatim || !/[a-z]{2,}\s+[a-z]{2,}/.test(text)) return false;
  const source = task.text.replace(/\s+/g, " ").toLowerCase();
  for (const run of text.matchAll(/\b[A-Za-z]+(?:[-'][A-Za-z]+)*(?:\s+[A-Za-z]+(?:[-'][A-Za-z]+)*){5,}\b/g)) {
    const words = run[0].split(/\s+/);
    for (let i = 0; i + 6 <= words.length; i++) {
      const phrase = words.slice(i, i + 6);
      if (phrase.filter(word => /^[a-z]{2}/.test(word)).length >= 4 &&
          source.includes(phrase.join(" ").toLowerCase())) return true;
    }
  }
  return false;
}

export const copiedEnglishIssue = "译文中仍有未翻译的英文原句";
const between = (text: string, a: string, b: string) => text.slice(text.indexOf(a) + a.length, text.indexOf(b)).trim();
const before = (text: string, id: string) => text.slice(Math.max(0, text.indexOf(id) - 28), text.indexOf(id)).trim();
const after = (text: string, id: string) => text.slice(text.indexOf(id) + id.length).trimStart();

// In a list of baselines, "by X in Y of the time" can inherit "more"
// from the first comparison. Do not apply this to an isolated "by X".
function continuedGain(en: string, id: string) {
  const prefix = en.slice(0, en.indexOf(id)).split(/[.!?;]/).at(-1)!;
  return /\bby\s*$/i.test(prefix) &&
    /⟦\d+⟧\s+more\b[^⟦]{1,95}\bin\s+⟦\d+⟧\s+of the time\b/i.test(prefix);
}

// A results sentence can put the problem dimensions first in Chinese and
// then give the time share before the gain for each baseline. Verify whole
// comparisons, not an arbitrary permutation of numbers. Unrecognized spans
// (including formulas and references) cannot move under this rule.
function groupedComparisons(task: Task, output: string, ids: string[], actual: string[]) {
  const en = task.text;
  const zh = output.replace(/\s+/g, "");
  const terms = new Set(task.terms.map(t => t.id));
  const number = (id: string) => task.quantities?.includes(id) && !terms.has(id);
  const comparisons = [...en.matchAll(/(⟦\d+⟧)\s+better(?:\s+performance)?\s+than\s+([^.;!?]{1,100}?)\s+in\s+(⟦\d+⟧)\s+(?:of\s+)?the\s+time\b/gi)];
  if (!comparisons.length) return false;
  const dimensions = en.match(/\bin\s+(⟦\d+⟧)\s*[- ]?agents?\s*(?:[-–—,]|and)\s*(⟦\d+⟧)\s*[- ]?tasks?\s+(?:problems?|instances?|scenarios?)\b/i);
  let order = actual;
  if (dimensions) {
    const [,agents,tasks] = dimensions;
    if (!number(agents) || !number(tasks) || ids.at(-2) !== agents || ids.at(-1) !== tasks) return false;
    if (actual[0] === agents && actual[1] === tasks) order = actual.slice(2);
    else if (actual.at(-2) === agents && actual.at(-1) === tasks) order = actual.slice(0,-2);
    else return false;
    if (!/^(?:个|台|名)?(?:智能体|机器人)(?:和|与|及|、|，|,|[-–—])?$/.test(between(zh,agents,tasks)) ||
        !/^(?:项|个)?任务/.test(after(zh,tasks))) return false;
  }
  let cursor = 0;
  for (const [,gain,baseline,time] of comparisons) {
    if (!number(gain) || !number(time)) return false;
    const models = baseline.match(marker) ?? [];
    if (models.length > 1 || models.some(id => !terms.has(id))) return false;
    const expected = [gain,...models,time];
    const group = order.slice(cursor,cursor+expected.length);
    if (group.length !== expected.length || expected.some((id,i) => ids[cursor+i] !== id || !group.includes(id))) return false;
    const start = cursor ? zh.indexOf(order[cursor-1]) + order[cursor-1].length : 0;
    const end = zh.indexOf(group.at(-1)!) + group.at(-1)!.length;
    const clause = zh.slice(start,end);
    if (!/(?:相比|相较|比|较|优于|超过)/.test(clause) ||
        /(?:不如|低于|劣于|逊于|较差|更差|下降|降低|减少|未能|并未|并不|没有|不及)/.test(clause)) return false;
    if (/\bmeta[- ]?heuristics?\b/i.test(baseline) && !/元启发式?/.test(clause)) return false;
    if (!models.length && !/\bmeta[- ]?heuristics?\b/i.test(baseline)) return false;
    if (!/(?:好|更优|优于|提高|提升|高出|增加|改善|超出|超过|更高|优越)(?:了|约|近|达|为)*$/.test(before(zh,gain))) return false;
    if (!/^(?:的)?(?:时间|耗时|用时)/.test(after(zh,time)) &&
        !/(?:耗时|用时|运行时间)(?:仅|只)?(?:为|占|是)(?:其|原来的)?$/.test(before(zh,time))) return false;
    if (models.some(id => /^(?:的)?(?:时间|耗时|用时)/.test(after(zh,id)))) return false;
    cursor += expected.length;
  }
  return cursor === order.length;
}

// Permit only a locally identifiable change of grammatical roles. No formula,
// citation, link, device identifier or untyped marker may take part in a move.
function sameRelation(task: Task, zh: string, ids: string[], actual: string[]) {
  const en = task.text;
  const quantities = new Set(task.quantities);
  const terms = new Set(task.terms.map(t => t.id));
  const number = (id: string) => quantities.has(id) && !terms.has(id);
  if (ids.some((id,i) => id !== actual[i]) && groupedComparisons(task,zh,ids,actual)) return true;
  for (let i = 0; i < ids.length; i++) {
    if (ids[i] === actual[i]) continue;
    const a = ids[i], b = ids[i + 1], c = ids[i + 2];
    // "... 20×–250× speedup over ... GNN" → "与 GNN ... 相比，加速比为 20×–250×".
    if (actual[i] === c && actual[i+1] === a && actual[i+2] === b && number(a) && number(b) && terms.has(c) &&
        /^(?:-|–|—|-to-|to)$/i.test(between(en,a,b)) && /^(?:至|到|[-~–—～])$/.test(between(zh,a,b)) &&
        /^speedup (?:over|compared (?:with|to))\b[^.!?;]{0,80}$/i.test(between(en,b,c)) &&
        /(?:相比|相较|比较|相对|对比|与|比)[^⟦。；]{0,20}$/.test(before(zh,c)) &&
        /^[^。；]{0,32}(?:加速比|加速倍数)(?:约|为|达|达到|是)*$/.test(between(zh,c,a))) {
      i += 2;
      continue;
    }
    if (actual[i] !== b || actual[i+1] !== a) return false;
    const source = between(en,a,b), target = between(zh,b,a);
    // "70% more tasks than the solver" → "比该求解器多 70%".
    const comparative = number(a) && terms.has(b) && /^more\b[^;.!?]{0,60}\bthan(?: the)?$/i.test(source)
      && /(?:比|相较于|相比于|较)$/.test(before(zh,b))
      && /^[^。，；！？]{0,16}(?:多(?:完成|分配|执行|处理)?|增加|提高|提升|高出)(?:了|约|近)*$/.test(target)
      && !/(?:少|减少|降低|缩短|不|未)/.test(target);
    // "X% more ... in Y% of the time" → "用 Y% 的时间多完成 X%".
    const timeFirst = number(a) && number(b) &&
      (/^more\b[^;.!?]{0,95}\bin$/i.test(source) || (/^in$/i.test(source) && continuedGain(en, a)))
      && /^of the time\b/i.test(after(en,b)) && /(?:用|耗时为|花费|用时为)(?:其)?$/.test(before(zh,b))
      && /^(?:的)?时间[^。；！？]{0,30}(?:多|增加|提高|提升)[^。，；！？]{0,8}$/.test(target)
      && !/(?:减少|降低|更少|缩短|时间.*时间)/.test(target);
    // A locked "OK" may follow the action it qualifies.
    const judgement = number(b) && task.terms.some(t => t.id === a && t.target === "OK")
      && /it is$/i.test(before(en,a)) && /^to report$/i.test(source)
      && /报告$/.test(before(zh,b)) && /^[^。；！？]{0,20}(?:是|是可以的)$/.test(target);
    if (!comparative && !timeFirst && !judgement) return false;
    i++;
  }
  return true;
}

export function integrityIssue(task: Task, output: string, forReview = false): string | undefined {
  const ids: string[] = task.text.match(marker) ?? [];
  const actual: string[] = output.match(marker) ?? [];
  if (!output.trim()) return "模型返回空文本";
  if (output.length > task.text.length * 5 + 256) return "返回内容过长，可能包含解释或重复段落";
  if (ids.length !== actual.length) return "保护标记数量不符，原文 " + ids.length + " 个，译文 " + actual.length + " 个";
  if (new Set(actual).size !== ids.length || actual.some(id => !ids.includes(id))) return "保护标记重复或编号不符";
  // Identical marker order alone does not guarantee identical quantities.
  for (const [,count,time] of task.text.matchAll(/(⟦\d+⟧)\s+(?:(?:more|better)\b[^;.!?]{0,105}?\b)?in\s+(⟦\d+⟧)\s+(?:of\s+)?the time\b/gi)) {
    if (!/^(?:more|better)\b/i.test(after(task.text, count)) && !continuedGain(task.text, count)) continue;
    if (task.quantities?.includes(count) && task.quantities.includes(time) &&
        (/^(?:的)?(?:耗时|时间)/.test(after(output,count)) || /(?:耗时|用时|花费|仅用)(?:为|了)?$/.test(before(output,count)))) {
      return "数量与耗时的对应关系可能颠倒";
    }
  }
  if (forReview) {
    const glossary = new Set(task.terms.map(t => t.id));
    const fixed = (list: string[]) => list.filter(id => !glossary.has(id)).join();
    if (fixed(actual) !== fixed(ids)) return "数字、公式或引用次序变化";
  } else if (!sameRelation(task, output, ids, actual)) {
    return "保护标记次序变化，无法确认术语、数值或公式的对应关系";
  }
  for (const { id, target } of task.terms) {
    const pos = output.indexOf(id);
    if (pos < 0 || output.slice(0, pos).trimEnd().endsWith(target)
      || output.slice(pos + id.length).trimStart().startsWith(target)) return "术语与其保护标记重复";
  }
  for (const id of task.multipliers ?? []) {
    const pos = output.indexOf(id);
    if (pos < 0 || /(?:降低|减少|缩短|下降)(?:了|约|近|达)*\s*$/.test(output.slice(0, pos)) ||
        /^\s*(?:倍|×)/.test(output.slice(pos + id.length))) return "加速倍数的表述可能有误或重复";
  }
  const prose = output.replace(marker, "");
  if (/[⟦⟧\r\n\x60<>|]|\]\s*\(|!\[|(?:file|https?|data):|^\s*(?:#{1,6}\s|---)/i.test(prose)) return "译文含额外格式、链接或损坏的保护标记";
  if ((prose.match(/\d+/g) ?? []).join(",") !== (task.text.replace(marker, "").match(/\d+/g) ?? []).join(",")) return "新增、遗漏或改动了数字和编号";
  if (/[a-z]{3,}/i.test(task.text.replace(marker, "")) && !/[\p{Script=Han}]/u.test(prose)) return "未检测到中文译文";
  if (copiedEnglish(task, output)) return copiedEnglishIssue;
}

// A model may spell out the only glossary term instead of its marker.
// Re-mask one exact, unique Chinese target. This cannot replace a number,
// formula, citation, link, unknown marker or a second protected span.
export function maskSpelledTerm(task: Task, output: string) {
  if (task.terms.length !== 1 || /[⟦⟧]/.test(output)) return output;
  const term = task.terms[0];
  const ids = task.text.match(marker);
  if (ids?.length !== 1 || ids[0] !== term.id || !/^\p{Script=Han}{2,}$/u.test(term.target) ||
      term.target === term.source || output.indexOf(term.target) !== output.lastIndexOf(term.target)) return output;
  return output.replace(term.target, term.id);
}

// Only loss of integrity should trigger another request. The client checks
// meaning on the masked reply, including replies received through the batch API.
export function validTranslation(task: Task, output: string): boolean {
  if (task.verbatim) return output === task.text;
  return !integrityIssue(task, output);
}

// Prior builds stored a restored candidate only after structural checks. Re-mask
// exact matches locally. Never guess at missing, duplicated or ambiguous values.
export function recheckSuggestion(part: Segment, candidate: string, reasons?: string[]): Result | undefined {
  if (!part.task || /[⟦⟧]/.test(candidate) || part.locks.length > 64) return;
  const pending = new Map<string, Lock[]>();
  for (const lock of part.locks) {
    if (!lock.target || lock.review || (lock.literal && !part.task.quantities?.includes(lock.id))) return;
    const set = pending.get(lock.target) ?? [];
    if (set.some(l => l.source !== lock.source || l.sense !== lock.sense)) return;
    set.push(lock);
    pending.set(lock.target,set);
  }
  // An unlabeled suggestion might have been a reordered term candidate or a
  // mixed draft. Require the original warning evidence to recover flagged prose.
  const task = part.task;
  function accept(masked: string): Result | undefined {
    if (!validTranslation(task, masked)) return;
    const issues = checkMeaning(task.text, masked);
    if (issues.length) {
      if (!reasons || reasons.length !== issues.length || !issues.every(s => reasons.includes(s))) return;
      return { text: candidate, review: true, recovered: true, issues };
    }
    if (!pending.size && !matchesLegacyNegation(task.text, candidate)) return;
    return { text: candidate, review: false, recovered: true };
  }
  if (!pending.size) return accept(candidate);
  const words = [...pending.keys()].sort((a,b) => b.length - a.length)
    .map(s => s.replace(/[.*+?^\x24{}()|[\]\\]/g, "\\$&"));
  let ambiguous = false;
  const masked = candidate.replace(new RegExp(words.join("|"),"g"), (word,at) => {
    const id = pending.get(word)?.shift()?.id;
    if (!id || /[A-Za-z0-9]/.test(candidate[at-1] ?? "") || /[A-Za-z0-9]/.test(candidate[at+word.length] ?? "")) {
      ambiguous = true;
    }
    return id ?? word;
  });
  if (!ambiguous && [...pending.values()].every(items => !items.length)) return accept(masked);
}

export function rechecked(part: Segment, candidate: string) {
  return !!recheckSuggestion(part, candidate);
}
