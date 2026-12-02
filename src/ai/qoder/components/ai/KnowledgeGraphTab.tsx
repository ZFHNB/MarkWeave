import { useDeferredValue, useMemo, useState } from "react";
import { Focus, Network } from "lucide-react";
import type { GraphEdgeKind } from "../../ai/knowledgeGraph";
import { buildKnowledgeGraph } from "../../ai/knowledgeGraph";
import { useNotesStore } from "../../store/notesStore";
import { useUiStore } from "../../store/uiStore";
import { cn, truncate } from "../../lib/utils";

const KIND_COLORS: Record<GraphEdgeKind, string> = {
  tag: "var(--accent)",
  reference: "var(--code-function)",
  similar: "var(--text-muted)",
};

const KIND_DASH: Record<GraphEdgeKind, string | undefined> = {
  tag: undefined,
  reference: "5 4",
  similar: "1.5 4",
};

function edgePath(ax: number, ay: number, bx: number, by: number, seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  const bend = ((Math.abs(hash) % 1000) / 1000 - 0.5) * 0.24;
  const dx = bx - ax;
  const dy = by - ay;
  const distance = Math.hypot(dx, dy) || 1;
  const cx = (ax + bx) / 2 - (dy / distance) * bend * distance;
  const cy = (ay + by) / 2 + (dx / distance) * bend * distance;
  return `M ${ax * 1000} ${ay * 1000} Q ${cx * 1000} ${cy * 1000} ${bx * 1000} ${by * 1000}`;
}

export function KnowledgeGraphTab() {
  const notes = useNotesStore((state) => state.notes);
  const currentNoteId = useNotesStore((state) => state.currentNoteId);
  const selectNote = useNotesStore((state) => state.selectNote);
  const setMobileView = useUiStore((state) => state.setMobileView);

  const [hoverId, setHoverId] = useState<string | null>(null);
  const [focusMode, setFocusMode] = useState(false);

  const deferredNotes = useDeferredValue(notes);
  const graph = useMemo(() => {
    const liveIds = new Set(notes.map(({ id }) => id));
    return buildKnowledgeGraph(deferredNotes.filter(({ id }) => liveIds.has(id)));
  }, [notes, deferredNotes]);
  const nodeById = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph],
  );

  const current = currentNoteId ? (nodeById.get(currentNoteId) ?? null) : null;
  const currentNeighbors = useMemo(() => {
    const neighbors = new Set<string>();
    if (!current) return neighbors;
    for (const edge of graph.edges) {
      if (edge.source === current.id) neighbors.add(edge.target);
      if (edge.target === current.id) neighbors.add(edge.source);
    }
    return neighbors;
  }, [graph, current]);
  const focusActive = focusMode && current !== null && currentNeighbors.size > 0;

  const visibleNodes = useMemo(
    () =>
      focusActive && current
        ? graph.nodes.filter(
            (node) => node.id === current.id || currentNeighbors.has(node.id),
          )
        : graph.nodes,
    [focusActive, graph, current, currentNeighbors],
  );
  const visibleIds = useMemo(
    () => new Set(visibleNodes.map((node) => node.id)),
    [visibleNodes],
  );
  const visibleEdges = useMemo(
    () =>
      focusActive
        ? graph.edges.filter(
            (edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target),
          )
        : graph.edges,
    [focusActive, graph, visibleIds],
  );

  const activeId = hoverId && visibleIds.has(hoverId) ? hoverId : null;
  const relatedIds = useMemo(() => {
    if (!activeId) return null;
    const ids = new Set([activeId]);
    for (const edge of visibleEdges) {
      if (edge.source === activeId) ids.add(edge.target);
      if (edge.target === activeId) ids.add(edge.source);
    }
    return ids;
  }, [activeId, visibleEdges]);

  const labelThreshold = useMemo(() => {
    const degrees = visibleNodes.map((node) => node.degree).sort((a, b) => b - a);
    return degrees[Math.min(9, degrees.length - 1)] ?? 0;
  }, [visibleNodes]);

  const infoNode = activeId ? (nodeById.get(activeId) ?? null) : current;
  const canFocus = Boolean(current && currentNeighbors.size > 0);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-start justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium text-[var(--text-primary)]">
            知识网络
          </div>
          <div
            className="mt-0.5 truncate text-[10.5px] text-[var(--text-muted)]"
            title={
              graph.truncated
                ? `共 ${graph.totalNotes} 篇，图中展示最近更新的 ${graph.nodes.length} 篇`
                : undefined
            }
          >
            {visibleNodes.length} 篇 · {visibleEdges.length} 条关联
            {graph.truncated ? " · 仅显示最近更新的笔记" : ""}
          </div>
        </div>
        <button
          type="button"
          disabled={!canFocus}
          onClick={() => setFocusMode((value) => !value)}
          title={current ? `只看与《${current.title}》直接关联的笔记` : "先打开一篇笔记"}
          className={cn(
            "ui-focus inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] transition-colors",
            focusActive
              ? "border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent)]"
              : "border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent)]",
            !canFocus &&
              "cursor-not-allowed opacity-40 hover:border-[var(--border-default)] hover:text-[var(--text-secondary)]",
          )}
        >
          <Focus size={10} /> 只看邻居
        </button>
      </div>

      {graph.nodes.length < 2 ? (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 text-center">
          <Network size={24} strokeWidth={1.4} className="mb-2 text-[var(--text-muted)]" />
          <div className="text-[12px] font-medium text-[var(--text-secondary)]">
            还没有可构建的知识网络
          </div>
          <div className="mt-1 max-w-[230px] text-[11px] leading-relaxed text-[var(--text-muted)]">
            至少需要两篇笔记。给笔记添加相同标签，或在正文中引用其他笔记的标题，这里就会自动连成网络。
          </div>
        </div>
      ) : (
        <>
          <div className="relative min-h-0 flex-1 overflow-hidden">
            <div className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(var(--border-subtle)_1px,transparent_1px)] [background-size:16px_16px]" />

            {visibleEdges.length === 0 ? (
              <div className="absolute inset-x-3 top-2 z-20 rounded-md border border-dashed border-[var(--border-default)] bg-[var(--bg-base)]/90 px-2.5 py-1.5 text-center text-[10.5px] leading-relaxed text-[var(--text-muted)]">
                还没有关联。给多篇笔记添加相同标签，或在正文里写下其他笔记的标题即可连线。
              </div>
            ) : null}

            <svg
              className="pointer-events-none absolute inset-0 h-full w-full"
              viewBox="0 0 1000 1000"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {visibleEdges.map((edge) => {
                const source = nodeById.get(edge.source);
                const target = nodeById.get(edge.target);
                if (!source || !target) return null;
                const connected =
                  !activeId || edge.source === activeId || edge.target === activeId;
                const touchesCurrent = Boolean(
                  current &&
                    (edge.source === current.id || edge.target === current.id),
                );
                return (
                  <path
                    key={edge.id}
                    d={edgePath(source.x, source.y, target.x, target.y, edge.id)}
                    fill="none"
                    stroke={KIND_COLORS[edge.kind]}
                    strokeDasharray={KIND_DASH[edge.kind]}
                    strokeWidth={Math.min(3, 1 + edge.weight * 0.6)}
                    strokeOpacity={
                      activeId ? (connected ? 0.85 : 0.05) : touchesCurrent ? 0.6 : 0.28
                    }
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                );
              })}
            </svg>

            {visibleNodes.map((node) => {
              const active = node.id === activeId;
              const dimmed = relatedIds !== null && !relatedIds.has(node.id);
              const isCurrent = node.id === currentNoteId;
              const size = Math.round(node.radius * 2);
              const showLabel =
                visibleNodes.length <= 16 ||
                active ||
                isCurrent ||
                (node.degree > 0 && node.degree >= labelThreshold);
              return (
                <button
                  key={node.id}
                  type="button"
                  className={cn(
                    "ui-focus group absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[opacity,transform] duration-150 after:absolute after:-inset-2 after:content-['']",
                    active ? "scale-125" : "hover:scale-110",
                    dimmed ? "opacity-20" : "opacity-100",
                  )}
                  style={{
                    left: `${node.x * 100}%`,
                    top: `${node.y * 100}%`,
                    width: `${size}px`,
                    height: `${size}px`,
                  }}
                  title={`${node.title} · ${node.degree} 条关联${
                    node.primaryTag ? ` · #${node.primaryTag}` : ""
                  }`}
                  aria-label={`打开笔记：${node.title}`}
                  onMouseEnter={() => setHoverId(node.id)}
                  onMouseLeave={() =>
                    setHoverId((value) => (value === node.id ? null : value))
                  }
                  onFocus={() => setHoverId(node.id)}
                  onBlur={() =>
                    setHoverId((value) => (value === node.id ? null : value))
                  }
                  onClick={() => {
                    selectNote(node.id);
                    setMobileView("editor");
                  }}
                >
                  <span
                    className="block h-full w-full rounded-full border-2 border-[var(--bg-base)] shadow-sm"
                    style={{ backgroundColor: node.color }}
                  />
                  {isCurrent ? (
                    <span className="pointer-events-none absolute -inset-1 rounded-full ring-2 ring-[var(--accent)]" />
                  ) : null}
                  {showLabel ? (
                    <span
                      className={cn(
                        "pointer-events-none absolute top-full mt-0.5 max-w-[96px] truncate rounded-sm bg-[var(--bg-base)]/85 px-1 text-[9.5px] leading-[14px] text-[var(--text-secondary)]",
                        node.x < 0.2
                          ? "left-0"
                          : node.x > 0.8
                            ? "right-0"
                            : "left-1/2 -translate-x-1/2",
                        isCurrent && "font-medium text-[var(--accent)]",
                      )}
                    >
                      {truncate(node.title, 12)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="shrink-0 border-t border-[var(--border-subtle)] px-3 py-2">
            <div className="flex items-center justify-between gap-2 text-[10.5px]">
              <span className="truncate text-[var(--text-secondary)]">
                {infoNode
                  ? `《${infoNode.title}》 · ${infoNode.degree} 条关联`
                  : "点击节点打开笔记"}
              </span>
              <span className="shrink-0 text-[var(--text-muted)]">
                {activeId ? "点击打开" : "悬停查看"}
              </span>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1">
                <span className="h-0.5 w-4 rounded-full bg-[var(--accent)]" />
                标签
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-4 border-t border-dashed border-[var(--code-function)]" />
                标题引用
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-4 border-t border-dotted border-[var(--text-muted)]" />
                内容相似
              </span>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
