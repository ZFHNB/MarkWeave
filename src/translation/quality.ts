const negationPairs: [RegExp, RegExp][] = [
  [/\b(?:answer(?:s|ed)?|respond(?:s|ed)?)\s+["'“‘]?no\b/i, /(?:回答|答复|答案|选择|选项)(?:是|为|了)?\s*[「『“‘"']?(?:否(?:定)?|No\b)/i],
  [/\bwhether\b[^.!?;]{0,180}?\bor not\b/i, /(?:无论|不论|不管).{0,20}?(?:是否|与否)/],
];

export function matchesLegacyNegation(source: string, target: string) {
  return negationPairs.some(([en, zh]) => en.test(source) && zh.test(target));
}

// Evaluate only masked prose. Neither the original file nor the candidate is
// sent to a second service. These are reading hints, not structural failures.
const up = /\b(?:increas(?:e[sd]?|ing)|improv(?:e[sd]?|ing)|rais(?:e[sd]?|ing)|rose|ris(?:es?|ing)|grew|grows?|higher|boost(?:s|ed)?)\b/gi;
const down = /\b(?:reduc(?:e[sd]?|ing)|decreas(?:e[sd]?|ing)|drop(?:s|ped|ping)?|fell|falls?|lower(?:s|ed)?|declin(?:e[sd]?|ing)|worsen(?:s|ed)?)\b/gi;
const cnUp = /上升|提升|提高|增加|增大|增长|上调|上涨|升高|升至|更高|高于|改善|改进|增强|增至|扩大|越高越[好优]/g;
const cnDown = /下降|降低|减少|减小|缩短|下调|降至|跌至|下跌|更低|低于|恶化|变差|减至|减轻|缓解|越低越[好优]/g;
const enNegative = /\b(?:no|not|never|neither|nor|cannot|without|unable|fails? to|failed to)\b|n['’]t\b/i;
const cnNegative = /不(?!仅|但|断|同|少|足为)|未|并无|没有|无法|不能|没能|无需|无须|无关|无效|从未|避免|无(?:明显|显著|任何|需|差异|法|须|益)|难以/;
const marker = /⟦[^⟧]*⟧/g;

function directions(text: string, positive: RegExp, negative: RegExp) {
  return [positive, negative].flatMap((pattern, i) =>
    Array.from(text.matchAll(pattern), m => ({ index: m.index, sign: i === 0 ? 1 : -1 })))
    .sort((a, b) => a.index - b.index);
}

// Two protected terms give us fixed anchors. Reversing the relation between
// them can leave both numbers, all markers and even the verb itself intact.
function reversedCause(source: string, target: string) {
  const relation = /(⟦\d+⟧)\s+(causes?|caused|leads? to|led to|results? in|resulted in|results? from|resulted from|(?:is|are|was|were) (?:caused by|due to))\s+(⟦\d+⟧)/gi;
  for (const [, left, verb, right] of source.matchAll(relation)) {
    const start = target.indexOf(left);
    const end = target.indexOf(right);
    if (start < 0 || end <= start) continue;
    const link = target.slice(start + left.length, end).replace(/\s/g, "");
    const passive = /(?:from|by|due to)$/i.test(verb);
    if (passive ? /^(?:导致|引起|造成|引发|致使|带来)了?$/.test(link) :
        /^(?:是)?(?:由|源于|起因于|缘于|归因于|由于)$/.test(link)) return true;
  }
  return false;
}

export function checkMeaning(source: string, target: string): string[] {
  const en = source.replace(marker, " ").replace(/\bnot (?:only|just|merely|necessarily limited to)\b|\bno (?:more|less) than\b/gi, "");
  const zh = target.replace(marker, " ");
  const words = en.match(/[a-z]+/gi)?.length ?? 0;
  if (!words || (words === 1 && !/⟦\d+⟧/.test(source))) return [];
  const issues = new Set<string>();
  if (reversedCause(source, target)) issues.add("因果方向可能颠倒，请核对原因和结果");
  // A yes/no answer and a whether-or-not clause have their own Chinese
  // constructions. Match both sides locally, leaving other negations intact.
  let enRest = en, zhRest = zh;
  for (const [sourcePattern, targetPattern] of negationPairs) {
    if (sourcePattern.test(enRest) && targetPattern.test(zhRest)) {
      enRest = enRest.replace(sourcePattern, s => s.replace(/\b(?:or not|no)$/i, ""));
      zhRest = zhRest.replace(targetPattern, "");
    }
  }
  const negative = enNegative.test(enRest);
  if (negative && !cnNegative.test(zhRest) && !/毫无|缺乏|不足|独立于|免于|零开销|仅需|保持不变/.test(zhRest)) {
    issues.add("原文含否定或排除条件，译文可能改变了结论");
  }
  if (!negative && /并未|未能|没有(?:显著)?(?:提高|降低|增加|减少|改善)|并不(?:会|能|意味着)|不能(?:提高|降低|增加|减少|改善)/.test(zh) &&
      !/\b(?:avoid|prevent|unlikely|lack|little|independent|unchanged|free)\w*\b/i.test(en)) {
    issues.add("译文可能额外引入否定");
  }
  // The "reduce" in a collective communication operation is not a decrease.
  const comparisons = en.replace(/\b(?:(?:ring|tree|hierarchical)[ -]all[ -]reduce|all-reduce|reduce[ -]scatter|all reduce(?= (?:operations?|collectives?|algorithms?)))\b/gi, "collective");
  const a = directions(comparisons, up, down), b = directions(zh, cnUp, cnDown);
  if (/\bhigher is better\b/i.test(en) && /越高越(?:差|糟)/.test(zh) ||
      /\blower is better\b/i.test(en) && /越低越(?:差|糟)/.test(zh)) {
    issues.add("表格指标的优劣方向可能相反");
  }
  // "Improved latency" and "latency decreased" are consistent. A speedup
  // expressed as a factor may legitimately have no directional verb.
  const inverseMetric = /\b(?:latenc\w*|delay|time|overhead|loss|errors?|cost|consumption)\b/i.test(en) &&
    /\b(?:improv|worsen)\w*/i.test(en);
  if (a.length && b.length && !inverseMetric) {
    const sameOrder = !/\b(?:without|instead of|rather than|compared (?:to|with))\b/i.test(en) &&
      !/在.{0,25}的(?:情况|前提)下|相比|而非|而不是/.test(zh);
    if (a.every(d => b.every(other => d.sign !== other.sign)) ||
        (a.length === b.length && sameOrder && a.some((d, i) => b[i].sign !== d.sign))) {
      issues.add("增减方向与原文可能相反");
    }
  }
  if (a.length > 1 && new Set(a.map(d => d.sign)).size > 1 && new Set(b.map(d => d.sign)).size < 2 &&
      !/加速比|翻倍|减半|优化|变快|变慢/.test(zh) && !inverseMetric) {
    issues.add("原文同时描述增加与减少，可能漏译了部分结果");
  }

  if (/\b(?:only if|only when|unless|provided that|if and only if)\b/i.test(en) &&
      !/只有|仅(?:在|当|限|有)|才(?:能|会|可)|除非|否则|当且仅当|前提|条件|方可|若不/.test(zh)) {
    issues.add("原文有限定条件，译文可能漏译或扩大适用范围");
  }
  const causal = /\b(?:causes?|caused|causing|leads? to|led to|results? in|resulted in|because|due to|owing to|as a result of)\b/i;
  const correlation = /\b(?:correlat(?:e[ds]?|ion|ed|ing)|associat(?:ed|ion) with|linked to|related to)\b/i;
  const cnCause = /导致|引起|造成|引发|使得|致使|因此|因而|因为|由于|源于|缘于|归因|所致|带来|产生|使.{0,10}(?:增加|降低|提升|减少)/;
  if ((correlation.test(en) && !causal.test(en) && cnCause.test(zh) && !/相关|关联/.test(zh)) ||
      (causal.test(en) && !correlation.test(en) && /相关|关联|有关/.test(zh) && !cnCause.test(zh))) {
    issues.add("请核对相关与因果关系是否被互换");
  }
  if (/\b(?:may|might|possibly|potentially|suggests?|likely|could)\b/i.test(en) &&
      /必然|一定会|总是|肯定会|证实了|证明了|毫无疑问|必定/.test(zh) && !/可能|或许|有望|推测/.test(zh)) {
    issues.add("原文有不确定性，译文可能将推测写成了定论");
  }
  const sentences = en.replace(/\b(?:e\.g|i\.e|et al|etc|Fig|Eq|Dr)\./gi, "")
    .split(/[.!?]+(?:\s|$)/).filter(s => (s.match(/[a-z]+/gi)?.length ?? 0) >= 3);
  const chars = zh.replace(/[\s\p{P}]/gu, "").length;
  const clauses = zh.split(/[。？！；，、,.!?;]/).filter(s => s.trim()).length;
  if ((words >= 12 && chars < words * 0.65) || (sentences.length >= 3 && clauses * 2 < sentences.length &&
      chars < words * 1.4) || (sentences.length >= 2 && clauses === 1 && chars <= words)) {
    issues.add("译文明显短于原文，可能漏译了句子或条件");
  }
  return [...issues];
}
