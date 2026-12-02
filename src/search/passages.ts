import { normalizeSearch } from "./fuzzy";

export interface SearchDocument {
  id: string;
  title: string;
  content: string;
  path?: string;
  tags?: readonly string[];
  archived?: boolean;
  pinned?: boolean;
  updatedAt?: number;
  dirty?: boolean;
}

export interface DocumentScope {
  documents: SearchDocument[];
  skipped?: number;
}

export interface Passage {
  document: SearchDocument;
  start: number;
  end: number;
  text: string;
  normalizedText?: string;
  highlight?: boolean;
}

const PASSAGE_SIZE = 520;
const PASSAGE_CACHE_CHARS = 8 * 1024 * 1024;
const PASSAGE_CACHE_SIZE = 500;
type PassageSlice = Omit<Passage, "document">;
const passageCache = new Map<string, { content: string; slices: PassageSlice[] }>();
let cachedChars = 0;
const STOP_WORDS = new Set(
  "请 问 请问 什么 怎么 如何 为什么 哪些 哪个 多少 是否 可以 有关 关于 的 了 是 和 在 有 我 你 what which how when where why who the a an is are was were and or for of to on in with please tell me about".split(" ")
);
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("zh", { granularity: "word" }) : null;

// Qoder's Chinese tokenization and BM25 retrieval, adapted to Markdown slices.
export function searchTerms(text: string): string[] {
  const normalized = normalizeSearch(text);
  const words = segmenter
    ? Array.from(segmenter.segment(normalized), (part) => part.isWordLike ? part.segment : "")
    : normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  return words.filter((word) => word && !STOP_WORDS.has(word));
}

export function chunkDocument(document: SearchDocument): Passage[] {
  const { content } = document;
  const key = document.path ? `file:${document.path.replace(/\\/g, "/")}` : `note:${document.id}`;
  const previous = passageCache.get(key);
  if (previous) {
    passageCache.delete(key);
    cachedChars -= previous.content.length;
  }
  const slices = previous?.content === content ? previous.slices : splitPassages(content);
  if (content.length <= PASSAGE_CACHE_CHARS) {
    passageCache.set(key, { content, slices });
    cachedChars += content.length;
    while (cachedChars > PASSAGE_CACHE_CHARS || passageCache.size > PASSAGE_CACHE_SIZE) {
      const oldest = passageCache.keys().next().value!;
      cachedChars -= passageCache.get(oldest)!.content.length;
      passageCache.delete(oldest);
    }
  }
  return slices.map((slice) => ({ ...slice, document }));
}

function splitPassages(content: string): PassageSlice[] {
  const passages: PassageSlice[] = [];
  let cursor = 0;
  const append = (end: number) => {
    while (cursor < end) {
      let boundary = Math.min(cursor + PASSAGE_SIZE, end);
      if (boundary < end) {
        const tail = content.slice(cursor + PASSAGE_SIZE / 2, boundary);
        const split = Math.max(tail.lastIndexOf("\n"), tail.lastIndexOf("。"), tail.lastIndexOf(" "));
        if (split >= 0) boundary = cursor + PASSAGE_SIZE / 2 + split + 1;
        if (/[\uD800-\uDBFF]/.test(content[boundary - 1])) boundary++;
      }
      const raw = content.slice(cursor, boundary);
      const text = raw.trim();
      if (text) {
        const start = cursor + raw.length - raw.trimStart().length;
        const stop = start + text.length;
        const previous = passages.at(-1);
        if (previous && /^#{1,6}[ \t][^\n]+$/.test(previous.text) && !text.startsWith("#") &&
            !content.slice(previous.end, start).trim() && stop - previous.start <= PASSAGE_SIZE + 120) {
          previous.end = stop;
          previous.text = content.slice(previous.start, stop);
        } else {
          passages.push({ start, end: stop, text });
        }
      }
      cursor = boundary;
    }
  };
  for (const separator of content.matchAll(/(?:\r?\n[ \t]*){2,}|(?<=\n)(?= {0,3}#{1,6}[ \t])|\bdata:[^\s)>]{128,}/g)) {
    append(separator.index);
    cursor = separator.index + separator[0].length;
  }
  append(content.length);
  for (const passage of passages) passage.normalizedText = normalizeSearch(passage.text);
  return passages;
}

/** Prefer exact phrases and rank partial matches by frequency and rarity. */
export function retrievePassages(query: string, passages: readonly Passage[], limit = 12, perDocument = 2): Passage[] {
  const phrase = normalizeSearch(query).slice(0, 600);
  if (!phrase || !passages.length) return [];
  const keywords = [...new Set(searchTerms(phrase))].slice(0, 24);
  const documentFrequency = keywords.map(() => 0);
  let totalLength = 0;
  const candidates: { passage: Passage; score: number; length: number; counts: number[] }[] = [];
  for (const passage of passages) {
    const text = passage.normalizedText ?? normalizeSearch(passage.text);
    totalLength += text.length;
    const exact = text.includes(phrase);
    const counts = keywords.map((term, index) => {
      const first = text.indexOf(term);
      if (first < 0) return 0;
      documentFrequency[index]++;
      return text.indexOf(term, first + term.length) < 0 ? 1 : 2;
    });
    const coverage = counts.filter(Boolean).length;
    if (exact || (coverage > 0 && coverage / keywords.length >= 0.34)) {
      candidates.push({ passage, score: exact ? 6 : 0, length: text.length, counts });
    }
  }

  const averageLength = totalLength / passages.length || 1;
  for (const candidate of candidates) {
    const norm = 1.2 * (0.25 + 0.75 * candidate.length / averageLength);
    candidate.counts.forEach((tf, index) => {
      if (!tf) return;
      const df = documentFrequency[index];
      const idf = Math.log(1 + (passages.length - df + 0.5) / (df + 0.5));
      candidate.score += idf * 2.2 * tf / (tf + norm);
    });
  }
  candidates.sort((a, b) => b.score - a.score);
  const hits: Passage[] = [];
  const counts = new Map<string, number>();
  for (const { passage } of candidates) {
    const id = passage.document.id;
    const count = counts.get(id) ?? 0;
    if (count >= perDocument || hits.length >= limit) continue;
    hits.push(passage);
    counts.set(id, count + 1);
  }
  return hits;
}

export function relatedDocuments(current: SearchDocument, documents: readonly SearchDocument[]): SearchDocument[] {
  const keywordsOf = (item: SearchDocument) => new Set(searchTerms(`${item.title} ${item.content.slice(0, 4_000)}`));
  const keywords = keywordsOf(current);
  return documents
    .filter((item) => item.id !== current.id)
    .map((item) => {
      const candidate = keywordsOf(item);
      const common = [...candidate].filter((term) => keywords.has(term)).length;
      const tagMatches = item.tags?.filter((tag) => current.tags?.includes(tag)).length ?? 0;
      const score = common >= 2 ? common / Math.max(1, candidate.size + keywords.size - common) : 0;
      return { item, score: score + tagMatches * 0.25 };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ item }) => item);
}

export function locatePassage(markdown: string, passage: Passage): number | null {
  const normalized = (text: string) => text.replace(/\r\n?/g, "\n");
  const target = normalized(markdown);
  const query = normalized(passage.text);
  if (!query) return null;
  const expected = normalized(passage.document.content.slice(0, passage.start)).length;
  if (target.startsWith(query, expected)) return expected;

  // Prefer the nearest occurrence when the document has been edited since retrieval.
  const nearest = (needle: string) => {
    let best = -1;
    for (let index = target.indexOf(needle); index >= 0; index = target.indexOf(needle, index + needle.length)) {
      if (best < 0 || Math.abs(expected - index) < Math.abs(expected - best)) best = index;
    }
    return best;
  };
  const exact = nearest(query);
  if (exact >= 0) return exact;
  // Formatting normalization can change the Markdown around otherwise identical text.
  for (const line of query.split("\n")) {
    const anchor = line.trim().replace(/^(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)/, "").slice(0, 80);
    if (anchor.length < (/\p{Script=Han}/u.test(anchor) ? 6 : 12)) continue;
    const match = nearest(anchor);
    if (match >= 0) return match;
  }
  return null;
}

export function passageHighlightEnd(markdown: string, offset: number, passage: Passage): number | undefined {
  if (!passage.highlight) return;
  const text = passage.text.replace(/\r\n?/g, "\n");
  return markdown.startsWith(text, offset) ? offset + text.length : offset + 1;
}
