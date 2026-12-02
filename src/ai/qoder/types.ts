import type { SearchDocument } from "../../search/passages";

export interface Note extends SearchDocument {
  tags: string[];
  pinned: boolean;
  archived: boolean;
  updatedAt: number;
  revision: number;
}

export interface Chunk {
  id: string;
  noteId: string;
  index: number;
  text: string;
  start: number;
  end: number;
  revision: number;
  sourcePage?: number;
}

export interface Citation {
  index: number;
  chunkId: string;
  noteId: string;
  noteTitle: string;
  text: string;
  chunkText?: string;
  start: number;
  end: number;
  sourcePage?: number;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  citations?: Citation[];
  status?: "streaming" | "done" | "stopped" | "error";
  error?: string;
  createdAt: number;
  demo?: boolean;
  finishedAt?: number;
}

export type CiteScope =
  | { mode: "current" }
  | { mode: "notes"; ids: string[] };

export interface ChatSession {
  id: string;
  title: string;
  messages: ChatMessage[];
  citeScope: CiteScope;
  updatedAt: number;
}

export interface RelatedNote {
  note: Note;
  similarity: number;
  reason: string;
}
