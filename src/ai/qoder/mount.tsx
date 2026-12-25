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
  function setPanelOpen(open: boolean): void {
    if (!open && host.contains(document.activeElement)) button.focus({ preventScroll: true });
    host.inert = !open;
    host.setAttribute("aria-hidden", String(!open));
    host.classList.toggle("is-open", open);
    button.setAttribute("aria-expanded", String(open));
  }

  window.addEventListener("resize", resize);
  resize();
  const initial = useUiStore.getState();
  options.mount.style.setProperty("--ai-width", `${initial.aiWidth}px`);
  setPanelOpen(initial.aiOpen);
  useUiStore.subscribe((state, old) => {
    if (state.aiWidth !== old.aiWidth) options.mount.style.setProperty("--ai-width", `${state.aiWidth}px`);
    if (state.settingsOpen && !old.settingsOpen) {
      if (options.openSettings) {
        options.openSettings();
        useUiStore.setState({ settingsOpen: false });
      } else void openModelSettings();
    }
    if (state.aiOpen === old.aiOpen) return;
    setPanelOpen(state.aiOpen);
    if (state.aiOpen) {
      syncCurrentNote();
      void reloadLibrary();
    } else {
      request?.abort();
    }
  });
  const render = () => root.render(<AiPanel translation={options.translation} />);
  render();
  // 首次使用才创建宿主，先提交收起布局，以便第一次展开也能过渡。
  void host.offsetWidth;
  void useAiStore.getState().refreshProvider();
  return {
    toggle: () => useUiStore.getState().setAiOpen(!useUiStore.getState().aiOpen),
    translate: () => {
      const ui = useUiStore.getState();
      ui.setAiTab("translation");
      ui.setAiOpen(true);
      render();
    },
    ask: (prompt: string) => {
      const ui = useUiStore.getState();
      if (!ui.aiOpen) ui.setAiOpen(true);
      ui.setAiTab("chat");
      syncCurrentNote();
      void reloadLibrary();
      useAiStore.getState().setCiteScope({ mode: "current" });
      void useAiStore.getState().sendQuestion(prompt);
    },
    sync: (library = false) => {
      if (!useUiStore.getState().aiOpen) return;
      if (library) void reloadLibrary();
      if (syncQueued) return;
      syncQueued = true;
      queueMicrotask(() => {
        syncQueued = false;
        syncCurrentNote();
        if (useUiStore.getState().aiTab === "translation") render();
      });
    },
  };
}
