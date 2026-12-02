import type { ChatMessage, Chunk, Citation, Note } from "../types";
import { stripMarkdown, truncate } from "../lib/utils";
import type { ChatTurn } from "./providers/types";
import { SYSTEM_PROMPT, SUMMARY_SYSTEM_PROMPT, summaryInstruction } from "./prompts";

export const MAX_CONTEXT_CHARS = 4000;

export function buildCitations(chunks: Chunk[], noteMap: Map<string, Note>): Citation[] {
  return chunks.map((chunk, index) => {
    const note = noteMap.get(chunk.noteId);
    return {
      index: index + 1,
      chunkId: chunk.id,
      noteId: chunk.noteId,
      noteTitle: note?.title || "未命名笔记",
      text: truncate(stripMarkdown(chunk.text), 240),
      chunkText: chunk.text,
      start: chunk.start,
      end: chunk.end,
      sourcePage: chunk.sourcePage,
    } satisfies Citation;
  });
}

export interface RagPreparation {
  messages: ChatTurn[];
  citations: Citation[];
  usedChunks: Chunk[];
}

export function prepareRagMessages(
  question: string,
  chunks: Chunk[],
  noteMap: Map<string, Note>,
  history: ChatMessage[],
): RagPreparation {
  const usedChunks: Chunk[] = [];
  let context = "";
  for (const chunk of chunks) {
    const note = noteMap.get(chunk.noteId);
    if (!note) continue;
    const header = `[片段 ${usedChunks.length + 1}] 笔记《${note.title}》${
      chunk.sourcePage ? `（第 ${chunk.sourcePage} 页）` : ""
    }\n`;
    const remaining = MAX_CONTEXT_CHARS - context.length - header.length;
    if (remaining < 120) break;
    let body = chunk.text.trim();
    if (body.length > remaining) body = `${body.slice(0, remaining)}…`;
    context += `${header}${body}\n\n`;
    usedChunks.push(chunk);
  }

  const recent = history
    .filter((message) => message.status === "done" && !message.demo && message.content.trim())
    .slice(-4)
    .map((message) => ({
      role: message.role,
      content: message.content.slice(0, 2_000),
    })) as ChatTurn[];

  const messages: ChatTurn[] = [
    { role: "system", content: SYSTEM_PROMPT },
    ...recent,
    {
      role: "user",
      content: `以下是可用的笔记片段：\n\n${context.trim()}\n\n---\n问题：${question}`,
    },
  ];

  return {
    messages,
    citations: buildCitations(usedChunks, noteMap),
    usedChunks,
  };
}

function sentencesOf(text: string): string[] {
  const plain = stripMarkdown(text).replace(/\s+/g, " ").trim();
  if (!plain) return [];
  return plain
    .split(/(?<=[。！？!?])\s*|(?<=\.)\s+/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length >= 6);
}

function headingsOf(content: string): string[] {
  return content
    .split(/\r?\n/)
    .map((line) => /^#{2,4}\s+(.+)$/.exec(line.trim())?.[1]?.trim())
    .filter((heading): heading is string => Boolean(heading));
}

export function extractiveSummary(
  note: Note,
  length: "short" | "medium" | "long",
): string {
  const sentences = sentencesOf(note.content);
  if (sentences.length === 0) return "这篇笔记还没有可摘要的内容。";
  if (length === "short") {
    return truncate(sentences.slice(0, 2).join(""), 90);
  }
  if (length === "medium") {
    return sentences.slice(0, 6).join("").slice(0, 260);
  }
  const headings = headingsOf(note.content).slice(0, 6);
  const bullets = sentences.slice(0, 6).map((sentence) => `- ${sentence}`);
  const outline = headings.length > 0 ? `\n\n**结构**：${headings.join(" · ")}` : "";
  return `**主题**：${truncate(sentences[0] ?? note.title, 80)}\n\n${bullets.join("\n")}${outline}`;
}

export function prepareSummaryMessages(
  note: Note,
  length: "short" | "medium" | "long",
): ChatTurn[] {
  const content = note.content.slice(0, 6000);
  return [
    { role: "system", content: SUMMARY_SYSTEM_PROMPT },
    {
      role: "user",
      content: `${summaryInstruction(length)}\n\n笔记标题：${note.title}\n\n笔记内容：\n${content}`,
    },
  ];
}
