import { normalizeSearch } from "./fuzzy";
import { retrievePassages, type Passage } from "./passages";
import { cosine, semanticIndex } from "./semantic-index";

const MIN_SIMILARITY = 0.56;
const RANK_OFFSET = 60;

export function rankHybrid(
  query: string,
  lexical: readonly Passage[],
  semantic: readonly { passage: Passage; score: number }[],
  limit: number,
  perDocument: number,
): Passage[] {
  const phrase = normalizeSearch(query).slice(0, 600);
  if (!phrase) return [];
  const numbers = new Set(phrase.match(/\d+/g));
  const textOf = (passage: Passage) => passage.normalizedText ?? normalizeSearch(passage.text);
  const eligible = semantic.filter(({ passage, score }) => {
    if (score < MIN_SIMILARITY) return false;
    if (!numbers.size) return true;
    const present = new Set(textOf(passage).match(/\d+/g));
    return [...numbers].every((number) => present.has(number));
  }).sort((a, b) => b.score - a.score);
  const exact = new Set(lexical.filter((passage) => textOf(passage).includes(phrase)));
  // A literal match is already guaranteed a place at the top. Compare the
  // remaining semantic matches with each other so it does not hide paraphrases.
  const minimum = (eligible.find(({ passage }) => !exact.has(passage))?.score ?? 0) - 0.09;
  const scores = new Map<Passage, number>();
  const add = (passage: Passage, rank: number, weight: number) =>
    scores.set(passage, (scores.get(passage) ?? 0) + weight / (RANK_OFFSET + rank));
  lexical.forEach((passage, rank) => add(passage, rank, 1));
  eligible.filter(({ score }) => score >= minimum).slice(0, limit * 3)
    .forEach(({ passage }, rank) => add(passage, rank, 0.8));

  const count = new Map<string, number>();
  const ranked = [...scores.keys()].sort((a, b) =>
    Number(exact.has(b)) - Number(exact.has(a)) || scores.get(b)! - scores.get(a)!,
  );
  const results: Passage[] = [];
  for (const passage of ranked) {
    const { id } = passage.document;
    const previous = count.get(id) ?? 0;
    if (previous >= perDocument) continue;
    count.set(id, previous + 1);
    results.push(passage);
    if (results.length === limit) break;
  }
  return results;
}

/** 仅在同一次搜索内复用关键词结果和向量分数。索引分批更新时仍会读取最新的段落向量。 */
export function prepareHybridSearch(
  query: string,
  passages: readonly Passage[],
  limit: number,
  perDocument: number,
  index = semanticIndex,
) {
  const lexical = retrievePassages(query, passages, limit, perDocument);
  const fallback = { hits: lexical, hybrid: false };
  let cached: { generation: number; vector: Float32Array; scores: WeakMap<Float32Array, number> } | undefined;

  async function rank(signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!limit || !normalizeSearch(query) || index.snapshot().phase === "unavailable") return fallback;
    const generation = index.generation;
    if (cached?.generation !== generation) {
      if (!passages.some((passage) => index.vector(passage))) return fallback;
      const vector = await index.query(query, signal);
      signal?.throwIfAborted();
      if (!vector || generation !== index.generation) return fallback;
      cached = { generation, vector, scores: new WeakMap() };
    }
    const { vector, scores } = cached;
    const semantic: { passage: Passage; score: number }[] = [];
    for (const passage of passages) {
      const candidate = index.vector(passage);
      if (!candidate) continue;
      let score = scores.get(candidate);
      if (score === undefined) {
        score = cosine(vector, candidate);
        scores.set(candidate, score);
      }
      semantic.push({ passage, score });
    }
    if (!semantic.length) return fallback;
    return { hits: rankHybrid(query, lexical, semantic, limit, perDocument), hybrid: true };
  }
  return { lexical, rank };
}

export async function retrieveHybridPassages(
  query: string,
  passages: readonly Passage[],
  limit: number,
  perDocument: number,
  signal?: AbortSignal,
  index = semanticIndex,
): Promise<{ hits: Passage[]; hybrid: boolean }> {
  signal?.throwIfAborted();
  return prepareHybridSearch(query, passages, limit, perDocument, index).rank(signal);
}
