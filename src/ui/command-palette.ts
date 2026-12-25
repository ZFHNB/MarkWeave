import { escapeHtml } from "./components";

export interface CommandItem {
  id: string;
  title: string;
  category: string;
  keywords?: string[];
  shortcut?: string;
  run: () => void | Promise<void>;
  /** 仅在用户用方向键或移动指针选择该项时预览。 */
  onPreview?: () => void;
}

export interface CommandPaletteOptions {
  items: CommandItem[];
  placeholder?: string;
  /** 离开预览且没有执行该项时，恢复打开面板时的外观。 */
  onPreviewEnd?: () => void;
  onCancel?: () => void;
}

function isSubsequence(text: string, pattern: string): boolean {
  if (!pattern) return true;
  let pi = 0;
  for (let i = 0; i < text.length && pi < pattern.length; i += 1) {
    if (text[i] === pattern[pi]) pi += 1;
  }
  return pi === pattern.length;
}

export function filterCommandItems(
  items: readonly CommandItem[],
  query: string
): CommandItem[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return [...items];

  const tokens = trimmed.split(/\s+/).filter(Boolean);
  const scored: Array<{ item: CommandItem; score: number; index: number }> = [];

  items.forEach((item, index) => {
    const title = item.title.toLowerCase();
    const category = item.category.toLowerCase();
    const keywords = (item.keywords ?? []).join(" ").toLowerCase();

    let total = 0;
    let allMatched = true;
    for (const tok of tokens) {
      let tokenScore = 0;
      if (title === tok) tokenScore = 150;
      else if (title.startsWith(tok)) tokenScore = 110;
      else if (title.includes(tok)) tokenScore = 70;
      else if (keywords.includes(tok)) tokenScore = 45;
      else if (category.includes(tok)) tokenScore = 30;
      else if (isSubsequence(title, tok) || isSubsequence(keywords, tok)) tokenScore = 12;

      if (tokenScore === 0) {
        allMatched = false;
        break;
      }
      total += tokenScore;
    }

    if (allMatched) {
      scored.push({ item, score: total, index });
    }
  });

  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  return scored.map((entry) => entry.item);
}

let activeCloseHandle: ((invokeCancel: boolean) => void) | null = null;

export function isCommandPaletteOpen(): boolean {
  return activeCloseHandle !== null;
}

export function closeActiveCommandPalette(): void {
  activeCloseHandle?.(true);
}

export function openCommandPalette(options: CommandPaletteOptions): { close: () => void } {
  if (activeCloseHandle) {
    activeCloseHandle(false);
  }

  const restoreFocusTarget = document.activeElement as HTMLElement | null;
  const overlay = document.createElement("div");
  overlay.className = "ty-cmd-palette-overlay";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "全局命令面板");

  overlay.innerHTML = `
    <div class="ty-cmd-palette-card">
      <div class="ty-cmd-palette-header">
        <span class="ty-cmd-palette-prompt">&gt;</span>
        <input type="text" class="ty-cmd-palette-input" placeholder="${escapeHtml(
          options.placeholder ?? "输入命令名称或关键词搜索（如 导出、主题、AI、目录）…"
        )}" aria-label="搜索命令" />
      </div>
      <div class="ty-cmd-palette-list" role="listbox"></div>
      <div class="ty-cmd-palette-footer">
        <span>↑ ↓ 选择</span>
        <span>回车 执行</span>
        <span>Esc 取消并恢复</span>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  const input = overlay.querySelector<HTMLInputElement>(".ty-cmd-palette-input")!;
  const listEl = overlay.querySelector<HTMLElement>(".ty-cmd-palette-list")!;

  let filtered: CommandItem[] = [...options.items];
  let activeIndex = 0;
  let closed = false;
  let composing = false;
  let previewed: CommandItem | undefined;

  // Highlighting the first search result is independent of explicitly previewing it.
  const preview = (item?: CommandItem) => {
    const next = item?.onPreview ? item : undefined;
    if (next === previewed) return;
    previewed = next;
    if (next) next.onPreview?.();
    else options.onPreviewEnd?.();
  };

  const close = (invokeCancel = false) => {
    if (closed) return;
    closed = true;
    if (activeCloseHandle === close) activeCloseHandle = null;
    document.removeEventListener("keydown", onKeyDown, true);
    overlay.remove();
    preview();
    if (invokeCancel) options.onCancel?.();
    restoreFocusTarget?.focus?.();
  };

  activeCloseHandle = close;

  const executeItem = (item: CommandItem | undefined) => {
    if (!item || composing || closed) return;
    // Committing the preview must not briefly switch back to the old theme.
    if (item === previewed) previewed = undefined;
    close(false);
    void item.run();
  };

  const renderList = () => {
    listEl.innerHTML = "";
    if (filtered.length === 0) {
      const empty = document.createElement("div");
      empty.className = "ty-cmd-palette-empty";
      empty.textContent = "未找到匹配的命令";
      listEl.appendChild(empty);
      return;
    }

    activeIndex = Math.max(0, Math.min(activeIndex, filtered.length - 1));

    filtered.forEach((item, idx) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `ty-cmd-palette-item${idx === activeIndex ? " is-active" : ""}`;
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(idx === activeIndex));

      const cat = document.createElement("span");
      cat.className = "ty-cmd-palette-cat";
      cat.textContent = item.category;

      const title = document.createElement("span");
      title.className = "ty-cmd-palette-title";
      title.textContent = item.title;

      row.append(cat, title);

      if (item.shortcut) {
        const kbd = document.createElement("kbd");
        kbd.className = "ty-cmd-palette-kbd";
        kbd.textContent = item.shortcut;
        row.appendChild(kbd);
      }

      // Rebuilding the list under a stationary cursor can fire mouseenter.
      row.addEventListener("pointermove", (event) => {
        if (composing || event.pointerType === "touch") return;
        if (activeIndex !== idx) {
          activeIndex = idx;
          updateActiveHighlight();
        }
        preview(item);
      });

      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        executeItem(item);
      });

      listEl.appendChild(row);
    });
  };

  const updateActiveHighlight = () => {
    const rows = Array.from(listEl.querySelectorAll<HTMLElement>(".ty-cmd-palette-item"));
    rows.forEach((row, idx) => {
      const active = idx === activeIndex;
      row.classList.toggle("is-active", active);
      row.setAttribute("aria-selected", String(active));
      if (active) row.scrollIntoView?.({ block: "nearest" });
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (closed || composing || event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
      return;
    }
    if ((event.key === "ArrowDown" || event.key === "ArrowUp") && filtered.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      const step = event.key === "ArrowDown" ? 1 : -1;
      activeIndex = (activeIndex + step + filtered.length) % filtered.length;
      updateActiveHighlight();
      preview(filtered[activeIndex]);
      return;
    }
    if (event.key === "Enter" && filtered.length > 0) {
      event.preventDefault();
      event.stopPropagation();
      executeItem(filtered[activeIndex]);
    }
  };

  const refreshResults = () => {
    preview();
    filtered = filterCommandItems(options.items, input.value);
    activeIndex = 0;
    renderList();
    listEl.scrollTop = 0;
  };

  input.addEventListener("compositionstart", () => {
    composing = true;
    preview();
  });
  input.addEventListener("compositionend", () => {
    composing = false;
    refreshResults();
  });
  input.addEventListener("input", (event) => {
    if (!composing && !(event as InputEvent).isComposing) refreshResults();
  });

  overlay.addEventListener("mousedown", (e) => {
    if (e.target === overlay) {
      e.preventDefault();
      close(true);
    }
  });

  document.addEventListener("keydown", onKeyDown, true);
  renderList();
  input.focus();

  return {
    close: () => close(false),
  };
}
