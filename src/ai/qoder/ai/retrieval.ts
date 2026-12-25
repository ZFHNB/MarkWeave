import { chunkDocument, type Passage } from "../../../search/passages";
import { retrieveHybridPassages } from "../../../search/hybrid";
import { cosine, semanticIndex } from "../../../search/semantic-index";
import type { ChatMessage, Chunk, Note, RelatedNote } from "../types";
import { tokenize } from "./tokenize";
import { MAX_CONTEXT_CHARS } from "./rag";

export async function retrieveChunks(
  question: string,
  notes: Note[],
  limit: number,
  signal?: AbortSignal,
): Promise<{ chunks: Chunk[] }> {
  const byNote = notes.map(chunkDocument);
  // Recently edited or explicitly cited notes may not yet be in the workspace index.
  semanticIndex.prioritize(byNote.flatMap((passages) => passages.slice(0, 2)));
  const { hits } = await retrieveHybridPassages(question, byNote.flat(), limit, 3, signal);
  return {
    chunks: hits.map(({ document, start, end, text }, index) => ({
      id: `${document.id}#${start}`,
      noteId: document.id,
      index,
      text,
      start,
      end,
      revision: (document as Note).revision,
    })),
  };
}

// Exclude import metadata (in particular local source paths) while retaining
// offsets in the editor's original Markdown for clickable citations.
function bodyStart(note: Note) {
  return /^(?:\uFEFF)?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(note.content)?.[0].length ?? 0;
}

function bodyChunk(note: Note, from: number, to: number, index: number): Chunk | undefined {
  const raw = note.content.slice(from, to);
  const text = raw.trim();
  if (!text || /^!\[[^\]\n]*\]\([^\n]*\)$/.test(text)) return;
  const start = from + raw.length - raw.trimStart().length;
  return { id: note.id + "#" + start, noteId: note.id, text, index, start, end: start + text.length, revision: note.revision };
}

// MinerU emits captions and tables as separate Markdown paragraphs. A search
// for "Table 4" can rank only the caption, which contains none of the cells.
function includeAdjacentTable(note: Note, hit: Chunk, start: number): Chunk {
  if (!/^(?:#{1,6}\s+)?(?:\*\*)?(?:表格?|table)\s*\d+/i.test(hit.text)) return hit;
  const before = note.content.slice(Math.max(start, hit.start - 1600), hit.start).trimEnd();
  const after = note.content.slice(hit.end, hit.end + 1600).trimStart();
  const boundary = /\r?\n[ \t]*\r?\n/;
  const prev = before.split(boundary).at(-1) ?? "";
  const next = after.split(boundary, 1)[0];
  const isTable = (block: string) => /^\|.+\|[ \t]*\r?\n\|(?:[ \t]*:?-+:?[ \t]*\|){2,}[ \t]*\r?\n\|/.test(block)
    && !/\bdata:[^\s)>]{128,}/.test(block);
  if (isTable(prev)) {
    const from = note.content.lastIndexOf(prev, hit.start - 1);
    if (from >= start) return bodyChunk(note, from, hit.end, hit.index) ?? hit;
  }
  if (isTable(next)) {
    const to = note.content.indexOf(next, hit.end) + next.length;
    return bodyChunk(note, hit.start, to, hit.index) ?? hit;
  }
  return hit;
}

// A user selecting a document is already specifying a source, even when the
// question has no words in common with its text. Keep local search hit-only.
export async function retrieveModelChunks(
  question: string, notes: Note[], history: readonly ChatMessage[], signal: AbortSignal,
): Promise<Chunk[]> {
  signal.throwIfAborted();
  const limit = 6;
  const starts = new Map(notes.map(note => [note.id, bodyStart(note)]));
  const fits = notes.length <= limit && notes.reduce((sum, note) =>
    sum + note.content.length - starts.get(note.id)! + note.title.length + 24, 0) <= MAX_CONTEXT_CHARS;
  if (fits && !notes.some(note => /\bdata:[^\s)>]{128,}/.test(note.content))) {
    return notes.flatMap((note, i) => bodyChunk(note, starts.get(note.id)!, note.content.length, i) ?? []);
  }

  const hits = await retrieveConversationChunks(question, notes, history, signal);
  signal.throwIfAborted();
  const byId = new Map(notes.map(note => [note.id, note]));
  const expanded = hits.flatMap(hit => {
    const note = byId.get(hit.noteId);
    if (!note) return [];
    const start = starts.get(note.id)!;
    const body = bodyChunk(note, Math.max(hit.start, start), hit.end, hit.index);
    return body ? [includeAdjacentTable(note, body, start)] : [];
  });
  const matched = expanded.filter((hit, i) => !expanded.some((other, j) =>
    hit.noteId === other.noteId && other.start <= hit.start && other.end >= hit.end &&
    (other.text.length > hit.text.length || j < i)));
  const chosen = new Map<string, Chunk>();
  for (const hit of matched) if (!chosen.has(hit.noteId)) chosen.set(hit.noteId, hit);
  const fallback: Chunk[][] = [];
  for (const note of notes) {
    if (chosen.size + fallback.length >= limit) break;
    if (chosen.has(note.id)) continue;
    const parts: Chunk[] = [];
    for (const p of chunkDocument(note)) {
      const part = bodyChunk(note, Math.max(p.start, starts.get(note.id)!), p.end, parts.length);
      if (part) parts.push(part);
      if (parts.length === limit) break;
    }
    if (parts.length) fallback.push(parts);
  }
  // Give each selected note a place before adding more hits from the same one.
  const result = [...chosen.values(), ...fallback.map(parts => parts[0])];
  for (const hit of matched) if (chosen.get(hit.noteId) !== hit) result.push(hit);
  for (let i = 1; i < limit && result.length < limit; i++) {
    for (const parts of fallback) if (parts[i]) result.push(parts[i]);
  }
  return result.slice(0, limit).map((chunk, index) => ({ ...chunk, index }));
}

function noteVectors(passages: readonly Passage[]): Float32Array[] {
  if (semanticIndex.snapshot().phase === "unavailable") return [];
  const vectors: Float32Array[] = [];
  for (const passage of passages) {
    const vector = semanticIndex.vector(passage);
    if (vector) vectors.push(vector);
    if (vectors.length === 6) break;
  }
  return vectors;
}

export async function relatedNotes(note: Note, notes: Note[], limit: number): Promise<RelatedNote[]> {
  const words = (item: Note) => new Set(tokenize(`${item.title}\n${item.content.slice(0, 6000)}`));
  const terms = words(note);
  const passages = chunkDocument(note);
  semanticIndex.prioritize(passages.slice(0, 6));
  const reference = noteVectors(passages);
  return notes.filter((item) => item.id !== note.id && !item.archived).flatMap((item) => {
    const candidate = words(item);
    const common = [...candidate].filter((word) => terms.has(word));
    const tags = item.tags.filter((tag) => note.tags.includes(tag));
    const keyword = common.length / Math.max(1, terms.size + candidate.size - common.length);
    const vectors = reference.length ? noteVectors(chunkDocument(item)) : [];
    let similarity = 0;
    for (const a of reference) {
      for (const b of vectors) similarity = Math.max(similarity, cosine(a, b));
    }
    const semantic = similarity >= 0.60;
    if (common.length < 2 && !tags.length && !semantic) return [];
    const reason = [
      tags.length ? `共同标签 ${tags.map((tag) => `#${tag}`).join("、")}` : "",
      semantic ? "正文语义相近" : "",
      !tags.length && !semantic ? `共有词语 ${common.slice(0, 6).join("、")}` : "",
    ].filter(Boolean).join(" · ");
    return [{
      note: item,
      similarity: Math.min(1, (semantic ? 0.65 * similarity + 0.35 * keyword : keyword) + tags.length * 0.2),
      reason,
    }];
  }).sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}

// Restrict prior turns to the citations the user has allowed for this question.
export function conversationHistory(history: readonly ChatMessage[], notes: readonly Note[]): ChatMessage[] {
  const allowed = new Set(notes.map((note) => note.id));
  return history.slice(-10).flatMap((message, index, recent) => {
    const previous = recent[index - 1];
    if (message.role !== "assistant" || message.status !== "done" || previous?.role !== "user" ||
        !message.citations?.length || message.citations.some(({ noteId }) => !allowed.has(noteId))) return [];
    return [previous, message];
  });
}

const FOLLOW_UP = /^(?:那|那么|然后|所以|它|这(?:个|些|段|篇|项|一步)|上述|前面|进一步|再说|继续|接下来|具体|还有|其(?:中|他|次)|what about\b|how about\b|then\b|and\b)|(?:呢|刚才|上面|上一(?:条|个|步|段)|these\b|those\b|\bit\b)/i;

export async function retrieveConversationChunks(
  question: string,
  notes: Note[],
  history: readonly ChatMessage[],
  signal?: AbortSignal,
): Promise<Chunk[]> {
  const limit = 6;
  const { chunks: direct } = await retrieveChunks(question, notes, limit, signal);
  const previous = history.at(-1);
  if (!previous?.citations?.length || question.length > 160 || !FOLLOW_UP.test(question)) return direct;

  const recentQuestions = history.filter((message) => message.role === "user");
  const topic = recentQuestions.findLast((message) => !FOLLOW_UP.test(message.content)) ?? recentQuestions.at(-1);
  const last = recentQuestions.at(-1);
  const priorQuestions = topic === last ? [topic] : [topic, last];
  const query = [...priorQuestions.map((message) => message?.content.slice(0, 180)), question].filter(Boolean).join(" ");
  const { chunks: topical } = await retrieveChunks(query, notes, limit, signal);
  // Rebuild prior citations from today's text; history stores an excerpt, not a fresh source.
  const anchored = previous.citations.flatMap((citation) => {
    const note = notes.find(({ id }) => id === citation.noteId);
    const text = citation.chunkText;
    if (!note || !text) return [];
    const passage = chunkDocument(note).find((part) => part.text === text);
    if (!passage) return [];
    return [{
      id: `${note.id}#${passage.start}`, noteId: note.id, index: 0,
      text: passage.text, start: passage.start, end: passage.end, revision: note.revision,
    }];
  });
  const ordered = [...direct.slice(0, 2), ...topical.slice(0, 3), ...direct.slice(2), ...topical.slice(3), ...anchored];
  const chosen = new Map<string, Chunk>();
  const counts = new Map<string, number>();
  for (const chunk of ordered) {
    const count = counts.get(chunk.noteId) ?? 0;
    if (count >= 3 || chosen.has(chunk.id)) continue;
    chosen.set(chunk.id, chunk);
    counts.set(chunk.noteId, count + 1);
    if (chosen.size === limit) break;
  }
  return [...chosen.values()];
}
