import { resolveProvider } from "./qoder/ai/providers";
import { useSettingsStore } from "./qoder/store/settingsStore";

export interface SynthesisSourceNote {
  id: string;
  title: string;
  path: string | null;
  content: string;
}

export interface SynthesisCitation {
  noteId: string;
  noteTitle: string;
  startLine: number;
  endLine: number;
  heading?: string;
  snippet: string;
}

export interface SynthesisOptions {
  topic: string;
  notes: SynthesisSourceNote[];
  useLlm?: (prompt: string) => Promise<string | null>;
}

export interface SynthesisResult {
  title: string;
  markdown: string;
  sourceCount: number;
  citations: SynthesisCitation[];
  usedLlm: boolean;
}

function tokenizeTopic(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens = new Set<string>();
  for (const w of lower.match(/[a-z0-9_-]{2,}/g) ?? []) {
    tokens.add(w);
  }
  const cjkRuns = lower.match(/[\u4e00-\u9fff]{2,}/g) ?? [];
  for (const run of cjkRuns) {
    tokens.add(run);
    for (let i = 0; i < run.length - 1; i += 1) {
      tokens.add(run.slice(i, i + 2));
    }
  }
  return Array.from(tokens);
}

function cleanExcerptText(raw: string): string {
  return raw
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_m, t, a) => a || t)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function sanitizeMermaidLabel(text: string, maxLen = 22): string {
  const clean = text.replace(/["[\](){}<>#]/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return "笔记";
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

/** 从单篇笔记按段落切分并提取与研究主题最相关的行级定位片段 */
export function extractTopicPassages(
  note: SynthesisSourceNote,
  topic: string,
  maxPerNote = 2
): SynthesisCitation[] {
  const lines = note.content.split(/\r?\n/);
  let i = 0;
  // 跳过 YAML Front Matter，同时保持原始 1-based 行号不变
  if (lines[0]?.trim() === "---") {
    for (let j = 1; j < lines.length; j += 1) {
      if (lines[j].trim() === "---") {
        i = j + 1;
        break;
      }
    }
  }

  let currentHeading = "";
  let inFence = false;
  let fenceChar = "";

  interface RawBlock {
    startLine: number;
    endLine: number;
    heading?: string;
    rawText: string;
  }

  const blocks: RawBlock[] = [];
  let buf: string[] = [];
  let blockStart = -1;

  const flush = (endIdx: number) => {
    if (buf.length === 0 || blockStart < 0) return;
    const joined = buf.join("\n").trim();
    if (joined) {
      blocks.push({
        startLine: blockStart + 1,
        endLine: endIdx + 1,
        heading: currentHeading || undefined,
        rawText: joined,
      });
    }
    buf = [];
    blockStart = -1;
  };

  for (; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    const fence = /^(```|~~~)/.exec(trimmed);
    if (fence) {
      if (!inFence) {
        flush(i - 1);
        inFence = true;
        fenceChar = fence[1];
      } else if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;

    const h = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed);
    if (h) {
      flush(i - 1);
      currentHeading = h[2].trim();
      continue;
    }

    if (!trimmed) {
      flush(i - 1);
      continue;
    }

    if (blockStart < 0) blockStart = i;
    buf.push(trimmed);
  }
  flush(lines.length - 1);

  if (blocks.length === 0) return [];

  const topicTokens = tokenizeTopic(topic);
  const scored = blocks.map((b, idx) => {
    const hay = `${b.heading ?? ""} ${b.rawText}`.toLowerCase();
    let score = idx === 0 ? 0.5 : 0;
    for (const tok of topicTokens) {
      if (hay.includes(tok)) {
        score += tok.length >= 3 ? 3 : 1.5;
      }
    }
    return { block: b, score, idx };
  });

  scored.sort((a, b) => b.score - a.score || a.idx - b.idx);
  return scored.slice(0, maxPerNote).map(({ block }) => ({
    noteId: note.id,
    noteTitle: note.title.replace(/\.(?:md|markdown)$/i, ""),
    startLine: block.startLine,
    endLine: block.endLine,
    heading: block.heading,
    snippet: cleanExcerptText(block.rawText).slice(0, 180),
  }));
}

async function defaultLlmSynthesize(prompt: string): Promise<string | null> {
  if (useSettingsStore.getState().providerMode !== "custom") return null;
  try {
    const resolution = await resolveProvider("custom");
    if (!resolution.provider) return null;
    const controller = new AbortController();
    let output = "";
    for await (const chunk of resolution.provider.stream(
      [
        {
          role: "system",
          content:
            "你是严谨的知识库研究分析师。请基于提供的多篇笔记摘录，撰写客观、结构化且标注了出处笔记名称的中文综合结论（约 200-400 字）。",
        },
        { role: "user", content: prompt },
      ],
      { signal: controller.signal }
    )) {
      output += chunk;
    }
    const clean = output.trim();
    return clean || null;
  } catch {
    return null;
  }
}

function buildOfflineExecutiveSummary(topic: string, citations: SynthesisCitation[]): string {
  const uniqueNotes = Array.from(new Set(citations.map((c) => c.noteTitle)));
  const bullets = uniqueNotes.map((title) => {
    const noteCits = citations.filter((c) => c.noteTitle === title);
    const first = noteCits[0];
    const loc = first.heading ? `「${first.heading}」（第 ${first.startLine}–${first.endLine} 行）` : `第 ${first.startLine}–${first.endLine} 行`;
    return `- **《${title}》**（${loc}）：${first.snippet}`;
  });
  return [
    `围绕主题「**${topic}**」，本次共综合分析 **${uniqueNotes.length}** 篇笔记的 **${citations.length}** 处高相关原文片段。各来源核心论述如下：`,
    "",
    ...bullets,
  ].join("\n");
}

/** 生成跨笔记综合研报 Markdown（支持已配置大模型，离线/本地模式自动降级为可溯源对比合成引擎） */
export async function buildMultiNoteSynthesisReport(
  options: SynthesisOptions
): Promise<SynthesisResult> {
  const topic = options.topic.trim() || "多文档知识综合梳理";
  const nonEmptyNotes = options.notes.filter((n) => n.content.trim().length > 0);
  const allCitations: SynthesisCitation[] = [];

  for (const note of nonEmptyNotes) {
    allCitations.push(...extractTopicPassages(note, topic, 2));
  }

  const prompt = [
    `研究主题：${topic}`,
    "",
    "已检索到的各笔记原文摘录：",
    ...allCitations.map(
      (c, idx) =>
        `${idx + 1}. 《${c.noteTitle}》(${c.heading ? `${c.heading}, ` : ""}第 ${c.startLine}-${c.endLine} 行)：${c.snippet}`
    ),
  ].join("\n");

  let llmSummary: string | null = null;
  let usedLlm = false;
  try {
    const synthesizer = options.useLlm ?? defaultLlmSynthesize;
    const raw = await synthesizer(prompt);
    if (raw && raw.trim()) {
      llmSummary = raw.trim();
      usedLlm = true;
    }
  } catch {
    llmSummary = null;
    usedLlm = false;
  }

  const reportTitle = `跨笔记综合研报：${topic}`;
  const today = new Date().toISOString().slice(0, 10);
  const noteTitles = Array.from(
    new Set(nonEmptyNotes.map((n) => n.title.replace(/\.(?:md|markdown)$/i, "")))
  );

  // 1. YAML Front Matter
  const frontMatter = [
    "---",
    `title: "${reportTitle.replace(/"/g, '\\"')}"`,
    `topic: "${topic.replace(/"/g, '\\"')}"`,
    `generated_at: "${today}"`,
    `sources: [${noteTitles.map((t) => `"${t.replace(/"/g, '\\"')}"`).join(", ")}]`,
    "---",
  ].join("\n");

  // 2. Executive Summary
  const summaryBody =
    llmSummary ??
    (allCitations.length > 0
      ? buildOfflineExecutiveSummary(topic, allCitations)
      : "当前选中的笔记暂未包含足够正文内容，请补充内容后重新生成。");

  // 3. GFM Multi-Note Comparison Table
  const tableRows = noteTitles.map((title) => {
    const cit = allCitations.find((c) => c.noteTitle === title);
    if (!cit) {
      return `| [[${escapeCell(title)}]] | — | （暂无匹配摘录） |`;
    }
    const loc = `${cit.heading ? `${escapeCell(cit.heading)} · ` : ""}第 ${cit.startLine}–${cit.endLine} 行`;
    return `| [[${escapeCell(title)}]] | ${loc} | ${escapeCell(cit.snippet)} |`;
  });

  // 4. Mermaid flowchart LR overview
  const mermaidEdges =
    noteTitles.length > 0
      ? noteTitles.map(
          (title, idx) =>
            `  T["${sanitizeMermaidLabel(topic, 18)}"] --> N${idx}["${sanitizeMermaidLabel(title, 20)}"]`
        )
      : [`  T["${sanitizeMermaidLabel(topic, 18)}"] --> Empty["暂无来源笔记"]`];
  const mermaidBlock = ["```mermaid", "flowchart LR", ...mermaidEdges, "```"].join("\n");

  // 5. Detailed line-level citations
  const citationBlocks =
    allCitations.length > 0
      ? allCitations.map(
          (c, i) =>
            `### ${i + 1}. [[${c.noteTitle}${c.heading ? `#${c.heading}` : ""}]] · 第 ${c.startLine}–${c.endLine} 行\n\n> ${c.snippet}\n`
        )
      : ["暂无可溯源片段。"];

  const markdown = [
    frontMatter,
    "",
    `# ${reportTitle}`,
    "",
    "## 一、综合结论与核心综述",
    "",
    summaryBody,
    "",
    "## 二、多文档要点对比表",
    "",
    "| 来源笔记 | 章节与行号定位 | 核心要点摘要 |",
    "| --- | --- | --- |",
    ...(tableRows.length > 0 ? tableRows : ["| — | — | 无可用来源 |"]),
    "",
    "## 三、知识关联概览图",
    "",
    mermaidBlock,
    "",
    "## 四、可溯源原文摘录（行级定位）",
    "",
    ...citationBlocks,
  ].join("\n");

  return {
    title: reportTitle,
    markdown,
    sourceCount: nonEmptyNotes.length,
    citations: allCitations,
    usedLlm,
  };
}
