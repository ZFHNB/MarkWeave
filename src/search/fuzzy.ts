export function normalizeSearch(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

function oneEditApart(query: string, word: string): boolean {
  if (Math.abs(query.length - word.length) > 1) return false;
  const shorter = query.length > word.length ? word : query;
  const longer = query.length > word.length ? query : word;
  let i = 0;
  while (shorter[i] === longer[i] && i < shorter.length) i++;
  if (shorter.length !== longer.length) return shorter.slice(i) === longer.slice(i + 1);
  if (shorter.slice(i + 1) === longer.slice(i + 1)) return true;
  return shorter[i] === longer[i + 1] && shorter[i + 1] === longer[i] &&
    shorter.slice(i + 2) === longer.slice(i + 2);
}

/** Higher scores favor exact phrases, followed by split terms, abbreviations and typos. */
export function fuzzyTextScore(query: string, text: string): number {
  const needle = normalizeSearch(query).replace(/\\/g, "/");
  const target = normalizeSearch(text).replace(/\\/g, "/");
  if (!needle || !target) return 0;
  if (target === needle) return 100;
  const index = target.indexOf(needle);
  if (index >= 0) return 80 + (index === 0 ? 10 : 0) - Math.min(index, 50) / 10;

  const terms = needle.split(" ");
  if (terms.length > 1) {
    return terms.every((term) => fuzzyTextScore(term, target) > 0) ? 60 : 0;
  }

  if (/^[\p{L}\p{N}]{2,}$/u.test(needle)) {
    const words = target.match(/[a-z0-9]+/g) ?? [];
    const initials = words.map((word) => word[0]).join("");
    if (initials.includes(needle)) return 55;
    let cursor = 0;
    let start = -1;
    for (let i = 0; i < target.length && cursor < needle.length; i++) {
      if (target[i] !== needle[cursor]) continue;
      if (cursor === 0) start = i;
      cursor++;
      if (cursor === needle.length && i - start < needle.length * 6) {
        return 35 - (i - start) / (needle.length * 2);
      }
    }
    if (/^[a-z0-9]{4,}$/.test(needle) && words.some((word) => oneEditApart(needle, word))) return 25;
  }
  return 0;
}

/** 清洗搜索摘要中的常见原始 Markdown 标记（如 **、##、`、[]()），避免结果预览裸露星号 */
export function stripMarkdownForPreview(text: string): string {
  return text
    .replace(/```[^\r\n]*/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[\^[^\]]+\]/g, "")
    .replace(/(^|\s)#{1,6}\s+/gm, "$1")
    .replace(/(^|\n)\s*>+\s?/g, "$1")
    .replace(/(\*\*|__|~~|==)(.*?)\1/g, "$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/[*_~`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function searchPreview(text: string, query: string, width = 110): string {
  const plain = stripMarkdownForPreview(text);
  const needle = query.trim().toLowerCase();
  const lower = plain.toLowerCase();
  let position = needle ? lower.indexOf(needle) : 0;
  if (position < 0) position = Math.max(0, ...needle.split(/\s+/).map((term) => lower.indexOf(term)));
  const start = Math.max(0, position - 26);
  return `${start ? "…" : ""}${plain.slice(start, start + width)}${start + width < plain.length ? "…" : ""}`;
}
