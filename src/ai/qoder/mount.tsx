import { createRoot } from "react-dom/client";
import type { AssistantOptions, AssistantHandle } from "../panel";
import { alertDialog, toast } from "../../ui/components";
import { AiPanel } from "./components/ai/AiPanel";
import { useAiStore } from "./store/aiStore";
import { replaceLibrary, setNoteBridge, syncCurrentNote, useNotesStore } from "./store/notesStore";
import { panelMaxWidth, useUiStore } from "./store/uiStore";
import { chunkDocument } from "../../search/passages";
import { semanticIndex } from "../../search/semantic-index";
import { openModelSettings } from "./model-settings";
import "../panel.css";

export function mountAssistant(button: HTMLButtonElement, options: AssistantOptions): AssistantHandle {
  const host = document.createElement("div");
  host.className = "mw-ai-host";
  host.id = "markweave-ai-sidebar";
  host.hidden = true;
  options.mount.append(host);
  button.setAttribute("aria-controls", host.id);
  const root = createRoot(host);
  setNoteBridge({
    current: options.getCurrent,
    open: async (document, passage) => {
      try {
        await options.openDocument(document, passage);
      } catch (error) {
        await alertDialog(error instanceof Error ? error.message : "无法读取文档。", "打开引用");
      }
    },
    update: options.updateDocument,
    save: options.saveDocument,
  });
  let request: AbortController | undefined;
  let syncQueued = false;

  async function reloadLibrary(): Promise<void> {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    useNotesStore.setState({ libraryLoading: true });
    replaceLibrary([]);
    try {
      const scope = await options.getDocuments(controller.signal);
      if (controller.signal.aborted) return;
      replaceLibrary(scope.documents);
      semanticIndex.setCorpus(scope.documents.map(chunkDocument));
      if (scope.skipped) toast(`${scope.skipped} 篇文档因读取失败或文件大小未纳入 AI 检索。`, "info");
    } catch {
      if (!controller.signal.aborted) toast("无法读取笔记库，仍可使用当前文档。", "error");
    } finally {
      if (request === controller) useNotesStore.setState({ libraryLoading: false });
    }
  }

  function resize(): void {
    useUiStore.setState((state) => {
      const next = { ...state, viewportWidth: window.innerWidth };
      return { viewportWidth: next.viewportWidth, aiWidth: Math.min(next.aiWidth, panelMaxWidth("ai", next)) };
    });
  }
  window.addEventListener("resize", resize);
  resize();
  useUiStore.subscribe((state, old) => {
    if (state.settingsOpen && !old.settingsOpen) {
      if (options.openSettings) {
        options.openSettings();
        useUiStore.setState({ settingsOpen: false });
      } else void openModelSettings();
    }
    if (state.aiOpen === old.aiOpen) return;
    host.hidden = !state.aiOpen;
    button.setAttribute("aria-expanded", String(state.aiOpen));
    if (state.aiOpen) {
      syncCurrentNote();
      void reloadLibrary();
    } else {
      request?.abort();
      button.focus();
    }
  });
  root.render(<AiPanel />);
  void useAiStore.getState().refreshProvider();
  return {
    toggle: () => useUiStore.getState().setAiOpen(!useUiStore.getState().aiOpen),
    sync: (library = false) => {
      if (!useUiStore.getState().aiOpen) return;
      if (library) void reloadLibrary();
      if (syncQueued) return;
      syncQueued = true;
      queueMicrotask(() => {
        syncQueued = false;
        syncCurrentNote();
      });
    },
  };
}
