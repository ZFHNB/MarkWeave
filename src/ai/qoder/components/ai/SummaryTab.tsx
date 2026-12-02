import { useEffect } from "react";
import { Copy, FilePlus2, Sparkles, Square, Trash2 } from "lucide-react";
import { useAiStore, type SummaryLength } from "../../store/aiStore";
import { useNotesStore } from "../../store/notesStore";
import { useUiStore } from "../../store/uiStore";
import { insertIntoNoteContent } from "../../lib/exporter";
import { Button } from "../ui/Button";
import { Spinner } from "../ui/Spinner";
import { MarkdownView } from "./MarkdownView";

const LENGTHS: Array<{ id: SummaryLength; label: string; hint: string }> = [
  { id: "short", label: "一句话", hint: "约 1 行" },
  { id: "medium", label: "中", hint: "约 3–5 行" },
  { id: "long", label: "长", hint: "分段要点" },
];

export function SummaryTab() {
  const notes = useNotesStore((state) => state.notes);
  const currentNoteId = useNotesStore((state) => state.currentNoteId);
  const updateContent = useNotesStore((state) => state.updateContent);
  const saveNow = useNotesStore((state) => state.saveNow);
  const summary = useAiStore((state) => state.summary);
  const summaryStatus = useAiStore((state) => state.summaryStatus);
  const summaryLength = useAiStore((state) => state.summaryLength);
  const summaryForNote = useAiStore((state) => state.summaryForNote);
  const summaryError = useAiStore((state) => state.summaryError);
  const summaryIsDemo = useAiStore((state) => state.summaryIsDemo);
  const generateSummary = useAiStore((state) => state.generateSummary);
  const stopSummary = useAiStore((state) => state.stopSummary);
  const clearSummary = useAiStore((state) => state.clearSummary);
  const pushToast = useUiStore((state) => state.pushToast);

  const note = notes.find((item) => item.id === currentNoteId) ?? null;
  const content = summaryForNote === note?.id ? summary : "";
  const active = summaryForNote === note?.id ? summaryStatus : "idle";

  useEffect(() => {
    if (!note) clearSummary();
  }, [note?.id, clearSummary]);

  if (!note) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center text-[12px] text-[var(--text-muted)]">
        打开一篇笔记后，可以生成摘要。
      </div>
    );
  }

  const generate = (length: SummaryLength) => {
    void generateSummary(note, length);
  };

  const copy = async () => {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      pushToast("已复制摘要", "success");
    } catch {
      pushToast("复制失败，请手动选择文本", "error");
    }
  };

  const insert = async () => {
    if (!content) return;
    const next = insertIntoNoteContent(note.content, content, "摘要");
    updateContent(note.id, next);
    await saveNow();
    if (useNotesStore.getState().saveState === "error") {
      pushToast("摘要已插入，保存失败，请重试。", "error");
    } else {
      pushToast("摘要已插入到笔记末尾", "success");
    }
  };

  const running = active === "loading" || active === "streaming";

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-[var(--border-subtle)] px-3 py-2.5">
        <div className="text-[12px] font-medium text-[var(--text-primary)]">生成这篇笔记的摘要</div>
        <div className="mt-2 flex items-center gap-1">
          {LENGTHS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`ui-focus flex-1 rounded-md border px-2 py-1.5 text-center transition-colors ${
                summaryLength === item.id && summaryForNote === note.id
                  ? "border-[var(--accent-border)] bg-[var(--accent-subtle)] text-[var(--accent)]"
                  : "border-[var(--border-default)] bg-[var(--bg-base)] text-[var(--text-secondary)] hover:bg-[var(--bg-muted)]"
              }`}
              onClick={() => {
                useAiStore.setState({ summaryLength: item.id });
                if (content) generate(item.id);
              }}
              disabled={running}
              title={item.hint}
            >
              <div className="text-[11.5px] font-medium">{item.label}</div>
              <div className="text-[10px] opacity-70">{item.hint}</div>
            </button>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          {running ? (
            <Button
              size="sm"
              variant="secondary"
              className="flex-1"
              icon={<Square size={11} />}
              onClick={stopSummary}
            >
              停止
            </Button>
          ) : (
            <Button
              size="sm"
              variant="primary"
              className="flex-1"
              icon={<Sparkles size={13} />}
              onClick={() => generate(summaryLength)}
              disabled={!note.content.trim()}
            >
              {content ? "重新生成" : "生成摘要"}
            </Button>
          )}
          {content && !running ? (
            <Button
              size="sm"
              variant="secondary"
              icon={<Trash2 size={12} />}
              onClick={clearSummary}
              title="清除摘要"
            />
          ) : null}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {!note.content.trim() ? (
          <div className="rounded-md border border-dashed border-[var(--border-default)] px-3 py-5 text-center text-[11.5px] leading-relaxed text-[var(--text-muted)]">
            这篇笔记还没有内容，先写一点再来生成摘要。
          </div>
        ) : active === "loading" ? (
          <div className="flex items-center justify-center gap-2 py-8 text-[11.5px] text-[var(--text-muted)]">
            <Spinner size={13} /> 正在读取笔记…
          </div>
        ) : active === "error" ? (
          <div className="rounded-md border border-[var(--danger)]/30 bg-[var(--danger-subtle)] px-3 py-3 text-[11.5px] leading-relaxed text-[var(--danger)]">
            {summaryError || "摘要生成失败，请稍后重试。"}
          </div>
        ) : content ? (
          <>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5">
              <MarkdownView content={content} />
              {active === "streaming" ? (
                <span className="ml-0.5 inline-block h-3 w-1 animate-pulse-soft bg-[var(--accent)] align-middle" />
              ) : null}
            </div>
            {summaryIsDemo ? (
              <div className="mt-1.5 text-[10.5px] leading-relaxed text-[var(--warning)]">
                当前未连接 AI，摘要由本地抽取式规则生成，只截取原句，不做归纳。
              </div>
            ) : null}
            {!running ? (
              <div className="mt-2 flex gap-1">
                <button
                  type="button"
                  className="ui-focus inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                  onClick={() => void copy()}
                >
                  <Copy size={10} /> 复制
                </button>
                <button
                  type="button"
                  className="ui-focus inline-flex items-center gap-1 rounded px-1.5 py-1 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                  onClick={() => void insert()}
                >
                  <FilePlus2 size={10} /> 插入到笔记末尾
                </button>
              </div>
            ) : null}
          </>
        ) : (
          <div className="flex flex-col items-center px-3 py-8 text-center">
            <Sparkles size={22} strokeWidth={1.4} className="mb-2 text-[var(--text-muted)]" />
            <div className="text-[12px] font-medium text-[var(--text-secondary)]">还没有摘要</div>
            <div className="mt-1 max-w-[220px] text-[11px] leading-relaxed text-[var(--text-muted)]">
              选择长度后点击「生成摘要」。没有配置 AI 时会以本地抽取式摘要降级，不会伪造内容。
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
