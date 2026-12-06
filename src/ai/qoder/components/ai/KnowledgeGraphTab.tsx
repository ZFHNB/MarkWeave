import { useDeferredValue, useMemo, useRef, useState } from "react";
import { Focus, Maximize2, Minus, Network, Plus, RotateCcw, Search, X } from "lucide-react";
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
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [modalOpen, setModalOpen] = useState(false);
  const [modalZoom, setModalZoom] = useState(1);
  const [modalPan, setModalPan] = useState({ x: 0, y: 0 });
  const [modalFilter, setModalFilter] = useState("");
  const dragOrigin = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const modalDragOrigin = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);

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
        <div className="flex shrink-0 items-center gap-1">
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
          <button
            type="button"
            disabled={graph.nodes.length < 2}
            onClick={() => {
              setModalZoom(1);
              setModalPan({ x: 0, y: 0 });
              setModalFilter("");
              setModalOpen(true);
            }}
            title="在独立大图弹窗中浏览与缩放知识图谱"
            className={cn(
              "ui-focus inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-default)] px-2 py-0.5 text-[10.5px] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent)]",
              graph.nodes.length < 2 && "cursor-not-allowed opacity-40",
            )}
          >
            <Maximize2 size={10} /> 大图
          </button>
        </div>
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
          <div
            className="relative min-h-0 flex-1 overflow-hidden cursor-grab active:cursor-grabbing"
            onWheel={(e) => {
              e.preventDefault();
              setZoom((z) => Math.min(2.6, Math.max(0.65, Number((z * (e.deltaY < 0 ? 1.12 : 0.9)).toFixed(2)))));
            }}
            onPointerDown={(e) => {
              if ((e.target as HTMLElement).closest("button")) return;
              dragOrigin.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
            }}
            onPointerMove={(e) => {
              if (!dragOrigin.current) return;
              setPan({
                x: dragOrigin.current.panX + (e.clientX - dragOrigin.current.x),
                y: dragOrigin.current.panY + (e.clientY - dragOrigin.current.y),
              });
            }}
            onPointerUp={() => {
              dragOrigin.current = null;
            }}
            onPointerLeave={() => {
              dragOrigin.current = null;
            }}
          >
            <div className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(var(--border-subtle)_1px,transparent_1px)] [background-size:16px_16px]" />

            {visibleEdges.length === 0 ? (
              <div className="absolute inset-x-3 top-2 z-20 rounded-md border border-dashed border-[var(--border-default)] bg-[var(--bg-base)]/90 px-2.5 py-1.5 text-center text-[10.5px] leading-relaxed text-[var(--text-muted)]">
                还没有关联。给多篇笔记添加相同标签，或在正文里写下其他笔记的标题即可连线。
              </div>
            ) : null}

            <div className="absolute right-2 top-2 z-20 flex items-center gap-0.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-base)]/90 px-1 py-0.5 shadow-sm backdrop-blur">
              <button
                type="button"
                title="缩小图谱"
                className="ui-focus rounded-full p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                onClick={() => setZoom((z) => Math.max(0.65, Number((z * 0.85).toFixed(2))))}
              >
                <Minus size={11} />
              </button>
              <button
                type="button"
                title="重置视角"
                className="ui-focus rounded px-1 text-[10px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                onClick={() => {
                  setZoom(1);
                  setPan({ x: 0, y: 0 });
                }}
              >
                {Math.round(zoom * 100)}%
              </button>
              <button
                type="button"
                title="放大图谱"
                className="ui-focus rounded-full p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                onClick={() => setZoom((z) => Math.min(2.6, Number((z * 1.15).toFixed(2))))}
              >
                <Plus size={11} />
              </button>
            </div>

            <div
              className="absolute inset-0"
              style={{
                transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                transformOrigin: "center center",
              }}
            >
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
                        "pointer-events-none absolute top-full mt-0.5 max-w-[116px] truncate rounded-sm bg-[var(--bg-base)]/90 px-1 text-[9.5px] leading-[14px] text-[var(--text-secondary)]",
                        node.x < 0.24
                          ? "left-0"
                          : node.x > 0.76
                            ? "right-0"
                            : "left-1/2 -translate-x-1/2",
                        isCurrent && "font-medium text-[var(--accent)]",
                      )}
                    >
                      {truncate(node.title, 14)}
                    </span>
                  ) : null}
                </button>
              );
            })}
            </div>
          </div>

          <div className="shrink-0 border-t border-[var(--border-subtle)] px-3 py-2">
            <div className="flex items-center justify-between gap-2 text-[10.5px]">
              <span className="truncate text-[var(--text-secondary)]">
                {infoNode
                  ? `《${infoNode.title}》 · ${infoNode.degree} 条关联`
                  : "拖拽平移，滚轮缩放，点击节点打开"}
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

          {modalOpen ? (
            <div
              role="dialog"
              aria-modal="true"
              aria-label="知识网络大图"
              className="fixed inset-0 z-[12000] flex items-center justify-center bg-black/50 p-6 backdrop-blur-xs"
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) setModalOpen(false);
              }}
            >
              <div className="flex h-[min(84vh,740px)] w-[min(92vw,1080px)] flex-col overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--bg-base)] shadow-2xl">
                <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-2.5">
                  <div className="flex items-center gap-2">
                    <Network size={15} className="text-[var(--accent)]" />
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">知识网络全景视图</span>
                    <span className="text-[11px] text-[var(--text-muted)]">
                      {visibleNodes.length} 篇笔记 · {visibleEdges.length} 条关联
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex items-center">
                      <Search size={12} className="pointer-events-none absolute left-2 text-[var(--text-muted)]" />
                      <input
                        type="search"
                        value={modalFilter}
                        onChange={(e) => setModalFilter(e.target.value)}
                        placeholder="筛选笔记标题…"
                        className="h-7 w-44 rounded-md border border-[var(--border-default)] bg-[var(--bg-subtle)] pl-7 pr-2 text-[11.5px] text-[var(--text-primary)] outline-none focus:border-[var(--accent)]"
                      />
                    </div>
                    <button
                      type="button"
                      title="重置视角"
                      className="ui-focus inline-flex items-center gap-1 rounded border border-[var(--border-default)] px-2 py-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      onClick={() => {
                        setModalZoom(1);
                        setModalPan({ x: 0, y: 0 });
                      }}
                    >
                      <RotateCcw size={11} /> 适应 ({Math.round(modalZoom * 100)}%)
                    </button>
                    <button
                      type="button"
                      aria-label="关闭全景视图"
                      className="ui-focus rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                      onClick={() => setModalOpen(false)}
                    >
                      <X size={15} />
                    </button>
                  </div>
                </div>

                <div
                  className="relative flex-1 overflow-hidden bg-[var(--bg-subtle)]/40 cursor-grab active:cursor-grabbing"
                  onWheel={(e) => {
                    e.preventDefault();
                    setModalZoom((z) => Math.min(3.2, Math.max(0.55, Number((z * (e.deltaY < 0 ? 1.12 : 0.9)).toFixed(2)))));
                  }}
                  onPointerDown={(e) => {
                    if ((e.target as HTMLElement).closest("button")) return;
                    modalDragOrigin.current = { x: e.clientX, y: e.clientY, panX: modalPan.x, panY: modalPan.y };
                  }}
                  onPointerMove={(e) => {
                    if (!modalDragOrigin.current) return;
                    setModalPan({
                      x: modalDragOrigin.current.panX + (e.clientX - modalDragOrigin.current.x),
                      y: modalDragOrigin.current.panY + (e.clientY - modalDragOrigin.current.y),
                    });
                  }}
                  onPointerUp={() => { modalDragOrigin.current = null; }}
                  onPointerLeave={() => { modalDragOrigin.current = null; }}
                >
                  <div className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(var(--border-subtle)_1px,transparent_1px)] [background-size:20px_20px]" />
                  <div
                    className="absolute inset-0"
                    style={{
                      transform: `translate(${modalPan.x}px, ${modalPan.y}px) scale(${modalZoom})`,
                      transformOrigin: "center center",
                    }}
                  >
                    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 1000 1000" preserveAspectRatio="none">
                      {visibleEdges.map((edge) => {
                        const source = nodeById.get(edge.source);
                        const target = nodeById.get(edge.target);
                        if (!source || !target) return null;
                        const connected = !activeId || edge.source === activeId || edge.target === activeId;
                        return (
                          <path
                            key={edge.id}
                            d={edgePath(source.x, source.y, target.x, target.y, edge.id)}
                            fill="none"
                            stroke={KIND_COLORS[edge.kind]}
                            strokeDasharray={KIND_DASH[edge.kind]}
                            strokeWidth={Math.min(3.5, 1.2 + edge.weight * 0.7)}
                            strokeOpacity={activeId ? (connected ? 0.9 : 0.08) : 0.45}
                            strokeLinecap="round"
                            vectorEffect="non-scaling-stroke"
                          />
                        );
                      })}
                    </svg>
                    {visibleNodes.map((node) => {
                      const query = modalFilter.trim().toLowerCase();
                      const filteredOut = Boolean(query && !node.title.toLowerCase().includes(query));
                      const active = node.id === activeId;
                      const isCurrent = node.id === currentNoteId;
                      const size = Math.round(node.radius * 2.3);
                      return (
                        <button
                          key={node.id}
                          type="button"
                          className={cn(
                            "ui-focus group absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full transition-[opacity,transform] duration-150",
                            active ? "scale-125" : "hover:scale-110",
                            filteredOut ? "opacity-15" : "opacity-100",
                          )}
                          style={{
                            left: `${node.x * 100}%`,
                            top: `${node.y * 100}%`,
                            width: `${size}px`,
                            height: `${size}px`,
                          }}
                          onMouseEnter={() => setHoverId(node.id)}
                          onMouseLeave={() => setHoverId((v) => (v === node.id ? null : v))}
                          onClick={() => {
                            selectNote(node.id);
                            setMobileView("editor");
                            setModalOpen(false);
                          }}
                        >
                          <span
                            className="block h-full w-full rounded-full border-2 border-[var(--bg-base)] shadow-sm"
                            style={{ backgroundColor: node.color }}
                          />
                          {isCurrent ? (
                            <span className="pointer-events-none absolute -inset-1 rounded-full ring-2 ring-[var(--accent)]" />
                          ) : null}
                          <span
                            className={cn(
                              "pointer-events-none absolute top-full left-1/2 mt-1 -translate-x-1/2 whitespace-nowrap rounded bg-[var(--bg-base)]/95 px-1.5 py-0.5 text-[11px] shadow-xs text-[var(--text-primary)]",
                              isCurrent && "font-semibold text-[var(--accent)]",
                            )}
                          >
                            {truncate(node.title, 28)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
