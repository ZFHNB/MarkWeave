export function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();
  const ascii = lower.match(/[a-z0-9_+.-]{2,}/g) ?? [];
  for (const word of ascii) tokens.add(word);
  const cjkRuns = lower.match(/[\u3400-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length <= 2) {
      tokens.add(run);
      continue;
    }
    for (let i = 0; i < run.length - 1; i += 1) tokens.add(run.slice(i, i + 2));
    if (run.length <= 6) tokens.add(run);
  }
  return Array.from(tokens).filter((t) => t.length > 0);
}

const STOP_TOKENS = new Set([
  "的",
  "了",
  "是",
  "在",
  "和",
  "与",
  "及",
  "等",
  "我",
  "你",
  "他",
  "这",
  "那",
  "有",
  "对",
  "中",
  "上",
  "下",
  "也",
  "都",
  "就",
  "而",
  "或",
  "一个",
  "我们",
  "可以",
  "使用",
  "进行",
  "通过",
  "什么",
  "怎么",
  "如何",
  "哪些",
  "为什么",
  "the",
  "and",
  "for",
  "with",
]);

export function meaningfulTokens(text: string): string[] {
  return tokenize(text).filter((t) => !STOP_TOKENS.has(t) && t.length > 1);
}
