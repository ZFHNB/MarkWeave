import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import type { ResolvedPos } from "prosemirror-model";
import type { EditorView } from "prosemirror-view";
import { INSERT_CATALOG, type InsertActionId } from "../insert-catalog";
import { insertBlockAtPos } from "../commands/editing";
import { schema } from "../schema";

export const slashMenuKey = new PluginKey("slash-menu");

export type SlashActionId =
  | InsertActionId
  | "mermaid_sequence"
  | "mermaid_er"
  | "mermaid_gantt";

export interface SlashEntry {
  id: SlashActionId;
  label: string;
  description: string;
  shortcut?: string;
  keywords: string[];
  icon: string;
  group: "common" | "diagram" | "structure";
  mermaidCode?: string;
}

const DIAGRAM_PRESET_ENTRIES: SlashEntry[] = [
  {
    id: "mermaid_sequence",
    label: "Mermaid 时序图",
    description: "模块与接口调用交互时序图",
    keywords: ["sequence", "shixutu", "mermaid", "时序图", "调用"],
    icon: "⇄",
    group: "diagram",
    mermaidCode: `sequenceDiagram
    participant U as 用户界面
    participant S as 核心服务
    participant DB as 存储引擎
    U->>S: 发起请求
    S->>DB: 读取/写入状态
    DB-->>S: 返回结果
    S-->>U: 刷新界面`,
  },
  {
    id: "mermaid_er",
    label: "Mermaid ER 数据模型图",
    description: "实体关系与字段结构图",
    keywords: ["er", "erd", "entity", "mermaid", "实体", "数据库"],
    icon: "⊞",
    group: "diagram",
    mermaidCode: `erDiagram
    NOTE ||--o{ TAG : contains
    NOTE {
      string id
      string title
    }
    TAG {
      string name
    }`,
  },
  {
    id: "mermaid_gantt",
    label: "Mermaid 甘特图",
    description: "阶段排期与里程碑时间线",
    keywords: ["gantt", "timeline", "mermaid", "甘特图", "排期"],
    icon: "▤",
    group: "diagram",
    mermaidCode: `gantt
    title 项目交付排期
    dateFormat  YYYY-MM-DD
    section 设计与核心
    架构设计       :a1, 2026-01-01, 5d
    功能开发       :after a1, 10d
    section 验收发布
    质量测试       :5d`,
  },
];

export const SLASH_ENTRIES: SlashEntry[] = [
  ...INSERT_CATALOG.filter((e) => e.id !== "mermaid"),
  ...INSERT_CATALOG.filter((e) => e.id === "mermaid"),
  ...DIAGRAM_PRESET_ENTRIES,
];

export interface SlashMatch {
  query: string;
  slashPos: number;
  cursorPos: number;
}

/** 在空白段落行首或空格后识别 `/指令` 输入片段；避免误触 URL 内的斜杠 */
export function detectSlashQuery(state: EditorState): SlashMatch | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const $from: ResolvedPos = selection.$from;
  if ($from.parent.type.name !== "paragraph") return null;
  if ($from.parent.type.spec.code) return null;

  const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\0");
  const m = /(?:^|\s)(\/([^\s/]*))$/.exec(textBefore);
  if (!m) return null;

  const slashToken = m[1];
  const query = m[2] ?? "";
  const slashPos = $from.pos - slashToken.length;
  return {
    query,
    slashPos,
    cursorPos: $from.pos,
  };
}

/** 按关键词与拼音/中文标题过滤 `/` 指令列表 */
export function filterSlashEntries(query: string): SlashEntry[] {
  const q = query.trim().toLowerCase();
  if (!q) return SLASH_ENTRIES;

  const scored: { entry: SlashEntry; score: number }[] = [];
  for (const entry of SLASH_ENTRIES) {
    const label = entry.label.toLowerCase();
    const id = entry.id.toLowerCase();
    const desc = entry.description.toLowerCase();
    let score = 0;
    if (id.startsWith(q) || label.startsWith(q)) score = 100;
    else if (entry.keywords.some((k) => k.toLowerCase().startsWith(q))) score = 80;
    else if (label.includes(q) || id.includes(q) || entry.keywords.some((k) => k.toLowerCase().includes(q))) score = 50;
    else if (desc.includes(q)) score = 20;
    if (score > 0) scored.push({ entry, score });
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.entry);
}

export interface SlashMenuOptions {
  onExecute: (action: InsertActionId, blockPos?: number) => void;
  allowMwCanvas?: boolean;
}

export function createSlashMenuPlugin(options: SlashMenuOptions): Plugin {
  let popupEl: HTMLElement | null = null;
  let items: SlashEntry[] = [];
  let activeIndex = 0;
  let activeMatch: SlashMatch | null = null;
  let activeView: EditorView | null = null;
  let suppressedAtPos: number | null = null;

  const ensurePopup = (): HTMLElement => {
    if (popupEl && document.body.contains(popupEl)) return popupEl;
    popupEl = document.createElement("div");
    popupEl.className = "md-slash-popup";
    popupEl.setAttribute("role", "listbox");
    popupEl.setAttribute("aria-label", "快捷插入指令");
    popupEl.setAttribute("contenteditable", "false");
    document.body.appendChild(popupEl);
    return popupEl;
  };

  const hide = () => {
    if (popupEl) popupEl.style.display = "none";
    items = [];
    activeMatch = null;
  };

  const executeEntry = (entry: SlashEntry) => {
    const view = activeView;
    const match = activeMatch;
    if (!view || !match) return;
    hide();
    suppressedAtPos = null;

    const tr = view.state.tr.delete(match.slashPos, match.cursorPos);
    view.dispatch(tr);

    if (entry.mermaidCode) {
      const node = schema.nodes.code_block.create(
        { params: "mermaid" },
        schema.text(entry.mermaidCode)
      );
      insertBlockAtPos(node)(view.state, view.dispatch);
      view.focus();
      return;
    }

    options.onExecute(entry.id as InsertActionId);
  };

  const render = () => {
    const el = ensurePopup();
    el.innerHTML = "";
    if (items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "md-slash-empty";
      empty.textContent = "没有匹配的插入项";
      el.appendChild(empty);
      return;
    }

    items.forEach((entry, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `md-slash-item${idx === activeIndex ? " is-active" : ""}`;
      btn.setAttribute("role", "option");
      btn.setAttribute("aria-selected", String(idx === activeIndex));
      btn.dataset.slashId = entry.id;

      btn.innerHTML = `
        <span class="md-slash-icon">${entry.icon}</span>
        <span class="md-slash-main">
          <span class="md-slash-label">${entry.label}</span>
          <span class="md-slash-desc">${entry.description}</span>
        </span>
        ${entry.shortcut ? `<kbd class="md-slash-kbd">${entry.shortcut}</kbd>` : ""}
      `;

      btn.addEventListener("mouseenter", () => {
        activeIndex = idx;
        render();
      });
      btn.addEventListener("mousedown", (e) => {
        e.preventDefault();
        executeEntry(entry);
      });
      el.appendChild(btn);
    });
  };

  const position = (view: EditorView, match: SlashMatch) => {
    const el = ensurePopup();
    el.style.display = "block";
    if (typeof view.coordsAtPos !== "function") return;
    try {
      const coords = view.coordsAtPos(match.cursorPos);
      const rect = el.getBoundingClientRect();
      let left = coords.left;
      left = Math.max(8, Math.min(left, window.innerWidth - (rect.width || 280) - 8));
      let top = coords.bottom + 6;
      const height = rect.height || 260;
      if (top + height > window.innerHeight - 10) {
        top = Math.max(8, coords.top - height - 6);
      }
      el.style.left = `${Math.round(left)}px`;
      el.style.top = `${Math.round(top)}px`;
    } catch {
      // jsdom coordinates fallback
    }
  };

  return new Plugin({
    key: slashMenuKey,
    props: {
      handleKeyDown(_view, event) {
        if (!activeMatch || !popupEl || popupEl.style.display === "none") return false;
        if (event.key === "ArrowDown") {
          if (items.length === 0) return false;
          event.preventDefault();
          activeIndex = (activeIndex + 1) % items.length;
          render();
          popupEl.querySelector(".md-slash-item.is-active")?.scrollIntoView?.({ block: "nearest" });
          return true;
        }
        if (event.key === "ArrowUp") {
          if (items.length === 0) return false;
          event.preventDefault();
          activeIndex = (activeIndex - 1 + items.length) % items.length;
          render();
          popupEl.querySelector(".md-slash-item.is-active")?.scrollIntoView?.({ block: "nearest" });
          return true;
        }
        if ((event.key === "Enter" || event.key === "Tab") && items.length > 0) {
          event.preventDefault();
          executeEntry(items[activeIndex] ?? items[0]);
          return true;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          suppressedAtPos = activeMatch.slashPos;
          hide();
          return true;
        }
        return false;
      },
    },
    view(editorView) {
      activeView = editorView;

      const sync = (view: EditorView) => {
        activeView = view;
        const match = detectSlashQuery(view.state);
        if (!match) {
          suppressedAtPos = null;
          hide();
          return;
        }
        if (suppressedAtPos === match.slashPos) {
          hide();
          return;
        }
        suppressedAtPos = null;
        activeMatch = match;
        items = filterSlashEntries(match.query).filter((entry) => entry.id !== "mw_canvas" || options.allowMwCanvas);
        activeIndex = Math.min(activeIndex, Math.max(0, items.length - 1));
        render();
        position(view, match);
      };

      const onDocDown = (e: MouseEvent) => {
        if (popupEl && popupEl.contains(e.target as Node)) return;
        hide();
      };
      document.addEventListener("mousedown", onDocDown, true);
      sync(editorView);

      return {
        update(view, prevState) {
          if (view.state.doc === prevState.doc && view.state.selection.eq(prevState.selection)) return;
          sync(view);
        },
        destroy() {
          document.removeEventListener("mousedown", onDocDown, true);
          popupEl?.remove();
          popupEl = null;
          activeView = null;
        },
      };
    },
  });
}
