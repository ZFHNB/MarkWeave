import { normalizeSearch, searchPreview } from "../search/fuzzy";
import { chunkDocument, searchTerms, type DocumentScope, type Passage } from "../search/passages";
import { prepareHybridSearch } from "../search/hybrid";
import { semanticIndex, semanticStatusText } from "../search/semantic-index";
import { quickOpen, type FlatFile } from "./file-tree";

const FILE_LIMIT = 60;
const PASSAGE_LIMIT = 40;
const pathKey = (path: string) => path.replace(/\\/g, "/");

export type SearchResult = { file: FlatFile; passage?: Passage };

export function mergeSearchResults(files: readonly FlatFile[], passages: readonly Passage[], query: string): SearchResult[] {
  const fileByPath = new Map(files.map((file) => [pathKey(file.path), file]));
  const body = passages.map((passage) => {
    const { document } = passage;
    const path = document.path ?? document.id;
    const relativePath = document.path === document.id ? document.title : "";
    const name = relativePath ? relativePath.split("/").at(-1)! : document.title;
    return {
      file: fileByPath.get(pathKey(path)) ?? { name, path, relativePath },
      passage,
    };
  });
  const firstPassage = new Map<string, SearchResult>();
  for (const result of body) {
    const key = pathKey(result.file.path);
    if (!firstPassage.has(key)) firstPassage.set(key, result);
  }
  const phrase = normalizeSearch(query);
  const literal: SearchResult[] = [];
  const fuzzy: SearchResult[] = [];
  for (const file of fileByPath.values()) {
    const key = pathKey(file.path);
    const matched = firstPassage.get(key);
    const exact = normalizeSearch(file.name).includes(phrase) || normalizeSearch(file.relativePath).includes(phrase);
    if (exact) literal.push(matched ?? { file });
    else if (!matched) fuzzy.push({ file });
  }
  const promoted = new Set(literal);
  return [...literal, ...body.filter((result) => !promoted.has(result)), ...fuzzy].slice(0, FILE_LIMIT);
}

interface SidebarSearchOptions {
  getFiles: () => FlatFile[];
  load: (signal: AbortSignal) => Promise<DocumentScope>;
  pick: (result: SearchResult, query?: string) => void;
}

const MATCH_ICONS = {
  keyword: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/>',
  hybrid: '<path d="M10 2l2.3 6.7L19 11l-6.7 2.3L10 20l-2.3-6.7L1 11l6.7-2.3L10 2ZM20 2v6m-3-3h6m-3 10v6m-3-3h6"/>',
};

export class SidebarSearch {
  private readonly input: HTMLInputElement;
  private readonly mode: HTMLButtonElement;
  private readonly modeIcon: SVGSVGElement;
  private readonly modeText: HTMLElement | null;
  private readonly clearButton: HTMLButtonElement;
  private readonly shortcut: HTMLElement;
  private readonly resultsPanel: HTMLElement;
  private readonly status: HTMLElement;
  private readonly list: HTMLElement;
  private readonly files: HTMLElement;
  private readonly filesToolbar: HTMLElement | null;
  private readonly options: SidebarSearchOptions;
  private modeName: "keyword" | "hybrid" = "hybrid";
  private results: SearchResult[] = [];
  private activeIndex = 0;
  private visible = true;
  private composing = false;
  private scan?: AbortController;
  private timer?: ReturnType<typeof setTimeout>;

  constructor(container: HTMLElement, options: SidebarSearchOptions) {
    this.options = options;
    this.input = container.querySelector<HTMLInputElement>("#sidebar-search-input")!;
    this.mode = container.querySelector<HTMLButtonElement>("#sidebar-search-mode")!;
    this.modeIcon = this.mode.querySelector("svg")!;
    this.modeText = this.mode.querySelector<HTMLElement>(".ty-search-mode-label");
    this.clearButton = container.querySelector<HTMLButtonElement>("#sidebar-search-clear")!;
    this.shortcut = container.querySelector<HTMLElement>(".ty-search-shortcut")!;
    this.resultsPanel = container.querySelector<HTMLElement>("#sidebar-search-results")!;
    this.status = container.querySelector<HTMLElement>("#sidebar-search-status")!;
    this.list = container.querySelector<HTMLElement>("#sidebar-search-list")!;
    this.files = container.querySelector<HTMLElement>("#file-list-items")!;
    this.filesToolbar = container.querySelector<HTMLElement>("#files-toolbar");

    const edited = () => {
      this.activeIndex = 0;
      this.refresh();
    };
    this.input.addEventListener("compositionstart", () => { this.composing = true; });
    this.input.addEventListener("compositionend", () => {
      this.composing = false;
      edited();
    });
    this.input.addEventListener("input", (event) => {
      if (!this.composing && !(event as InputEvent).isComposing) edited();
    });
    this.input.addEventListener("keydown", (event) => {
      if (this.composing || event.isComposing || event.defaultPrevented) return;
      if (event.key === "Escape" && this.input.value) {
        event.preventDefault();
        event.stopPropagation();
        this.clear();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        if (!this.results.length) return;
        event.preventDefault();
        this.activeIndex = (this.activeIndex + (event.key === "ArrowDown" ? 1 : -1) + this.results.length) % this.results.length;
        this.updateActive();
        this.list.children[this.activeIndex]?.scrollIntoView?.({ block: "nearest" });
      } else if (event.key === "Enter" && this.results.length) {
        event.preventDefault();
        this.pickResult(this.results[this.activeIndex]);
      }
    });
    this.mode.addEventListener("click", () => {
      this.modeName = this.modeName === "hybrid" ? "keyword" : "hybrid";
      this.renderMode();
      edited();
      this.input.focus();
    });
    this.clearButton.addEventListener("click", () => {
      this.clear();
      this.input.focus();
    });
    this.renderMode();
  }

  focus(): void {
    this.input.focus();
    this.input.select();
  }

  clear(): void {
    if (!this.input.value) return;
    this.input.value = "";
    this.activeIndex = 0;
    this.refresh();
  }

  setVisible(visible: boolean): void {
    if (visible === this.visible) return;
    this.visible = visible;
    this.refresh();
  }

  invalidate(): void {
    if (this.visible && !this.composing && this.input.value.trim()) this.refresh(true);
  }

  private pickResult(result: SearchResult): void {
    const query = this.input.value.trim();
    const highlighted = result.passage
      ? { ...result, passage: { ...result.passage, highlight: true } }
      : result;
    this.options.pick(highlighted, query || undefined);
  }

  private renderMode(): void {
    const hybrid = this.modeName === "hybrid";
    this.modeIcon.innerHTML = MATCH_ICONS[this.modeName];
    if (this.modeText) {
      this.modeText.textContent = hybrid ? "混合" : "关键词";
    }
    this.mode.setAttribute("aria-pressed", String(hybrid));
    this.mode.setAttribute("aria-label", hybrid ? "混合搜索（关键词和语义）" : "关键词搜索");
    this.mode.title = hybrid ? "当前：混合搜索（关键词 + 本地语义），点击切回纯关键词" : "当前：关键词精确匹配，点击切换为混合搜索";
  }

  private refresh(keepResults = false): void {
    clearTimeout(this.timer);
    this.scan?.abort();
    const query = this.input.value.trim();
    const active = this.visible && Boolean(query);
    this.files.hidden = active;
    if (this.filesToolbar) this.filesToolbar.hidden = active;
    this.resultsPanel.hidden = !active;
    this.input.setAttribute("aria-expanded", String(active));
    this.clearButton.hidden = !this.input.value;
    this.shortcut.hidden = Boolean(this.input.value);
    if (!active) {
      this.results = [];
      this.list.replaceChildren();
      this.input.removeAttribute("aria-activedescendant");
      return;
    }

    const names = quickOpen(this.options.getFiles(), query, { limit: FILE_LIMIT });
    const controller = new AbortController();
    this.scan = controller;
    if (!keepResults || !this.results.length) {
      this.render(query, mergeSearchResults(names, [], query), "正在搜索正文…");
    }
    this.timer = setTimeout(() => void this.search(query, names, controller.signal), 120);
  }

  private async search(query: string, names: FlatFile[], signal: AbortSignal): Promise<void> {
    try {
      const { documents, skipped } = await this.options.load(signal);
      signal.throwIfAborted();
      const byDocument = documents.map(chunkDocument);
      const passages = byDocument.flat();
      const mixed = this.modeName === "hybrid" && passages.length > 0;
      const skippedText = skipped ? `${skipped} 项正文未纳入索引` : "";
      const render = (hits: Passage[], status: string) =>
        this.render(query, mergeSearchResults(names, hits, query), status, skippedText);
      if (mixed) semanticIndex.setCorpus(byDocument);
      const search = prepareHybridSearch(query, passages, PASSAGE_LIMIT, 2);
      const { lexical } = search;
      render(lexical, mixed ? semanticStatusText(semanticIndex.snapshot()) : "");
      if (!mixed) return;

      let ranking = false;
      let rankedAt = -1;
      let lastPhase = "";
      let generation = semanticIndex.generation;
      const update = () => {
        if (ranking || signal.aborted) return;
        const state = semanticIndex.snapshot();
        if (generation !== semanticIndex.generation) {
          generation = semanticIndex.generation;
          rankedAt = -1;
          lastPhase = "";
          render(lexical, semanticStatusText(state));
        }
        if ((state.done > 0 && rankedAt <= 0) || state.done >= rankedAt + 96 ||
            (state.phase !== lastPhase && (state.phase === "ready" || state.phase === "unavailable"))) {
          void rank();
        }
      };
      const rank = async () => {
        ranking = true;
        const { done, phase } = semanticIndex.snapshot();
        const version = semanticIndex.generation;
        rankedAt = done;
        lastPhase = phase;
        try {
          const { hits, hybrid } = await search.rank(signal);
          signal.throwIfAborted();
          if (version !== semanticIndex.generation) return;
          const state = semanticIndex.snapshot();
          const mode = state.phase === "ready" && !state.limited && hybrid ? "混合" : semanticStatusText(state);
          render(hits, mode);
        } catch {
          if (!signal.aborted) render(lexical, "语义模型不可用，使用关键词搜索");
        } finally {
          ranking = false;
          update();
        }
      };
      const unsubscribe = semanticIndex.subscribe(update);
      signal.addEventListener("abort", unsubscribe, { once: true });
      update();
    } catch {
      if (!signal.aborted) this.render(query, mergeSearchResults(names, [], query), "无法读取正文");
    }
  }

  private render(query: string, results: SearchResult[], status: string, skipped = ""): void {
    const selected = this.results[this.activeIndex];
    this.results = results;
    // A filename hit may acquire a preview after its contents load.
    const previous = selected ? results.findIndex((result) =>
      result.file.path === selected.file.path && (selected.passage === undefined || result.passage?.start === selected.passage.start)
    ) : -1;
    this.activeIndex = previous < 0 ? 0 : previous;
    const count = results.length ? `${results.length} 条` : status === "正在搜索正文…" ? "" : "无结果";
    this.status.textContent = [count, status, skipped].filter(Boolean).join(" · ");
    this.list.replaceChildren();

    const literal = new Set([query, ...searchTerms(query)].slice(0, 25));
    const pattern = [...literal].sort((a, b) => b.length - a.length).map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const matches = new RegExp(`(${pattern})`, "giu");
    const highlight = (element: HTMLElement, value: string) => {
      value.split(matches).forEach((text, index) => {
        if (!text) return;
        if (index % 2 === 0) element.append(text);
        else {
          const mark = document.createElement("mark");
          mark.textContent = text;
          element.append(mark);
        }
      });
    };

    const fragment = document.createDocumentFragment();
    results.forEach((result, index) => {
      const { file, passage } = result;
      const row = document.createElement("div");
      row.className = "ty-search-result";
      row.id = `sidebar-search-result-${index}`;
      row.dataset.filePath = file.path;
      row.setAttribute("role", "option");

      const name = document.createElement("div");
      name.className = "ty-search-result-title";
      name.title = file.relativePath || file.name;
      highlight(name, file.name);
      row.append(name);

      const directory = file.relativePath.split("/").slice(0, -1).join("/");
      if (passage || directory) {
        const detail = document.createElement("div");
        detail.className = "ty-search-result-detail";
        const term = passage?.text.match(matches)?.[0] ?? query;
        highlight(detail, passage ? searchPreview(passage.text, term, 128) : directory);
        row.append(detail);
      }

      row.addEventListener("mousedown", (event) => event.preventDefault());
      row.addEventListener("click", () => {
        this.activeIndex = index;
        this.updateActive();
        this.pickResult(result);
      });
      fragment.append(row);
    });
    this.list.append(fragment);
    this.updateActive();
  }

  private updateActive(): void {
    this.input.removeAttribute("aria-activedescendant");
    Array.from(this.list.children).forEach((row, index) => {
      const active = index === this.activeIndex;
      row.classList.toggle("is-active", active);
      row.setAttribute("aria-selected", String(active));
      if (active) this.input.setAttribute("aria-activedescendant", row.id);
    });
  }
}
