import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Copy,
  FilePlus2,
  GitBranchPlus,
  History,
  Plus,
  Quote,
  RotateCcw,
  Settings2,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react";
import { confirmDialog, escapeHtml, openDialog } from "../../../../ui/components";
import type { Citation, Note } from "../../types";
import { useAiStore } from "../../store/aiStore";
import { useNotesStore } from "../../store/notesStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useUiStore } from "../../store/uiStore";
import { cn } from "../../lib/utils";
import { insertIntoNoteContent } from "../../lib/exporter";
import { Button } from "../ui/Button";
import { ChatModelPicker } from "./ChatModelPicker";
import { MarkdownView } from "./MarkdownView";

const historyDate = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });

const LOCAL_SUGGESTIONS = ["总结这篇笔记的内容", "概括全文核心要点", "梳理文档主要结构", "提炼关键亮点与结论"];
const DEMO_SUGGESTIONS = ["这篇笔记有哪些关键结论？", "有哪些待办和截止日期？", "记录了哪些方法和数据？", "总结这篇笔记的内容"];

function GenerationStatus({ startedAt }: { startedAt: number }) {
  const phase = useAiStore((state) => state.chatPhase);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const label = { idle: "", preparing: "准备服务", retrieving: "检索引用笔记", waiting: "等待回答", generating: "正在生成" }[phase];
  return <div className="mt-2 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
    <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" aria-hidden="true" />
    <span role="status">{label}</span><span>· {Math.max(0, Math.floor((now - startedAt) / 1000))} 秒</span>
  </div>;
}

export function ChatTab() {
  const messages = useAiStore((state) => state.messages);
  const streaming = useAiStore((state) => state.streaming);
  const citeScope = useAiStore((state) => state.citeScope);
  const providerKind = useAiStore((state) => state.providerKind);
  const providerDetail = useAiStore((state) => state.providerDetail);
  const providerReady = useAiStore((state) => state.providerReady);
  const sendQuestion = useAiStore((state) => state.sendQuestion);
  const stop = useAiStore((state) => state.stop);
  const retry = useAiStore((state) => state.retry);
  const setCiteScope = useAiStore((state) => state.setCiteScope);
  const refreshProvider = useAiStore((state) => state.refreshProvider);
  const activeSessionId = useAiStore((state) => state.activeSessionId);
  const sessions = useAiStore((state) => state.sessions);
  const historySaved = useAiStore((state) => state.historySaved);
  const newChat = useAiStore((state) => state.newChat);
  const openSession = useAiStore((state) => state.openSession);
  const deleteSession = useAiStore((state) => state.deleteSession);

  const notes = useNotesStore((state) => state.notes);
  const libraryLoading = useNotesStore((state) => state.libraryLoading);
  const currentNoteId = useNotesStore((state) => state.currentNoteId);
  const updateContent = useNotesStore((state) => state.updateContent);
  const saveNow = useNotesStore((state) => state.saveNow);
  const providerMode = useSettingsStore((state) => state.providerMode);
  const apiKey = useSettingsStore((state) => state.apiKey);
  const apiBaseUrl = useSettingsStore((state) => state.apiBaseUrl);
  const chatModel = useSettingsStore((state) => state.chatModel);
  const openSettings = useUiStore((state) => state.openSettings);
  const pushToast = useUiStore((state) => state.pushToast);
  const setMobileView = useUiStore((state) => state.setMobileView);
  const requestHighlight = useUiStore((state) => state.requestHighlight);

  const [input, setInput] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const followOutput = useRef(true);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const currentNote = notes.find((note) => note.id === currentNoteId) ?? null;
  const activeNotes = useMemo(
    () => notes.filter((note) => !note.archived),
    [notes],
  );
  const citeIds = citeScope.mode === "notes" ? citeScope.ids : [];
  const selectedCiteNotes = useMemo(
    () => activeNotes.filter((note) => citeIds.includes(note.id)),
    [activeNotes, citeIds],
  );
  const citeGroups = useMemo(() => {
    const map = new Map<string, Note[]>();
    for (const note of activeNotes) {
      const key = note.tags[0] ?? "";
      const list = map.get(key);
      if (list) list.push(note);
      else map.set(key, [note]);
    }
    return Array.from(map.entries())
      .map(([tag, items]) => ({ tag, notes: items }))
      .sort((a, b) => {
        if (!a.tag) return 1;
        if (!b.tag) return -1;
        return b.notes.length - a.notes.length || a.tag.localeCompare(b.tag);
      });
  }, [activeNotes]);

  const citeSummary =
    citeScope.mode === "current"
      ? currentNote
        ? `当前笔记 · ${currentNote.title || "未命名笔记"}`
        : "当前没有打开的笔记"
      : citeIds.length > 0
        ? `已选 ${citeIds.length} 篇笔记`
        : "尚未选择笔记";

  const citedNotes = useMemo(() => {
    const noteById = new Map(notes.map((note) => [note.id, note]));
    const entries = new Map<
      string,
      { noteId: string; title: string; citation: Citation }
    >();
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const message = messages[i];
      if (message.role !== "assistant" || !message.citations?.length) continue;
      for (const citation of message.citations) {
        if (entries.has(citation.noteId)) continue;
        entries.set(citation.noteId, {
          noteId: citation.noteId,
          title:
            noteById.get(citation.noteId)?.title || citation.noteTitle || "未命名笔记",
          citation,
        });
      }
    }
    return Array.from(entries.values());
  }, [messages, notes]);

  useEffect(() => {
    void refreshProvider(false);
  }, [refreshProvider, providerMode, apiKey, apiBaseUrl, chatModel]);

  useEffect(() => {
    if (!pickerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape" || document.querySelector('[role="dialog"][aria-modal="true"]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setPickerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [pickerOpen]);

  useEffect(() => {
    const target = listRef.current;
    if (!target || !followOutput.current) return;
    target.scrollTop = target.scrollHeight;
  }, [messages]);

  const resizeInput = () => {
    const element = inputRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(150, element.scrollHeight)}px`;
  };

  const submit = async () => {
    const question = input.trim();
    if (!question || streaming || (citeScope.mode === "notes" && libraryLoading)) return;
    followOutput.current = true;
    setPickerOpen(false);
    setInput("");
    requestAnimationFrame(() => {
      resizeInput();
      inputRef.current?.focus();
    });
    await sendQuestion(question);
  };

  const openCitation = (citation: Citation) => {
    if (!useNotesStore.getState().notes.some((note) => note.id === citation.noteId)) {
      pushToast("来源文档已移除或无法读取", "info");
      return;
    }
    requestHighlight(citation);
    setMobileView("editor");
  };

  const previewCitation = (citation: Citation) => {
    const source = useNotesStore.getState().notes.find(({ id }) => id === citation.noteId);
    const title = source?.title || citation.noteTitle;
    let locate = false;
    openDialog({
      title: "引用预览",
      body: `
        <p class="mw-citation-title">${escapeHtml(title)}${Number.isFinite(citation.sourcePage) ? ` · 第 ${citation.sourcePage} 页` : ""}</p>
        <pre class="mw-citation-excerpt">${escapeHtml(citation.chunkText ?? citation.text)}</pre>
        ${source ? "" : '<p class="ty-modal-desc">当前笔记库中找不到来源。上方为回答生成时的引用片段。</p>'}
      `,
      actions: source ? [
        { label: "关闭" },
        { label: "定位原文", variant: "primary", onClick: () => { locate = true; } },
      ] : [{ label: "关闭", variant: "primary" }],
      onClose: () => { if (locate) openCitation(citation); },
    });
  };

  const changeSession = (id?: string) => {
    followOutput.current = true;
    if (id) openSession(id);
    else newChat();
    setInput("");
    setHistoryOpen(false);
    setPickerOpen(false);
    requestAnimationFrame(() => {
      resizeInput();
      inputRef.current?.focus();
    });
  };

  const removeSession = async (id: string) => {
    if (await confirmDialog("删除这段会话及其回答和引用记录？", {
      title: "删除会话", confirmLabel: "删除", danger: true,
    })) deleteSession(id);
  };

  const copyMessage = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      pushToast("已复制回答", "success");
    } catch {
      pushToast("复制失败，请手动选择文本", "error");
    }
  };

  const insertToNote = async (text: string, citations?: Citation[]) => {
    const target = currentNote;
    if (!target) {
      pushToast("当前没有打开的笔记，先新建一篇再插入", "error");
      return;
    }
    const references =
      citations && citations.length > 0
        ? `\n\n**引用来源**\n${citations
            .map((citation) => `${citation.index}. 《${citation.noteTitle}》`)
            .join("\n")}`
        : "";
    const next = insertIntoNoteContent(
      target.content,
      `${text}${references}`,
      "AI 回答",
    );
    updateContent(target.id, next);
    await saveNow();
    if (useNotesStore.getState().saveState === "error") {
      pushToast("已插入编辑器，但本机保存失败，请重试保存", "error");
    } else {
      pushToast("已插入到笔记", "success");
    }
  };

  const toggleCite = (noteId: string) => {
    const next = citeIds.includes(noteId)
      ? citeIds.filter((id) => id !== noteId)
      : [...citeIds, noteId];
    setCiteScope({ mode: "notes", ids: next });
  };

  const toggleCiteGroup = (groupNotes: Note[]) => {
    const allSelected = groupNotes.every((note) => citeIds.includes(note.id));
    const groupIds = new Set(groupNotes.map((note) => note.id));
    const next = allSelected
      ? citeIds.filter((id) => !groupIds.has(id))
      : Array.from(new Set([...citeIds, ...groupIds]));
    setCiteScope({ mode: "notes", ids: next });
  };

  const showIntro = messages.length === 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-[var(--border-subtle)] px-3 py-1.5">
        <div className="flex items-center gap-2">
          <div className="ml-auto flex shrink-0 items-center gap-1">
            <button type="button" className="ui-focus rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--accent)]" aria-label="新建对话" title="新建对话" onClick={() => changeSession()}>
              <Plus size={14} />
            </button>
            <button type="button" className="ui-focus rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--accent)]" aria-label="历史会话" title="历史会话" aria-expanded={historyOpen} aria-controls="ai-chat-history" onClick={() => setHistoryOpen((open) => !open)}>
              <History size={14} />
            </button>
            <button type="button" className="ui-focus rounded px-1 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--accent)]" onClick={() => openSettings("ai")}>
              {providerReady ? "设置" : "配置 AI"}
            </button>
          </div>
        </div>
        {historyOpen ? (
          <div id="ai-chat-history" className="mt-1 max-h-48 space-y-0.5 overflow-y-auto border-t border-[var(--border-subtle)] pt-1" aria-label="历史会话">
            {sessions.length === 0 ? (
              <div className="px-1 py-1 text-[11px] text-[var(--text-muted)]">暂无历史会话</div>
            ) : sessions.map((session) => (
              <div key={session.id} className="flex items-center gap-1 rounded hover:bg-[var(--bg-muted)]">
                <button
                  type="button"
                  aria-current={session.id === activeSessionId ? "true" : undefined}
                  className="ui-focus flex min-w-0 flex-1 items-center gap-2 rounded px-1.5 py-1 text-left text-[11px] text-[var(--text-secondary)] aria-current:text-[var(--accent)]"
                  title={session.title}
                  onClick={() => changeSession(session.id)}
                >
                  <span className="min-w-0 flex-1 truncate">{session.title}</span>
                  <time className="shrink-0 text-[10px] text-[var(--text-muted)]" dateTime={new Date(session.updatedAt).toISOString()}>
                    {historyDate.format(session.updatedAt)}
                  </time>
                </button>
                <button
                  type="button"
                  title="删除会话"
                  aria-label={`删除会话 ${session.title}`}
                  className="ui-focus shrink-0 rounded p-1 text-[var(--text-muted)] hover:text-[var(--danger)]"
                  onClick={() => void removeSession(session.id)}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        {!historySaved ? (
          <div role="status" className="mt-1 text-[11px] text-[var(--warning)]">会话未能保存到本机</div>
        ) : null}
        {!providerReady ? (
          <div className="mt-1.5 flex items-start gap-1.5 rounded-md border border-[var(--border-default)] bg-[var(--warning-subtle)] px-2 py-1.5 text-[11px] leading-relaxed text-[var(--warning)]">
            <Settings2 size={12} className="mt-0.5 shrink-0" />
            <span className="min-w-0 flex-1">
              {providerDetail || "AI 服务不可用，请稍后重试或前往设置。"}
            </span>
            <button
              type="button"
              className="ui-focus shrink-0 rounded px-1 font-medium hover:bg-[var(--warning)]/15"
              onClick={() => void refreshProvider(true)}
            >
              重试
            </button>
          </div>
        ) : null}
      </div>

      <div data-tour="ai-messages" ref={listRef} onScroll={() => { const list = listRef.current; if (list) followOutput.current = list.scrollHeight - list.scrollTop - list.clientHeight < 64; }} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {showIntro ? (
          <div className="flex h-full flex-col items-center justify-center px-3 text-center">
            <div className="mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent-subtle)] text-[var(--accent)]">
              <Sparkles size={19} strokeWidth={1.7} />
            </div>
            <div className="text-[13px] font-medium text-[var(--text-primary)]">
              基于你的笔记回答
            </div>
            <div className="mt-1 max-w-[240px] text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              {providerKind === "demo"
                ? "本地模式会提取相关原文，点击引用可以预览片段。"
                : "点击引用角标可以预览片段并定位原文。"}
            </div>
            <div className="mt-3 flex flex-wrap justify-center gap-1.5">
              {(providerKind === "demo" ? LOCAL_SUGGESTIONS : DEMO_SUGGESTIONS).slice(0, 4).map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="ui-focus rounded-full border border-[var(--border-default)] bg-[var(--bg-base)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--accent-subtle)] hover:text-[var(--accent)]"
                  onClick={() => {
                    if (providerKind === "demo") {
                      void sendQuestion(suggestion);
                    } else {
                      setInput(suggestion);
                    }
                  }}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="flex justify-end">
                  <div className="max-w-[85%] whitespace-pre-wrap rounded-lg rounded-br-sm bg-[var(--accent)] px-3 py-2 text-[12.5px] leading-relaxed text-[var(--accent-contrast)]">
                    {message.content}
                  </div>
                </div>
              ) : (
                <div key={message.id} className="flex flex-col items-start">
                  <div className="w-[95%] rounded-lg rounded-bl-sm border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2">
                    {message.content ? (
                      <MarkdownView
                        content={message.content}
                        citations={message.citations}
                        onCitation={previewCitation}
                      />
                    ) : null}
                    {message.status === "streaming" ? <GenerationStatus key={message.createdAt} startedAt={message.createdAt} /> : message.finishedAt ? (
                      <div className="mt-1 text-[10px] text-[var(--text-muted)]">用时 {Math.max(0, (message.finishedAt - message.createdAt) / 1000).toFixed(1)} 秒</div>
                    ) : null}
                    {message.status === "error" ? (
                      <div className="mt-1.5 rounded border border-[var(--danger)]/30 bg-[var(--danger-subtle)] px-2 py-1.5 text-[11.5px] leading-relaxed text-[var(--danger)]">
                        {message.error || "请求失败"}
                      </div>
                    ) : null}
                    {message.status === "stopped" ? (
                      <div className="mt-1.5 text-[10.5px] text-[var(--text-muted)]">
                        已停止生成，保留已生成的内容
                      </div>
                    ) : null}
                    {message.demo && message.status !== "streaming" ? (
                      <div className="mt-1 text-[10px] text-[var(--warning)]">本地原文摘录</div>
                    ) : null}
                  </div>

                  {message.citations && message.citations.length > 0 ? (
                    <div
                      data-tour="ai-citations"
                      className="mt-1.5 w-[95%] space-y-1 border-t border-[var(--border-subtle)] pt-1.5"
                    >
                      <div className="text-[10px] font-medium uppercase text-[var(--text-muted)]">
                        引用来源
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {message.citations.map((citation) => (
                          <button
                            key={`${message.id}-${citation.chunkId}`}
                            type="button"
                            data-tour="citation"
                            className="ui-focus inline-flex max-w-full items-center gap-1 rounded border border-[var(--border-default)] bg-[var(--bg-base)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:bg-[var(--accent-subtle)] hover:text-[var(--accent)]"
                            title={citation.text}
                            onClick={() => previewCitation(citation)}
                          >
                            <span className="font-medium text-[var(--accent)]">{citation.index}</span>
                            <span className="truncate">
                              {citation.noteTitle}
                              {citation.sourcePage ? ` · 第 ${citation.sourcePage} 页` : ""}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {message.status !== "streaming" ? (
                    <div className="mt-1 flex items-center gap-1">
                      <button
                        type="button"
                        className="ui-focus inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                        disabled={!message.content.trim()}
                        onClick={() => void copyMessage(message.content)}
                      >
                        <Copy size={10} /> 复制
                      </button>
                      <button
                        type="button"
                        className="ui-focus inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] hover:bg-[var(--bg-muted)] hover:text-[var(--text-primary)]"
                        disabled={!message.content.trim() || !currentNote}
                        onClick={() => void insertToNote(message.content, message.citations)}
                      >
                        <FilePlus2 size={10} /> 插入到笔记
                      </button>
                      <button
                        type="button"
                        className="ui-focus inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--accent)] hover:bg-[var(--accent-subtle)]"
                        disabled={!message.content.trim()}
                        title="将该回复内容一键转换为可拖拽 Mermaid 或 UML 图表"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent("markweave-open-ai-diagram", {
                              detail: { text: message.content },
                            })
                          )
                        }
                      >
                        <GitBranchPlus size={10} /> 生成图表
                      </button>
                      {message.status === "error" || message.status === "stopped" ? (
                        <button
                          disabled={streaming}
                          type="button"
                          className="ui-focus inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10.5px] text-[var(--danger)] hover:bg-[var(--danger-subtle)]"
                          onClick={() => void retry(message.id)}
                        >
                          <RotateCcw size={10} /> 重试
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              ),
            )}
          </div>
        )}
      </div>

      <div className="relative shrink-0 border-t border-[var(--border-subtle)] p-3">
        <div className="cite-panel mb-2 overflow-hidden rounded-lg border border-[var(--cite-border)] bg-[var(--cite-bg)]">
          <div className="flex items-center gap-1.5 px-2 py-0.5">
            <Quote size={11} className="shrink-0 text-[var(--cite-accent)]" />
            <span className="shrink-0 text-[10.5px] font-semibold text-[var(--cite-accent)]">
              引用
            </span>
            <span
              className="min-w-0 flex-1 truncate text-[10.5px] text-[var(--cite-muted)]"
              title={citeSummary}
            >
              {citeSummary}
            </span>
            {citeScope.mode === "current" || citeIds.length > 0 ? (
              <button
                type="button"
                className="cite-action ui-focus inline-flex shrink-0 items-center rounded px-1.5 text-[10.5px] text-[var(--cite-muted)] hover:bg-[var(--cite-hover)] hover:text-[var(--cite-accent)]"
                title="清空已选择的引用笔记"
                aria-label="清空已选择的引用笔记"
                onClick={() => setCiteScope({ mode: "notes", ids: [] })}
              >
                清空
              </button>
            ) : null}
            <button
              type="button"
              className="cite-action ui-focus inline-flex shrink-0 items-center gap-0.5 rounded px-1.5 text-[10.5px] font-medium text-[var(--cite-accent)] hover:bg-[var(--cite-hover)]"
              aria-expanded={pickerOpen}
              aria-controls="cite-picker"
              onClick={() => setPickerOpen((open) => !open)}
            >
              {pickerOpen ? "收起" : "选择笔记"}
              {pickerOpen ? <ChevronDown size={10} /> : <ChevronRight size={10} />}
            </button>
          </div>

          {citeScope.mode === "notes" && selectedCiteNotes.length > 0 ? (
            <div
              className="cite-chip-list px-2"
              aria-label="已选择引用的笔记"
            >
              {selectedCiteNotes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  className="cite-chip ui-focus"
                  aria-label={`不再引用 ${note.title || "未命名笔记"}`}
                  title={`不再引用 ${note.title || "未命名笔记"}`}
                  onClick={() => toggleCite(note.id)}
                >
                  <span className="cite-chip-face">
                    <span className="truncate">{note.title || "未命名笔记"}</span>
                    <X size={10} className="shrink-0 text-[var(--cite-muted)]" />
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {pickerOpen ? (
            <div
              id="cite-picker"
              data-popover-open="true"
              className="border-t border-[var(--cite-border)] px-2"
            >
              <button
                type="button"
                role="radio"
                aria-checked={citeScope.mode === "current"}
                className={cn(
                  "cite-action ui-focus flex w-full items-center gap-1.5 rounded px-1 text-left text-[11.5px]",
                  citeScope.mode === "current"
                    ? "bg-[var(--cite-hover)] text-[var(--cite-text)]"
                    : "text-[var(--cite-text)] hover:bg-[var(--cite-hover)]",
                )}
                onClick={() => setCiteScope({ mode: "current" })}
              >
                <span
                  className={cn(
                    "inline-block h-2 w-2 shrink-0 rounded-full border",
                    citeScope.mode === "current"
                      ? "border-[var(--cite-accent)] bg-[var(--cite-accent)]"
                      : "border-[var(--cite-chip-border)]",
                  )}
                />
                <span className="truncate">
                  当前笔记{currentNote ? ` · ${currentNote.title || "未命名笔记"}` : ""}
                </span>
              </button>

              <div className="cite-options max-h-[176px] overflow-y-auto pr-0.5">
                {libraryLoading ? (
                  <div className="px-2 py-3 text-center text-[10.5px] text-[var(--cite-muted)]">
                    正在读取笔记库…
                  </div>
                ) : citeGroups.length === 0 ? (
                  <div className="px-2 py-3 text-center text-[10.5px] text-[var(--cite-muted)]">
                    还没有可引用的笔记
                  </div>
                ) : (
                  citeGroups.map((group) => {
                    const allSelected = group.notes.every((note) =>
                      citeIds.includes(note.id),
                    );
                    return (
                      <div key={group.tag || "__untagged"}>
                        <button
                          type="button"
                          className="cite-action ui-focus flex w-full items-center gap-1 rounded px-1 text-left text-[10px] hover:bg-[var(--cite-hover)]"
                          aria-label={`${allSelected ? "取消全选" : "全选"} ${group.tag ? `#${group.tag}` : "未分类"}`}
                          onClick={() => toggleCiteGroup(group.notes)}
                        >
                          <span className="min-w-0 flex-1 truncate font-medium text-[var(--cite-muted)]">
                            {group.tag ? `#${group.tag}` : "未分类"} · {group.notes.length}
                          </span>
                          <span className="shrink-0 text-[var(--cite-accent)]">
                            {allSelected ? "取消全选" : "全选"}
                          </span>
                        </button>
                        {group.notes.map((note) => (
                          <label
                            key={note.id}
                            className="cite-option flex cursor-pointer items-center gap-1.5 rounded px-1 text-[11.5px] text-[var(--cite-text)] hover:bg-[var(--cite-hover)]"
                          >
                            <input
                              type="checkbox"
                              checked={citeIds.includes(note.id)}
                              onChange={() => toggleCite(note.id)}
                              className="h-3 w-3 shrink-0 accent-[var(--cite-accent)]"
                            />
                            <span className="truncate">
                              {note.title || "未命名笔记"}
                            </span>
                            {note.id === currentNoteId ? (
                              <span className="shrink-0 rounded-sm bg-[var(--cite-chip-bg)] px-1 text-[9px] text-[var(--cite-muted)]">
                                当前
                              </span>
                            ) : null}
                          </label>
                        ))}
                      </div>
                    );
                  })
                )}
              </div>

              <div className="flex items-center gap-2 border-t border-[var(--cite-border)] text-[10px] text-[var(--cite-muted)]">
                <span className="min-w-0 flex-1 truncate">
                  {citeScope.mode === "current"
                    ? "只引用当前打开的这一篇"
                    : citeIds.length > 0
                      ? `已选 ${citeIds.length} 篇，AI 只从这些笔记中检索`
                      : "勾选后 AI 只从所选笔记中检索"}
                </span>
                <button
                  type="button"
                  className="cite-action ui-focus shrink-0 rounded px-1.5 text-[10px] font-medium text-[var(--cite-text)] hover:bg-[var(--cite-hover)]"
                  onClick={() => setPickerOpen(false)}
                >
                  完成
                </button>
              </div>
            </div>
          ) : null}

          {citedNotes.length > 0 ? (
            <div className="border-t border-[var(--cite-border)] px-2 py-1">
              <div className="flex items-center gap-1 text-[10px] text-[var(--cite-muted)]">
                <Quote size={9} className="shrink-0" />
                <span>本次对话引用 · {citedNotes.length} 篇</span>
              </div>
              <div
                className="cite-chip-list"
                aria-label="本次对话引用的笔记"
              >
                {citedNotes.map((entry) => (
                  <button
                    key={entry.noteId}
                    type="button"
                    className="cite-chip ui-focus"
                    title={`打开并定位：${entry.title}`}
                    onClick={() => openCitation(entry.citation)}
                  >
                    <span className="cite-chip-face">
                      <span className="inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--cite-accent)]" />
                      <span className="truncate">{entry.title}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="rounded-lg border border-[var(--border-default)] bg-[var(--bg-base)] p-1.5 focus-within:border-[var(--accent)] focus-within:ring-2 focus-within:ring-[var(--accent)]/15">
          <textarea
            ref={inputRef}
            id="ai-composer-input"
            data-tour="ai-input"
            value={input}
            rows={1}
            maxLength={8_000}
            onChange={(event) => {
              setInput(event.target.value);
              resizeInput();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                if (event.nativeEvent.isComposing) return;
                event.preventDefault();
                void submit();
              }
            }}
            aria-label="向笔记提问"
            className="max-h-[150px] min-h-[44px] w-full resize-none border-0 bg-transparent px-1.5 py-1 text-[12.5px] leading-relaxed text-[var(--text-primary)] outline-none"
            disabled={!providerReady}
          />
          <div className="ai-chat-toolbar">
            <div className="ai-chat-tools">
              <Button
                size="sm"
                variant="ghost"
                title="根据输入描述或当前笔记内容一键生成流程图/UML"
                icon={<GitBranchPlus size={12} aria-hidden="true" />}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("markweave-open-ai-diagram", {
                      detail: {
                        text: input.trim() || currentNote?.content?.slice(0, 600) || "",
                      },
                    })
                  )
                }
              >
                生成图表
              </Button>
              <Button
                size="sm"
                variant="ghost"
                title="跨多篇笔记综合分析并生成带行级溯源的研报草稿"
                icon={<Sparkles size={12} aria-hidden="true" />}
                onClick={() =>
                  window.dispatchEvent(
                    new CustomEvent("markweave:open-synthesis-studio", {
                      detail: {
                        topic: input.trim(),
                      },
                    })
                  )
                }
              >
                综合研报
              </Button>
            </div>
            <div className="ai-chat-submit">
              <ChatModelPicker disabled={streaming} onOpen={() => setPickerOpen(false)} />
              {streaming ? (
                <Button size="sm" variant="secondary" onClick={stop} icon={<Square size={12} aria-hidden="true" />}>
                  停止
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void submit()}
                  disabled={!input.trim() || !providerReady || (citeScope.mode === "notes" && libraryLoading)}
                  icon={<ArrowUp size={12} aria-hidden="true" />}
                >
                  发送
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
