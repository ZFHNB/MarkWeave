import { EditorState, TextSelection, Selection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import type { EditTarget, TextChange } from "../translation/edit";
import type { Node as PMNode } from "prosemirror-model";
import { closeHistory, history, isHistoryTransaction, undo, redo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { baseKeymap, chainCommands, toggleMark, setBlockType, wrapIn } from "prosemirror-commands";
import { splitListItem, liftListItem, sinkListItem } from "prosemirror-schema-list";

import { schema } from "./schema";
import { getDocumentInk } from "../drawing/document-ink";
import { DocumentInkOverlay, type DocumentInkPaneHooks } from "./document-ink-overlay";
import { createDocumentInkPlugin } from "./plugins/document-ink";
import { createSyntaxFoldingPlugin } from "./plugins/syntax-folding";
import { createCodeHighlightPlugin } from "./code/highlight-plugin";
import { buildInputRules } from "./plugins/input-rules";
import { CodeBlockView } from "./nodeviews/code-block";
import { MathBlockView } from "./nodeviews/math-block";
import { MwCanvasView } from "./nodeviews/mw-canvas";
import { TaskItemView } from "./nodeviews/task-item";
import { TocView } from "./nodeviews/toc";
import { YamlFrontmatterView } from "./nodeviews/yaml-frontmatter";
import {
  FootnoteDefView,
  FootnoteRefView,
  createFootnoteSyncPlugin,
} from "./nodeviews/footnote";
import { createFootnoteHoverPlugin } from "./plugins/footnote-hover";
import { createCrossReferencePlugin } from "./plugins/cross-references";
import { createEmojiAutocompletePlugin } from "./plugins/emoji-autocomplete";
import { createSlashMenuPlugin } from "./plugins/slash-menu";
import { createWikilinkPlugin } from "./plugins/wikilinks";
import type { NoteLinkCandidate } from "../workspace/backlinks";
import { createSelectionBubblePlugin, type SelectionBubbleAiAction } from "./plugins/selection-bubble";
import { createSearchPlugin } from "./search/search-plugin";
import { SearchPanel } from "./search/search-panel";
import { ContextMenu } from "./context-menu";
import { createTypewriterPlugin } from "./plugins/typewriter";
import { createImagePlugin } from "./plugins/images";
import { createAutoPairPlugin } from "./plugins/auto-pair";
import { createCodeIndentPlugin } from "./plugins/code-indent";
import { blockDragKey, createBlockDragPlugin } from "./plugins/block-drag";
import { createImageResolvePlugin, resolveImageSrc } from "./plugins/image-resolve";
import type { UMLDocument } from "../diagram/uml/model";
import { ImageView } from "./nodeviews/image";
import {
  DEFAULT_MERMAID_TEMPLATE,
  INSERT_CATALOG,
  type InsertActionId,
} from "./insert-catalog";
import { openMenuAt, type MenuItem } from "../ui/components";
import {
  jumpToTop,
  jumpToBottom,
  selectBlock,
  increaseHeadingLevel,
  decreaseHeadingLevel,
  clearFormatting,
  toggleTaskStatus,
  insertBlockAfterCurrent,
  insertBlockAtPos,
  insertFrontMatterBlock,
  handleTripleDashEnter,
} from "./commands/editing";
import { markdownToDoc, docToMarkdown, blockSpans, markdownWithBlockSpans } from "./serializer/markdown";
import { pickBestNestedBlockIndex } from "../search/highlight-target";
import { createSearchJumpHighlightPlugin, searchJumpHighlightKey } from "./plugins/search-jump-highlight";
import { extractHeadings, type HeadingItem } from "./outline";
import { computeStats } from "./stats";
import { tableEditing, addRowAfter, deleteRow } from "prosemirror-tables";
import {
  insertTable,
  goToNextCellOrAppendRow,
  ensureTrailingParagraphNode,
  createTrailingParagraphPlugin,
  exitTerminalBlock,
} from "./table/commands";
import { createTableToolbarPlugin } from "./table/table-toolbar";
import {
  createTablePastePlugin,
  type SmartTableConversionInfo,
} from "./plugins/paste-table";
import { createMarkdownPastePlugin } from "./plugins/paste-markdown";

export interface EditorOptions {
  mountEl: HTMLElement;
  initialMarkdown?: string;
  onDocChange?: (markdown: string) => void;
  onOutlineChange?: (headings: HeadingItem[]) => void;
  onWordCountChange?: (stats: { words: number; chars: number; lines: number }) => void;
  isTypewriterEnabled?: () => boolean;
  /** 手指是否可落墨（默认 false：手指用于滚动） */
  isTouchDrawEnabled?: () => boolean;
  isAutoPairEnabled?: () => boolean;
  isSmartPunctuationEnabled?: () => boolean;
  getIndentSize?: () => number;
  onSelectionChange?: (cursorPos: number) => void;
  onStateChange?: (state: EditorState) => void;
  getDocumentPath?: () => string | null;
  allowMwCanvas?: () => boolean;
  keepEmptyDocumentInk?: () => boolean;
  onInsertMwCanvas?: () => void;
  isDesktop?: () => boolean;
  /**
   * 图片落盘：返回写进 Markdown 的 src（通常是 `attachments/x.png`）。
   * 返回 null 时退回 data URL 内联。
   */
  persistImage?: (file: File) => Promise<string | null>;
  /** 把剪贴板 HTML 里的图片地址落盘（返回 null 时退回内联 data URL） */
  persistImageSrc?: (src: string) => Promise<string | null>;
  /** 把任意图片地址读成 data URL（HTML 剪贴板 / 远程图片的内联兜底） */
  fetchImageAsDataUrl?: (src: string) => Promise<string | null>;
  /** 图片右键菜单用到的平台能力 */
  revealImageInFolder?: (path: string) => Promise<boolean> | void;
  copyImageToClipboard?: (src: string, absolutePath: string | null) => Promise<boolean>;
  saveImageAs?: (src: string, suggestedName: string) => Promise<boolean>;
  getImageDefaultAlign?: () => "center" | "left" | "right";
  /** 读取文本文件（UML 图形 .uml.json 预览用） */
  readTextFile?: (path: string) => Promise<string | null>;
  /** 当前是否为暗色主题（UML 预览配色） */
  isDarkTheme?: () => boolean;
  /** 打开 UML 图形编辑器（P2 接入） */
  openUmlEditor?: (path: string) => void;
  /** 可视化插入回调（供右键菜单与块旁 `+` 菜单复用应用层对话框） */
  openTableInsertDialog?: (blockPos?: number) => void;
  openImagePicker?: (blockPos?: number) => void;
  openUmlCreator?: (blockPos?: number) => void;
  /** 选中文本悬浮气泡栏触发的 AI 动作 */
  onAiSelectionAction?: (action: SelectionBubbleAiAction, selectedText: string) => void;
  /** 双向链接补全 / 悬停预览可检索的笔记集合 */
  getLinkableNotes?: () => NoteLinkCandidate[];
  /** 点击内部笔记链接（相对 .md 或 wikilink://）时打开目标笔记 */
  onOpenNoteLink?: (href: string) => void;
  /** 从剪贴板粘贴 HTML/Excel 表格自动转为 Markdown 表格时的回调（支持一键还原纯文本） */
  onSmartTableConverted?: (info: SmartTableConversionInfo) => void;
  /** 撤销/重做执行后回调（用于给墨迹变化提示） */
  onHistoryApplied?: (info: { redo: boolean; strokesBefore: number; strokesAfter: number }) => void;
  /** UML 图元锚点漂移检查 */
  onCheckUmlDrift?: (doc: UMLDocument, rawPath: string) => void;
}

export class MarkWeaveEditor {
  private view: EditorView;
  private options: EditorOptions;
  private readonly canvasViews = new Set<MwCanvasView>();
  private keepViewport = false;
  private searchHighlightTimer: ReturnType<typeof setTimeout> | null = null;
  private searchHighlightSeq = 0;

  private createState(doc: PMNode, cursor?: number): EditorState {
    const safeDoc = ensureTrailingParagraphNode(doc);
    const customKeymap = keymap({
      "Mod-z": undo,
      "Mod-y": redo,
      "Shift-Mod-z": redo,
      "Mod-b": toggleMark(schema.marks.strong),
      "Mod-i": toggleMark(schema.marks.em),
      "Mod-`": toggleMark(schema.marks.code),
      "Mod-1": setBlockType(schema.nodes.heading, { level: 1 }),
      "Mod-2": setBlockType(schema.nodes.heading, { level: 2 }),
      "Mod-3": setBlockType(schema.nodes.heading, { level: 3 }),
      "Mod-4": setBlockType(schema.nodes.heading, { level: 4 }),
      "Mod-5": setBlockType(schema.nodes.heading, { level: 5 }),
      "Mod-6": setBlockType(schema.nodes.heading, { level: 6 }),
      "Mod-0": setBlockType(schema.nodes.paragraph),
      "Mod-q": wrapIn(schema.nodes.blockquote),
      // 代码块/公式块内的回车始终在块内换行（与 Typora 一致）；
      // 首行 `---` + Enter 直接创建 Front Matter，非首行转为水平分割线
      Enter: chainCommands(handleTripleDashEnter, splitListItem(schema.nodes.list_item)),
      ArrowDown: exitTerminalBlock("down"),
      ArrowRight: exitTerminalBlock("right"),
      "Mod-[": liftListItem(schema.nodes.list_item),
      "Mod-]": sinkListItem(schema.nodes.list_item),
      Tab: goToNextCellOrAppendRow(1),
      "Shift-Tab": goToNextCellOrAppendRow(-1),
      "Ctrl-Enter": addRowAfter,
      "Mod-Enter": addRowAfter,
      "Ctrl-Shift-Backspace": deleteRow,
      "Mod-shift-Backspace": deleteRow,
      "Mod-Shift-Backspace": deleteRow,
      "Mod-Alt-1": increaseHeadingLevel,
      "Mod-Alt-2": decreaseHeadingLevel,
      // 注意：Mod-Shift+<字母> 的组合在 Electron 里会先被原生菜单的
      // accelerator 截走（见 electron/menu.cjs），生效的是菜单那一项。
      // 这里保留绑定，是为了 Web 版和没有原生菜单的场景。
      "Mod-Shift-b": selectBlock,
      "Mod-Shift-\\": clearFormatting,
      "Mod-Shift-x": toggleTaskStatus,
      "Ctrl-Home": jumpToTop,
      "Ctrl-End": jumpToBottom,
    });

    return EditorState.create({
      doc: safeDoc,
      selection: cursor === undefined ? undefined : Selection.near(safeDoc.resolve(cursor)),
      plugins: [
        history(),
        createDocumentInkPlugin(),
        // Emoji 补全与 `/` 斜杠菜单必须先于基础 keymap，否则 Enter/Escape/上下键会被默认命令先消费
        createEmojiAutocompletePlugin(),
        createSlashMenuPlugin({
          onExecute: (action, blockPos) => this.executeInsertAction(action, blockPos),
          allowMwCanvas: this.canInsertMwCanvas(),
        }),
        createWikilinkPlugin({
          getNotes: () => this.options.getLinkableNotes?.() ?? [],
          getCurrentDocPath: () => this.options.getDocumentPath?.() ?? null,
          onOpenNoteLink: (href) => this.options.onOpenNoteLink?.(href),
        }),
        createSelectionBubblePlugin({
          onAiAction: (action, selectedText) =>
            this.options.onAiSelectionAction?.(action, selectedText),
        }),
        customKeymap,
        keymap(baseKeymap),
        buildInputRules(schema),
        createSyntaxFoldingPlugin(),
        createCodeHighlightPlugin(),
        tableEditing(),
        createTrailingParagraphPlugin(),
        createTableToolbarPlugin(),
        createTablePastePlugin({
          onSmartTableConverted: (info) => this.options.onSmartTableConverted?.(info),
        }),
        createMarkdownPastePlugin(),
        createFootnoteHoverPlugin(),
        createCrossReferencePlugin(),
        createFootnoteSyncPlugin(),
        createSearchPlugin(),
        createSearchJumpHighlightPlugin(),
        createImagePlugin({
          // 注意：这里写进 Markdown 的必须是相对路径或 data URL，
          // 不能是 file:// 绝对路径——否则文档一换机器就全裂图。
          persistFile: (file) => this.options.persistImage?.(file) ?? Promise.resolve(null),
          persistImageSrc: (src) => this.options.persistImageSrc?.(src) ?? Promise.resolve(null),
          fetchImageAsDataUrl: (src) => this.options.fetchImageAsDataUrl?.(src) ?? Promise.resolve(null),
        }),
        createAutoPairPlugin({
          isEnabled: () => this.options.isAutoPairEnabled?.() ?? true,
          smartPunctuation: () => this.options.isSmartPunctuationEnabled?.() ?? true,
        }),
        createCodeIndentPlugin({
          getIndentSize: () => this.options.getIndentSize?.() ?? 2,
        }),
        createImageResolvePlugin({
          getDocumentPath: () => this.options.getDocumentPath?.() ?? null,
          getRootUrl: () => null,
          isDesktop: () => this.options.isDesktop?.() ?? false,
        }),
        createBlockDragPlugin({
          onRequestInsertMenu: (blockPos, anchorRect) =>
            this.showBlockInsertMenu(blockPos, anchorRect),
        }),
        createTypewriterPlugin({
          isEnabled: () => this.options.isTypewriterEnabled?.() ?? false,
          canRecenter: () => !this.keepViewport,
        }),
      ],
    });
  }

  constructor(options: EditorOptions) {
    this.options = options;

    const initialDoc = options.initialMarkdown
      ? markdownToDoc(options.initialMarkdown, schema, { allowMwCanvas: options.allowMwCanvas?.() })
      : schema.node("doc", null, [schema.node("paragraph", null, [])]);

    const state = this.createState(initialDoc);

    this.view = new EditorView(options.mountEl, {
      state,
      handleScrollToSelection: () => this.keepViewport,
      nodeViews: {
        code_block: (node, view, getPos) => new CodeBlockView(node, view, getPos),
        math_block: (node, view, getPos) => new MathBlockView(node, view, getPos),
        mw_canvas: (node, view, getPos) => {
          const canvas = new MwCanvasView(node, view, getPos, () => this.canvasViews.delete(canvas));
          this.canvasViews.add(canvas);
          return canvas;
        },
        task_item: (node, view, getPos) => new TaskItemView(node, view, getPos),
        toc_block: (node, view, getPos) => new TocView(node, view, getPos),
        yaml_frontmatter: (node, view, getPos) => new YamlFrontmatterView(node, view, getPos),
        footnote_ref: (node, view, getPos) => new FootnoteRefView(node, view, getPos),
        footnote_definition: (node, view, getPos) => new FootnoteDefView(node, view, getPos),
        image: (node, view, getPos) =>
          new ImageView(node, view, getPos, {
            // 相对路径在编辑器里要能显示出来：解析成 file:// 只影响 DOM，
            // Markdown 里存的仍然是原始的相对路径。
            resolveSrc: (src) =>
              resolveImageSrc(
                src,
                this.options.getDocumentPath?.() ?? null,
                null,
                this.options.isDesktop?.() ?? false
              ),
            getDocumentPath: () => this.options.getDocumentPath?.() ?? null,
            revealPath: (path) => this.options.revealImageInFolder?.(path),
            copyImage: (src, absolute) =>
              this.options.copyImageToClipboard?.(src, absolute) ?? Promise.resolve(false),
            saveImageAs: (src, name) =>
              this.options.saveImageAs?.(src, name) ?? Promise.resolve(false),
            getDefaultAlign: () => this.options.getImageDefaultAlign?.() ?? "center",
            readFile: (path) => this.options.readTextFile?.(path) ?? Promise.resolve(null),
            isDarkTheme: () => this.options.isDarkTheme?.() ?? false,
            openUmlEditor: (path) => this.options.openUmlEditor?.(path),
            onOpenNoteLink: (href) => this.options.onOpenNoteLink?.(href),
            onCheckUmlDrift: (umlDoc, rawPath) => this.options.onCheckUmlDrift?.(umlDoc, rawPath),
          }),
      },
      dispatchTransaction: (tr) => {
        const previousState = this.view.state;
        const newState = previousState.apply(tr);
        const inkOnly = tr.docChanged && getDocumentInk(previousState.doc) !== getDocumentInk(newState.doc) &&
          previousState.doc.content.eq(newState.doc.content);
        const movedBlock = tr.getMeta(blockDragKey) === true;
        const historyRedo = tr.getMeta("history$")?.redo === true;
        const replaceScroll = tr.getMeta("replaceMarkdown");
        const preserve = inkOnly || isHistoryTransaction(tr) || movedBlock;
        this.updateViewState(newState, replaceScroll ?? (preserve ? "preserve" : "default"));
        if (movedBlock) this.focus();

        if (tr.docChanged) {
          // 序列化是这条链路上最贵的一步，每次输入只做一次并复用
          const md = this.getMarkdown();
          this.options.onDocChange?.(md);

          // 统计与大纲对实时性要求不高，合并到空闲时统一刷新。
          // 大文档下逐键重算会明显拖慢输入。
          if (!inkOnly) this.scheduleDerivedRefresh(md);
        }
        if (!inkOnly && (tr.docChanged || tr.selectionSet)) {
          this.options.onSelectionChange?.(this.view.state.selection.from);
        }
        if (isHistoryTransaction(tr) && this.options.onHistoryApplied) {
          const strokes = (doc: typeof newState.doc) => (getDocumentInk(doc)?.strokes ?? []).length;
          this.options.onHistoryApplied({
            redo: historyRedo,
            strokesBefore: strokes(previousState.doc),
            strokesAfter: strokes(newState.doc),
          });
        }
        this.options.onStateChange?.(this.view.state);
      },
    });

    this.contextMenu = new ContextMenu(this, this.view);

    // 初始通知
    setTimeout(() => {
      this.options.onOutlineChange?.(this.getHeadings());
      this.updateStats();
    }, 0);
  }

  public getMarkdown(): string {
    return docToMarkdown(this.view.state.doc, { keepEmptyDocumentInk: this.options.keepEmptyDocumentInk?.() });
  }

  public getState(): EditorState {
    return this.view.state;
  }

  public attachDocumentInk(
    scroller: HTMLElement,
    button: HTMLButtonElement,
    toolbar: HTMLElement,
    paneHooks?: DocumentInkPaneHooks,
  ): DocumentInkOverlay {
    return new DocumentInkOverlay(
      this.view,
      scroller,
      button,
      toolbar,
      () => this.options.onInsertMwCanvas?.(),
      (redo) => this.applyHistory(redo),
      () => this.options.isTouchDrawEnabled?.() ?? false,
      paneHooks,
    );
  }

  public runCommand(command: import("prosemirror-state").Command): boolean {
    const applied = command(this.view.state, this.view.dispatch, this.view);
    this.view.focus();
    return applied;
  }

  public applyHistory(isRedo: boolean): void {
    if (!this.view.editable) return;
    const command = isRedo ? redo : undo;
    if (command(this.view.state, this.view.dispatch) && !this.view.hasFocus()) this.focus();
  }

  public refreshFileResources(): void {
    this.view.updateState(this.view.state);
  }

  /** 只读文档快照，供导出/复制等多格式序列化使用 */
  public getDocument(): PMNode {
    return this.view.state.doc;
  }

  /** 当前光标位置（用于大纲同步高亮） */
  public getCursorPosition(): number {
    return this.view.state.selection.from;
  }

  /**
   * 光标所在的顶层块序号（从 0 开始）。
   * 源码视图切换到编辑视图时，用它把滚动位置对齐到同一块。
   */
  public getCursorBlockIndex(): number {
    const { $head } = this.view.state.selection;
    return $head.depth > 0 ? Math.min($head.index(0), this.view.state.doc.childCount - 1) : 0;
  }

  /** 顶层块总数，供源码行号映射使用 */
  public getBlockCount(): number {
    return this.view.state.doc.childCount;
  }

  /** 光标所在顶层块的纯文本（用于在源码中定位该块） */
  public getCursorBlockText(): string {
    const doc = this.view.state.doc;
    const index = this.getCursorBlockIndex();
    if (doc.childCount === 0) return "";
    return doc.child(index).textContent;
  }

  /** 指定位置所在顶层块的纯文本 */
  public getBlockTextAt(pos: number): string {
    const doc = this.view.state.doc;
    const $pos = doc.resolve(Math.max(0, Math.min(pos, doc.content.size)));
    const index = Math.min($pos.index(0), doc.childCount - 1);
    return doc.child(index).textContent;
  }

  /** 滚动容器当前滚动位置与可视高度（用于两视图位置同步） */
  public getScrollMetrics(): { top: number; height: number; scrollHeight: number } {
    const scroller = this.editorScroller();
    if (!scroller) return { top: 0, height: 0, scrollHeight: 0 };
    return {
      top: scroller.scrollTop,
      height: scroller.clientHeight,
      scrollHeight: scroller.scrollHeight,
    };
  }

  /** 把滚动容器定位到指定顶层块，使该块出现在可视区上部三分之一处 */
  public scrollToBlockIndex(index: number): void {
    const doc = this.view.state.doc;
    if (doc.childCount === 0) return;

    const clamped = Math.min(Math.max(0, index), doc.childCount - 1);
    let offset = 0;
    for (let i = 0; i < clamped; i++) offset += doc.child(i).nodeSize;

    const dom = this.view.nodeDOM(offset);
    const scroller = this.editorScroller();
    if (!(dom instanceof HTMLElement) || !scroller) return;

    const domRect = dom.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const relativeTop = domRect.top - scrollerRect.top + scroller.scrollTop;
    scroller.scrollTop = Math.max(0, relativeTop - scroller.clientHeight / 3);
  }

  /**
   * 把指定顶层块滚到可视区顶部。
   *
   * 与 scrollToBlockIndex 的区别：这里不做「上部三分之一」的偏移，
   * 也不移动光标——视图切换时用户只该看到同一段文字出现在同一位置。
   */
  public scrollBlockToTop(index: number): void {
    const doc = this.view.state.doc;
    if (doc.childCount === 0) return;

    const clamped = Math.min(Math.max(0, index), doc.childCount - 1);
    let offset = 0;
    for (let i = 0; i < clamped; i++) offset += doc.child(i).nodeSize;

    const dom = this.view.nodeDOM(offset);
    const scroller = this.editorScroller();
    if (!(dom instanceof HTMLElement) || !scroller) return;

    const domRect = dom.getBoundingClientRect();
    const scrollerRect = scroller.getBoundingClientRect();
    const relativeTop = domRect.top - scrollerRect.top + scroller.scrollTop;
    scroller.scrollTop = Math.max(0, relativeTop);
  }

  private editorScroller(): HTMLElement | null {
    return this.view.dom.closest<HTMLElement>(".ty-editor-scroller");
  }

  private updateViewState(state: EditorState, scroll: "default" | "preserve" | "reset"): void {
    const scroller = scroll === "default" ? null : this.editorScroller();
    const top = scroll === "reset" ? 0 : scroller?.scrollTop;
    const left = scroll === "reset" ? 0 : scroller?.scrollLeft;
    const previous = this.keepViewport;
    this.keepViewport = scroll !== "default";
    try {
      this.view.updateState(state);
    } finally {
      this.keepViewport = previous;
      if (scroller && top !== undefined && left !== undefined) {
        if (scroller.scrollTop !== top) scroller.scrollTop = top;
        if (scroller.scrollLeft !== left) scroller.scrollLeft = left;
      }
    }
  }

  /**
   * 视口顶部第一个可见的顶层块——「用户此刻在读哪一段」的锚点。
   *
   * 视图切换时用它而不是光标：光标可能停在视口外的某一行，
   * 按光标同步会让用户丢失阅读位置。
   *
   * `text` 是该块的纯文本（可能为空，例如分隔线），`index` 是顶层块序号；
   * 两样都给出来后，调用方可以先用块偏移精确定位，再退回文本匹配。
   */
  public getTopVisibleBlock(): { index: number; text: string } | null {
    const doc = this.view.state.doc;
    if (doc.childCount === 0) return null;

    const scroller = this.editorScroller();
    if (!scroller) return null;

    const scrollerRect = scroller.getBoundingClientRect();
    let offset = 0;

    for (let i = 0; i < doc.childCount; i++) {
      const node = doc.child(i);
      const dom = this.view.nodeDOM(offset);
      offset += node.nodeSize;
      if (!(dom instanceof HTMLElement)) continue;

      const rect = dom.getBoundingClientRect();
      // 块底边还在视口顶部之上：完全滚过去了，继续找
      if (rect.bottom <= scrollerRect.top + 1) continue;

      // 第一个「真正盖住视口顶部」的块就是锚点，哪怕它是空块——
      // 返回空文本让调用方改用块序号，比跳过它去取下一段更准
      return { index: i, text: node.textContent.replace(/\s+/g, " ").trim() };
    }

    return null;
  }

  /**
   * 当前渲染文档里每个顶层块在 Markdown 源码中的字符区间。
   *
   * 由序列化器直接给出，与 docToMarkdown 逐字一致——不要再按空行猜段落，
   * 代码块、表格、紧凑列表上都会错位。
   */
  public getBlockSpans(): { start: number; end: number }[] {
    return blockSpans(this.view.state.doc);
  }

  private clearSearchHighlight(dispatch = true): void {
    if (this.searchHighlightTimer) {
      clearTimeout(this.searchHighlightTimer);
      this.searchHighlightTimer = null;
    }
    if (dispatch && searchJumpHighlightKey.getState(this.view.state)) {
      this.view.dispatch(
        this.view.state.tr
          .setMeta(searchJumpHighlightKey, null)
          .setMeta("replaceMarkdown", "preserve")
          .setMeta("addToHistory", false)
      );
    }
  }

  private collectNestedPmCandidates(
    topNode: PMNode,
    topBlockPos: number
  ): Array<{ from: number; to: number; text: string }> {
    const compositeContainers = new Set(["bullet_list", "ordered_list", "task_list", "blockquote", "table"]);
    if (!compositeContainers.has(topNode.type.name)) return [];
    const candidates: Array<{ from: number; to: number; text: string }> = [];
    topNode.descendants((node, relPos, parent) => {
      const absFrom = topBlockPos + 1 + relPos;
      const absTo = absFrom + node.nodeSize;
      if (node.type.name === "list_item" || node.type.name === "task_item") {
        let hasNestedList = false;
        let directParagraph: { from: number; to: number; text: string } | null = null;
        let childOffset = 0;
        for (let i = 0; i < node.childCount; i++) {
          const child = node.child(i);
          if (
            child.type.name === "bullet_list" ||
            child.type.name === "ordered_list" ||
            child.type.name === "task_list"
          ) {
            hasNestedList = true;
          } else if (!directParagraph && child.type.name === "paragraph" && child.textContent.trim().length > 0) {
            const pFrom = absFrom + 1 + childOffset;
            directParagraph = { from: pFrom, to: pFrom + child.nodeSize, text: child.textContent };
          }
          childOffset += child.nodeSize;
        }
        if (hasNestedList) {
          if (directParagraph) candidates.push(directParagraph);
          return true;
        }
        if (node.textContent.trim().length > 0) {
          candidates.push({ from: absFrom, to: absTo, text: node.textContent });
        }
        return false;
      }
      if (node.type.name === "table_row" || node.type.name === "heading" || node.type.name === "code_block") {
        if (node.textContent.trim().length > 0) {
          candidates.push({ from: absFrom, to: absTo, text: node.textContent });
        }
        return false;
      }
      if (node.type.name === "paragraph" && parent?.type.name === "blockquote") {
        if (node.textContent.trim().length > 0) {
          candidates.push({ from: absFrom, to: absTo, text: node.textContent });
        }
        return false;
      }
      return true;
    });
    return candidates;
  }

  private scrollElementIntoUpperThird(el: HTMLElement): void {
    const scroller = this.editorScroller();
    if (!scroller) {
      el.scrollIntoView?.({ behavior: "smooth", block: "center" });
      return;
    }
    const scrollerRect = scroller.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const desiredOffset = Math.min(180, Math.max(48, scrollerRect.height * 0.25));
    const nextTop = Math.max(0, scroller.scrollTop + (elRect.top - scrollerRect.top) - desiredOffset);
    scroller.scrollTo?.({ top: nextTop, behavior: "auto" });
    if (scroller.scrollTop === 0 && nextTop > 0) {
      scroller.scrollTop = nextTop;
    }
  }

  public scrollToMarkdownOffset(offset: number, highlightEnd?: number, query?: string): void {
    const { markdown, spans } = markdownWithBlockSpans(this.view.state.doc);
    if (!spans.length) return;
    const first = spans.findIndex((span) => span.end > offset);
    const index = first < 0 ? spans.length - 1 : first;
    const sliceEnd = highlightEnd ?? Math.min(markdown.length, offset + 220);
    const passageSlice = markdown.slice(Math.max(0, offset), Math.max(offset + 1, sliceEnd));

    let blockPos = 0;
    for (let i = 0; i < index; i++) blockPos += this.view.state.doc.child(i).nodeSize;
    const topNode = this.view.state.doc.child(index);

    let targetFrom = blockPos;
    let targetTo = blockPos + topNode.nodeSize;
    const candidates = this.collectNestedPmCandidates(topNode, blockPos);
    if (candidates.length > 0) {
      const span = spans[index];
      const ratio =
        span && span.end > span.start ? (offset - span.start) / (span.end - span.start) : 0;
      const picked = pickBestNestedBlockIndex(
        candidates.map((c) => c.text),
        passageSlice,
        query,
        ratio
      );
      if (picked >= 0 && candidates[picked]) {
        targetFrom = candidates[picked].from;
        targetTo = candidates[picked].to;
      }
    }

    if (highlightEnd !== undefined) {
      if (this.searchHighlightTimer) {
        clearTimeout(this.searchHighlightTimer);
        this.searchHighlightTimer = null;
      }
      if (searchJumpHighlightKey.getState(this.view.state)?.from === targetFrom) {
        this.view.dispatch(
          this.view.state.tr
            .setMeta(searchJumpHighlightKey, null)
            .setMeta("replaceMarkdown", "preserve")
            .setMeta("addToHistory", false)
        );
        void this.view.dom.offsetWidth;
      }
      this.searchHighlightSeq += 1;
      this.view.dispatch(
        this.view.state.tr
          .setMeta(searchJumpHighlightKey, { from: targetFrom, to: targetTo, seq: this.searchHighlightSeq })
          .setMeta("replaceMarkdown", "preserve")
          .setMeta("addToHistory", false)
      );
      this.searchHighlightTimer = setTimeout(() => {
        this.clearSearchHighlight(true);
      }, 3600);
    }

    this.focus();
    const dom = this.view.nodeDOM(targetFrom);
    const fallbackDom = this.view.nodeDOM(blockPos);
    const targetEl = dom instanceof HTMLElement ? dom : fallbackDom instanceof HTMLElement ? fallbackDom : null;
    if (targetEl) {
      this.scrollElementIntoUpperThird(targetEl);
    } else {
      this.scrollToBlockIndex(index);
    }
  }

  /** Keep inline code, links and math when translating a partial selection. */
  public getMarkdownSelection(): { text: string; start: number } | undefined {
    const { selection, doc } = this.view.state;
    if (selection.empty) return;
    const text = docToMarkdown(doc.type.create(null, selection.content().content), { includeDocumentInk: false }).trim();
    if (!text) return;
    const { markdown, spans } = markdownWithBlockSpans(doc);
    const block = spans[selection.$from.index(0)];
    const offset = block ? markdown.indexOf(text, block.start) : -1;
    return { text, start: block && offset >= block.start && offset < block.end ? offset : block?.start ?? 0 };
  }

  /** Bind a proposal to a concrete editor revision. Only text in a single
   * inline run may change, and the serialized result must match byte for byte. */
  public editTarget(isActive: () => boolean, path?: string): EditTarget {
    const { doc, selection } = this.view.state;
    const { markdown, spans } = markdownWithBlockSpans(doc);
    // An atom (notably YAML front matter) may be selected on initial load.
    // Only an actual text selection constrains proofreading.
    let selected = selection instanceof TextSelection && !selection.empty ? this.getMarkdownSelection() : undefined;
    if (selected && selection.$from.sameParent(selection.$to)) {
      const sentinel = "\uE000mw-edit\uE001";
      const text = doc.textBetween(selection.from, selection.to);
      const marked = this.view.state.tr.insertText(sentinel, selection.from, selection.to);
      const probe = docToMarkdown(marked.doc, { includeDocumentInk: false });
      const start = probe.indexOf(sentinel);
      if (start >= 0 && !markdown.includes(sentinel) && probe.replace(sentinel, () => text) === markdown) {
        selected = { text, start };
      }
    }
    const cursor = spans[selection.$from.index(0)]?.start ?? 0;
    const current = () => isActive() && this.view.state.doc === doc;
    return {
      markdown, path, current,
      selection: selected ? { start: selected.start, end: selected.start + selected.text.length } : { start: cursor, end: cursor },
      apply: ({ start, before, after }: TextChange) => {
        if (!current() || !before || !after || !markdown.startsWith(before, start)) return false;
        const index = spans.findIndex(span => span.start <= start && start + before.length <= span.end);
        if (index < 0) return false;
        const block = doc.child(index);
        let pos = 0;
        for (let i = 0; i < index; i++) pos += doc.child(i).nodeSize;
        const expected = markdown.slice(0, start) + after + markdown.slice(start + before.length);
        let change: ReturnType<typeof closeHistory> | undefined;
        block.descendants((node, offset, parent) => {
          if (change || node.type.spec.code) return false;
          if (!node.isText || !node.text || parent?.type.spec.code || node.marks.some(mark => mark.type.spec.code)) return;
          for (let i = node.text.indexOf(before); i !== -1; i = node.text.indexOf(before, i + 1)) {
            const from = pos + offset + 1 + i;
            const tr = this.view.state.tr.replaceWith(from, from + before.length, schema.text(after, node.marks));
            if (docToMarkdown(tr.doc, { includeDocumentInk: false }) !== expected) continue;
            change = closeHistory(tr.setSelection(TextSelection.create(tr.doc, from, from + after.length)));
            break;
          }
        });
        if (!change) return false;
        this.view.dispatch(change.scrollIntoView());
        this.view.dispatch(closeHistory(this.view.state.tr));
        this.focus();
        return true;
      },
    };
  }

  /** 当前选区文本；无选区时返回空串 */
  public getSelectionText(): string {
    const { from, to, empty } = this.view.state.selection;
    if (empty) return "";
    return this.view.state.doc.textBetween(from, to, "\n");
  }

  public setMarkdown(markdownText: string, options?: { resetHistory?: boolean; resetScroll?: boolean }) {
    const newDoc = ensureTrailingParagraphNode(markdownToDoc(markdownText, schema, {
      allowMwCanvas: this.options.allowMwCanvas?.(),
    }));
    const { doc, selection } = this.view.state;
    const oldSize = doc.content.size;
    const ratio = oldSize > 0 ? selection.head / oldSize : 0;
    const cursor = Math.round(ratio * newDoc.content.size);
    if (options?.resetHistory) {
      const newState = this.createState(newDoc, options.resetScroll ? undefined : cursor);
      this.updateViewState(newState, options.resetScroll ? "reset" : "preserve");
      this.options.onOutlineChange?.(this.getHeadings());
      this.updateStats();
      this.options.onStateChange?.(this.view.state);
    } else if (!doc.eq(newDoc)) {
      const tr = this.view.state.tr;
      if (!doc.content.eq(newDoc.content)) {
        tr.replaceWith(0, oldSize, newDoc.content);
        tr.setSelection(Selection.near(tr.doc.resolve(cursor)));
      }
      tr.setDocAttribute("mwInk", getDocumentInk(newDoc));
      this.view.dispatch(tr.setMeta("replaceMarkdown", options?.resetScroll ? "reset" : "preserve"));
    } else if (options?.resetScroll) {
      const scroller = this.editorScroller();
      if (scroller) scroller.scrollTop = 0;
    }
  }

  /**
   * 把光标放到指定顶层块的开头（用于源码视图切回时恢复位置）。
   * 块序号越界时钳制到有效范围。
   */
  public setCursorToBlock(index: number, inlineOffset = 0) {
    const doc = this.view.state.doc;
    if (doc.childCount === 0) return;

    const clamped = Math.min(Math.max(0, index), doc.childCount - 1);
    let offset = 0;
    for (let i = 0; i < clamped; i++) offset += doc.child(i).nodeSize;

    const block = doc.child(clamped);
    // 块内相对偏移钳制到块内容长度内，保证光标落在同一块的同一位置附近
    const inner = Math.min(Math.max(0, inlineOffset), Math.max(0, block.content.size));
    const target = Math.min(offset + 1 + inner, doc.content.size);

    const tr = this.view.state.tr.setSelection(TextSelection.near(doc.resolve(target), 1));
    this.view.dispatch(tr);
  }

  public getHeadings(): HeadingItem[] {
    return extractHeadings(this.view.state.doc);
  }

  public scrollToHeading(pos: number) {
    let targetEl: HTMLElement | null = null;
    try {
      const dom = this.view.nodeDOM(pos);
      if (dom && dom instanceof HTMLElement) {
        targetEl = dom;
      } else {
        const domPos = this.view.domAtPos(pos);
        targetEl = (domPos.node.nodeType === Node.TEXT_NODE ? domPos.node.parentElement : domPos.node) as HTMLElement;
      }

      const doc = this.view.state.doc;
      const targetPos = Math.min(pos + 1, doc.content.size);
      const tr = this.view.state.tr.setSelection(TextSelection.create(doc, targetPos));
      this.view.dispatch(tr);
    } catch (err) {
      console.warn("Failed to scroll to heading:", err);
    }
    this.focus();
    targetEl?.scrollIntoView?.({ behavior: "smooth", block: "start" });
  }

  /**
   * 更新字数统计。
   * `markdown` 可由调用方传入已序列化的结果，避免重复遍历整篇文档。
   */
  private updateStats(markdown?: string) {
    const doc = this.view.state.doc;
    const hasInkMetadata = getDocumentInk(doc) || this.options.keepEmptyDocumentInk?.();
    const body = hasInkMetadata ? docToMarkdown(doc, { includeDocumentInk: false }) : markdown ?? this.getMarkdown();
    const stats = computeStats(body);
    this.options.onWordCountChange?.(stats);
  }

  /** 派生数据（大纲、字数）的刷新句柄 */
  private derivedTimer: ReturnType<typeof setTimeout> | null = null;

  /** 合并连续的文档变更，空闲后再重建大纲与字数统计 */
  private scheduleDerivedRefresh(markdown: string) {
    if (this.derivedTimer) clearTimeout(this.derivedTimer);
    this.derivedTimer = setTimeout(() => {
      this.derivedTimer = null;
      this.options.onOutlineChange?.(this.getHeadings());
      this.updateStats(markdown);
    }, 200);
  }

  public insertTable(rows: number, cols: number) {
    const cmd = insertTable(rows, cols);
    cmd(this.view.state, this.view.dispatch);
    this.focus();
  }

  /**
   * 在当前块之后插入一个新块并把光标放进去。
   *
   * 用于菜单里的「插入代码块 / 公式块」——它们对应 Typora 的
   * Ctrl+Shift+K / Ctrl+Shift+M，用户期望是「新建一个块」，而不是
   * 把当前段落转换掉。
   */
  private runInsertBlock(node: PMNode): void {
    if (insertBlockAfterCurrent(node)(this.view.state, this.view.dispatch)) {
      this.focus();
    }
  }

  /** 插入一个代码块（语言留空，由块上的语言下拉选择） */
  public insertCodeBlock(language = ""): void {
    this.runInsertBlock(schema.nodes.code_block.create({ params: language }));
  }

  /** 插入带预设或 AI 生成源码的 Mermaid 图表块 */
  public insertMermaidBlock(code: string): void {
    const trimmed = code.trim();
    this.runInsertBlock(
      schema.nodes.code_block.create(
        { params: "mermaid" },
        trimmed ? schema.text(trimmed) : undefined
      )
    );
  }

  /** 插入一个空的公式块 */
  public insertMathBlock(formula = ""): void {
    this.runInsertBlock(schema.nodes.math_block.create({ formula }));
  }

  /** 插入图片节点；src 由调用方决定（data URL 或相对路径） */
  public insertImage(src: string, alt = "", title: string | null = null): void {
    const node = schema.nodes.image.create({ src, alt, title });
    this.view.dispatch(this.view.state.tr.replaceSelectionWith(node).scrollIntoView());
    this.focus();
  }

  /** 打开表格插入对话框前若来自块旁 `+` 菜单，先落定光标到目标块（空段原地，否则后插空段） */
  public prepareInsertAtBlock(blockPos?: number): void {
    if (typeof blockPos !== "number") return;
    const doc = this.view.state.doc;
    const clamped = Math.max(0, Math.min(blockPos, doc.content.size));
    const node = doc.nodeAt(clamped);
    if (!node) return;
    if (node.type.name === "paragraph" && node.content.size === 0) {
      const tr = this.view.state.tr.setSelection(TextSelection.create(doc, clamped + 1));
      this.view.dispatch(tr);
      return;
    }
    const empty = schema.nodes.paragraph.createAndFill();
    if (!empty) return;
    const insertPos = clamped + node.nodeSize;
    const tr = this.view.state.tr.insert(insertPos, empty);
    tr.setSelection(TextSelection.create(tr.doc, insertPos + 1));
    this.view.dispatch(tr);
  }

  public canInsertMwCanvas(): boolean {
    return Boolean(this.options.onInsertMwCanvas);
  }

  public commitMwCanvasText(): boolean {
    const views = Array.from(this.canvasViews);
    if (views.some((canvas) => canvas.isComposingText)) return false;
    for (const canvas of views) canvas.commitPendingText();
    return true;
  }

  /** 执行统一的块级插入动作（菜单 / 右键 / 块旁 `+` 按钮 / `/` 面板通用） */
  public executeInsertAction(action: InsertActionId, blockPos?: number): void {
    const placeNode = (node: PMNode) => {
      if (typeof blockPos === "number") {
        insertBlockAtPos(node, blockPos)(this.view.state, this.view.dispatch);
      } else {
        insertBlockAtPos(node)(this.view.state, this.view.dispatch);
      }
      this.focus();
    };

    const makeParagraph = (text = "") =>
      schema.nodes.paragraph.create(null, text ? [schema.text(text)] : []);

    switch (action) {
      case "heading_1":
        placeNode(schema.nodes.heading.create({ level: 1 }));
        break;
      case "heading_2":
        placeNode(schema.nodes.heading.create({ level: 2 }));
        break;
      case "heading_3":
        placeNode(schema.nodes.heading.create({ level: 3 }));
        break;
      case "table":
        if (this.options.openTableInsertDialog) {
          this.options.openTableInsertDialog(blockPos);
        } else {
          this.insertTable(4, 3);
        }
        break;
      case "code_block":
        placeNode(schema.nodes.code_block.create({ params: "" }));
        break;
      case "math_block":
        placeNode(schema.nodes.math_block.create({ formula: "" }));
        break;
      case "mermaid":
        placeNode(
          schema.nodes.code_block.create(
            { params: "mermaid" },
            schema.text(DEFAULT_MERMAID_TEMPLATE)
          )
        );
        break;
      case "uml":
        if (this.options.openUmlCreator) {
          this.options.openUmlCreator(blockPos);
        }
        break;
      case "mw_canvas": {
        if (!this.canInsertMwCanvas()) break;
        const node = schema.nodes.mw_canvas.create({
          scene: { version: 1, id: crypto.randomUUID(), objects: [] },
        });
        const inserted = insertBlockAtPos(node, blockPos)(this.view.state, (tr) => {
          this.options.onInsertMwCanvas?.();
          this.view.dispatch(closeHistory(tr));
        });
        if (inserted) this.focus();
        break;
      }
      case "image":
        if (this.options.openImagePicker) {
          this.options.openImagePicker(blockPos);
        }
        break;
      case "task_list": {
        const item = schema.nodes.task_item.create({ checked: false }, [makeParagraph()]);
        placeNode(schema.nodes.task_list.create(null, [item]));
        break;
      }
      case "bullet_list": {
        const item = schema.nodes.list_item.create(null, [makeParagraph()]);
        placeNode(schema.nodes.bullet_list.create(null, [item]));
        break;
      }
      case "ordered_list": {
        const item = schema.nodes.list_item.create({ }, [makeParagraph()]);
        placeNode(schema.nodes.ordered_list.create({ order: 1 }, [item]));
        break;
      }
      case "blockquote":
        placeNode(schema.nodes.blockquote.create(null, [makeParagraph()]));
        break;
      case "horizontal_rule":
        placeNode(schema.nodes.horizontal_rule.create());
        break;
      case "front_matter":
        insertFrontMatterBlock(this.view.state, this.view.dispatch);
        this.focus();
        break;
    }
  }

  /** 在块旁 `+` 按钮下方弹出块级插入菜单 */
  public showBlockInsertMenu(blockPos: number, anchorRect: DOMRect): void {
    const items: MenuItem[] = INSERT_CATALOG.filter((entry) => entry.id !== "mw_canvas" || this.canInsertMwCanvas()).map((entry) => ({
      label: `${entry.icon}  ${entry.label}`,
      shortcut: entry.shortcut,
      onClick: () => this.executeInsertAction(entry.id, blockPos),
    }));
    openMenuAt(anchorRect, items, undefined, "start");
  }

  /**
   * 让所有 UML 图形预览重新读取文件。
   *
   * 编辑完 .uml.json 保存回来后调用。直接遍历 DOM 找到对应的
   * NodeView 实例重新渲染，比伪造文档事务更可靠。
   */
  public refreshImageViews(): void {
    const host = this.view.dom;
    host.querySelectorAll<HTMLElement>(".md-uml-wrap").forEach((el) => {
      const view = (el as unknown as { __mwImageView?: { reload?: () => void } }).__mwImageView;
      view?.reload?.();
    });
  }

  public focusStart() {
    const tr = this.view.state.tr.setSelection(Selection.atStart(this.view.state.doc));
    this.view.dispatch(tr);
    this.focus();
  }

  public focus() {
    const scroller = this.editorScroller();
    const top = scroller?.scrollTop;
    this.view.focus();
    if (scroller && top !== undefined && scroller.scrollTop !== top) scroller.scrollTop = top;
  }

  /** 让编辑器失焦：语法符号随之折叠为解析后的纯净排版 */
  public blur() {
    (this.view.dom as HTMLElement).blur();
  }

  private searchPanel: SearchPanel | null = null;
  private contextMenu: ContextMenu | null = null;

  /** 打开查找/替换面板（对标 Typora 的 Ctrl+F / Ctrl+H） */
  public openSearch(replaceMode = false) {
    if (!this.searchPanel) {
      this.searchPanel = new SearchPanel(this.view);
    }
    this.searchPanel.open(replaceMode);
  }

  public closeSearch() {
    this.searchPanel?.close();
  }

  public toggleSearch(replaceMode = false) {
    if (this.searchPanel?.isOpen()) {
      this.searchPanel.close();
    } else {
      this.openSearch(replaceMode);
    }
  }

  public getSearchPanel(): SearchPanel | null {
    return this.searchPanel;
  }

  public destroy() {
    this.clearSearchHighlight(false);
    if (this.derivedTimer) {
      clearTimeout(this.derivedTimer);
      this.derivedTimer = null;
    }
    this.contextMenu?.destroy();
    this.searchPanel?.destroy();
    this.view.destroy();
  }
}
