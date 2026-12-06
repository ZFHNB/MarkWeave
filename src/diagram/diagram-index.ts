import { resolveNoteLinkTarget, type NoteLinkCandidate } from "../workspace/backlinks";

export type MermaidNodeLinks = Record<string, string>;

export interface DiagramBoundNode {
  nodeId: string;
  label: string;
  linkTarget: string;
}

export interface DriftItem {
  nodeId: string;
  label: string;
  linkTarget: string;
  status: "ok" | "missing-note" | "missing-heading";
  resolvedNoteTitle?: string;
}

const LINKS_ANNOTATION_G = /%%\s*\{markweave_links:\s*\{.*?\}\s*\}\s*%%\n?/g;
const LINKS_ANNOTATION_SINGLE = /%%\s*\{markweave_links:\s*(\{.*?\})\s*\}\s*%%/;
const LEADING_META_COMMENTS = /^(?:%%\s*\{(?:typemark|markweave)_positions:.*?\}\s*%%\n?|%%\{init:\s*\{.*?\}\s*\}\s*%%\n?)*/s;

/** 解析 Mermaid 代码块注释里的节点-笔记锚点映射 `%% {markweave_links: {...}} %%` */
export function parseMermaidNodeLinks(code: string): MermaidNodeLinks {
  const m = LINKS_ANNOTATION_SINGLE.exec(code);
  if (!m) return {};
  try {
    const parsed = JSON.parse(m[1]) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const result: MermaidNodeLinks = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string" && v.trim()) {
        result[k] = v.trim();
      }
    }
    return result;
  } catch {
    return {};
  }
}

/** 剥离 Mermaid 中的 `%% {markweave_links: ...} %%` 专有注释，保留其余语法 */
export function stripMermaidNodeLinks(code: string): string {
  return code.replace(LINKS_ANNOTATION_G, "");
}

/** 写入或更新 Mermaid 节点锚点映射注释；映射为空时移除注释 */
export function writeMermaidNodeLinks(code: string, links: MermaidNodeLinks): string {
  const cleanLinks: MermaidNodeLinks = {};
  for (const [k, v] of Object.entries(links)) {
    if (k.trim() && typeof v === "string" && v.trim()) {
      cleanLinks[k.trim()] = v.trim();
    }
  }

  const stripped = stripMermaidNodeLinks(code).replace(/^\n+/, "");
  if (Object.keys(cleanLinks).length === 0) {
    return stripped;
  }

  const commentLine = `%% {markweave_links: ${JSON.stringify(cleanLinks)}} %%\n`;
  const leadingMatch = LEADING_META_COMMENTS.exec(stripped);
  const insertAt = leadingMatch ? leadingMatch[0].length : 0;
  return `${stripped.slice(0, insertAt)}${commentLine}${stripped.slice(insertAt)}`;
}

/** 从 Markdown 正文提取所有标题文本（跳过代码块） */
export function extractMarkdownHeadings(markdown: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const headings: string[] = [];
  let inFence = false;
  let fenceChar = "";

  for (const raw of lines) {
    const line = raw.trim();
    const fenceMatch = /^(```|~~~)/.exec(line);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1];
      } else if (line.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (inFence) continue;
    const m = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (m && m[1].trim()) {
      headings.push(m[1].trim());
    }
  }
  return headings;
}

/** 检查架构图绑定节点的笔记与章节锚点是否发生改名、删除或漂移 */
export function detectDiagramDrift(
  entries: readonly DiagramBoundNode[],
  sourceDocPath: string | null,
  candidates: readonly NoteLinkCandidate[]
): DriftItem[] {
  return entries.map((entry) => {
    const [rawTarget, rawHeading] = entry.linkTarget.split("#");
    let heading = "";
    if (rawHeading) {
      try {
        heading = decodeURIComponent(rawHeading).trim();
      } catch {
        heading = rawHeading.trim();
      }
    }

    const note = resolveNoteLinkTarget(rawTarget || entry.linkTarget, sourceDocPath, candidates);
    if (!note) {
      return {
        nodeId: entry.nodeId,
        label: entry.label,
        linkTarget: entry.linkTarget,
        status: "missing-note",
      };
    }

    if (heading) {
      const targetHeading = heading.toLowerCase();
      const headings = extractMarkdownHeadings(note.content);
      const found = headings.some((h) => h.trim().toLowerCase() === targetHeading);
      if (!found) {
        return {
          nodeId: entry.nodeId,
          label: entry.label,
          linkTarget: entry.linkTarget,
          status: "missing-heading",
          resolvedNoteTitle: note.title,
        };
      }
    }

    return {
      nodeId: entry.nodeId,
      label: entry.label,
      linkTarget: entry.linkTarget,
      status: "ok",
      resolvedNoteTitle: note.title,
    };
  });
}
