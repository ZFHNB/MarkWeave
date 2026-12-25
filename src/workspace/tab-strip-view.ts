import { workspaceIcon } from "../ui/workspace-icons";

type TabView = { id: string; title: string; active: boolean; dirty: boolean };

/** 只增删发生变化的标签，保留滚动位置、焦点和拖拽中的 DOM 节点。 */
export function reconcileTabs(
  strip: HTMLElement,
  tabs: readonly TabView[],
  bind: (element: HTMLElement, close: HTMLButtonElement, id: string) => void,
): HTMLElement | null {
  const ids = new Set(tabs.map(tab => tab.id));
  const existing = new Map<string, HTMLElement>();
  for (const child of strip.querySelectorAll<HTMLElement>(":scope > .ty-tab")) {
    const id = child.dataset.docId!;
    if (ids.has(id)) existing.set(id, child);
    else child.remove();
  }
  let active: HTMLElement | null = null;
  let next = strip.firstElementChild;
  for (const tab of tabs) {
    let el = existing.get(tab.id);
    if (!el) {
      el = document.createElement("div");
      el.className = "ty-tab";
      el.dataset.docId = tab.id;
      el.dataset.pane = strip.dataset.pane!;
      el.draggable = true;
      const label = document.createElement("span");
      label.className = "ty-tab-title";
      const close = document.createElement("button");
      close.type = "button";
      close.className = "ty-tab-close";
      close.title = "关闭标签";
      close.append(workspaceIcon("X", 13));
      el.append(label, close);
      bind(el, close, tab.id);
    }
    const label = el.firstElementChild as HTMLElement;
    if (label.textContent !== tab.title) {
      label.textContent = label.title = tab.title;
      el.lastElementChild!.setAttribute("aria-label", "关闭标签 " + tab.title);
    }
    el.classList.toggle("is-dirty", tab.dirty);
    if (el.classList.contains("active") !== tab.active) {
      el.classList.toggle("active", tab.active);
      if (tab.active) el.setAttribute("aria-current", "page");
      else el.removeAttribute("aria-current");
    }
    if (tab.active) active = el;
    if (el !== next) strip.insertBefore(el, next);
    next = el.nextElementSibling;
  }
  return active;
}
