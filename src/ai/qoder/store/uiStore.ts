import { create } from "zustand";
import { toast } from "../../../ui/components";
import type { Citation } from "../types";
import { useNotesStore } from "./notesStore";

export type AiTab = "chat" | "translation" | "related" | "graph" | "summary";
export const AI_MIN_WIDTH = 300;
const WIDTH_KEY = "markweave-ai-panel-width";

function panelWidth(): number {
  try {
    return Math.max(AI_MIN_WIDTH, Number(localStorage.getItem(WIDTH_KEY)) || 360);
  } catch {
    return 360;
  }
}

interface UiState {
  aiOpen: boolean;
  aiTab: AiTab;
  aiWidth: number;
  viewportWidth: number;
  settingsOpen: boolean;
  setAiOpen: (open: boolean) => void;
  setAiTab: (tab: AiTab) => void;
  setAiWidth: (width: number) => void;
  setMobileView: (view: "editor" | "ai") => void;
  openSettings: (tab: "ai") => void;
  pushToast: typeof toast;
  requestHighlight: (citation: Citation) => void;
}

export function panelMaxWidth(_panel: "ai", state: UiState): number {
  return Math.max(AI_MIN_WIDTH, Math.min(700, Math.floor(state.viewportWidth * 0.52)));
}

export const useUiStore = create<UiState>()((set, get) => ({
  aiOpen: false,
  aiTab: "chat",
  aiWidth: panelWidth(),
  viewportWidth: typeof window === "undefined" ? 1280 : window.innerWidth,
  settingsOpen: false,
  setAiOpen: (aiOpen) => set({ aiOpen }),
  setAiTab: (aiTab) => set({ aiTab }),
  setAiWidth: (width) => {
    const aiWidth = Math.min(panelMaxWidth("ai", get()), Math.max(AI_MIN_WIDTH, width));
    set({ aiWidth });
    try { localStorage.setItem(WIDTH_KEY, String(aiWidth)); } catch { /* session only */ }
  },
  setMobileView: (view) => {
    if (get().viewportWidth < 780) set({ aiOpen: view === "ai" });
  },
  openSettings: () => set({ settingsOpen: true }),
  pushToast: toast,
  requestHighlight: (citation) => useNotesStore.getState().selectNote(citation.noteId, citation),
}));
