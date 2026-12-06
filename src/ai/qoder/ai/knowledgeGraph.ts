import type { Note } from "../types";
import { stripMarkdown } from "../lib/utils";
import { tokenize } from "./tokenize";
import {
  extractExplicitNoteLinks,
  resolveNoteLinkTarget,
  type NoteLinkCandidate,
} from "../../../workspace/backlinks";

export type GraphEdgeKind = "tag" | "reference" | "similar";

export interface KnowledgeGraphNode {
  id: string;
  title: string;
  tags: string[];
  primaryTag: string;
  color: string;
  degree: number;
  radius: number;
  x: number;
  y: number;
}

export interface KnowledgeGraphEdge {
  id: string;
  source: string;
  target: string;
  weight: number;
  kind: GraphEdgeKind;
  kinds: GraphEdgeKind[];
  detail: string;
}

export interface KnowledgeGraph {
  nodes: KnowledgeGraphNode[];
  edges: KnowledgeGraphEdge[];
  totalNotes: number;
  truncated: boolean;
  counts: Record<GraphEdgeKind, number>;
}

const MAX_NOTES = 64;
const MAX_EDGES = 260;
const MAX_EDGES_PER_NODE = 4;
const MAX_SIMILAR_PER_NODE = 3;
const MAX_REFERENCES_PER_NOTE = 6;
const MAX_TAG_GROUP = 16;
const MIN_SIMILARITY = 0.09;
const MIN_NOTE_TOKENS = 6;
const MAX_TOKENS_PER_NOTE = 600;
const MAX_CONTENT_CHARS = 12000;

const TAG_COLORS = [
  "var(--accent)",
  "var(--success)",
  "var(--warning)",
  "var(--code-function)",
  "var(--danger)",
  "var(--code-number)",
];
const NEUTRAL_COLOR = "var(--text-muted)";
const UNTITLED = "未命名笔记";

const STOP_TOKENS = new Set([
  "的",
  "了",
  "是",
  "在",
  "和",
  "与",
  "及",
  "等",
  "我",
  "你",
  "他",
  "这",
  "那",
  "有",
  "对",
  "中",
  "上",
  "下",
  "也",
  "都",
  "就",
  "而",
  "或",
  "一个",
  "我们",
  "可以",
  "使用",
  "进行",
  "通过",
  "什么",
  "怎么",
  "如何",
  "哪些",
  "为什么",
  "the",
  "and",
  "for",
  "with",
  "of",
  "to",
  "in",
  "is",
  "are",
  "it",
  "this",
  "that",
  "on",
  "as",
  "by",
]);

const KIND_PRIORITY: Record<GraphEdgeKind, number> = {
  similar: 0,
  tag: 1,
  reference: 2,
};

function hashString(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function noteTitle(note: Note): string {
  return note.title.trim() || UNTITLED;
}

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, " ");
}

function noteTokens(note: Note): Set<string> {
  const text = `${noteTitle(note)}\n${stripMarkdown(note.content.slice(0, MAX_CONTENT_CHARS))}`;
  const tokens = new Set<string>();
  for (const token of tokenize(text)) {
    if (token.length < 2 || STOP_TOKENS.has(token)) continue;
    tokens.add(token);
    if (tokens.size >= MAX_TOKENS_PER_NOTE) break;
  }
  return tokens;
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const smaller = a.size <= b.size ? a : b;
  const larger = smaller === a ? b : a;
  let shared = 0;
  for (const token of smaller) {
    if (larger.has(token)) shared += 1;
  }
  return shared / (a.size + b.size - shared);
}

interface EdgeDraft {
  key: string;
  a: string;
  b: string;
  weight: number;
  kind: GraphEdgeKind;
  kinds: Set<GraphEdgeKind>;
  detail: string;
}

interface LayoutPoint {
  x: number;
  y: number;
}

function layoutNodes(
  nodes: KnowledgeGraphNode[],
  edges: KnowledgeGraphEdge[],
): void {
  const count = nodes.length;
  if (count === 0) return;
  if (count === 1) {
    nodes[0].x = 0.5;
    nodes[0].y = 0.5;
    return;
  }

  const points: LayoutPoint[] = nodes.map((node, index) => {
    const hash = hashString(node.id);
    const angle = index * 2.399963 + ((hash % 1000) / 1000) * 0.35;
    const radius = 0.26 + (((hash >>> 10) % 100) / 100) * 0.12;
    return {
      x: 0.5 + Math.cos(angle) * radius,
      y: 0.5 + Math.sin(angle) * radius,
    };
  });

  const indexById = new Map(nodes.map((node, index) => [node.id, index]));
  const springs = edges
    .map((edge) => {
      const i = indexById.get(edge.source);
      const j = indexById.get(edge.target);
      if (i === undefined || j === undefined) return null;
      return { i, j, weight: Math.min(2, Math.max(0.5, edge.weight)) };
    })
    .filter((spring): spring is { i: number; j: number; weight: number } => Boolean(spring));

  const ideal = Math.min(0.4, Math.max(0.16, 1.5 / Math.sqrt(count)));
  const iterations = count > 36 ? 120 : 160;

  for (let step = 0; step < iterations; step += 1) {
    const temperature = 0.035 * (1 - step / iterations) + 0.002;
    const displacement = points.map(() => ({ x: 0, y: 0 }));

    for (let i = 0; i < count; i += 1) {
      for (let j = i + 1; j < count; j += 1) {
        let dx = points[i].x - points[j].x;
        let dy = points[i].y - points[j].y;
        let distance = Math.hypot(dx, dy);
        if (distance < 0.0005) {
          dx = 0.001 + i * 0.0001;
          dy = 0.001 + j * 0.0001;
          distance = Math.hypot(dx, dy);
        }
        const force = 0.0018 / (distance * distance);
        const fx = (dx / distance) * force;
        const fy = (dy / distance) * force;
        displacement[i].x += fx;
        displacement[i].y += fy;
        displacement[j].x -= fx;
        displacement[j].y -= fy;
      }
    }

    for (const spring of springs) {
      const dx = points[spring.j].x - points[spring.i].x;
      const dy = points[spring.j].y - points[spring.i].y;
      const distance = Math.hypot(dx, dy) || 0.001;
      const force = (distance - ideal) * 0.12 * spring.weight;
      const fx = (dx / distance) * force;
      const fy = (dy / distance) * force;
      displacement[spring.i].x += fx;
      displacement[spring.i].y += fy;
      displacement[spring.j].x -= fx;
      displacement[spring.j].y -= fy;
    }

    for (let i = 0; i < count; i += 1) {
      displacement[i].x += (0.5 - points[i].x) * 0.025;
      displacement[i].y += (0.5 - points[i].y) * 0.025;
      const magnitude = Math.hypot(displacement[i].x, displacement[i].y);
      const scale = magnitude > 0 ? Math.min(temperature, magnitude) / magnitude : 0;
      points[i].x = Math.min(1.4, Math.max(-0.4, points[i].x + displacement[i].x * scale));
      points[i].y = Math.min(1.4, Math.max(-0.4, points[i].y + displacement[i].y * scale));
    }
  }

  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  // 留足上下左右边缘缓冲空间（15%），防止狭长侧栏中首尾节点与标题贴边被裁切
  const paddingX = 0.15;
  const paddingY = 0.14;

  nodes.forEach((node, index) => {
    node.x =
      spanX > 0.001
        ? paddingX + ((points[index].x - minX) / spanX) * (1 - paddingX * 2)
        : 0.5;
    node.y =
      spanY > 0.001
        ? paddingY + ((points[index].y - minY) / spanY) * (1 - paddingY * 2)
        : 0.5;
  });
}

export function buildKnowledgeGraph(notes: Note[]): KnowledgeGraph {
  const active = notes.filter((note) => !note.archived);
  const totalNotes = active.length;
  const visible = [...active]
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      return b.updatedAt - a.updatedAt;
    })
    .slice(0, MAX_NOTES);
  const truncated = totalNotes > visible.length;

  const tagCounts = new Map<string, number>();
  for (const note of visible) {
    for (const tag of note.tags) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }

  const nodes: KnowledgeGraphNode[] = visible.map((note) => {
    const tags = note.tags.slice(0, 8);
    const primaryTag =
      [...tags].sort(
        (a, b) => (tagCounts.get(b) ?? 0) - (tagCounts.get(a) ?? 0) || a.localeCompare(b),
      )[0] ?? "";
    return {
      id: note.id,
      title: noteTitle(note),
      tags,
      primaryTag,
      color: primaryTag
        ? TAG_COLORS[hashString(primaryTag) % TAG_COLORS.length]
        : NEUTRAL_COLOR,
      degree: 0,
      radius: 7,
      x: 0.5,
      y: 0.5,
    };
  });

  const edges = new Map<string, EdgeDraft>();

  const addEdge = (
    a: string,
    b: string,
    weight: number,
    kind: GraphEdgeKind,
    detail: string,
  ) => {
    if (a === b) return;
    const [left, right] = a < b ? [a, b] : [b, a];
    const key = `${left}::${right}`;
    const existing = edges.get(key);
    if (!existing) {
      edges.set(key, {
        key,
        a: left,
        b: right,
        weight,
        kind,
        kinds: new Set([kind]),
        detail,
      });
      return;
    }
    existing.weight += weight;
    existing.kinds.add(kind);
    if (KIND_PRIORITY[kind] > KIND_PRIORITY[existing.kind]) {
      existing.kind = kind;
      existing.detail = detail;
    }
  };

  const tagGroups = new Map<string, Note[]>();
  for (const note of visible) {
    for (const tag of note.tags) {
      const group = tagGroups.get(tag);
      if (group) {
        group.push(note);
      } else {
        tagGroups.set(tag, [note]);
      }
    }
  }
  for (const [tag, group] of tagGroups) {
    const limited = group.slice(0, MAX_TAG_GROUP);
    for (let i = 0; i < limited.length; i += 1) {
      for (let j = i + 1; j < limited.length; j += 1) {
        addEdge(limited[i].id, limited[j].id, 1.1, "tag", `标签「${tag}」`);
      }
    }
  }

  // 用户显式书写的 [[双链]] 与内部 .md 链接：权重高于标题提及，形成真实拓扑
  const linkCandidates: NoteLinkCandidate[] = visible.map((note) => {
    const path = note.path ?? null;
    return {
      id: note.id,
      title: noteTitle(note),
      path,
      relativePath: path ? (path.replace(/\\/g, "/").split("/").pop() ?? path) : noteTitle(note),
      content: note.content,
    };
  });
  for (const source of linkCandidates) {
    for (const link of extractExplicitNoteLinks(source.content.slice(0, MAX_CONTENT_CHARS * 2))) {
      const target = resolveNoteLinkTarget(link.target, source.path, linkCandidates);
      if (!target || target.id === source.id) continue;
      addEdge(source.id, target.id, 2.4, "reference", `双链引用《${target.title}》`);
    }
  }

  const titles = visible
    .map((note) => ({ note, title: normalizeTitle(note.title) }))
    .filter((entry) => entry.title.length >= 2 && entry.title !== UNTITLED.toLowerCase());
  for (const source of visible) {
    const content = normalizeTitle(stripMarkdown(source.content.slice(0, MAX_CONTENT_CHARS)));
    if (!content) continue;
    let hits = 0;
    for (const entry of titles) {
      if (entry.note.id === source.id) continue;
      if (!content.includes(entry.title)) continue;
      addEdge(source.id, entry.note.id, 1.6, "reference", `提到《${noteTitle(entry.note)}》`);
      hits += 1;
      if (hits >= MAX_REFERENCES_PER_NOTE) break;
    }
  }

  const tokenSets = new Map(visible.map((note) => [note.id, noteTokens(note)]));
  const similarCandidates: Array<{ a: string; b: string; similarity: number }> = [];
  for (let i = 0; i < visible.length; i += 1) {
    for (let j = i + 1; j < visible.length; j += 1) {
      const a = visible[i].id;
      const b = visible[j].id;
      const setA = tokenSets.get(a);
      const setB = tokenSets.get(b);
      if (!setA || !setB) continue;
      if (setA.size < MIN_NOTE_TOKENS || setB.size < MIN_NOTE_TOKENS) continue;
      const similarity = jaccard(setA, setB);
      if (similarity >= MIN_SIMILARITY) {
        similarCandidates.push({ a, b, similarity });
      }
    }
  }
  similarCandidates.sort((left, right) => right.similarity - left.similarity);
  const similarPerNote = new Map<string, number>();
  for (const candidate of similarCandidates) {
    const countA = similarPerNote.get(candidate.a) ?? 0;
    const countB = similarPerNote.get(candidate.b) ?? 0;
    if (countA >= MAX_SIMILAR_PER_NODE || countB >= MAX_SIMILAR_PER_NODE) continue;
    similarPerNote.set(candidate.a, countA + 1);
    similarPerNote.set(candidate.b, countB + 1);
    addEdge(
      candidate.a,
      candidate.b,
      Math.max(0.6, candidate.similarity * 2.4),
      "similar",
      `内容相近 ${Math.round(candidate.similarity * 100)}%`,
    );
  }

  const allDrafts = [...edges.values()];
  const draftsByNode = new Map<string, EdgeDraft[]>();
  for (const draft of allDrafts) {
    for (const id of [draft.a, draft.b]) {
      const list = draftsByNode.get(id);
      if (list) {
        list.push(draft);
      } else {
        draftsByNode.set(id, [draft]);
      }
    }
  }
  const keptKeys = new Set<string>();
  for (const list of draftsByNode.values()) {
    list
      .sort((left, right) => right.weight - left.weight)
      .slice(0, MAX_EDGES_PER_NODE)
      .forEach((draft) => keptKeys.add(draft.key));
  }

  const finalEdges: KnowledgeGraphEdge[] = allDrafts
    .filter((draft) => keptKeys.has(draft.key))
    .sort((left, right) => right.weight - left.weight)
    .slice(0, MAX_EDGES)
    .map((draft) => ({
      id: draft.key,
      source: draft.a,
      target: draft.b,
      weight: draft.weight,
      kind: draft.kind,
      kinds: [...draft.kinds],
      detail: draft.detail,
    }));

  const degrees = new Map<string, number>();
  for (const edge of finalEdges) {
    degrees.set(edge.source, (degrees.get(edge.source) ?? 0) + 1);
    degrees.set(edge.target, (degrees.get(edge.target) ?? 0) + 1);
  }

  nodes.forEach((node, index) => {
    const degree = degrees.get(node.id) ?? 0;
    nodes[index] = {
      ...node,
      degree,
      radius: Math.min(16, 7 + Math.sqrt(degree) * 3),
    };
  });

  layoutNodes(nodes, finalEdges);

  const counts: Record<GraphEdgeKind, number> = { tag: 0, reference: 0, similar: 0 };
  for (const edge of finalEdges) {
    for (const kind of edge.kinds) counts[kind] += 1;
  }

  return {
    nodes,
    edges: finalEdges,
    totalNotes,
    truncated,
    counts,
  };
}
