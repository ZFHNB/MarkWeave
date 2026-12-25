import { create } from "zustand";
import type { Passage, SearchDocument } from "../../../search/passages";
import type { Citation, CiteScope, Note } from "../types";

export interface NoteBridge {
  current: () => SearchDocument | undefined;
  open: (document: SearchDocument, passage?: Passage) => void | Promise<void>;
  update: (id: string, markdown: string) => void;
  save: () => void | Promise<void>;
}

let bridge: NoteBridge | undefined;
export const setNoteBridge = (next: NoteBridge) => { bridge = next; };

export function toNote(document: SearchDocument, previous?: Note): Note {
  const changed = previous?.content !== document.content;
  return {
    ...document,
    id: document.path?.replace(/\\/g, "/") ?? document.id,
    tags: [...(document.tags ?? [])],
    archived: document.archived ?? false,
    pinned: document.pinned ?? false,
    updatedAt: document.updatedAt ?? previous?.updatedAt ?? Date.now(),
    revision: changed ? (previous?.revision ?? 0) + 1 : previous?.revision ?? 1,
  };
}

// Resolve the same live selection for the chips, picker and next model request.
// A current-note scope follows tabs until the user edits the selection.
export function notesForScope(scope: CiteScope, notes: Note[], currentNoteId: string | null): Note[] {
  if (scope.mode === "current") {
    const current = notes.find(note => note.id === currentNoteId);
    return current ? [current] : [];
  }
  const selected = new Set(scope.ids);
  return notes.filter(note => !note.archived && selected.has(note.id));
}

interface NoteState {
  notes: Note[];
  currentNoteId: string | null;
  libraryRevision: number;
  libraryLoading: boolean;
  saveState: "idle" | "error";
  selectNote: (id: string, citation?: Citation) => void;
  updateContent: (id: string, markdown: string) => void;
  saveNow: () => Promise<void>;
}

export const useNotesStore = create<NoteState>()((set, get) => ({
  notes: [],
  currentNoteId: null,
  libraryRevision: 0,
  libraryLoading: false,
  saveState: "idle",
  selectNote: (id, citation) => {
    const note = get().notes.find((item) => item.id === id);
    if (!note) return;
    const passage = citation ? {
      document: note,
      start: citation.start,
      end: citation.end,
      text: citation.chunkText ?? citation.text,
      highlight: true,
    } : undefined;
    void bridge?.open(note, passage);
  },
  updateContent: (id, markdown) => {
    const current = bridge?.current();
    if (!current || toNote(current).id !== id) return;
    bridge?.update(current.id, markdown);
    syncCurrentNote();
  },
  saveNow: async () => {
    try {
      await bridge?.save();
      set({ saveState: "idle" });
    } catch {
      set({ saveState: "error" });
    }
  },
}));

export function syncCurrentNote(): void {
  const state = useNotesStore.getState();
  const current = bridge?.current();
  if (!current) {
    if (state.currentNoteId) useNotesStore.setState({ currentNoteId: null });
    return;
  }
  const id = current.path?.replace(/\\/g, "/") ?? current.id;
  const previous = state.notes.find((item) => item.id === id);
  if (state.currentNoteId === id && previous?.content === current.content &&
      previous.title === current.title && previous.archived === (current.archived ?? false)) return;
  const note = toNote(current, previous);
  useNotesStore.setState({
    currentNoteId: id,
    notes: previous ? state.notes.map((item) => item.id === id ? note : item) : [note, ...state.notes],
  });
}

export function replaceLibrary(documents: SearchDocument[]): void {
  const old = new Map(useNotesStore.getState().notes.map((item) => [item.id, item]));
  const notes = new Map<string, Note>();
  for (const document of documents) {
    const id = document.path?.replace(/\\/g, "/") ?? document.id;
    notes.set(id, toNote(document, old.get(id)));
  }
  useNotesStore.setState((state) => ({ notes: [...notes.values()], libraryRevision: state.libraryRevision + 1 }));
  syncCurrentNote();
}
