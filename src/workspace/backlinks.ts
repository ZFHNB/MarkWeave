/**
 * 笔记间显式链接：`[[双向链接]]` 与内部 Markdown 相对链接的解析、定位与反向引用计算。
 * 纯逻辑模块，不依赖 DOM，便于单测。
 */

export interface NoteLinkCandidate {
  id: string;
  title: string;
  path: string | null;
  relativePath: string;
  content: string;
}

export interface ExplicitNoteLink {
  target: string;
  alias?: string;
  heading?: string;
  kind: "wikilink" | "mdlink";
  snippet: string;
}

export interface BacklinkEntry {
  sourceId: string;
  sourceTitle: string;
  sourcePath: string | null;
  snippet: string;
}

const norm = (p: string) => p.replace(/\\/g, "/");

function stripFences(markdown: string): string {
  // 用等长空白替换围栏代码块，保持后续摘要偏移合理
  return markdown.replace(/(^|\n)(```|~~~)[^\n]*\n[\s\S]*?(\n\2[^\n]*|$)/g, (m) => m.replace(/[^\n]/g, " "));
}

function cleanSnippet(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_m, t, a) => a || t)
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(^|\s)#{1,6}\s+/g, "$1")
    .replace(/(\*\*|__|~~|==)(.*?)\1/g, "$2")
    .replace(/[*_`>]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function contextAround(source: string, index: number, length: number): string {
  const start = Math.max(0, index - 40);
  const end = Math.min(source.length, index + length + 60);
  const slice = source.slice(start, end);
  const clean = cleanSnippet(slice);
  return `${start > 0 ? "…" : ""}${clean}${end < source.length ? "…" : ""}`;
}

const isInternalMdTarget = (href: string): boolean => {
  const h = href.trim();
  if (!h) return false;
  if (/^(?:[a-z][a-z0-9+.-]*:)/i.test(h) && !/^wikilink:/i.test(h)) return false;
  if (/\.uml\.json(?:#.*)?$/i.test(h)) return false;
  return /^wikilink:/i.test(h) || /\.(?:md|markdown)(?:#.*)?$/i.test(h);
};

export function extractExplicitNoteLinks(markdown: string): ExplicitNoteLink[] {
  const text = stripFences(markdown);
  const out: ExplicitNoteLink[] = [];

  const wiki = /\[\[([^\[\]|#\n]+)(?:#([^\[\]|\n]+))?(?:\|([^\[\]\n]+))?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = wiki.exec(text))) {
    out.push({
      target: m[1].trim(),
      heading: m[2]?.trim(),
      alias: m[3]?.trim(),
      kind: "wikilink",
      snippet: contextAround(text, m.index, m[0].length),
    });
  }

  const md = /(!?)\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  while ((m = md.exec(text))) {
    if (m[1] === "!") continue;
    const href = m[3].replace(/^<|>$/g, "");
    if (!isInternalMdTarget(href)) continue;
    const [pathPart, headingPart] = href.split("#");
    let target = pathPart;
    if (/^wikilink:\/\//i.test(pathPart)) {
      try {
        target = decodeURIComponent(pathPart.replace(/^wikilink:\/\//i, ""));
      } catch {
        target = pathPart.replace(/^wikilink:\/\//i, "");
      }
    }
    let heading: string | undefined;
    if (headingPart) {
      try {
        heading = decodeURIComponent(headingPart);
      } catch {
        heading = headingPart;
      }
    }
    out.push({
      target,
      heading,
      alias: m[2] || undefined,
      kind: "mdlink",
      snippet: contextAround(text, m.index, m[0].length),
    });
  }
  return out;
}

function dirOf(p: string): string {
  const n = norm(p);
  const i = n.lastIndexOf("/");
  return i >= 0 ? n.slice(0, i) : "";
}

function resolvePath(base: string, rel: string): string {
  const parts = (base ? base.split("/") : []).concat(rel.split("/"));
  const out: string[] = [];
  for (const part of parts) {
    if (part === "." || part === "") {
      if (out.length === 0 && part === "") out.push("");
      continue;
    }
    if (part === "..") {
      if (out.length > 1 || (out.length === 1 && out[0] !== "")) out.pop();
      continue;
    }
    out.push(part);
  }
  return out.join("/");
}

const stem = (name: string) => name.replace(/\.(?:md|markdown)$/i, "").toLowerCase();
const baseName = (p: string) => norm(p).split("/").pop() ?? p;

export function resolveNoteLinkTarget(
  rawTarget: string,
  sourcePath: string | null,
  candidates: readonly NoteLinkCandidate[]
): NoteLinkCandidate | null {
  let target = rawTarget.trim();
  if (!target) return null;
  if (/^wikilink:\/\//i.test(target)) {
    target = target.replace(/^wikilink:\/\//i, "");
    try {
      target = decodeURIComponent(target);
    } catch {
      /* keep raw */
    }
  }
  target = target.split("#")[0];
  try {
    target = decodeURIComponent(target);
  } catch {
    /* keep raw */
  }
  if (!target) return null;

  // 1. 相对/绝对路径
  if (/\.(?:md|markdown)$/i.test(target)) {
    if (sourcePath) {
      const absolute = resolvePath(dirOf(sourcePath), norm(target)).toLowerCase();
      const hit = candidates.find((c) => c.path && norm(c.path).toLowerCase() === absolute);
      if (hit) return hit;
    }
    const lower = norm(target).replace(/^\.\//, "").toLowerCase();
    const byRel = candidates.find((c) => norm(c.relativePath).toLowerCase() === lower);
    if (byRel) return byRel;
    const byName = candidates.find((c) => c.path && baseName(c.path).toLowerCase() === baseName(lower));
    if (byName) return byName;
  }

  // 2. 文件名主干 / 标题
  const key = stem(baseName(target));
  const byStem = candidates.find((c) => (c.path ? stem(baseName(c.path)) === key : false) || stem(c.title) === key);
  if (byStem) return byStem;
  const lowerTitle = target.toLowerCase();
  return candidates.find((c) => c.title.trim().toLowerCase() === lowerTitle) ?? null;
}

export function buildRelativeMarkdownHref(
  fromDocPath: string | null,
  target: NoteLinkCandidate,
  heading?: string
): string {
  const anchor = heading ? `#${encodeURIComponent(heading)}` : "";
  const isDisk = (p: string | null): p is string => Boolean(p && /^(?:[a-zA-Z]:[\\/]|\/)/.test(p));
  if (isDisk(fromDocPath) && isDisk(target.path)) {
    const from = norm(fromDocPath).split("/").slice(0, -1);
    const to = norm(target.path).split("/");
    let i = 0;
    while (i < from.length && i < to.length - 1 && from[i].toLowerCase() === to[i].toLowerCase()) i++;
    const ups = from.length - i;
    const rest = to.slice(i).join("/");
    const rel = ups === 0 ? `./${rest}` : `${"../".repeat(ups)}${rest}`;
    // 保留中文等 UTF-8 字符，仅转义空格
    return `${rel.replace(/ /g, "%20")}${anchor}`;
  }
  return `wikilink://${encodeURIComponent(target.title)}${anchor}`;
}

export function computeBacklinks(
  currentNote: { id: string; title: string; path: string | null },
  allNotes: readonly NoteLinkCandidate[]
): BacklinkEntry[] {
  const self = allNotes.find((n) => n.id === currentNote.id);
  const candidates: NoteLinkCandidate[] = self
    ? [...allNotes]
    : [
        ...allNotes,
        {
          id: currentNote.id,
          title: currentNote.title,
          path: currentNote.path,
          relativePath: currentNote.path ? baseName(currentNote.path) : currentNote.title,
          content: "",
        },
      ];
  const result: BacklinkEntry[] = [];
  for (const note of allNotes) {
    if (note.id === currentNote.id) continue;
    const links = extractExplicitNoteLinks(note.content);
    for (const link of links) {
      const resolved = resolveNoteLinkTarget(link.target, note.path, candidates);
      if (resolved?.id === currentNote.id) {
        result.push({
          sourceId: note.id,
          sourceTitle: note.title,
          sourcePath: note.path,
          snippet: link.snippet,
        });
        break;
      }
    }
  }
  return result;
}
