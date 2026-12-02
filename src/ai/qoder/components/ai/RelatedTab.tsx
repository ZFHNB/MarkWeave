import { useEffect, useSyncExternalStore } from "react";
import { semanticIndex } from "../../../../search/semantic-index";
import { ArrowRight, Link2, RefreshCw } from "lucide-react";
import { useAiStore } from "../../store/aiStore";
import { useNotesStore } from "../../store/notesStore";
import { useUiStore } from "../../store/uiStore";
import { relativeTime } from "../../lib/utils";
import { Spinner } from "../ui/Spinner";

export function RelatedTab() {
  const notes = useNotesStore((state) => state.notes);
  const currentNoteId = useNotesStore((state) => state.currentNoteId);
  const selectNote = useNotesStore((state) => state.selectNote);
  const related = useAiStore((state) => state.related);
  const relatedStatus = useAiStore((state) => state.relatedStatus);
  const relatedFor = useAiStore((state) => state.relatedFor);
  const loadRelated = useAiStore((state) => state.loadRelated);
  const clearRelated = useAiStore((state) => state.clearRelated);
  const setMobileView = useUiStore((state) => state.setMobileView);

  const note = notes.find((item) => item.id === currentNoteId) ?? null;
  const revision = note?.revision ?? 0;
  const semantic = useSyncExternalStore(semanticIndex.subscribe, semanticIndex.snapshot);
  const semanticReady = semantic.phase === "ready";
  const libraryRevision = useNotesStore((state) => state.libraryRevision);

  useEffect(() => {
    if (!note) {
      clearRelated();
      return;
    }
    const timer = setTimeout(() => {
      void loadRelated(note);
    }, 1000);
    return () => clearTimeout(timer);
  }, [note?.id, revision, libraryRevision, semanticReady, loadRelated, clearRelated]);

  if (!note) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-[12px] text-[var(--text-muted)]">
        打开一篇笔记后，这里会显示相关笔记。
      </div>
    );
  }

  const loading = relatedStatus === "loading";
  const stale = relatedFor !== note.id;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
        <div className="min-w-0">
          <div className="truncate text-[12px] font-medium text-[var(--text-primary)]">
            与你当前笔记相关
          </div>
          <div className="mt-0.5 truncate text-[10.5px] text-[var(--text-muted)]">
            {note.title || "未命名笔记"} · {relativeTime(note.updatedAt)}
          </div>
        </div>
        <button
          type="button"
          className="ui-focus inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
          title="重新计算"
          aria-label="重新计算相关笔记"
          onClick={() => void loadRelated(note)}
        >
          <RefreshCw size={13} className={loading ? "spinner" : ""} />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {!note.content.trim() ? (
          <div className="rounded-md border border-dashed border-[var(--border-default)] px-3 py-5 text-center text-[11.5px] leading-relaxed text-[var(--text-muted)]">
            这篇笔记还没有内容。写下一些文字后，会自动计算相关笔记。
          </div>
        ) : loading && (stale || related.length === 0) ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[11.5px] text-[var(--text-muted)]">
            <Spinner size={13} /> 正在计算相关笔记…
          </div>
        ) : relatedStatus === "error" ? (
          <div className="rounded-md border border-[var(--danger)]/30 bg-[var(--danger-subtle)] px-3 py-3 text-[11.5px] leading-relaxed text-[var(--danger)]">
            相关笔记计算失败。可点击右上角重新计算。
          </div>
        ) : stale || related.length === 0 ? (
          <div className="flex flex-col items-center px-3 py-8 text-center">
            <Link2 size={22} strokeWidth={1.4} className="mb-2 text-[var(--text-muted)]" />
            <div className="text-[12px] font-medium text-[var(--text-secondary)]">暂无相关笔记</div>
            <div className="mt-1 max-w-[220px] text-[11px] leading-relaxed text-[var(--text-muted)]">
              当库里有内容相近的笔记时，会自动出现在这里。
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            {related.map((item) => {
              const percent = Math.max(1, Math.round(item.similarity * 100));
              return (
                <button
                  key={item.note.id}
                  type="button"
                  className="ui-focus group w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-base)] px-2.5 py-2 text-left transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--accent-subtle)]"
                  onClick={() => {
                    selectNote(item.note.id);
                    setMobileView("editor");
                  }}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                        {item.note.title || "未命名笔记"}
                      </div>
                      <div className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        {item.reason}
                      </div>
                    </div>
                    <ArrowRight
                      size={12}
                      className="mt-1 shrink-0 text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100"
                    />
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-[var(--bg-muted)]">
                      <div
                        className="h-full rounded-full bg-[var(--accent)]"
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                    <span className="shrink-0 text-[10.5px] text-[var(--text-muted)]">
                      相似度 {percent}%
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>

    </div>
  );
}
