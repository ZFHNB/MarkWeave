import type { ChatMessage, ChatSession, CiteScope } from "../types";

const HISTORY_KEY = "markweave-ai-chat-history-v1";
const MAX_SESSIONS = 20;
const MAX_TURNS = 20;
const MAX_STORAGE_CHARS = 1_200_000;

export interface ChatHistory {
  activeId?: string;
  sessions: ChatSession[];
}

function readScope(value: unknown): CiteScope {
  const scope = value as Partial<{ mode: string; ids: unknown[] }> | null;
  return scope?.mode === "notes" && Array.isArray(scope.ids)
    ? { mode: "notes", ids: scope.ids.filter((id): id is string => typeof id === "string") }
    : { mode: "current" };
}

export function loadChatHistory(): ChatHistory {
  try {
    const data = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? "{}") as Partial<ChatHistory>;
    if (!Array.isArray(data.sessions)) return { sessions: [] };
    const sessions = data.sessions.slice(0, MAX_SESSIONS).filter((session) =>
      session && typeof session.id === "string" && typeof session.title === "string" &&
      Number.isFinite(new Date(session.updatedAt).getTime()) && Array.isArray(session.messages) && session.messages.length > 0 &&
      session.messages.every((message) => typeof message?.id === "string" &&
        (message.role === "user" || message.role === "assistant") && typeof message.content === "string" &&
        (message.citations === undefined || Array.isArray(message.citations) && message.citations.every((citation) =>
          typeof citation?.noteId === "string" && typeof citation.noteTitle === "string" &&
          typeof citation.text === "string" && typeof citation.chunkId === "string" &&
          Number.isFinite(citation.start) && Number.isFinite(citation.end) &&
          (citation.chunkText === undefined || typeof citation.chunkText === "string") &&
          (citation.sourcePage === undefined || Number.isFinite(citation.sourcePage))))),
    ).map((session) => ({
      ...session,
      citeScope: readScope(session.citeScope),
      messages: session.messages.map((message): ChatMessage => message.status === "streaming"
        ? { ...message, status: "stopped" } : message),
    }));
    return { activeId: typeof data.activeId === "string" ? data.activeId : undefined, sessions };
  } catch {
    return { sessions: [] };
  }
}

export function boundedChatHistory(activeId: string, sessions: ChatSession[]): ChatHistory {
  const recent = sessions.slice(0, MAX_SESSIONS).map((session) => ({
    ...session,
    messages: session.messages.slice(-MAX_TURNS * 2),
  }));
  while (JSON.stringify({ activeId, sessions: recent }).length > MAX_STORAGE_CHARS) {
    if (recent.length > 1) recent.pop();
    else if (recent[0]?.messages.length > 2) recent[0].messages = recent[0].messages.slice(2);
    else break;
  }
  return { activeId, sessions: recent };
}

export function saveChatHistory(history: ChatHistory): boolean {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    return true;
  } catch {
    return false;
  }
}
