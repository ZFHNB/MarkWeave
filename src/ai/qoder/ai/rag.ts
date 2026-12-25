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
    const header = `[片段 ${usedChunks.length + 1}] 笔记《${note.title.slice(0, 180) || "未命名笔记"}》${
      chunk.sourcePage ? `（第 ${chunk.sourcePage} 页）` : ""
    }\n`;
    const remaining = MAX_CONTEXT_CHARS - context.length - header.length - 2;
    if (remaining <= 0) break;
    const clipped = chunk.text.length > remaining;
    if (clipped && remaining < 120) break;
    const body = clipped ? chunk.text.slice(0, remaining - 1).replace(/[\uD800-\uDBFF]$/, "") : chunk.text;
    context += header + body + (clipped ? "…" : "") + "\n\n";
    usedChunks.push(clipped ? { ...chunk, text: body, end: chunk.start + body.length } : chunk);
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
      content: `用户问题\n${question}\n\n【引用资料开始】\n${context.trim()}\n【引用资料结束】`,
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

const SUMMARY_INTENT_RE =
  /总结|概括|摘要|要点|核心|主要|结构|亮点|梳理|提炼|讲了什么|大纲|概览|\bsummar(?:y|ize|ise)\b|\boverview\b|\btakeaways?\b/i;

export function isSummaryIntent(question: string): boolean {
  return SUMMARY_INTENT_RE.test(question.trim());
}

/**
 * 本地模式下针对「总结/概览」或关键词未命中场景的智能本地回复：
 * 自动桥接本地抽取式摘要并附带可点击定位的原文引用。
 */
export function buildLocalFallbackAnswer(
  question: string,
  scoped: readonly Note[],
  matchedChunks: readonly Chunk[],
): { content: string; citations: Citation[] } | null {
  const nonEmpty = scoped.filter((note) => note.content.trim().length > 0);
  if (nonEmpty.length === 0) return null;

  if (isSummaryIntent(question)) {
    const picked = nonEmpty.slice(0, 3);
    const citations: Citation[] = [];
    const sections = picked.map((note, idx) => {
      const summary = extractiveSummary(note, picked.length === 1 ? "long" : "medium");
      const rawSnippet = truncate(stripMarkdown(note.content).replace(/\s+/g, " ").trim(), 220);
      const citeIndex = idx + 1;
      citations.push({
        index: citeIndex,
        chunkId: `${note.id}#0`,
        noteId: note.id,
        noteTitle: note.title || "未命名笔记",
        text: rawSnippet || note.title || "笔记正文",
        chunkText: note.content.slice(0, 600),
        start: 0,
        end: Math.min(note.content.length, 600),
      });
      return `**《${note.title || "未命名笔记"}》** [${citeIndex}]\n\n${summary}`;
    });
    return { content: sections.join("\n\n"), citations };
  }

  if (matchedChunks.length > 0) return null;

  // 关键词完全未命中时，不冷漠报错，而是提取引用笔记的标题骨架与首段作为本地辅助线索
  const citations: Citation[] = [];
  const items = nonEmpty.slice(0, 3).map((note, idx) => {
    const headings = headingsOf(note.content).slice(0, 4);
    const firstSentence = sentencesOf(note.content)[0] || truncate(stripMarkdown(note.content), 120);
    const citeIndex = idx + 1;
    citations.push({
      index: citeIndex,
      chunkId: `${note.id}#0`,
      noteId: note.id,
      noteTitle: note.title || "未命名笔记",
      text: truncate(stripMarkdown(note.content).replace(/\s+/g, " ").trim(), 200),
      chunkText: note.content.slice(0, 400),
      start: 0,
      end: Math.min(note.content.length, 400),
    });
    const outline = headings.length > 0 ? ` · 章节：${headings.join(" / ")}` : "";
    return `- **《${note.title || "未命名笔记"}》** [${citeIndex}]：${firstSentence}${outline}`;
  });
  return {
    content: `本地模式下未匹配到完全一致的关键词，以下为当前引用笔记的结构与开篇摘要供参考：\n\n${items.join("\n")}`,
    citations,
  };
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
