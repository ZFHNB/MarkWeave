import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { schema } from "../schema";
import {
  buildRelativeMarkdownHref,
  resolveNoteLinkTarget,
  type NoteLinkCandidate,
} from "../../workspace/backlinks";

export const wikilinkKey = new PluginKey("wikilinks");

export interface WikilinkQuery {
  query: string;
  from: number;
  to: number;
}

/** 光标前出现 `[[xxx` 时返回查询片段；代码块内不触发 */
export function detectWikilinkQuery(state: EditorState): WikilinkQuery | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const $from = selection.$from;
  if ($from.parent.type.spec.code) return null;
  if (!$from.parent.inlineContent) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, "\n", "\0");
  const m = /\[\[([^\[\]\n]*)$/.exec(before);
  if (!m) return null;
  return {
    query: m[1],
    from: $from.pos - m[0].length,
    to: $from.pos,
  };
}

export function filterLinkableNotes(notes: readonly NoteLinkCandidate[], query: string, limit = 8): NoteLinkCandidate[] {
  const q = query.trim().toLowerCase();
  const scored = notes
    .map((note) => {
      const title = note.title.toLowerCase();
      const rel = note.relativePath.toLowerCase();
      let score = 0;
      if (!q) score = 1;
      else if (title === q) score = 100;
      else if (title.startsWith(q)) score = 80;
      else if (title.includes(q)) score = 60;
      else if (rel.includes(q)) score = 40;
      return { note, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title, "zh"));
  return scored.slice(0, limit).map((x) => x.note);
}

export interface WikilinkOptions {
  getNotes: () => NoteLinkCandidate[];
  getCurrentDocPath: () => string | null;
  onOpenNoteLink: (href: string) => void;
}

export function isInternalNoteHref(href: string): boolean {
  if (!href) return false;
  if (/^wikilink:\/\//i.test(href)) return true;
  if (/^(?:[a-z][a-z0-9+.-]*:)/i.test(href)) return false;
  return /\.(?:md|markdown)(?:#.*)?$/i.test(href);
}

function summarize(content: string): string {
  const plain = content
    .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(^|\n)\s*#{1,6}\s+/g, "$1")
    .replace(/[*_`>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length > 140 ? `${plain.slice(0, 140)}…` : plain || "（空笔记）";
}

export function createWikilinkPlugin(options: WikilinkOptions): Plugin {
  let popup: HTMLElement | null = null;
  let card: HTMLElement | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | null = null;
  let items: NoteLinkCandidate[] = [];
  let active = 0;
  let match: WikilinkQuery | null = null;
  let activeView: EditorView | null = null;

  const ensurePopup = () => {
    if (popup && document.body.contains(popup)) return popup;
    popup = document.createElement("div");
    popup.className = "md-wikilink-popup";
    popup.setAttribute("role", "listbox");
    popup.setAttribute("contenteditable", "false");
    document.body.appendChild(popup);
    return popup;
  };

  const hidePopup = () => {
    if (popup) popup.style.display = "none";
    items = [];
    match = null;
  };

  const accept = (note: NoteLinkCandidate) => {
    const view = activeView;
    const m = match;
    if (!view || !m) return;
    const href = buildRelativeMarkdownHref(options.getCurrentDocPath(), note);
    let to = m.to;
    // 吞掉紧随其后自动配对产生的 `]`（至多 2 个）
    const after = view.state.doc.textBetween(to, Math.min(view.state.doc.content.size, to + 2), "", "\0");
    const trailing = /^\]{1,2}/.exec(after);
    if (trailing) to += trailing[0].length;
    const mark = schema.marks.link.create({ href });
    const tr = view.state.tr.replaceWith(m.from, to, schema.text(note.title, [mark]));
    tr.removeStoredMark(schema.marks.link);
    view.dispatch(tr);
    hidePopup();
    view.focus();
  };

  const render = () => {
    const el = ensurePopup();
    el.innerHTML = "";
    if (items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "md-wikilink-empty";
      empty.textContent = "没有匹配的笔记";
      el.appendChild(empty);
      return;
    }
    items.forEach((note, idx) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = `md-wikilink-item${idx === active ? " is-active" : ""}`;
      row.setAttribute("role", "option");
      row.innerHTML = `<span class="md-wikilink-title"></span><span class="md-wikilink-path"></span>`;
      (row.querySelector(".md-wikilink-title") as HTMLElement).textContent = note.title;
      (row.querySelector(".md-wikilink-path") as HTMLElement).textContent = note.relativePath || "";
      row.addEventListener("mouseenter", () => {
        active = idx;
        render();
      });
      row.addEventListener("mousedown", (e) => {
        e.preventDefault();
        accept(note);
      });
      el.appendChild(row);
    });
  };

  const position = (view: EditorView, m: WikilinkQuery) => {
    const el = ensurePopup();
    el.style.display = "block";
    if (typeof view.coordsAtPos !== "function") return;
    try {
      const c = view.coordsAtPos(m.to);
      const rect = el.getBoundingClientRect();
      const left = Math.max(8, Math.min(c.left, window.innerWidth - (rect.width || 300) - 8));
      let top = c.bottom + 6;
      if (top + (rect.height || 240) > window.innerHeight - 8) top = Math.max(8, c.top - (rect.height || 240) - 6);
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
    } catch {
      /* jsdom */
    }
  };

  const hideCard = () => {
    if (card) card.style.display = "none";
  };
  const scheduleHideCard = () => {
    if (hideTimer) clearTimeout(hideTimer);
    hideTimer = setTimeout(hideCard, 160);
  };

  const showCard = (anchor: HTMLElement, note: NoteLinkCandidate) => {
    if (hideTimer) clearTimeout(hideTimer);
    if (!card || !document.body.contains(card)) {
      card = document.createElement("div");
      card.className = "md-link-preview-card";
      card.setAttribute("contenteditable", "false");
      card.addEventListener("mouseenter", () => hideTimer && clearTimeout(hideTimer));
      card.addEventListener("mouseleave", scheduleHideCard);
      document.body.appendChild(card);
    }
    card.innerHTML = `<div class="md-link-preview-title"></div><div class="md-link-preview-body"></div><div class="md-link-preview-hint">点击打开该笔记</div>`;
    (card.querySelector(".md-link-preview-title") as HTMLElement).textContent = note.title;
    (card.querySelector(".md-link-preview-body") as HTMLElement).textContent = summarize(note.content);
    card.style.display = "block";
    const r = anchor.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - (cr.width || 300) - 8));
    let top = r.bottom + 6;
    if (top + (cr.height || 120) > window.innerHeight - 8) top = Math.max(8, r.top - (cr.height || 120) - 6);
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  };

  return new Plugin({
    key: wikilinkKey,
    props: {
      handleKeyDown(_view, event) {
        if (!match || !popup || popup.style.display === "none") return false;
        if (event.key === "ArrowDown" && items.length) {
          event.preventDefault();
          active = (active + 1) % items.length;
          render();
          return true;
        }
        if (event.key === "ArrowUp" && items.length) {
          event.preventDefault();
          active = (active - 1 + items.length) % items.length;
          render();
          return true;
        }
        if ((event.key === "Enter" || event.key === "Tab") && items.length) {
          event.preventDefault();
          accept(items[active] ?? items[0]);
          return true;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          hidePopup();
          return true;
        }
        return false;
      },
      handleDOMEvents: {
        click(_view, event) {
          const a = (event.target as HTMLElement | null)?.closest?.("a.md-link") as HTMLAnchorElement | null;
          const href = a?.getAttribute("href") ?? "";
          if (!a || !isInternalNoteHref(href)) return false;
          event.preventDefault();
          hideCard();
          options.onOpenNoteLink(href);
          return true;
        },
        mouseover(_view, event) {
          const a = (event.target as HTMLElement | null)?.closest?.("a.md-link") as HTMLAnchorElement | null;
          const href = a?.getAttribute("href") ?? "";
          if (!a || !isInternalNoteHref(href)) return false;
          const note = resolveNoteLinkTarget(href, options.getCurrentDocPath(), options.getNotes());
          if (note) showCard(a, note);
          return false;
        },
        mouseout(_view, event) {
          if ((event.target as HTMLElement | null)?.closest?.("a.md-link")) scheduleHideCard();
          return false;
        },
      },
    },
    view(editorView) {
      activeView = editorView;
      return {
        update(view, prev) {
          activeView = view;
          if (view.state.doc === prev.doc && view.state.selection.eq(prev.selection)) return;
          const m = detectWikilinkQuery(view.state);
          if (!m) {
            hidePopup();
            return;
          }
          match = m;
          items = filterLinkableNotes(options.getNotes(), m.query);
          active = Math.min(active, Math.max(0, items.length - 1));
          render();
          position(view, m);
        },
        destroy() {
          popup?.remove();
          card?.remove();
          popup = null;
          card = null;
          activeView = null;
        },
      };
    },
  });
}
