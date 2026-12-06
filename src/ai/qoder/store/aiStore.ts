import { create } from "zustand";
import type {
  ChatMessage,
  ChatSession,
  CiteScope,
  Note,
  RelatedNote,
} from "../types";
import { syncCurrentNote, useNotesStore } from "./notesStore";
import { useSettingsStore } from "./settingsStore";
import { uid, toErrorText } from "../lib/utils";
import {
  resolveProvider,
  type ProviderKind,
} from "../ai/providers";
import {
  buildCitations,
  buildLocalFallbackAnswer,
  extractiveSummary,
  isSummaryIntent,
  prepareRagMessages,
  prepareSummaryMessages,
} from "../ai/rag";
import { conversationHistory, relatedNotes, retrieveConversationChunks } from "../ai/retrieval";
import { boundedChatHistory, loadChatHistory, saveChatHistory } from "./chat-history";

export type SummaryLength = "short" | "medium" | "long";
export type SummaryStatus = "idle" | "loading" | "streaming" | "done" | "error";
export type RelatedStatus = "idle" | "loading" | "done" | "error";

interface AiState {
  messages: ChatMessage[];
  activeSessionId: string;
  sessions: ChatSession[];
  historySaved: boolean;
  streaming: boolean;
  chatPhase: "idle" | "preparing" | "retrieving" | "waiting" | "generating";
  citeScope: CiteScope;
  providerKind: ProviderKind | null;
  providerLabel: string;
  providerDetail: string;
  providerReady: boolean;

  related: RelatedNote[];
  relatedStatus: RelatedStatus;
  relatedFor: string | null;

  summary: string;
  summaryStatus: SummaryStatus;
  summaryLength: SummaryLength;
  summaryForNote: string | null;
  summaryError: string;
  summaryIsDemo: boolean;

  sendQuestion: (question: string) => Promise<void>;
  stop: () => void;
  retry: (assistantMessageId: string) => Promise<void>;
  clearChat: () => void;
  newChat: () => void;
  openSession: (id: string) => void;
  deleteSession: (id: string) => void;
  setCiteScope: (scope: CiteScope) => void;
  addCiteNote: (noteId: string) => void;
  refreshProvider: (probe?: boolean) => Promise<void>;

  loadRelated: (note: Note) => Promise<void>;
  clearRelated: () => void;

  generateSummary: (note: Note, length: SummaryLength) => Promise<void>;
  stopSummary: () => void;
  clearSummary: () => void;
}

let activeChat: AbortController | null = null;
let activeSummary: AbortController | null = null;
let relatedToken = 0;
let summaryToken = 0;
let providerToken = 0;

function visibleNotes(): Note[] {
  return useNotesStore.getState().notes.filter((note) => !note.archived);
}

function citeNotes(scope: CiteScope): Note[] {
  syncCurrentNote();
  if (scope.mode === "current") {
    const current = useNotesStore.getState();
    const note = current.notes.find((n) => n.id === current.currentNoteId);
    return note ? [note] : [];
  }
  const wanted = new Set(scope.ids);
  return visibleNotes().filter((note) => wanted.has(note.id));
}

function appendAssistantPatch(
  messages: ChatMessage[],
  id: string,
  patch: Partial<ChatMessage>,
): ChatMessage[] {
  return messages.map((message) =>
    message.id === id ? { ...message, ...patch } : message,
  );
}

export const useAiStore = create<AiState>()((set, get) => {
  const restored = loadChatHistory();
  const initialId = restored.activeId ?? restored.sessions[0]?.id ?? uid("chat");
  const initialSession = restored.sessions.find(({ id }) => id === initialId);

  function persist(sessions: ChatSession[], activeId: string): void {
    const history = boundedChatHistory(activeId, sessions);
    set({ sessions: history.sessions, historySaved: saveChatHistory(history) });
  }

  function checkpoint(): void {
    const { activeSessionId, messages, sessions, citeScope } = get();
    if (!messages.length) return;
    const previous = sessions.find(({ id }) => id === activeSessionId);
    const title = previous?.title || messages.find(({ role }) => role === "user")?.content.trim().replace(/\s+/g, " ").slice(0, 60);
    const current = { id: activeSessionId, title: title || "新对话", messages, citeScope, updatedAt: Date.now() };
    persist([current, ...sessions.filter(({ id }) => id !== activeSessionId)], activeSessionId);
  }

  function switchSession(session?: ChatSession): void {
    if (get().streaming) get().stop();
    const activeSessionId = session?.id ?? uid("chat");
    set({
      activeSessionId,
      messages: session?.messages ?? [],
      citeScope: session?.citeScope ?? { mode: "current" },
      streaming: false,
      chatPhase: "idle",
    });
    persist(get().sessions, activeSessionId);
  }

  async function runQuestion(
    question: string,
    options: { retryId?: string; history?: ChatMessage[] } = {},
  ): Promise<void> {
    const trimmed = question.trim().slice(0, 8_000);
    if (!trimmed || get().streaming) return;

    const controller = new AbortController();
    activeChat = controller;
    const isCurrent = () => activeChat === controller && !controller.signal.aborted;
    const history = options.history ?? get().messages;
    const citeScope = get().citeScope;
    const scoped = citeNotes(citeScope);
    const assistantId = options.retryId ?? uid("msg");
    const assistant: ChatMessage = {
      id: assistantId,
      role: "assistant",
      content: "",
      createdAt: Date.now(),
      status: "streaming",
    };
    set((state) => ({
      messages: options.retryId
        ? state.messages.map((message) => message.id === assistantId ? assistant : message)
        : [...state.messages, {
            id: uid("msg"), role: "user", content: trimmed,
            createdAt: Date.now(), status: "done",
          }, assistant],
      streaming: true,
      chatPhase: "preparing",
    }));
    checkpoint();

    const patch = (update: Partial<ChatMessage>) => {
      if (!isCurrent()) return;
      set((state) => ({ messages: appendAssistantPatch(state.messages, assistantId, update) }));
    };
    let answer = "";
    try {
      const resolution = await resolveProvider(useSettingsStore.getState().providerMode);
      if (!isCurrent()) return;
      if (!resolution.provider) throw new Error(`${resolution.label}：${resolution.detail}`);
      const provider = resolution.provider;
      patch({ demo: provider.kind === "demo" });

      if (scoped.length === 0) {
        patch({
          content: citeScope.mode === "notes" && citeScope.ids.length === 0
            ? "还没有选择要引用的笔记。点面板底部的「引用」勾选几篇，或切回「当前笔记」。"
            : "还没有可引用的笔记。可以新建一篇笔记，或在底部的「引用」中选择其他笔记。",
          status: "done",
        });
        return;
      }
      if (scoped.every((note) => !note.content.trim())) {
        patch({ content: "引用的笔记还没有内容。先写点内容，或在底部的「引用」中换成其他笔记再提问。", status: "done" });
        return;
      }

      set({ chatPhase: "retrieving" });
      const recent = conversationHistory(history, scoped);
      const chunks = await retrieveConversationChunks(trimmed, scoped, recent, controller.signal);
      if (!isCurrent()) return;

      // 本地模式：若提问属于「总结/概览/大纲」类指令，直接桥接本地抽取式摘要引擎并返回可点击引用
      if (provider.kind === "demo" && isSummaryIntent(trimmed)) {
        const fallback = buildLocalFallbackAnswer(trimmed, scoped, chunks);
        if (fallback) {
          patch({
            content: fallback.content,
            citations: fallback.citations,
            status: "done",
          });
          return;
        }
      }

      if (chunks.length === 0) {
        patch({
          content: "在引用的笔记中未找到相关内容。可以换个说法，或在底部的「引用」中增加几篇笔记。",
          status: "done",
        });
        return;
      }
      const noteMap = new Map(scoped.map((note) => [note.id, note]));
      const prepared = provider.kind === "demo"
        ? { messages: [], citations: buildCitations(chunks, noteMap) }
        : prepareRagMessages(trimmed, chunks, noteMap, recent);
      patch({ citations: prepared.citations });

      set({ chatPhase: "waiting" });
      for await (const piece of provider.stream(prepared.messages, {
        signal: controller.signal,
        citations: prepared.citations,
      })) {
        if (!isCurrent()) return;
        if (!piece) continue;
        answer += piece;
        if (answer.length > 80_000) throw new Error("回答超过长度限制。");
        patch({ content: answer });
        if (get().chatPhase !== "generating") set({ chatPhase: "generating" });
      }
      if (!isCurrent()) return;
      if (!answer.trim()) throw new Error("AI 服务没有返回内容，请稍后重试。");
      patch({ status: "done" });
    } catch (error) {
      const hint = error && typeof error === "object" && "hint" in error
        ? String((error as { hint?: string }).hint ?? "") : "";
      const text = toErrorText(error);
      patch({ content: answer, status: "error", error: hint ? `${text}\n${hint}` : text });
    } finally {
      if (isCurrent()) {
        patch({ finishedAt: Date.now() });
        activeChat = null;
        set({ streaming: false, chatPhase: "idle" });
        checkpoint();
      }
    }
  }

  return {
    messages: initialSession?.messages ?? [],
    activeSessionId: initialId,
    sessions: restored.sessions,
    historySaved: true,
    streaming: false,
    chatPhase: "idle",
    citeScope: initialSession?.citeScope ?? { mode: "current" },
    providerKind: null,
    providerLabel: "检测中",
    providerDetail: "",
    providerReady: false,

    related: [],
    relatedStatus: "idle",
    relatedFor: null,

    summary: "",
    summaryStatus: "idle",
    summaryLength: "medium",
    summaryForNote: null,
    summaryError: "",
    summaryIsDemo: false,

    sendQuestion: (question) => runQuestion(question),

    stop: () => {
      activeChat?.abort();
      activeChat = null;
      set((state) => ({
        messages: state.messages.map((message) => message.status === "streaming"
          ? { ...message, status: "stopped", finishedAt: Date.now() } : message),
        streaming: false,
        chatPhase: "idle",
      }));
      checkpoint();
    },

    retry: async (assistantMessageId) => {
      if (get().streaming) return;
      const messages = get().messages;
      const index = messages.findIndex((message) => message.id === assistantMessageId);
      if (index < 0) return;
      let userIndex = -1;
      for (let i = index - 1; i >= 0; i -= 1) {
        if (messages[i].role === "user") {
          userIndex = i;
          break;
        }
      }
      if (userIndex < 0) return;
      const question = messages[userIndex].content;
      const history = messages.slice(0, userIndex);
      await runQuestion(question, { retryId: assistantMessageId, history });
    },

    newChat: () => switchSession(),

    openSession: (id) => {
      if (id === get().activeSessionId) return;
      const session = get().sessions.find((item) => item.id === id);
      if (session) switchSession(session);
    },

    deleteSession: (id) => {
      if (id === get().activeSessionId) {
        activeChat?.abort();
        activeChat = null;
        const activeSessionId = uid("chat");
        set({ activeSessionId, messages: [], streaming: false, chatPhase: "idle", citeScope: { mode: "current" } });
      }
      const { activeSessionId, sessions } = get();
      persist(sessions.filter((session) => session.id !== id), activeSessionId);
    },

    clearChat: () => get().deleteSession(get().activeSessionId),

    setCiteScope: (citeScope) => {
      set({ citeScope });
      if (!get().streaming) checkpoint();
    },

    addCiteNote: (noteId) => {
      const scope = get().citeScope;
      if (scope.mode === "notes") {
        if (scope.ids.includes(noteId)) return;
        get().setCiteScope({ mode: "notes", ids: [...scope.ids, noteId] });
        return;
      }
      get().setCiteScope({ mode: "notes", ids: [noteId] });
    },

    refreshProvider: async (probe = false) => {
      const token = ++providerToken;
      const settings = useSettingsStore.getState();
      const resolution = await resolveProvider(settings.providerMode, { probe });
      if (token !== providerToken) return;
      set({
        providerKind: resolution.kind,
        providerLabel: resolution.label,
        providerDetail: resolution.detail,
        providerReady: resolution.provider !== null,
      });
    },

    loadRelated: async (note) => {
      const token = ++relatedToken;
      if (!note.content.trim()) {
        set({ related: [], relatedStatus: "done", relatedFor: note.id });
        return;
      }
      set({ relatedStatus: "loading", relatedFor: note.id });
      try {
        const results = await relatedNotes(note, useNotesStore.getState().notes, 4);
        if (token !== relatedToken) return;
        set({ related: results, relatedStatus: "done" });
      } catch {
        if (token !== relatedToken) return;
        set({ related: [], relatedStatus: "error" });
      }
    },

    clearRelated: () => {
      relatedToken += 1;
      set({ related: [], relatedStatus: "idle", relatedFor: null });
    },

    generateSummary: async (note, length) => {
      activeSummary?.abort();
      const token = ++summaryToken;
      if (!note.content.trim()) {
        set({
          summary: "这篇笔记还没有内容，暂时无法生成摘要。",
          summaryStatus: "done",
          summaryForNote: note.id,
          summaryLength: length,
          summaryError: "",
          summaryIsDemo: false,
        });
        return;
      }
      set({
        summary: "",
        summaryStatus: "loading",
        summaryForNote: note.id,
        summaryLength: length,
        summaryError: "",
        summaryIsDemo: false,
      });

      const controller = new AbortController();
      activeSummary = controller;
      let text = "";
      try {
        const resolution = await resolveProvider(useSettingsStore.getState().providerMode);
        if (token !== summaryToken) return;
        if (!resolution.provider || resolution.kind === "demo") {
          set({ summary: extractiveSummary(note, length), summaryStatus: "done", summaryIsDemo: true });
          return;
        }
        set({ summaryStatus: "streaming" });
        for await (const piece of resolution.provider.stream(
          prepareSummaryMessages(note, length),
          { signal: controller.signal },
        )) {
          text += piece;
          if (text.length > 40_000) throw new Error("摘要超过长度限制。");
          if (token !== summaryToken) return;
          set({ summary: text, summaryStatus: "streaming" });
        }
        if (token !== summaryToken) return;
        if (!text.trim()) throw new Error("AI 服务没有返回摘要内容");
        set({ summary: text, summaryStatus: "done" });
      } catch (error) {
        if (token !== summaryToken) return;
        if (controller.signal.aborted) {
          set({ summaryStatus: text ? "done" : "idle" });
        } else {
          set({
            summaryStatus: "error",
            summaryError: toErrorText(error),
          });
        }
      } finally {
        if (activeSummary === controller) activeSummary = null;
      }
    },

    stopSummary: () => {
      summaryToken += 1;
      activeSummary?.abort();
      activeSummary = null;
      set({ summaryStatus: get().summary ? "done" : "idle" });
    },

    clearSummary: () => {
      summaryToken += 1;
      activeSummary?.abort();
      set({
        summary: "",
        summaryStatus: "idle",
        summaryError: "",
        summaryForNote: null,
        summaryIsDemo: false,
      });
    },
  };
});
