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

export async function retrieveHybridPassages(
  query: string,
  passages: readonly Passage[],
  limit: number,
  perDocument: number,
  signal?: AbortSignal,
  index = semanticIndex,
): Promise<{ hits: Passage[]; hybrid: boolean }> {
  signal?.throwIfAborted();
  const lexical = retrievePassages(query, passages, limit, perDocument);
  if (!normalizeSearch(query) || !passages.length || index.snapshot().phase === "unavailable") {
    return { hits: lexical, hybrid: false };
  }

  const indexed = passages.flatMap((passage) => {
    const vector = index.vector(passage);
    return vector ? [{ passage, vector }] : [];
  });
  if (!indexed.length) return { hits: lexical, hybrid: false };
  const vector = await index.query(query, signal);
  signal?.throwIfAborted();
  if (!vector || !limit) return { hits: lexical, hybrid: false };
  const semantic = indexed.map(({ passage, vector: candidate }) => ({ passage, score: cosine(vector, candidate) }));
  return { hits: rankHybrid(query, lexical, semantic, limit, perDocument), hybrid: true };
}
