import type { DocumentScope, Passage, SearchDocument } from "../search/passages";
import { toast } from "../ui/components";

export interface AssistantOptions {
  mount: HTMLElement;
  getCurrent: () => SearchDocument | undefined;
  getDocuments: (signal: AbortSignal) => Promise<DocumentScope>;
  openDocument: (document: SearchDocument, passage?: Passage) => void | Promise<void>;
  updateDocument: (id: string, markdown: string) => void;
  openSettings?: () => void;
  saveDocument: () => void | Promise<void>;
}

export interface AssistantHandle {
  sync: (library?: boolean) => void;
  toggle: () => void;
}

export function bindAssistant(button: HTMLButtonElement, options: AssistantOptions): AssistantHandle {
  let mounted: AssistantHandle | undefined;
  let opening = false;
  button.setAttribute("aria-expanded", "false");
  const toggle = async () => {
    if (mounted) {
      mounted.toggle();
      return;
    }
    if (opening) return;
    opening = true;
    try {
      const { mountAssistant } = await import("./qoder/mount");
      mounted = mountAssistant(button, options);
      mounted.toggle();
    } catch (error) {
      console.error("Unable to load AI panel", error);
      toast("无法加载 AI 助手，请重试。", "error");
    } finally {
      opening = false;
    }
  };
  button.addEventListener("click", () => void toggle());
  return { sync: (library) => mounted?.sync(library), toggle: () => void toggle() };
}
