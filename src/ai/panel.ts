import type { DocumentScope, Passage, SearchDocument } from "../search/passages";
import { toast } from "../ui/components";
import type { TranslationHost } from "./qoder/components/ai/TranslationTab";

export interface AssistantOptions {
  mount: HTMLElement;
  getCurrent: () => SearchDocument | undefined;
  getDocuments: (signal: AbortSignal) => Promise<DocumentScope>;
  openDocument: (document: SearchDocument, passage?: Passage) => void | Promise<void>;
  updateDocument: (id: string, markdown: string) => void;
  openSettings?: () => void;
  saveDocument: () => void | Promise<void>;
  translation: TranslationHost;
}

export interface AssistantHandle {
  sync: (library?: boolean) => void;
  toggle: () => void;
  translate: () => void;
  /** 展开 AI 侧栏并立即发送一条对话问题（供悬浮工具栏与指令工作流联动） */
  ask: (prompt: string) => void;
}

export function bindAssistant(button: HTMLButtonElement, options: AssistantOptions): AssistantHandle {
  let mounted: AssistantHandle | undefined;
  let opening = false;
  const ensureMounted = async () => {
    if (mounted) return mounted;
    if (opening) return undefined;
    opening = true;
    try {
      const { mountAssistant } = await import("./qoder/mount");
      mounted = mountAssistant(button, options);
      return mounted;
    } catch (error) {
      console.error("Unable to load AI panel", error);
      toast("无法加载 AI 助手，请重试。", "error");
      return undefined;
    } finally {
      opening = false;
    }
  };
  const toggle = async () => {
    const handle = await ensureMounted();
    handle?.toggle();
  };
  button.setAttribute("aria-expanded", "false");
  button.addEventListener("click", () => void toggle());
  return {
    sync: (library) => mounted?.sync(library),
    toggle: () => void toggle(),
    translate: () => { void ensureMounted().then(handle => handle?.translate()); },
    ask: (prompt) => {
      void ensureMounted().then((handle) => handle?.ask(prompt));
    },
  };
}
