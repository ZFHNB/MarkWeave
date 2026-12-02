import { chunkDocument, type Passage } from "../../../search/passages";
import { retrieveHybridPassages } from "../../../search/hybrid";
import { cosine, semanticIndex } from "../../../search/semantic-index";
import type { ChatMessage, Chunk, Note, RelatedNote } from "../types";
import { tokenize } from "./tokenize";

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
