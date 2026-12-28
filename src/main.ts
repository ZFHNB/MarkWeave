import "./styles/typora-theme.css";
import "./styles/note-view.css";
import "./styles/workspace.css";
import { linkDesktopPdf } from "./translation/linked-pdf";
import { installSidebarResize } from "./ui/sidebar-resize";
import { workspaceIcon } from "./ui/workspace-icons";
import { mountWindowTitleBar } from "./ui/window-titlebar";
import { reconcileTabs } from "./workspace/tab-strip-view";
import type { Node as PMNode } from "prosemirror-model";
import { MarkWeaveEditor } from "./editor";
import type { DocumentInkOverlay } from "./editor/document-ink-overlay";
import { getDocumentInk } from "./drawing/document-ink";
import { schema } from "./editor/schema";
import { SourceSearchPanel } from "./editor/search/source-search";
import {
  alertDialog,
  confirmDialog,
  escapeHtml,
  openDialog,
  openMenu,
  openMenuAt,
  promptDialog,
  toast,
  toastWithAction,
  type MenuItem,
} from "./ui/components";
import type { HeadingItem } from "./editor/outline";
import {
  buildOutlineTree,
  filterOutline,
  findActiveHeading,
  type OutlineNode,
} from "./editor/outline-tree";
import { openTableInsertDialog } from "./editor/table/insert-dialog";
import {
  type StoredDocument,
  isNewDocumentTitle,
  nextNewDocumentTitle,
  type WorkspaceStateV1,
  createDocument,
  createTemporaryDocument,
  createWorkspace,
  isBlankTemporaryDocument,
  loadWorkspace,
  saveWorkspace,
  uniqueTitle,
} from "./workspace/store";
import { applyDocumentSwitch } from "./workspace/session";
import { isContentDirty, needsDocumentSave, normalizeForCompare } from "./workspace/dirty-state";
import { getDesktopAPI } from "./platform/desktop";
import { NoteView } from "./ui/note-view";
import {
  browserOriginalPreview,
  desktopOriginalPreview,
  isMarkdownFile,
  originalPathFromMarkdown,
  withOriginalSource,
  type BrowserOriginal,
} from "./workspace/imported-source";
import { pickLocalImage } from "./editor/plugins/images";
import { resolveImageFilePath } from "./editor/nodeviews/image-actions";
import {
  applyOpenedFile,
  extractFileName,
  findOpenDocumentByPath,
  isMwDocument,
  isMwFile,
  markDocumentSaved,
  suggestedSaveName,
  wouldLoseEdits,
  type DesktopFile,
} from "./platform/documents";
import { resolveTheme, type ThemeSetting } from "./platform/theme";
import { normalizeLanguage, type Language } from "./platform/i18n";
import {
  type MermaidThemePreference,
  normalizeMermaidTheme,
} from "./platform/mermaid-theme";
import {
  resolveBoundBackupDir,
  type DesktopStorageConfig,
} from "./workspace/bound-storage";
import {
  DOC_ORGANIZER_STORAGE_KEY,
  WORKSPACE_TREE_ORDER_STORAGE_KEY,
  assignDocToGroup,
  buildWorkspaceFolderTree,
  collectAllCollapsibleKeys,
  createDocFolderGroup,
  dissolveDocFolderGroup,
  findGroupOfDoc,
  isOrganizerKeyCollapsed,
  moveOrganizerItem,
  normalizeDocOrganizerState,
  orderedDocIdsFromOrganizer,
  parseDocOrganizerState,
  parseWorkspaceOrderMap,
  renameDocFolderGroup,
  reorderDocumentsByIds,
  reorderSiblingKeys,
  setAllOrganizerKeysCollapsed,
  toggleOrganizerKeyCollapsed,
  type DocFolderGroup,
  type DocOrganizerState,
  type FileTreeNode,
  type FlatFile,
  type OrganizerPlacement,
} from "./workspace/file-tree";
import {
  type FolderWorkspace,
  clearRecentFiles,
  loadLastFolder,
  loadRecentFiles,
  openFolderWorkspace,
  refreshFolderWorkspace,
  rememberLastFolder,
  rememberRecentFile,
  shouldMountParentFolder,
  getFileStat,
} from "./workspace/folder-workspace";
import { SidebarSearch } from "./workspace/sidebar-search";
import { WorkspaceSearchIndex } from "./workspace/search-scope";
import { bindAssistant, type AssistantHandle } from "./ai/panel";
import { createTranslationStatus } from "./translation/background";
import { PaperSources } from "./translation/paper-sources";
import type { LiteratureInput } from "./translation/dialog";
import type { EditTarget } from "./translation/edit";
import type { CorrectionHost } from "./translation/correction";
import type { PaperAction, PaperOrigin } from "./translation/paper-output";
import { initializeEmbedding } from "./search/embedding-settings";
import { locatePassage, type Passage, type SearchDocument } from "./search/passages";
import { locateQueryRangeInSlice, locateSearchPassage, resolveQueryJumpRange } from "./search/highlight-target";
import {
  createMarkdownFile,
  createSubFolder,
  renamePath,
  revealPath,
  trashPath,
} from "./workspace/file-ops-desktop";
import {
  absolutizeImagePaths,
  convertLineEnding,
  dirname,
  ensureFinalNewline,
  isValidFileName,
  joinPath,
  normalizeMarkdownFileName,
  type LineEnding,
} from "./workspace/file-ops";
import {
  computeSelectionStats,
  createTabState,
  openTab,
  closeTab,
  activateTab,
  closeOtherTabs,
  closeAllTabs,
  closeTabsToRight,
  cycleTab,
  updateTabTitle,
  reopenClosedTab,
  type TabState,
} from "./workspace/tabs";
import {
  type PaneId,
} from "./workspace/tab-groups";
import { bindTabStripWheelScroll } from "./workspace/tab-strip-scroll";
import {
  POLL_INTERVAL_MS,
  applyReload,
  createTrackedFile,
  hasExternalChange,
  markLocalWrite,
  type TrackedFile,
} from "./workspace/external-change";
import { toStandaloneHtml } from "./export/html-export";
import { toHtml } from "./editor/commands/clipboard-formats";
import {
  EXPORT_TEMPLATES,
  buildStandaloneSlideHtml,
  buildTemplatePandocMetadata,
  openSlideModeOverlay,
  splitMarkdownIntoSlides,
  type ExportTemplateId,
} from "./export/slides-and-templates";
import { PANDOC_FORMATS, getFormat } from "./export/pandoc";
import {
  DEFAULT_SYNTAX_OPTIONS,
  docToMarkdown,
  markdownToDoc,
  setMarkdownSyntaxOptions,
  splitDocumentInk,
  withDocumentInk,
  type MarkdownSyntaxOptions,
} from "./editor/serializer/markdown";
import {
  INITIAL_UPDATE_STATE,
  createUnsupportedChannel,
  type UpdateChannel,
  type UpdateState,
  type UpdateStatus,
} from "./platform/update-channel";
import {
  buildExportMeta,
  frontMatterFromNode,
  resolveHtmlTitle,
  resolvePaperSize,
  type FrontMatter,
} from "./export/front-matter";
import {
  buildRejectedMessage,
  classifyDroppedFiles,
  dragContainsFiles,
  isPdfFile,
  type DroppedFileInfo,
} from "./workspace/file-drop";
import {
  DEFAULT_OUTPUT_LOCATION,
  LOCATION_MODE_LABELS,
  normalizeOutputLocation,
  resolveOutputLocation,
  type OutputLocationMode,
} from "./workspace/mineru-location";
import type { MineruMode, MineruSettings } from "./platform/mineru-credentials";
import {
  DEFAULT_EDITOR_BEHAVIOR,
  normalizeEditorBehavior,
  type EditorBehaviorSettings,
} from "./editor/behavior-settings";
import { renderMermaidForExport } from "./export/mermaid-render";
import {
  DEFAULT_AUTO_SAVE,
  DRAFT_MIRROR_DEBOUNCE_MS,
  autoSaveIntervalMs,
  isLegacyTimestampCopy,
  listSnapshots,
  normalizeAutoSaveSettings,
  planSnapshotWrite,
  resolveHistoryDir,
  snapshotFileName,
  shouldSaveOnChange,
  type AutoSaveSettings,
} from "./workspace/autosave";
import { detectParseMode } from "./platform/mineru-mode";
import { enhanceSettingsDescriptions, type TooltipController } from "./ui/settings-tooltip";
import { runNativeEditHistory } from "./ui/edit-history";
import {
  closeActiveCommandPalette,
  isCommandPaletteOpen,
  openCommandPalette,
  type CommandItem,
} from "./ui/command-palette";
import { version as PACKAGE_VERSION } from "../package.json";
import { openUmlEditor } from "./diagram/uml/editor-dialog";
import { createEmptyDocument } from "./diagram/uml/model";
import { serializeUMLDocument } from "./diagram/uml/serializer";
import {
  detectDiagramDrift,
  extractMarkdownHeadings,
  stripMermaidNodeLinks,
  type DiagramBoundNode,
} from "./diagram/diagram-index";
import { showAiDiagramDialog, type AiDiagramDialogOptions } from "./ai/diagram-dialog";
import type { MermaidPreviewMode } from "./editor/diagram/mermaid-preview";
import {
  buildMultiNoteSynthesisReport,
  type SynthesisSourceNote,
} from "./ai/synthesis-studio";
import {
  isWebUmlPath,
  readWebUmlDiagram,
  writeWebUmlDiagram,
  hasWebUmlDiagram,
} from "./diagram/uml/web-storage";
import {
  computeBacklinks,
  resolveNoteLinkTarget,
  type NoteLinkCandidate,
} from "./workspace/backlinks";
import {
  PdfProofingStudio,
  buildPdfCitationFootnote,
  injectPdfAcademicMetadata,
} from "./workspace/pdf-proofing";
import { INSERT_CATALOG, type InsertActionId } from "./editor/insert-catalog";
import {
  computeBlockStartLines,
  findAnchorLine,
  lineForBlockIndex,
  lineStartOffsets,
  ratioFromScroll,
} from "./editor/source-mapping";
import {
  BODY_CJK_FONTS,
  BODY_LATIN_FONTS,
  MONO_CJK_FONTS,
  MONO_LATIN_FONTS,
  normalizeFontIdForGroup,
  genericFor,
  resolveFontFamilies,
} from "./platform/fonts";
import {
  applyBuiltInTheme,
  effectiveEditorTheme,
  getAllThemes,
  getTheme,
  normalizeThemeId,
  registerCustomThemes,
} from "./platform/themes";
import {
  DEFAULT_PDF_OPTIONS,
  PAPER_SIZES_MICRONS,
  normalizePdfOptions,
  toElectronPdfOptions,
  type PdfOptions,
  type PaperSize,
} from "./platform/pdf-options";

// MinerU 设置的默认值。
// 必须定义在模块顶部：启动早期（恢复工作区时）就会经由 loadSettings()
// 访问它。若定义在使用点之后，会触发 TDZ 错误
// （Cannot access 'DEFAULT_MINERU_SETTINGS' before initialization），
// 整个应用初始化中断，表现为标签栏空白、同一文件被重复打开等异常。
const DEFAULT_MINERU_SETTINGS: MineruSettings & { cloudUploadConfirmed: boolean } = {
  mode: "local",
  cloud: { endpoint: "", hasApiKey: false, keySource: "none" },
  location: { ...DEFAULT_OUTPUT_LOCATION },
  cloudUploadConfirmed: false,
};

/** 默认图片附件归档目录名（与笔记同级） */
const DEFAULT_IMAGE_ASSET_DIR = "assets";

let currentMermaidThemePreference: MermaidThemePreference = normalizeMermaidTheme(
  typeof localStorage !== "undefined" ? localStorage.getItem("markweave_mermaid_theme") : "auto"
);

// 预设文档 1: 欢迎与特性演示
const docWelcome = `# 欢迎使用 MarkWeave

MarkWeave 是一款 AI 增强的现代 Markdown 所见即所得与可视化绘图编辑器，融合纯净写作、交互式图表、离线语义检索与全格式导出能力。

## 核心亮点与功能

### 1. 即时渲染与光标语法折叠
将光标移至下方文字中即可实时展开 Markdown 标记，移开自动折叠回纯净排版：
- 这是一段**加粗文字**，光标进入时展开 \`**\`，离开时恢复整洁排版。
- 支持*斜体*、~~删除线~~、==高亮==、^上标^、~下标~与\`const answer = 42;\` 行内代码。
- 支持 [超链接示例](https://github.com/ZFHNB/MarkWeave) 与可点击脚注引用[^1]。

### 2. 块级快捷语法与核心能力
在空行输入快捷前缀即可实时转换，悬停段落左侧可通过 \`+\` 快速插入或 \`⋮⋮\` 拖拽排序：
- **即时排版与双向同步**：基于 ProseMirror 的光标驱动语法折叠与无损 Markdown 源码往返
- **可视化双绘图引擎**：Mermaid 流程图拖拽排版（坐标注释落盘）与独立 UML 图形画布编辑
- **内置多模型 AI 助手**：支持对话、智能摘要、关联笔记发现与交互式知识图谱
- **本地离线语义混合检索**：内置小型 BGE 模型，实现关键词 + 语义向量毫秒级本地混合搜索
- **MinerU PDF 解析与全格式导出**：支持 PDF 智能解析导入与独立 HTML / PDF / Pandoc 离线导出
- **自动草稿镜像与版本保护**：自动保留多槽位历史快照（\`.markweave-history/\`），防误改丢稿
- [ ] 体验交互：点击左侧复选框勾选此项，或鼠标移至行首试着拖拽此段落

### 3. 交互表格、数学公式与代码块
点击单元格可激活顶部/侧边悬浮操作栏并支持 \`Tab\` 末尾自动增行；点击公式可直接编辑 LaTeX：

| 功能模块 | 触发方式 | 典型能力 |
| :--- | :---: | ---: |
| 可交互表格 | \`Ctrl+T\` / 插入菜单 | 对齐切换 · 行列增删 |
| 数学公式 | \`$...$\` / \`$$\` | KaTeX 离线矢量渲染 |
| Mermaid 图表 | \` \`\`\`mermaid \` | 节点拖拽 · 连线换向 |

$$
\\frac{1}{\\sigma \\sqrt{2\\pi}} \\, e^{-\\frac{1}{2}\\left(\\frac{x-\\mu}{\\sigma}\\right)^2}
$$

\`\`\`typescript
interface EditorConfig {
  mode: "live-preview" | "source-code";
  syntaxFolding: boolean;
  theme: "default" | "github" | "night";
}

const config: EditorConfig = {
  mode: "live-preview",
  syntaxFolding: true,
  theme: "default",
};
\`\`\`

### 4. Mermaid 与 UML 可视化绘图
点击图表可切换预览、源码、排布方向与折线拐角风格；开启「图表编辑」后支持节点自由拖拽、格点吸附、箭头反转与行内修改文字，排版元数据以标准注释无损保存在 Markdown 中：

\`\`\`mermaid
graph TD
    A[Markdown 纯文本] -->|解析| B(ProseMirror 文档树)
    B -->|语法折叠| C{光标位置判定}
    C -->|移出标记| D[纯净即时排版]
    C -->|移入标记| E[展开原始符号]
    B -->|图表引擎| F[Mermaid 与 UML 交互编辑]
\`\`\`

> 让排版退居幕后，使创作、检索与思考同屏流转。

[^1]: 悬停正文脚注编号可快速预览内容，点击即可跳转到底部直接编辑并通过 \`↩\` 按钮返回原文位置。
`;

// 预设文档 2: 系统架构设计规范
const docArchitecture = `# 系统架构设计规范

## 1. 总体分层模型

MarkWeave 采用前后端解耦的模块化分层架构：

- **编辑内核层**：基于 ProseMirror 的 Schema、双向 Markdown 序列化器与光标驱动语法折叠插件
- **图形与组件层**：代码高亮块、KaTeX 公式块、可交互表格、Mermaid 可视化交互器与独立 UML 图形编辑器
- **AI 与检索层**：基于本地 BGE 模型的离线向量索引、关键词/语义混合检索，以及支持多模型对话、摘要、关联发现与知识图谱的 AI 侧边栏
- **文档与导入导出层**：工作区管理、MinerU PDF 解析导入、独立 HTML / PDF / Pandoc 离线导出与草稿历史保护
- **桌面运行时**：基于 Electron 安全沙箱的原生文件管理、系统加密凭据库与原生菜单系统

## 2. 文档状态流转

\`\`\`
Markdown 纯文本
     │ (markdownToDoc)
     ▼
ProseMirror 文档树
     │ (语法折叠与节点视图)
     ▼
所见即所得交互界面
     │ (docToMarkdown)
     ▼
标准 Markdown 源码
\`\`\`
`;

// 预设文档 3: REA 逆向技术手记
const docReaNotes = `# REA 逆向技术手记

基于逆向工程分析整理的即时渲染编辑器核心机制记录：

## 1. 模块组织架构
- **Module 10 · JSBridge**：处理 Electron 与 WebKit 原生进程通信及多格式剪贴板读写。
- **Module 12 · toMark**：AST 转 Markdown 递归序列化器，保持源码往返一致性。
- **Module 13 · Node & NodeMap**：双向链表文档结构，维护父子及前后节点索引。
- **Module 14 · toHTML**：AST 转 HTML 渲染器，动态附加节点标识属性。
- **Module 1a · splitAt / breakOn**：块级与行内节点的拆分、合并与回车换行事务。

## 2. 即时渲染核心机制
所见即所得即时渲染并非双栏对照预览，而是在同一编辑容器内实现：
1. 将原始标记符号包裹在元信息节点中；
2. 非编辑状态下通过样式折叠标记符号；
3. 当光标移入当前语法作用域时自动展开标记以便精细修改。
`;

// 工作区多文档管理状态与种子文档
const seededDocuments: StoredDocument[] = [
  createDocument("欢迎使用 MarkWeave.md", docWelcome),
  createDocument("系统架构设计规范.md", docArchitecture),
  createDocument("REA 逆向技术手记.md", docReaNotes),
];

const seededWorkspace: WorkspaceStateV1 = createWorkspace(
  seededDocuments,
  seededDocuments[0].id
);

let workspaceState: WorkspaceStateV1;
try {
  // 关闭「恢复上次会话」时跳过本地存档，直接从初始文档开始
  const behavior = loadEditorBehavior();
  workspaceState = behavior.restoreSession
    ? loadWorkspace(localStorage, seededWorkspace)
    : seededWorkspace;
} catch (err) {
  console.warn("Failed to load workspace, using fallback:", err);
  workspaceState = seededWorkspace;
}

if (!workspaceState.documents || (!workspaceState.documents.length && workspaceState.activeDocId)) {
  workspaceState = seededWorkspace;
}

let documents: StoredDocument[] = workspaceState.documents;
let assistant: AssistantHandle | undefined;
let indexedDocumentList = "";
let sidebarSearch: SidebarSearch | undefined;
/** 双向链接补全 / 悬停预览 / 反向引用使用的笔记快照（异步刷新，包含工作区正文） */
let linkableNotesCache: NoteLinkCandidate[] = [];
let activeDocId: string = workspaceState.activeDocId;
if (!activeDocId) {
  const draft = createTemporaryDocument();
  documents = [...documents, draft];
  activeDocId = draft.id;
}
if (!documents.some((d) => d.id === activeDocId)) {
  activeDocId = documents[0].id;
}

initializeEmbedding();

// 初始化应用 DOM 结构
const app = document.querySelector<HTMLDivElement>("#app")!;
const windowMenu = getDesktopAPI()?.titleBar;
const windowCaption = windowMenu ? mountWindowTitleBar(app, windowMenu) : null;
app.innerHTML = `
  <!-- 侧边栏 (Sidebar) -->
  <aside class="ty-sidebar" id="sidebar" role="navigation" aria-label="侧边栏">
    <div class="ty-sidebar-brand">
      <img src="./favicon.svg" alt="" width="25" height="25" draggable="false" />
      MarkWeave
      <button type="button" class="ty-search-new" id="btn-new-file" aria-label="新建文档" title="新建文档 (Ctrl+N)">${workspaceIcon("Plus", 17).outerHTML}</button>
    </div>
    <div class="ty-sidebar-tabs" role="group" aria-label="侧栏视图">
      <button type="button" class="ty-sidebar-tab active" data-tab="files" aria-pressed="true" aria-controls="files-container">${workspaceIcon("Files", 15).outerHTML}文件</button>
      <button type="button" class="ty-sidebar-tab" data-tab="outline" aria-pressed="false" aria-controls="outline-container">${workspaceIcon("ListTree", 15).outerHTML}大纲</button>
    </div>
    <div class="ty-sidebar-content" id="sidebar-content">
      <!-- 大纲目录容器 -->
      <div id="outline-container" hidden>
        <div class="ty-outline-toolbar">
          <input type="search" id="outline-filter" class="ty-outline-filter" placeholder="过滤标题…" aria-label="过滤大纲标题" />
          <button type="button" class="ty-outline-tool-btn" id="btn-outline-h2" title="仅展开到二级标题 (H1–H2)">H2</button>
          <button type="button" class="ty-outline-tool-btn" id="btn-outline-collapse" title="折叠全部层级">收起</button>
          <button type="button" class="ty-outline-tool-btn" id="btn-outline-expand" title="展开全部层级">展开</button>
        </div>
        <div id="outline-list"></div>
      </div>
      <!-- 文件列表容器 -->
      <div id="files-container">
        <div class="ty-sidebar-search-row">
          <div class="ty-sidebar-search" role="search" aria-label="文件搜索">
            <button type="button" class="ty-search-mode" id="sidebar-search-mode" aria-label="混合搜索">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"></svg><span class="ty-search-mode-label">混合</span>
            </button>
            <input type="search" id="sidebar-search-input" placeholder="搜索文件或正文" aria-label="搜索文件名或正文"
              role="combobox" aria-controls="sidebar-search-list" aria-expanded="false" aria-autocomplete="list" />
            <button type="button" class="ty-search-clear" id="sidebar-search-clear" aria-label="清除搜索" title="清除搜索 (Esc)" hidden>×</button>
            <kbd class="ty-search-shortcut" aria-hidden="true">Ctrl+K</kbd>
          </div>
        </div>
        <div class="ty-workspace-bar" id="workspace-bar" style="display: none;">
          <span class="ty-workspace-path" id="workspace-path"></span>
          <div class="ty-workspace-actions">
            <button class="ty-workspace-btn" id="btn-new-workspace-file" title="在文件夹中新建文档">＋</button>
            <button class="ty-workspace-btn" id="btn-refresh-folder" title="刷新文件夹">↻</button>
            <button class="ty-workspace-btn" id="btn-close-folder" title="关闭文件夹">×</button>
          </div>
        </div>
        <div class="ty-files-toolbar" id="files-toolbar">
          <span class="ty-files-toolbar-label">文件与目录</span>
          <div class="ty-files-toolbar-actions">
            <button type="button" class="ty-outline-tool-btn" id="btn-files-new-group" aria-label="新建收纳目录" title="新建收纳目录">${workspaceIcon("FolderPlus").outerHTML}</button>
            <button type="button" class="ty-outline-tool-btn" id="btn-files-expand-all" aria-label="展开全部目录与分组" title="展开全部目录与分组">${workspaceIcon("ChevronsUpDown").outerHTML}</button>
            <button type="button" class="ty-outline-tool-btn" id="btn-files-collapse-all" aria-label="收起全部目录与分组" title="收起全部目录与分组">${workspaceIcon("ChevronsDownUp").outerHTML}</button>
          </div>
        </div>
        <div id="file-list-items"></div>
        <section id="sidebar-search-results" hidden aria-label="搜索结果">
          <div class="ty-search-results-header">
            <span>搜索结果</span>
            <div id="sidebar-search-status" role="status"></div>
          </div>
          <div id="sidebar-search-list" role="listbox" aria-label="搜索结果"></div>
        </section>
      </div>
    </div>
    <div class="ty-sidebar-tools" role="group" aria-label="侧栏设置">
      <button class="ty-icon-btn ty-theme-toggle" id="btn-toggle-theme" title="切换明亮/暗色主题" aria-label="切换明亮/暗色主题">
        <svg class="ty-theme-icon ty-theme-icon-moon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
        <svg class="ty-theme-icon ty-theme-icon-sun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>
      </button>
      <button class="ty-icon-btn" id="btn-open-settings-quick" title="偏好设置 (Ctrl+,)" aria-label="偏好设置">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
      </button>
      <button class="ty-icon-btn" id="btn-shortcuts-help" type="button" title="快捷键总览 (F1)" aria-label="快捷键总览">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
      </button>
    </div>
    <input type="file" id="local-file-input" hidden aria-label="选择本地文件" />
  </aside>

  <!-- 主编辑区 -->
  <main class="ty-main-container">
    <!-- 顶部轻量工具栏 -->
    <header class="ty-header-bar">
      <div class="ty-header-left">
        ${getDesktopAPI() ? "" : `
        <button class="ty-icon-btn ty-menu-trigger" id="btn-file-menu" title="文件菜单" aria-haspopup="menu" aria-expanded="false">
          文件
        </button>
        <button class="ty-icon-btn ty-menu-trigger" id="btn-insert-menu" title="插入块与元素" aria-haspopup="menu" aria-expanded="false">
          插入
        </button>
        `}
        <button class="ty-icon-btn ty-editor-mode" id="btn-toggle-sidebar" title="切换侧边栏 (Ctrl+Shift+L)" aria-label="切换侧边栏" aria-controls="sidebar" aria-expanded="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><line x1="9" y1="3" x2="9" y2="21"/></svg>
        </button>
        <span class="ty-doc-title" id="doc-title">欢迎使用 MarkWeave.md</span>
      </div>
      <div class="ty-header-right">
        <span class="ty-save-status" id="save-status" aria-live="polite"></span>
        <button class="ty-icon-btn ty-save-btn" id="btn-save-file" title="保存文件 (Ctrl+S)" aria-label="保存文件">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
        </button>
        <button class="ty-icon-btn mw-document-ink-toggle" id="btn-document-ink" type="button" aria-pressed="false" aria-label="正文手绘批注" title="开启正文手绘批注（直接在段落上方书写与标注，按 Esc 返回文字编辑）">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4 20 4-1 11-11-3-3L5 16l-1 4Zm10-13 3 3m-7 10h10"/></svg>
        </button>
        <button class="ty-icon-btn" id="btn-toggle-source" title="切换源码模式 (Ctrl+/)" aria-label="切换源码模式">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>
        </button>
        <button class="ty-icon-btn ty-editor-mode" id="btn-focus-mode" type="button" title="专注模式 (F8)" aria-label="专注模式" aria-pressed="false">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 4H6a2 2 0 0 0-2 2v2m12-4h2a2 2 0 0 1 2 2v2m0 8v2a2 2 0 0 1-2 2h-2m-8 0H6a2 2 0 0 1-2-2v-2"/><circle cx="12" cy="12" r="2.5"/></svg>
        </button>
        <button class="ty-icon-btn ty-editor-mode" id="btn-typewriter-mode" type="button" title="打字机模式 (F9)" aria-label="打字机模式" aria-pressed="false">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M7 10h.01m3.3 0h.01m3.3 0h.01m3.3 0h.01M7 14h.01m3 0h4m3 0h.01"/></svg>
        </button>
        <button class="ty-icon-btn ty-editor-mode" id="btn-ai-assistant" type="button" title="切换 AI 侧栏 (Ctrl+Shift+A)" aria-label="AI 助手" aria-expanded="false">
          ${workspaceIcon("Sparkles").outerHTML}<span>AI 助手</span>
        </button>
      </div>
    </header>

    <!-- 文档标签页（左右两个标签组，支持 VS Code 式分栏） -->
    <div class="ty-tab-groups" id="tab-groups">
      <div class="ty-tab-group" data-pane="primary">
        <div class="ty-tab-strip" id="tab-strip" data-pane="primary" style="display: none;"></div>
      </div>
      <div class="ty-tab-group" data-pane="secondary" id="secondary-tab-group" hidden>
        <div class="ty-tab-strip" id="tab-strip-secondary" data-pane="secondary" style="display: none;"></div>
      </div>
    </div>
    <div id="note-view-controls"></div>

    <!-- 主编辑区（可挂载左侧 PDF 原文对照双栏） -->
    <div class="ty-editor-body-row" id="editor-body-row">
      <aside id="pdf-proofing-pane" class="ty-pdf-proofing-pane" hidden aria-label="PDF 原文对照"></aside>

      <!-- 滚动容器与 ProseMirror 挂载点 -->
      <div class="ty-editor-scroller" id="editor-scroller-primary" data-pane="primary">
        <div id="write" role="textbox" aria-multiline="true" aria-label="Markdown 编辑器"></div>
        <section id="backlinks-panel" class="ty-backlinks-panel" hidden aria-label="反向引用"></section>
      </div>

      <!-- 分栏分隔条：拖动调整左右宽度 -->
      <div class="ty-pane-splitter" id="pane-splitter" role="separator" aria-orientation="vertical" title="拖动调整两栏宽度" hidden></div>

      <!-- 分栏后的第二编辑器（默认隐藏） -->
      <div class="ty-editor-scroller ty-editor-scroller-secondary is-split-closed" id="editor-scroller-secondary" data-pane="secondary">
        <div id="write-secondary" role="textbox" aria-multiline="true" aria-label="Markdown 编辑器（右侧分栏）"></div>
      </div>

      <!-- 源码模式全屏编辑器 -->
      <textarea id="source-editor" spellcheck="false" aria-label="Markdown 源码编辑器"></textarea>
    </div>
    <section id="original-preview" hidden></section>

    <!-- 底部状态栏 -->
    <footer class="ty-footer">
      <div class="ty-footer-left">
        <button class="ty-view-toggle" id="btn-view-toggle" title="切换视图 (Ctrl+/)">
          <span class="ty-view-toggle-icon" id="view-toggle-icon">&lt;/&gt;</span>
          <span class="ty-view-toggle-label" id="view-toggle-label">源码模式</span>
        </button>
        <span class="ty-footer-divider"></span>
        <button class="ty-view-toggle ty-ink-visibility-toggle" id="btn-toggle-ink-visibility" type="button" aria-pressed="true" title="显示 / 隐藏当前文档的笔迹">
          <span class="ty-view-toggle-icon" aria-hidden="true">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12Z"/><circle cx="12" cy="12" r="3"/></svg>
          </span>
          <span class="ty-view-toggle-label" id="ink-visibility-label">笔迹</span>
        </button>
        <span class="ty-footer-divider"></span>
        <span id="stat-words">0 词</span>
        <span id="stat-chars">0 字符</span>
        <span id="stat-lines">0 行</span>
        <span id="stat-selection" class="ty-stat-selection" style="display: none;"></span>
      </div>
      <div id="translation-status" hidden></div>
    </footer>
  </main>
`;

// 获取界面元素
const mountEl = document.getElementById("write")!;
const editorBody = document.getElementById("editor-body-row")!;
const pdfProofingPane = document.getElementById("pdf-proofing-pane") as HTMLElement | null;
const backlinksPanel = document.getElementById("backlinks-panel") as HTMLElement | null;
const sourceEditor = document.getElementById("source-editor") as HTMLTextAreaElement;
const outlineContainer = document.getElementById("outline-container")!;
const filesContainer = document.getElementById("files-container")!;
const fileListContainer = document.getElementById("file-list-items")!;
const sidebar = document.getElementById("sidebar")!;
installSidebarResize(sidebar);
const docTitleEl = document.getElementById("doc-title")!;
const btnToggleSidebar = document.getElementById("btn-toggle-sidebar")!;
const btnToggleSource = document.getElementById("btn-toggle-source")!;
const btnDocumentInk = document.querySelector<HTMLButtonElement>("#btn-document-ink")!;
const btnToggleInkVisibility = document.querySelector<HTMLButtonElement>("#btn-toggle-ink-visibility")!;
const btnViewToggle = document.getElementById("btn-view-toggle") as HTMLButtonElement;
const viewToggleIcon = document.getElementById("view-toggle-icon") as HTMLElement;
const viewToggleLabel = document.getElementById("view-toggle-label") as HTMLElement;
const btnToggleTheme = document.getElementById("btn-toggle-theme")!;
const btnFocusMode = document.getElementById("btn-focus-mode")!;
const btnTypewriterMode = document.getElementById("btn-typewriter-mode")!;
const btnFileMenu = document.querySelector<HTMLButtonElement>("#btn-file-menu");
const btnInsertMenu = document.querySelector<HTMLButtonElement>("#btn-insert-menu");
const btnOpenSettingsQuick = document.getElementById("btn-open-settings-quick")!;
const btnSaveFile = document.getElementById("btn-save-file") as HTMLButtonElement;
const saveStatusEl = document.getElementById("save-status") as HTMLElement;
const btnNewFile = document.getElementById("btn-new-file")!;
const localFileInput = document.getElementById("local-file-input") as HTMLInputElement;
const btnRefreshFolder = document.getElementById("btn-refresh-folder") as HTMLButtonElement;
const btnNewWorkspaceFile = document.getElementById("btn-new-workspace-file") as HTMLButtonElement;
const btnCloseFolder = document.getElementById("btn-close-folder") as HTMLButtonElement;
const workspaceBar = document.getElementById("workspace-bar") as HTMLElement;
const workspacePathEl = document.getElementById("workspace-path") as HTMLElement;

const statWords = document.getElementById("stat-words")!;
const statChars = document.getElementById("stat-chars")!;
const statLines = document.getElementById("stat-lines")!;
const statSelection = document.getElementById("stat-selection") as HTMLElement;
const tabStrip = document.getElementById("tab-strip") as HTMLElement;

// 保存工作区防抖与即时落盘
let saveTimer: ReturnType<typeof setTimeout> | null = null;

// 模块级共享状态与单例引用（统一置于 bootstrap 之前，避免前向引用触发 TDZ 或读到 undefined）
let workspaceRoot: string | null = loadLastFolder();
let workspaceFiles: FlatFile[] = [];
let workspaceRefreshId = 0;
const workspaceIndex = new WorkspaceSearchIndex(getDesktopAPI()?.readFile);
const changedWorkspacePaths = new Set<string>();
let watchedWorkspaceRoot: string | null = null;
let workspacePolling: ReturnType<typeof setInterval> | undefined;
let activeFilePath: string | null = null;
let tabState: TabState = createTabState();
let tabClosePending = false;
let outlineHeadings: HeadingItem[] = [];
let outlineQuery = "";
let outlineFilterBound = false;
let outlineCollapseBound = false;
const collapsedOutline = new Set<string>();
let outlineListEl: HTMLElement | null = null;
let outlineActiveId: string | null = null;
let backlinksTimer: ReturnType<typeof setTimeout> | null = null;
let backlinksCollapsed = false;
let dragDepth = 0;
let dropOverlay: HTMLElement | null = null;
let mineruBusy = false;
let pendingMineruResult: { path: string; seconds: number } | null = null;
const pdfSourceByDocPath = new Map<string, string>();
const browserOriginals = new Map<string, BrowserOriginal>();
const paperSources = new PaperSources();
let pdfProofingStudio: PdfProofingStudio | null = null;
let noteView: NoteView | null = null;
let documentInkOverlay: DocumentInkOverlay | null = null;
const trackedFiles = new Map<string, TrackedFile>();
const externalChangePrompting = new Set<string>();
let externalChangeRoundBusy = false;
let isSourceMode = false;
// File saves and debounced workspace snapshots may advance updatedAt without an edit.
let sourceRevision = 0;
let sourceSearchPanel: SourceSearchPanel | null = null;
let autoSaveSettings: AutoSaveSettings = { ...DEFAULT_AUTO_SAVE };
let desktopStorageConfig: DesktopStorageConfig | null = null;
let autoSaveTimer: ReturnType<typeof setInterval> | null = null;
let autoSaveOnChangeTimer: ReturnType<typeof setTimeout> | null = null;
let statusResetTimer: ReturnType<typeof setTimeout> | null = null;
const draftMirrorAt = new Map<string, number>();
const draftMirrorTimers = new Map<string, ReturnType<typeof setTimeout>>();
const archivedThisSession = new Set<string>();
let windowClosePending = false;

/* ---------- 分栏（VS Code 式左右标签组）相关状态 ---------- */
/** 右侧分栏的编辑器实例；未分栏时为 null */
let secondaryEditor: MarkWeaveEditor | null = null;
/** 右侧分栏自己的正文笔迹覆盖层（审查 P0：右栏必须显示所属文档的笔迹） */
let secondaryInkOverlay: DocumentInkOverlay | null = null;
/** 右侧编辑器绑定的当前激活文档 id */
let secondaryDocId: string | null = null;
/** 右侧分栏中打开的标签 id 列表 */
let secondaryTabIds: string[] = [];
/** 各分栏上次激活的标签 id，用于在切标签时把目标标签滚入视口 */
const lastActiveTabByPane: Record<PaneId, string | null> = { primary: null, secondary: null };
/** 右侧分栏宽度占比（0.2–0.8），持久化到 localStorage */
let splitRatio = 0.5;
/** 当前获得焦点的编辑器：决定 Ctrl+S / 插入 / 格式等命令作用在哪一栏 */
let activePane: PaneId = "primary";
/** 正在创建右侧编辑器（容器已可见、编辑器尚未就绪） */
let splitPending = false;
/** 右侧 ProseMirror 挂载点（模板里静态存在，这里提前取到以便早期逻辑引用） */
let secondaryMountEl: HTMLElement | null = document.getElementById("write-secondary");

const translationCorrections: CorrectionHost = {
  target(file) {
    const target = currentEditTarget();
    const key = (value: string) => value.replace(/\\/g, "/").replace(/^[a-z]:.*/i, v => v.toLowerCase());
    if (target?.path && key(target.path) === key(file)) return target;
  },
  jump(start, text) {
    noteView?.showNote(false);
    if (isSourceMode) {
      sourceEditor.focus();
      sourceEditor.setSelectionRange(start, start + text.length);
      sourceEditor.scrollTop = sourceTopForOffset(sourceEditor.value, start);
    } else {
      const editor = paneEditorOf(activePane);
      editor.focus();
      editor.scrollToMarkdownOffset(start, start + text.length, text);
    }
  },
};
const translationStatus = createTranslationStatus(document.getElementById("translation-status")!, () => assistant?.sync(), translationCorrections);

/* ---------- 左侧文件列表：目录收纳、折叠状态与拖拽排序 ---------- */
let docOrganizerState: DocOrganizerState = parseDocOrganizerState(
  localStorage.getItem(DOC_ORGANIZER_STORAGE_KEY),
  documents.filter((doc) => !isBlankTemporaryDocument(doc)).map((d) => d.id)
);
let wsTreeCustomOrder: Record<string, Record<string, string[]>> = parseWorkspaceOrderMap(
  localStorage.getItem(WORKSPACE_TREE_ORDER_STORAGE_KEY)
);
type SidebarDragState =
  | { kind: "doc-item"; token: string }
  | { kind: "ws-node"; parentPath: string; relPath: string }
  | null;
let activeSidebarDrag: SidebarDragState = null;
const sidebarCollapsedBtn = document.getElementById("btn-files-collapse-all") as HTMLButtonElement | null;
const sidebarExpandBtn = document.getElementById("btn-files-expand-all") as HTMLButtonElement | null;
const sidebarNewGroupBtn = document.getElementById("btn-files-new-group") as HTMLButtonElement | null;

function scheduleSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
  }
  saveTimer = setTimeout(() => {
    saveTimer = null;
    flushSave();
  }, 500);
}

function flushSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    if (isSourceMode) {
      const activeDoc = documents.find((d) => d.id === activeDocId);
      if (activeDoc && activeDoc.content !== sourceEditor.value) {
        activeDoc.content = sourceEditor.value;
        activeDoc.dirty = isContentDirty(activeDoc);
        activeDoc.updatedAt = Date.now();
      }
    }
    const state: WorkspaceStateV1 = {
      version: 1,
      documents: paperSources.forSession(documents),
      activeDocId,
      savedAt: Date.now(),
    };
    saveWorkspace(state, localStorage);
  } catch (err) {
    console.error("Failed to save workspace to localStorage:", err);
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    flushSave();
  }
});

window.addEventListener("beforeunload", () => {
  flushSave();
});

// 标题同步辅助函数

function syncTitle(title: string) {
  const currentDoc = documents.find((d) => d.id === activeDocId);
  const isDirty = Boolean(currentDoc && currentDoc.filePath && currentDoc.dirty);
  const displayTitle = isDirty ? `• ${title}` : title;
  // 两处保持一致：界面标题栏与窗口标题都反映"是否未保存"；
  // 存在顶部标签条时不重复占位展示同一文件名，避免侧栏/顶栏/标签三重重复。
  if (docTitleEl.textContent !== displayTitle) docTitleEl.textContent = displayTitle;
  if (windowCaption && windowCaption.textContent !== displayTitle) {
    windowCaption.textContent = windowCaption.title = displayTitle;
  }
  docTitleEl.hidden = tabState.tabs.length > 0;
  if (document.title !== displayTitle) document.title = displayTitle;
}

// 实例化 MarkWeave 核心编辑器
const currentDoc = documents.find((d) => d.id === activeDocId) || documents[0];
syncTitle(currentDoc.title);

/**
 * 每个分栏各自持有一个 MarkWeaveEditor。
 *
 * 两侧共享同一份 documents 状态，但编辑器实例、ProseMirror 文档、污点判定
 * 都按各自的激活文档走。`pane` 用来决定回调是否作用于主状态（大纲 / 反向引用 / AI）。
 */
interface PaneEditor {
  editor: MarkWeaveEditor;
  ink: DocumentInkOverlay | null;
  pane: PaneId;
}

function paneDocumentId(pane: PaneId): string | null {
  return pane === "secondary" ? secondaryDocId : activeDocId;
}

function paneDoc(pane: PaneId): StoredDocument | undefined {
  const id = paneDocumentId(pane);
  return id ? documents.find((d) => d.id === id) : undefined;
}

function createPaneEditor(
  mount: HTMLElement,
  initialMarkdown: string,
  pane: PaneId
): MarkWeaveEditor {
  return new MarkWeaveEditor({
    mountEl: mount,
    initialMarkdown,
    allowMwCanvas: () => isMwDocument(paneDoc(pane)),
    keepEmptyDocumentInk: () => paneDoc(pane)?.inkCompanion === true,
    onInsertMwCanvas: () => {
      const doc = paneDoc(pane);
      if (doc) doc.format = "mw";
    },
    isTypewriterEnabled: () => pane === "primary" && document.body.classList.contains("mode-typewriter"),
  isTouchDrawEnabled: () => loadSettings().behavior.touchDraw,
    isAutoPairEnabled: () => loadSettings().autoPair,
    isSmartPunctuationEnabled: () => loadSettings().smartPunctuation,
    getIndentSize: () => loadSettings().indentSize,
    // 图片来源解析：相对路径按当前文档所在目录展开（桌面版才能显示本地文件）
    getDocumentPath: () => paneDoc(pane)?.filePath ?? paneDoc(pane)?.assetSourcePath ?? null,
    isDesktop: () => Boolean(getDesktopAPI()),
    persistImage: (file) => persistImageForDocument(file, paneDocumentId(pane) ?? undefined),
    persistImageSrc: (src) => persistImageSrcForDocument(src, paneDocumentId(pane) ?? undefined),
    fetchImageAsDataUrl: (src) => fetchImageAsDataUrl(src),
    revealImageInFolder: (path) => revealPath(path),
    copyImageToClipboard: (src, absolute) => copyImageToClipboard(src, absolute),
    saveImageAs: (src, name) => saveImageWithDialog(src, name),
    getImageDefaultAlign: () => loadSettings().imageDefaultAlign,
    // UML 图形预览：读取 .uml.json 并跟随主题配色
    readTextFile: (path) => readTextFileForPreview(path),
    isDarkTheme: () => document.body.classList.contains("theme-night"),
    openUmlEditor: (path) => void openUmlEditorFor(path),
    openTableInsertDialog: (blockPos) => handleOpenInsertTable(blockPos),
    openImagePicker: (blockPos) => handleInsertImage(blockPos),
    openUmlCreator: (blockPos) => void handleInsertUml(blockPos),
    onAiSelectionAction: (action, selectedText) => {
      if (action === "translate") {
        void openLiteratureTools("translate", pane);
      } else if (action === "explain") {
        assistant?.ask(`请结合当前笔记语境简要解释以下内容：

> ${selectedText}`);
      } else if (action === "polish") {
        assistant?.ask(`请润色并优化以下表达，保持原意并给出更清晰流畅的版本：

${selectedText}`);
      } else if (action === "diagram") {
        void openAiDiagramDialog({ initialText: selectedText });
      }
    },
    onSelectionChange: (cursorPos) => {
      if (pane !== "primary") return;
      syncActiveOutline(cursorPos);
      updateSelectionStats();
    },
    onStateChange: (state) => {
      // 两个分栏各自刷新自己的笔迹层（审查 P0：右栏漏显示笔迹）
      if (pane === "secondary") {
        secondaryInkOverlay?.refresh(secondaryDocId ?? "");
        return;
      }
      noteView?.refreshFormat(state);
      documentInkOverlay?.refresh(activeDocId);
    },
    getLinkableNotes: () => currentLinkableNotes(),
    onOpenNoteLink: (href) => void openNoteLink(href),
    onCheckUmlDrift: (umlDoc) => {
      const entries: DiagramBoundNode[] = umlDoc.nodes
        .filter((n) => Boolean(n.linkTarget?.trim()))
        .map((n) => ({
          nodeId: n.id,
          label: String((n.text || n.id)).split(String.fromCharCode(10))[0].trim() || n.id,
          linkTarget: n.linkTarget!.trim(),
        }));
      openDiagramDriftDialog(entries);
    },
    onSmartTableConverted: (info) => {
      toastWithAction(
        `已将剪贴板表格转换为 Markdown 表格（${info.rows}×${info.cols}）`,
        "还原纯文本",
        info.revert,
        "info",
        6500
      );
    },
    onHistoryApplied: ({ redo, strokesBefore, strokesAfter }) => {
      if (pane !== activePane || strokesBefore === strokesAfter) return;
      const delta = strokesAfter - strokesBefore;
      const verb = redo ? "重做" : "撤销";
      toast(`${verb}笔迹：${delta > 0 ? "+" : ""}${delta} 笔（剩 ${strokesAfter}）`, "info", 1400);
    },
    onDocChange: (md) => {
      const doc = paneDoc(pane);
      if (!doc) return;
      if (doc.format === "mw" && doc.filePath && !isMwFile(doc.filePath) && !doc.inkCompanion) {
        const state = paneEditorOf(pane).getState().doc;
        if (state && !getDocumentInk(state) && !state.content.content.some((node) => node.type.name === "mw_canvas")) {
          delete doc.format;
        }
      }
      if (doc.content === md) return;
      doc.content = md;
      // 与基线比较，而不是「和上一次序列化结果是否一致」：
      // 后者在打开文件时就会因为末尾换行等规范化差异被误判为已修改。
      const dirty = isContentDirty(doc);
      const changed = dirty !== doc.dirty;
      doc.dirty = dirty;
      doc.updatedAt = Date.now();
      syncTitle(doc.title);
      if (changed) {
        tabState = updateTabTitle(tabState, doc.id, doc.title, dirty);
        renderTabs();
        renderFileList();
      } else {
        sidebarSearch?.invalidate();
      }
      scheduleSave();
      assistant?.sync();
      if (pane === "primary") {
        scheduleBacklinksRefresh();
        pdfProofingStudio?.refresh();
      }
      if (dirty) {
        scheduleAutoSaveOnChange();
        // 草稿镜像与自动保存开关无关：改了就要留一份，防止误操作丢稿
        scheduleDraftMirror(doc.id);
      }
    },
    onOutlineChange: (headings) => {
      if (pane !== "primary") return;
      renderOutline(headings);
    },
    onWordCountChange: (stats) => {
      if (pane !== "primary") return;
      statWords.textContent = `${stats.words} 词`;
      statChars.textContent = `${stats.chars} 字符`;
      statLines.textContent = `${stats.lines} 行`;
    },
  });
}

const editor = createPaneEditor(mountEl, currentDoc.content, "primary");
const primaryPane: PaneEditor = { editor, ink: null, pane: "primary" };
bindPaneFocus(mountEl, "primary");

(window as any).__MARKWEAVE_EDITOR__ = editor;
if (!currentDoc.dirty) recordEditorBaseline(currentDoc, editor.getMarkdown());

const noteViewControls = document.getElementById("note-view-controls")!;
noteView = new NoteView({
  controls: noteViewControls,
  onLiterature: tab => void openLiteratureTools(tab),
  preview: document.getElementById("original-preview")!,
  getEditor: () => editor,
  onModeChange: (preview, focus) => {
    editorBody.hidden = preview;
    if (btnInsertMenu) btnInsertMenu.disabled = preview;
    documentInkOverlay?.setAvailable(!preview && !isSourceMode);
    if (preview) {
      editor.blur();
      sourceEditor.blur();
      editor.closeSearch();
      sourceSearchPanel?.close();
      pdfProofingStudio?.close();
    } else if (focus) {
      if (isSourceMode) sourceEditor.focus();
      else editor.focus();
    }
  },
});
documentInkOverlay = editor.attachDocumentInk(
  editorBody.querySelector<HTMLElement>("#editor-scroller-primary")!,
  btnDocumentInk,
  noteViewControls,
  {
    isFocusedPane: () => activePane === "primary",
    onActivatePane: () => focusPane("primary"),
  },
);
primaryPane.ink = documentInkOverlay;
documentInkOverlay.refresh(activeDocId);
btnDocumentInk.addEventListener("click", () => {
  if (!commitDrawingText()) return;
  // 按焦点分栏切换：右栏有焦点时操作右栏自己的笔迹层
  const overlay = focusedInkOverlay();
  // 右栏进入绘图时必须先打开可用性，否则 toggle() 会直接跳过
  if (overlay === secondaryInkOverlay) secondaryInkOverlay?.setAvailable(true);
  overlay?.toggle();
  btnDocumentInk.setAttribute("aria-pressed", String(overlay?.isDrawing ?? false));
  document.body.classList.toggle("is-drawing-mode", Boolean(overlay?.isDrawing));
  syncInkVisibilityButton(overlay?.isInkVisible ?? true);
});

/** 同步「显示/隐藏笔迹」按钮的外观与语义 */
function syncInkVisibilityButton(visible: boolean): void {
  if (!btnToggleInkVisibility) return;
  btnToggleInkVisibility.setAttribute("aria-pressed", String(visible));
  btnToggleInkVisibility.setAttribute("aria-label", visible ? "隐藏笔迹" : "显示笔迹");
  btnToggleInkVisibility.title = visible
    ? "笔迹当前可见，点击隐藏（底部状态栏）"
    : "笔迹已隐藏，点击显示";
  const label = document.getElementById("ink-visibility-label");
  if (label) label.textContent = visible ? "笔迹" : "笔迹(隐藏)";
}
syncInkVisibilityButton(documentInkOverlay?.isInkVisible ?? true);
documentInkOverlay?.onVisibilityChange((visible) => {
  if (activePane === "primary") syncInkVisibilityButton(visible);
});
btnToggleInkVisibility?.addEventListener("click", () => {
  const next = focusedInkOverlay()?.toggleInkVisible();
  if (typeof next === "boolean") syncInkVisibilityButton(next);
});

function syncActiveNoteView(): void {
  const doc = documents.find((item) => item.id === activeDocId);
  if (!doc) {
    noteView?.setDocument(null, null);
    return;
  }
  const api = getDesktopAPI();
  const fromProofing = doc.filePath && pdfSourceByDocPath.get(doc.filePath.replace(/\\/g, "/").toLowerCase());
  const originalPath = originalPathFromMarkdown(doc.content, doc.filePath) ?? fromProofing ?? (
    doc.filePath && /\.txt$/i.test(doc.filePath) ? doc.filePath : null
  );
  const fromBrowser = browserOriginals.get(doc.id);
  const original = originalPath && api ? desktopOriginalPreview(originalPath, api)
    : fromBrowser ? browserOriginalPreview(fromBrowser) : null;
  const key = `${doc.id}:${originalPath ?? fromBrowser?.name ?? ""}`;
  noteView?.setDocument(key, original);
}

// 自动化测试钩子：把当前文档绑定到指定路径（等价于"打开过该文件"）
// 自动化测试钩子：暴露分栏操作，便于 E2E 驱动
(window as any).__MARKWEAVE_TEST_SPLIT__ = {
  open: (docId: string) => openSplitWith(docId),
  close: () => closeSplit({ restoreToPrimary: true }),
  state: () => ({
    open: splitIsOpen(),
    secondaryDocId,
    secondaryTabIds: [...secondaryTabIds],
    focused: activePane,
    secondaryText: secondaryEditor?.getMarkdown() ?? "",
    inkStrokes: (getDocumentInk(editor.getState().doc)?.strokes ?? []).length,
    inkSelected: documentInkOverlay?.selectionCount ?? 0,
  }),
};

(window as any).__MARKWEAVE_TEST_BIND__ = (filePath: string) => {
  const doc = documents.find((d) => d.id === activeDocId);
  if (!doc) return false;
  doc.filePath = filePath;
  doc.dirty = false;
  void refreshTrackedFile(doc.id, filePath);
  return true;
};

// 监听源码编辑器输入，实时同步修改并防抖保存
sourceEditor.addEventListener("input", () => {
  sourceRevision++;
  const doc = documents.find((d) => d.id === activeDocId);
  if (doc) {
    if (doc.content !== sourceEditor.value) {
      doc.content = sourceEditor.value;
      const dirty = isContentDirty(doc);
      const changed = dirty !== doc.dirty;
      doc.dirty = dirty;
      doc.updatedAt = Date.now();
      syncTitle(doc.title);
      tabState = updateTabTitle(tabState, doc.id, doc.title, doc.dirty);
      renderTabs();
      if (changed) renderFileList();
      else sidebarSearch?.invalidate();
      scheduleSave();
      assistant?.sync();
      scheduleBacklinksRefresh();
      pdfProofingStudio?.refresh();
      if (doc.dirty) {
        scheduleAutoSaveOnChange();
        scheduleDraftMirror(doc.id);
      }
    }
  }
});

// 渲染文件列表
function updateSelectionStats(): void {
  const selection = editor.getSelectionText();
  if (!selection) {
    statSelection.style.display = "none";
    return;
  }
  const stats = computeSelectionStats(selection, true);
  statSelection.style.display = "inline";
  statSelection.textContent = `选区 ${stats.words} 词 · ${stats.chars} 字符`;
}

/* ================= 文档标签页 ================= */

function pruneInactivePlaceholders(): void {
  const idle = new Set(documents
    .filter((doc) => doc.id !== activeDocId && !secondaryTabIds.includes(doc.id) && isBlankTemporaryDocument(doc))
    .map((doc) => doc.id));
  if (idle.size) {
    documents = documents.filter((doc) => !idle.has(doc.id));
    for (const id of idle) tabState = closeTab(tabState, id);
    tabState = { ...tabState, closedTabs: tabState.closedTabs.filter((id) => !idle.has(id)) };
  }
}

function syncTabsFromDocuments(): void {
  paperSources.retain(documents);
  pruneInactivePlaceholders();
  syncActiveNoteView();
  const current = documents.find((d) => d.id === activeDocId);
  if (!current) return;
  tabState = openTab(tabState, {
    docId: current.id,
    title: current.title,
    dirty: current.dirty,
    pinned: false,
  });
  renderTabs();
}

function renderTabs(): void {
  // 兼容旧调用：标签栏现在由分栏渲染器统一维护（含右侧组）
  if (typeof renderPrimaryTabs === "function") {
    renderPrimaryTabs();
  }
  if (typeof renderSecondaryTabs === "function") {
    renderSecondaryTabs();
  }
}

/** 重新打开最近关闭的标签 */
function reopenLastTab(): void {
  const next = reopenClosedTab(
    tabState,
    documents.map((d) => d.id)
  );
  if (next === tabState) return;
  tabState = next;
  // 直接带着文档标题重开，否则标签会显示成内部 UUID
  tabState = updateTabTitle(
    tabState,
    tabState.activeTabId ?? "",
    documents.find((d) => d.id === tabState.activeTabId)?.title ?? "",
    documents.find((d) => d.id === tabState.activeTabId)?.dirty ?? false
  );
  renderTabs();
  if (tabState.activeTabId) switchDocument(tabState.activeTabId);
}

async function requestTabClose(plan: TabState): Promise<void> {
  if (tabClosePending || plan === tabState) return;
  if (!commitDrawingText()) return;
  const kept = new Set(plan.tabs.map((tab) => tab.docId));
  const closing = tabState.tabs.filter((tab) => !kept.has(tab.docId));
  if (!closing.length) return;
  const closingIds = new Set(closing.map((tab) => tab.docId));
  const dirty = documents.filter((doc) => closingIds.has(doc.id) && needsDocumentSave(doc, readDocumentMarkdown(doc)));
  if (!dirty.length) {
    applyTabClose(plan);
    return;
  }

  tabClosePending = true;
  try {
    const choice = await promptUnsavedChanges(dirty);
    if (choice === "cancel") return;

    if (choice === "save") {
      for (const doc of dirty) {
        if (!await saveDocumentBeforeClose(doc.id)) return;
      }
      if (documents.some((doc) => closingIds.has(doc.id) && needsDocumentSave(doc, readDocumentMarkdown(doc)))) {
        toast("保存期间文档又有修改，标签仍保持打开。", "info");
        return;
      }
    } else {
      const restore = new Map<string, string>();
      for (const doc of dirty) {
        const file = doc.savedContent === undefined && doc.filePath
          ? await getDesktopAPI()?.readFile?.(doc.filePath)
          : null;
        const saved = doc.savedContent ?? (file ? (await loadInkCompanion(file)).content : doc.filePath ? undefined : "");
        if (saved === undefined) throw new Error("无法读取原文件，已保留当前草稿。");
        restore.set(doc.id, saved);
      }
      for (const doc of documents) {
        const saved = restore.get(doc.id);
        if (saved === undefined) continue;
        doc.content = doc.savedContent = saved;
        doc.dirty = false;
        if (doc.filePath && !isMwFile(doc.filePath) && !doc.inkCompanion) delete doc.format;
        resetSessionBaseline(doc.id);
        if (doc.id === activeDocId) {
          editor.setMarkdown(saved, { resetHistory: true });
          if (isSourceMode) sourceEditor.value = saved;
          doc.savedContent = isSourceMode ? saved : editor.getMarkdown();
          syncTitle(doc.title);
        }
      }
    }

    let next = closing.reduce((state, tab) => closeTab(state, tab.docId), tabState);
    if (plan.activeTabId) next = activateTab(next, plan.activeTabId);
    applyTabClose(next);
    flushSave();
  } catch (error) {
    toast(error instanceof Error ? error.message : "处理未保存修改失败，已保留标签。", "error");
  } finally {
    tabClosePending = false;
  }
}

/**
 * 关闭标签后的公共收尾：同步编辑器、标签栏与文件列表。
 *
 * 标签全部关闭后切换到空白文档。
 */
function applyTabClose(next: TabState): void {
  const previousActive = tabState.activeTabId;
  tabState = next;
  pruneInactivePlaceholders();
  renderTabs();

  if (tabState.activeTabId) {
    if (tabState.activeTabId !== activeDocId) switchDocument(tabState.activeTabId);
  } else if (previousActive) {
    // 最后一个标签也被关掉了：编辑器不该继续显示已关闭文档的内容，
    // 换成一张空白临时文档，输入后按未保存文档处理。
    openBlankDocument(true);
  }

  // 文件列表上的「已在标签栏打开」圆点依赖 tabState，必须一并刷新
  renderFileList();
}

/**
 * 最后一个标签关闭时仅留下一个临时文档。手动新建仍创建独立记录。
 */
function openBlankDocument(temporary = false): string {
  const active = documents.find((doc) => doc.id === activeDocId);
  activeFilePath = null;
  const availableTitle = () => nextNewDocumentTitle([
    ...documents.filter((doc) => !isBlankTemporaryDocument(doc)).map(({ title }) => title),
    ...workspaceFiles.filter(({ relativePath }) => !relativePath.includes("/")).map(({ name }) => name),
  ]);
  if (active && isBlankTemporaryDocument(active)) {
    if (!temporary) {
      active.title = availableTitle();
      active.temporary = false;
      syncTitle(active.title);
    }
    syncTabsFromDocuments();
    renderFileList();
  } else {
    const draft = temporary ? createTemporaryDocument() : createDocument(availableTitle());
    documents.push(draft);
    switchDocument(draft.id);
  }
  flushSave();
  if (isSourceMode) sourceEditor.focus();
  else editor.focusStart();
  return activeDocId;
}

/** 关闭指定的其它标签（保留 keepId） */
function closeOtherTabsOf(keepId: string): void {
  if (tabState.tabs.length <= 1) return;
  void requestTabClose(closeOtherTabs(tabState, keepId));
}

/** 关闭全部标签 */
function closeAllTabsOf(): void {
  if (tabState.tabs.length === 0) return;
  void requestTabClose(closeAllTabs(tabState));
}

/** 关闭 keepId 右侧的全部标签 */
function closeTabsRightOf(keepId: string): void {
  void requestTabClose(closeTabsToRight(tabState, keepId));
}

/**
 * 工作区文档项的右键菜单。
 *
 * 这里必须区分两个概念：
 * - 工作区文档：`documents` 里的全部条目，侧边栏一律列出；
 * - 标签页：`tabState.tabs`，只有真正「打开过」的才在里面。
 * 启动时只有第一篇文档有标签，其余文档虽然列在侧边栏里，但并没有开标签。
 * 因此「关闭其他文档」在只有一个标签时确实无事可做，需要把原因说清楚，
 * 而不是给一个不知为何灰掉的菜单项。
 */
function saveDocOrganizerState(): void {
  try {
    localStorage.setItem(DOC_ORGANIZER_STORAGE_KEY, JSON.stringify(docOrganizerState));
  } catch {
    /* ignore */
  }
}

function saveWorkspaceTreeCustomOrder(): void {
  try {
    localStorage.setItem(WORKSPACE_TREE_ORDER_STORAGE_KEY, JSON.stringify(wsTreeCustomOrder));
  } catch {
    /* ignore */
  }
}

function visibleWorkspaceDocuments(): StoredDocument[] {
  return documents.filter((doc) => !isBlankTemporaryDocument(doc));
}

function syncOrganizerWithDocuments(persistDocs = false): string[] {
  const visibleIds = visibleWorkspaceDocuments().map((d) => d.id);
  docOrganizerState = normalizeDocOrganizerState(docOrganizerState, visibleIds);
  saveDocOrganizerState();
  if (persistDocs) {
    const orderedIds = orderedDocIdsFromOrganizer(docOrganizerState, visibleIds);
    documents = reorderDocumentsByIds(documents, orderedIds);
    flushSave();
  }
  return visibleIds;
}

function moveDocToOrganizerGroup(docId: string, groupId: string | null): void {
  const visibleIds = visibleWorkspaceDocuments().map((d) => d.id);
  docOrganizerState = assignDocToGroup(docOrganizerState, visibleIds, docId, groupId);
  const orderedIds = orderedDocIdsFromOrganizer(docOrganizerState, visibleIds);
  documents = reorderDocumentsByIds(documents, orderedIds);
  saveDocOrganizerState();
  flushSave();
  renderFileList();
}

async function promptCreateDocGroup(initialDocIds: readonly string[] = []): Promise<void> {
  const name = await promptDialog(
    "输入收纳目录名称（创建后可直接将文件拖拽进该目录，支持一键折叠与排序）",
    "项目资料",
    { title: "新建收纳目录", confirmLabel: "创建" }
  );
  if (name === null || !name.trim()) return;
  const visibleIds = visibleWorkspaceDocuments().map((d) => d.id);
  const created = createDocFolderGroup(docOrganizerState, visibleIds, name.trim(), initialDocIds);
  docOrganizerState = created.state;
  const orderedIds = orderedDocIdsFromOrganizer(docOrganizerState, visibleIds);
  documents = reorderDocumentsByIds(documents, orderedIds);
  saveDocOrganizerState();
  flushSave();
  renderFileList();
}

async function renameOrganizerGroupDialog(group: DocFolderGroup): Promise<void> {
  const next = await promptDialog("输入新的目录名称", group.name, {
    title: "重命名收纳目录",
    confirmLabel: "确定",
  });
  if (next === null || !next.trim() || next.trim() === group.name) return;
  docOrganizerState = renameDocFolderGroup(docOrganizerState, group.id, next.trim());
  saveDocOrganizerState();
  renderFileList();
}

function dissolveOrganizerGroup(groupId: string): void {
  const visibleIds = visibleWorkspaceDocuments().map((d) => d.id);
  docOrganizerState = dissolveDocFolderGroup(docOrganizerState, visibleIds, groupId);
  const orderedIds = orderedDocIdsFromOrganizer(docOrganizerState, visibleIds);
  documents = reorderDocumentsByIds(documents, orderedIds);
  saveDocOrganizerState();
  flushSave();
  renderFileList();
}

function toggleAllSidebarFolders(collapsed: boolean): void {
  const hasWorkspaceSection = Boolean(workspaceRoot && workspaceFiles.length > 0);
  const wsTree = hasWorkspaceSection
    ? buildWorkspaceFolderTree(
        workspaceFiles.slice(0, 300),
        workspaceRoot ? wsTreeCustomOrder[workspaceRoot] : undefined
      )
    : [];
  const hasDocsSection = visibleWorkspaceDocuments().length > 0;
  const allKeys = collectAllCollapsibleKeys(
    wsTree,
    docOrganizerState,
    hasWorkspaceSection,
    hasDocsSection
  );
  docOrganizerState = setAllOrganizerKeysCollapsed(docOrganizerState, allKeys, collapsed);
  saveDocOrganizerState();
  renderFileList();
}

function clearSidebarDropMarkers(): void {
  fileListContainer
    .querySelectorAll(".is-dragging, .is-drop-before, .is-drop-after, .is-drop-inside")
    .forEach((el) => el.classList.remove("is-dragging", "is-drop-before", "is-drop-after", "is-drop-inside"));
}

function openDocGroupContextMenu(group: DocFolderGroup, x: number, y: number): void {
  openMenuAt(
    { left: x, right: x, top: y, bottom: y, width: 0, height: 0 },
    [
      {
        label: isOrganizerKeyCollapsed(docOrganizerState, `group:${group.id}`) ? "展开目录" : "折叠目录",
        onClick: () => {
          docOrganizerState = toggleOrganizerKeyCollapsed(docOrganizerState, `group:${group.id}`);
          saveDocOrganizerState();
          renderFileList();
        },
      },
      { kind: "separator" },
      { label: "重命名目录…", onClick: () => void renameOrganizerGroupDialog(group) },
      {
        label: "解散目录（保留全部文档）",
        onClick: () => dissolveOrganizerGroup(group.id),
      },
    ]
  );
}

function openWorkspaceFolderContextMenu(folderRelPath: string, x: number, y: number): void {
  const root = workspaceRoot;
  if (!root) return;
  const folderKey = `ws:${folderRelPath}`;
  const fullFolderPath = joinPath(root, folderRelPath);
  openMenuAt(
    { left: x, right: x, top: y, bottom: y, width: 0, height: 0 },
    [
      {
        label: isOrganizerKeyCollapsed(docOrganizerState, folderKey) ? "展开文件夹" : "折叠文件夹",
        onClick: () => {
          docOrganizerState = toggleOrganizerKeyCollapsed(docOrganizerState, folderKey);
          saveDocOrganizerState();
          renderFileList();
        },
      },
      { kind: "separator" },
      {
        label: "在此新建笔记…",
        onClick: async () => {
          const name = await promptDialog("在当前目录新建笔记名称", "新建文档.md", { title: "新建文档" });
          if (name === null) return;
          const prefix = `${folderRelPath}/`;
          const siblings = workspaceFiles
            .filter((f) => f.relativePath.startsWith(prefix) && !f.relativePath.slice(prefix.length).includes("/"))
            .map((f) => f.name);
          const result = await createMarkdownFile(fullFolderPath, name, siblings);
          if (!result.ok || !result.path) {
            await alertDialog(`新建失败：${result.error ?? "未知错误"}`, "新建失败");
            return;
          }
          await refreshWorkspace();
          await openWorkspaceFile(result.path);
        },
      },
      {
        label: "在此新建子文件夹…",
        onClick: async () => {
          const subName = await promptDialog("输入子文件夹名称", "新建目录", { title: "新建子文件夹" });
          if (subName === null || !subName.trim()) return;
          if (!isValidFileName(subName.trim())) {
            await alertDialog("文件夹名包含非法字符", "新建失败");
            return;
          }
          const res = await createSubFolder(fullFolderPath, subName.trim());
          if (!res.ok) {
            await alertDialog(`创建失败：${res.error ?? "未知错误"}`, "创建失败");
            return;
          }
          toast("已创建子文件夹", "success");
          await refreshWorkspace();
        },
      },
      { kind: "separator" },
      { label: "在文件夹中显示", onClick: () => void revealPath(fullFolderPath) },
    ]
  );
}

function openDocumentContextMenu(docId: string, x: number, y: number): void {
  const doc = documents.find((d) => d.id === docId);
  if (!doc) return;
  const tabCount = tabState.tabs.length;
  const isTabOpen = tabState.tabs.some((tab) => tab.docId === docId);
  const currentGroup = findGroupOfDoc(docOrganizerState, docId);
  const groupMenuItems: MenuItem[] = [
    ...docOrganizerState.groups.map((g) => ({
      label: g.name,
      checked: currentGroup?.id === g.id,
      onClick: () => moveDocToOrganizerGroup(docId, g.id),
    })),
    ...(docOrganizerState.groups.length ? [{ kind: "separator" as const }] : []),
    {
      label: "新建收纳目录并移入…",
      onClick: () => void promptCreateDocGroup([docId]),
    },
    ...(currentGroup
      ? [
          {
            label: `从「${currentGroup.name}」移出到根目录`,
            onClick: () => moveDocToOrganizerGroup(docId, null),
          },
        ]
      : []),
  ];

  openMenuAt(
    { left: x, right: x, top: y, bottom: y, width: 0, height: 0 },
    [
      { label: "打开", onClick: () => switchDocument(docId) },
      { label: "收纳到目录", submenu: groupMenuItems },
      { kind: "separator" },
      {
        label: isTabOpen ? "关闭" : "关闭（未打开）",
        shortcut: "Ctrl+W",
        disabled: !isTabOpen,
        onClick: () => void requestTabClose(closeTab(tabState, docId)),
      },
      {
        // 只有一个标签时确实没有"其他"可关，原因写在文案里
        label: tabCount <= 1 ? "关闭其他文档（当前仅 1 个标签）" : "关闭其他文档",
        disabled: tabCount <= 1,
        onClick: () => closeOtherTabsOf(docId),
      },
      {
        label: tabCount > 0 ? `关闭全部文档（${tabCount} 个标签）` : "关闭全部文档",
        disabled: tabCount === 0,
        onClick: () => closeAllTabsOf(),
      },
      { kind: "separator" },
      {
        label: "在文件夹中显示",
        disabled: !doc.filePath,
        onClick: () => {
          if (doc.filePath) void revealPath(doc.filePath);
        },
      },
    ]
  );
}

/** 工作区文件行的右键菜单（尚未打开的文件） */
function openWorkspaceFileContextMenu(file: FlatFile, x: number, y: number): void {
  // 该文件若已在标签栏打开，就能直接关它；否则只提供"打开"相关操作。
  // 用户从工作区列表右键时，意图是"处理这个文件"，不应该被要求先去标签栏。
  const targetDoc = findOpenDocumentByPath(documents, file.path);
  const targetTab = targetDoc
    ? tabState.tabs.find((tab) => tab.docId === targetDoc.id)
    : undefined;
  const tabCount = tabState.tabs.length;

  openMenuAt(
    { left: x, right: x, top: y, bottom: y, width: 0, height: 0 },
    [
      { label: "打开", onClick: () => void openWorkspaceFile(file.path) },
      { kind: "separator" },
      {
        label: targetTab ? "关闭" : "关闭（未打开）",
        shortcut: "Ctrl+W",
        disabled: !targetTab,
        onClick: () => {
          if (targetTab) void requestTabClose(closeTab(tabState, targetTab.docId));
        },
      },
      {
        label:
          targetTab && tabCount > 1
            ? "关闭其他标签"
            : "关闭其他标签（当前仅 1 个标签）",
        disabled: !targetTab || tabCount <= 1,
        onClick: () => {
          if (targetTab) closeOtherTabsOf(targetTab.docId);
        },
      },
      {
        label: tabCount > 0 ? `关闭全部标签（${tabCount} 个）` : "关闭全部标签",
        disabled: tabCount === 0,
        onClick: () => closeAllTabsOf(),
      },
      { kind: "separator" },
      { label: "重命名…", onClick: () => void renameWorkspaceFile(file) },
      {
        label: "删除…",
        onClick: () => void deleteWorkspaceFile(file),
      },
      { kind: "separator" },
      {
        label: "在文件夹中显示",
        onClick: () => void revealPath(file.path),
      },
    ]
  );
}

/** 标签栏右键菜单 */
function openTabContextMenu(docId: string, x: number, y: number): void {
  const index = tabState.tabs.findIndex((tab) => tab.docId === docId);
  const hasRight = index >= 0 && index < tabState.tabs.length - 1;
  // 右侧编辑器是懒创建的，这里只看文档是否与左栏不同即可
  const canSplit = Boolean(secondaryMountEl) && docId !== activeDocId;

  openMenuAt(
    { left: x, right: x, top: y, bottom: y, width: 0, height: 0 },
    [
      {
        label: "在右侧分栏打开",
        disabled: !canSplit,
        onClick: () => openSplitWith(docId),
      },
      { kind: "separator" },
      {
        label: "关闭",
        shortcut: "Ctrl+W",
        onClick: () => void requestTabClose(closeTab(tabState, docId)),
      },
      {
        label: "关闭其他标签",
        disabled: tabState.tabs.length <= 1,
        onClick: () => closeOtherTabsOf(docId),
      },
      {
        label: "关闭右侧标签",
        disabled: !hasRight,
        onClick: () => closeTabsRightOf(docId),
      },
      { kind: "separator" },
      {
        label: "关闭全部标签",
        onClick: () => closeAllTabsOf(),
      },
      { kind: "separator" },
      {
        label: "在文件夹中显示",
        disabled: !documents.find((d) => d.id === docId)?.filePath,
        onClick: () => {
          const doc = documents.find((d) => d.id === docId);
          if (doc?.filePath) void revealPath(doc.filePath);
        },
      },
    ]
  );
}

/** 在当前标签之间循环（Ctrl+Tab / Ctrl+Shift+Tab） */
function cycleActiveTab(direction: 1 | -1): void {
  if (activePane === "secondary" && splitIsOpen()) {
    if (secondaryTabIds.length < 2 || !secondaryDocId) return;
    const index = secondaryTabIds.indexOf(secondaryDocId);
    const nextIndex = (Math.max(0, index) + direction + secondaryTabIds.length) % secondaryTabIds.length;
    switchSecondaryDocument(secondaryTabIds[nextIndex]);
    return;
  }
  if (tabState.tabs.length < 2) return;
  const next = cycleTab(tabState, direction);
  if (next === tabState) return;
  tabState = next;
  renderTabs();
  if (tabState.activeTabId) switchDocument(tabState.activeTabId);
}

document.addEventListener("keydown", (event) => {
  const mod = event.ctrlKey || event.metaKey;
  if (!mod) return;

  // Ctrl+Tab / Ctrl+Shift+Tab：切换标签
  if (event.key === "Tab") {
    event.preventDefault();
    cycleActiveTab(event.shiftKey ? -1 : 1);
    return;
  }

  // Ctrl+W：关闭当前标签（不退出应用）；右栏有焦点时只关闭右栏
  if (!event.shiftKey && event.key.toLowerCase() === "w") {
    event.preventDefault();
    if (activePane === "secondary" && splitIsOpen() && secondaryDocId) {
      const doc = documents.find((item) => item.id === secondaryDocId);
      if (doc) void requestSecondaryClose(doc);
      return;
    }
    if (tabState.activeTabId) void requestTabClose(closeTab(tabState, tabState.activeTabId));
    return;
  }

  if (!event.shiftKey) return;
  if (event.key.toLowerCase() === "t") {
    event.preventDefault();
    reopenLastTab();
  }
});

function attachWorkspaceNodeDrag(
  row: HTMLElement,
  relPath: string,
  parentPath: string,
  siblingKeys: string[],
  root: string
): void {
  row.draggable = true;
  row.addEventListener("dragstart", (event) => {
    if ((event.target as HTMLElement | null)?.closest(".ty-file-delete-btn, .ty-file-rename-input")) {
      event.preventDefault();
      return;
    }
    activeSidebarDrag = { kind: "ws-node", parentPath, relPath };
    row.classList.add("is-dragging");
    if (event.dataTransfer) {
      event.dataTransfer.setData("application/x-markweave-sidebar", relPath);
      event.dataTransfer.effectAllowed = "move";
    }
  });
  row.addEventListener("dragover", (event) => {
    if (activeSidebarDrag?.kind !== "ws-node") return;
    if (activeSidebarDrag.parentPath !== parentPath || activeSidebarDrag.relPath === relPath) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const rect = row.getBoundingClientRect();
    const before = event.clientY < rect.top + rect.height / 2;
    clearSidebarDropMarkers();
    row.classList.add(before ? "is-drop-before" : "is-drop-after");
  });
  row.addEventListener("dragleave", (event) => {
    if (!row.contains(event.relatedTarget as Node | null)) {
      row.classList.remove("is-drop-before", "is-drop-after");
    }
  });
  row.addEventListener("drop", (event) => {
    if (activeSidebarDrag?.kind !== "ws-node") return;
    if (activeSidebarDrag.parentPath !== parentPath || activeSidebarDrag.relPath === relPath) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = row.getBoundingClientRect();
    const placement = event.clientY < rect.top + rect.height / 2 ? "before" : "after";
    const draggedKey = activeSidebarDrag.relPath;
    activeSidebarDrag = null;
    clearSidebarDropMarkers();
    const rootMap = wsTreeCustomOrder[root] ?? {};
    rootMap[parentPath] = reorderSiblingKeys(siblingKeys, draggedKey, relPath, placement);
    wsTreeCustomOrder[root] = rootMap;
    saveWorkspaceTreeCustomOrder();
    renderFileList();
  });
  row.addEventListener("dragend", () => {
    activeSidebarDrag = null;
    clearSidebarDropMarkers();
  });
}

function attachDocOrganizerDrag(row: HTMLElement, token: string, allowInside: boolean): void {
  row.draggable = true;
  row.setAttribute("data-org-token", token);
  row.addEventListener("dragstart", (event) => {
    if ((event.target as HTMLElement | null)?.closest(".ty-file-delete-btn, .ty-file-rename-input, button")) {
      event.preventDefault();
      return;
    }
    activeSidebarDrag = { kind: "doc-item", token };
    row.classList.add("is-dragging");
    if (event.dataTransfer) {
      event.dataTransfer.setData("application/x-markweave-sidebar", token);
      event.dataTransfer.effectAllowed = "move";
    }
  });
  row.addEventListener("dragover", (event) => {
    if (activeSidebarDrag?.kind !== "doc-item" || activeSidebarDrag.token === token) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    const rect = row.getBoundingClientRect();
    const relY = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
    let placement: OrganizerPlacement = relY < 0.5 ? "before" : "after";
    if (allowInside && activeSidebarDrag.token.startsWith("doc:")) {
      if (relY >= 0.25 && relY <= 0.75) placement = "inside";
      else placement = relY < 0.25 ? "before" : "after";
    }
    clearSidebarDropMarkers();
    row.classList.add(
      placement === "inside" ? "is-drop-inside" : placement === "before" ? "is-drop-before" : "is-drop-after"
    );
  });
  row.addEventListener("dragleave", (event) => {
    if (!row.contains(event.relatedTarget as Node | null)) {
      row.classList.remove("is-drop-before", "is-drop-after", "is-drop-inside");
    }
  });
  row.addEventListener("drop", (event) => {
    if (activeSidebarDrag?.kind !== "doc-item" || activeSidebarDrag.token === token) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = row.getBoundingClientRect();
    const relY = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5;
    let placement: OrganizerPlacement = relY < 0.5 ? "before" : "after";
    if (allowInside && activeSidebarDrag.token.startsWith("doc:")) {
      if (relY >= 0.25 && relY <= 0.75) placement = "inside";
      else placement = relY < 0.25 ? "before" : "after";
    }
    const draggedToken = activeSidebarDrag.token;
    activeSidebarDrag = null;
    clearSidebarDropMarkers();

    const visibleIds = visibleWorkspaceDocuments().map((d) => d.id);
    docOrganizerState = moveOrganizerItem(docOrganizerState, visibleIds, draggedToken, token, placement);
    documents = reorderDocumentsByIds(documents, orderedDocIdsFromOrganizer(docOrganizerState, visibleIds));
    saveDocOrganizerState();
    flushSave();
    renderFileList();
  });
  row.addEventListener("dragend", () => {
    activeSidebarDrag = null;
    clearSidebarDropMarkers();
  });
  // 非鼠标指针（触摸/手写笔）拖拽兜底
  row.addEventListener("pointerdown", (downEvent) => {
    if (downEvent.pointerType === "mouse" || downEvent.button !== 0) return;
    if ((downEvent.target as HTMLElement | null)?.closest(".ty-file-delete-btn, .ty-file-rename-input, button")) {
      return;
    }
    const startX = downEvent.clientX;
    const startY = downEvent.clientY;
    let dragging = false;
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== downEvent.pointerId) return;
      if (!dragging && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 8) return;
      dragging = true;
      activeSidebarDrag = { kind: "doc-item", token };
      row.classList.add("is-dragging");
      const hit = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)?.closest<HTMLElement>("[data-org-token]");
      clearSidebarDropMarkers();
      if (hit && hit.dataset.orgToken && hit.dataset.orgToken !== token) {
        const hitAllowInside = hit.dataset.orgToken.startsWith("group:") && token.startsWith("doc:");
        const r = hit.getBoundingClientRect();
        const ry = r.height > 0 ? (moveEvent.clientY - r.top) / r.height : 0.5;
        const p: OrganizerPlacement = hitAllowInside
          ? (ry >= 0.25 && ry <= 0.75 ? "inside" : ry < 0.25 ? "before" : "after")
          : (ry < 0.5 ? "before" : "after");
        hit.classList.add(p === "inside" ? "is-drop-inside" : p === "before" ? "is-drop-before" : "is-drop-after");
      }
    };
    const finish = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== downEvent.pointerId) return;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      const hit = dragging
        ? document.elementFromPoint(upEvent.clientX, upEvent.clientY)?.closest<HTMLElement>("[data-org-token]")
        : null;
      clearSidebarDropMarkers();
      activeSidebarDrag = null;
      if (!dragging || !hit?.dataset.orgToken || hit.dataset.orgToken === token) return;
      const targetTok = hit.dataset.orgToken;
      const hitAllowInside = targetTok.startsWith("group:") && token.startsWith("doc:");
      const r = hit.getBoundingClientRect();
      const ry = r.height > 0 ? (upEvent.clientY - r.top) / r.height : 0.5;
      const p: OrganizerPlacement = hitAllowInside
        ? (ry >= 0.25 && ry <= 0.75 ? "inside" : ry < 0.25 ? "before" : "after")
        : (ry < 0.5 ? "before" : "after");
      const visibleIds = visibleWorkspaceDocuments().map((d) => d.id);
      docOrganizerState = moveOrganizerItem(docOrganizerState, visibleIds, token, targetTok, p);
      documents = reorderDocumentsByIds(documents, orderedDocIdsFromOrganizer(docOrganizerState, visibleIds));
      saveDocOrganizerState();
      flushSave();
      renderFileList();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  });
}

function createFolderGlyphSvg(): string {
  return `<svg class="ty-file-folder-svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`;
}

function createSectionHeaderEl(sectionKey: string, label: string, count: number): HTMLElement {
  const collapsed = isOrganizerKeyCollapsed(docOrganizerState, sectionKey);
  const header = document.createElement("div");
  header.className = "ty-file-section-header";
  header.setAttribute("data-section-key", sectionKey);
  header.setAttribute("role", "button");
  header.setAttribute("aria-expanded", String(!collapsed));

  const chevron = document.createElement("span");
  chevron.className = `ty-file-folder-chevron${collapsed ? " is-collapsed" : ""}`;
  chevron.textContent = "▾";

  const title = document.createElement("span");
  title.className = "ty-file-group-title";
  title.textContent = `${label} (${count})`;

  header.appendChild(chevron);
  header.appendChild(title);
  header.addEventListener("click", () => {
    docOrganizerState = toggleOrganizerKeyCollapsed(docOrganizerState, sectionKey);
    saveDocOrganizerState();
    renderFileList();
  });
  return header;
}

function renderWorkspaceTreeNodes(
  nodes: readonly FileTreeNode[],
  parentPath: string,
  depth: number,
  fileByPath: Map<string, FlatFile>,
  root: string
): void {
  const siblingKeys = nodes.map((n) => n.path);

  nodes.forEach((node) => {
    if (node.type === "folder") {
      const folderKey = `ws:${node.path}`;
      const collapsed = isOrganizerKeyCollapsed(docOrganizerState, folderKey);
      const folderRow = document.createElement("div");
      folderRow.className = "ty-file-folder-row";
      folderRow.style.paddingLeft = `${8 + depth * 14}px`;
      folderRow.setAttribute("data-ws-folder", node.path);
      folderRow.setAttribute("data-ws-parent", parentPath);
      folderRow.setAttribute("aria-expanded", String(!collapsed));
      folderRow.title = `${node.path}（点击折叠/展开，拖动同级排序）`;

      const grip = document.createElement("span");
      grip.className = "ty-file-drag-grip";
      grip.textContent = "⋮⋮";

      const chevron = document.createElement("span");
      chevron.className = `ty-file-folder-chevron${collapsed ? " is-collapsed" : ""}`;
      chevron.textContent = "▾";

      const icon = document.createElement("span");
      icon.className = "ty-file-folder-icon";
      icon.innerHTML = createFolderGlyphSvg();

      const label = document.createElement("span");
      label.className = "ty-file-folder-name";
      label.textContent = node.name;

      const badge = document.createElement("span");
      badge.className = "ty-file-folder-badge";
      badge.textContent = String(node.fileCount ?? 0);

      folderRow.appendChild(grip);
      folderRow.appendChild(chevron);
      folderRow.appendChild(icon);
      folderRow.appendChild(label);
      folderRow.appendChild(badge);

      folderRow.addEventListener("click", () => {
        docOrganizerState = toggleOrganizerKeyCollapsed(docOrganizerState, folderKey);
        saveDocOrganizerState();
        renderFileList();
      });
      folderRow.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openWorkspaceFolderContextMenu(node.path, event.clientX, event.clientY);
      });
      attachWorkspaceNodeDrag(folderRow, node.path, parentPath, siblingKeys, root);
      fileListContainer.appendChild(folderRow);

      if (!collapsed && node.children?.length) {
        renderWorkspaceTreeNodes(node.children, node.path, depth + 1, fileByPath, root);
      }
      return;
    }

    const file = node.diskPath ? fileByPath.get(node.diskPath) : undefined;
    if (!file) return;
    const row = document.createElement("div");
    row.className = `ty-file-item ty-workspace-file${file.path === activeFilePath ? " active" : ""}`;
    row.style.paddingLeft = `${10 + depth * 14}px`;
    row.setAttribute("data-workspace-path", file.path);
    row.setAttribute("data-ws-rel", node.path);
    row.setAttribute("data-ws-parent", parentPath);
    row.title = file.relativePath;

    const grip = document.createElement("span");
    grip.className = "ty-file-drag-grip";
    grip.textContent = "⋮⋮";

    const icon = document.createElement("span");
    icon.className = "ty-file-icon";
    icon.append(workspaceIcon("FileText"));

    const label = document.createElement("span");
    label.className = "ty-file-title";
    label.textContent = node.name;

    const actions = document.createElement("span");
    actions.className = "ty-file-row-actions";

    const renameBtn = document.createElement("button");
    renameBtn.className = "ty-file-delete-btn";
    renameBtn.append(workspaceIcon("Pencil", 14));
    renameBtn.title = "重命名";
    renameBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      void renameWorkspaceFile(file);
    });

    const deleteBtn = document.createElement("button");
    deleteBtn.className = "ty-file-delete-btn";
    deleteBtn.append(workspaceIcon("Trash2", 14));
    deleteBtn.title = "删除（移入回收站）";
    deleteBtn.addEventListener("click", (event) => {
      event.stopPropagation();
      void deleteWorkspaceFile(file);
    });

    actions.appendChild(renameBtn);
    actions.appendChild(deleteBtn);

    row.appendChild(grip);
    row.appendChild(icon);
    row.appendChild(label);
    row.appendChild(actions);
    row.addEventListener("click", () => void openWorkspaceFile(file.path));
    row.addEventListener("contextmenu", (event) => {
      event.preventDefault();
      event.stopPropagation();
      openWorkspaceFileContextMenu(file, event.clientX, event.clientY);
    });
    attachWorkspaceNodeDrag(row, node.path, parentPath, siblingKeys, root);
    fileListContainer.appendChild(row);
  });
}

function createWorkspaceDocRow(doc: StoredDocument, depth: number): HTMLElement {
  // 点的含义与标签页一致：只有「有未保存修改」才画点。
  const itemEl = document.createElement("div");
  itemEl.className = `ty-file-item ${doc.id === activeDocId ? "active" : ""}${
    doc.dirty ? " is-dirty" : ""
  }${depth > 0 ? " is-grouped" : ""}`;
  if (depth > 0) itemEl.style.paddingLeft = `${10 + depth * 16}px`;
  itemEl.setAttribute("data-id", doc.id);

  const gripSpan = document.createElement("span");
  gripSpan.className = "ty-file-drag-grip";
  gripSpan.textContent = "⋮⋮";

  const iconSpan = document.createElement("span");
  iconSpan.className = "ty-file-icon";
  iconSpan.append(workspaceIcon("FileText"));

  const titleSpan = document.createElement("span");
  titleSpan.className = "ty-file-title";
  titleSpan.textContent = doc.title;
  titleSpan.title = doc.dirty ? "有未保存的修改（双击重命名，拖动可排序或收纳）" : "双击重命名，拖动可排序或收纳";

  const deleteBtn = document.createElement("button");
  deleteBtn.className = "ty-file-delete-btn";
  deleteBtn.title = "删除文档";
  deleteBtn.setAttribute("data-id", doc.id);
  deleteBtn.innerHTML = `
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
      <polyline points="3 6 5 6 21 6"></polyline>
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path>
    </svg>
  `;

  const startRename = () => {
    itemEl.draggable = false;
    const inputEl = document.createElement("input");
    inputEl.type = "text";
    inputEl.className = "ty-file-rename-input";
    inputEl.value = doc.title;

    let finished = false;
    const finishRename = (save: boolean) => {
      if (finished) return;
      finished = true;
      if (save) {
        let newTitle = inputEl.value.trim();
        if (newTitle && newTitle !== doc.title) {
          if (!/\.md$/i.test(newTitle)) {
            newTitle = `${newTitle}.md`;
          }
          doc.title = newTitle;
          delete doc.temporary;
          tabState = updateTabTitle(tabState, doc.id, doc.title, doc.dirty);
          renderTabs();
          doc.updatedAt = Date.now();
          if (doc.id === activeDocId) {
            syncTitle(doc.title);
          }
          scheduleSave();
        }
      }
      renderFileList();
    };

    inputEl.addEventListener("keydown", (ke) => {
      if (ke.key === "Enter") {
        ke.preventDefault();
        finishRename(true);
      } else if (ke.key === "Escape") {
        ke.preventDefault();
        finishRename(false);
      }
    });
    inputEl.addEventListener("blur", () => finishRename(true));
    inputEl.addEventListener("click", (ce) => ce.stopPropagation());
    inputEl.addEventListener("dblclick", (de) => de.stopPropagation());

    itemEl.replaceChild(inputEl, titleSpan);
    deleteBtn.style.display = "none";
    inputEl.focus();
    const dotIdx = doc.title.lastIndexOf(".");
    if (dotIdx > 0) {
      inputEl.setSelectionRange(0, dotIdx);
    } else {
      inputEl.select();
    }
  };

  titleSpan.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    startRename();
  });

  itemEl.addEventListener("dblclick", (e) => {
    if ((e.target as HTMLElement).closest(".ty-file-delete-btn")) return;
    e.stopPropagation();
    startRename();
  });

  deleteBtn.addEventListener("click", async (e) => {
    e.stopPropagation();
    if (documents.length <= 1) {
      toast("工作区至少需要保留一篇文档", "error");
      return;
    }
    const confirmed = await confirmDialog(`确定要删除文档「${doc.title}」吗？`, {
      title: "删除文档",
      confirmLabel: "删除",
      danger: true,
    });
    if (!confirmed) return;

    const isDeletingActive = doc.id === activeDocId;
    const deletedIndex = documents.findIndex((d) => d.id === doc.id);
    documents = documents.filter((d) => d.id !== doc.id);

    tabState = closeTab(tabState, doc.id);
    syncSplitAfterDocRemoval();

    if (isDeletingActive) {
      const nextIndex = Math.min(deletedIndex, documents.length - 1);
      const nextDoc = documents[nextIndex];
      activeDocId = nextDoc.id;
      syncTitle(nextDoc.title);
      editor.setMarkdown(nextDoc.content, { resetHistory: true, resetScroll: true });
      if (!nextDoc.dirty) recordEditorBaseline(nextDoc, editor.getMarkdown());
      if (isSourceMode) {
        sourceEditor.value = nextDoc.content;
      }
    }

    renderTabs();
    renderFileList();
    scheduleSave();
  });

  itemEl.addEventListener("click", (e) => {
    if (
      (e.target as HTMLElement).closest(".ty-file-delete-btn") ||
      (e.target as HTMLElement).closest(".ty-file-rename-input")
    ) {
      return;
    }
    switchDocument(doc.id);
  });
  itemEl.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    event.stopPropagation();
    openDocumentContextMenu(doc.id, event.clientX, event.clientY);
  });

  itemEl.appendChild(gripSpan);
  itemEl.appendChild(iconSpan);
  itemEl.appendChild(titleSpan);
  itemEl.appendChild(deleteBtn);
  attachDocOrganizerDrag(itemEl, `doc:${doc.id}`, false);
  return itemEl;
}

function renderFileList() {
  const visibleDocs = visibleWorkspaceDocuments();
  const membership = JSON.stringify(visibleDocs.map(({ id, filePath, title }) => [id, filePath, title]));
  const libraryChanged = membership !== indexedDocumentList;
  indexedDocumentList = membership;
  assistant?.sync(libraryChanged);
  sidebarSearch?.invalidate();
  syncOrganizerWithDocuments(false);
  fileListContainer.innerHTML = "";

  // 已打开的文件夹：以分层树形目录展示工作区文件，支持目录折叠与同级拖拽排序
  if (workspaceRoot && workspaceFiles.length > 0) {
    fileListContainer.appendChild(createSectionHeaderEl("sec:workspace", "工作区文件", workspaceFiles.length));
    if (!isOrganizerKeyCollapsed(docOrganizerState, "sec:workspace")) {
      const slice = workspaceFiles.slice(0, 300);
      const fileByPath = new Map(slice.map((f) => [f.path, f]));
      const tree = buildWorkspaceFolderTree(slice, wsTreeCustomOrder[workspaceRoot]);
      renderWorkspaceTreeNodes(tree, "", 0, fileByPath, workspaceRoot);

      if (workspaceFiles.length > 300) {
        const more = document.createElement("div");
        more.className = "ty-file-group-title";
        more.textContent = `…另有 ${workspaceFiles.length - 300} 个文件，可用搜索查找`;
        fileListContainer.appendChild(more);
      }
    }

    fileListContainer.appendChild(createSectionHeaderEl("sec:docs", "工作区文档", visibleDocs.length));
  }

  if (workspaceRoot && workspaceFiles.length > 0 && isOrganizerKeyCollapsed(docOrganizerState, "sec:docs")) {
    return;
  }

  const docById = new Map(visibleDocs.map((doc) => [doc.id, doc]));
  const groupById = new Map(docOrganizerState.groups.map((g) => [g.id, g]));

  for (const token of docOrganizerState.rootOrder) {
    if (token.startsWith("group:")) {
      const group = groupById.get(token.slice("group:".length));
      if (!group) continue;
      const collapsed = isOrganizerKeyCollapsed(docOrganizerState, token);
      const folderRow = document.createElement("div");
      folderRow.className = "ty-file-folder-row is-doc-group";
      folderRow.setAttribute("data-group-id", group.id);
      folderRow.setAttribute("aria-expanded", String(!collapsed));
      folderRow.title = `${group.name}（点击折叠/展开，将文档拖入以收纳）`;

      const grip = document.createElement("span");
      grip.className = "ty-file-drag-grip";
      grip.textContent = "⋮⋮";

      const chevron = document.createElement("span");
      chevron.className = `ty-file-folder-chevron${collapsed ? " is-collapsed" : ""}`;
      chevron.textContent = "▾";

      const icon = document.createElement("span");
      icon.className = "ty-file-folder-icon";
      icon.innerHTML = createFolderGlyphSvg();

      const label = document.createElement("span");
      label.className = "ty-file-folder-name";
      label.textContent = group.name;

      const badge = document.createElement("span");
      badge.className = "ty-file-folder-badge";
      badge.textContent = String(group.docIds.length);

      const actions = document.createElement("span");
      actions.className = "ty-file-row-actions";

      const renameBtn = document.createElement("button");
      renameBtn.type = "button";
      renameBtn.className = "ty-file-delete-btn";
      renameBtn.append(workspaceIcon("Pencil", 14));
      renameBtn.title = "重命名目录";
      renameBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        void renameOrganizerGroupDialog(group);
      });

      const dissolveBtn = document.createElement("button");
      dissolveBtn.type = "button";
      dissolveBtn.className = "ty-file-delete-btn";
      dissolveBtn.textContent = "⤴";
      dissolveBtn.title = "解散目录（文档移回根层级）";
      dissolveBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        dissolveOrganizerGroup(group.id);
      });

      actions.appendChild(renameBtn);
      actions.appendChild(dissolveBtn);

      folderRow.appendChild(grip);
      folderRow.appendChild(chevron);
      folderRow.appendChild(icon);
      folderRow.appendChild(label);
      folderRow.appendChild(badge);
      folderRow.appendChild(actions);

      folderRow.addEventListener("click", (e) => {
        if ((e.target as HTMLElement | null)?.closest(".ty-file-row-actions")) return;
        docOrganizerState = toggleOrganizerKeyCollapsed(docOrganizerState, token);
        saveDocOrganizerState();
        renderFileList();
      });
      folderRow.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        openDocGroupContextMenu(group, event.clientX, event.clientY);
      });
      attachDocOrganizerDrag(folderRow, token, true);
      fileListContainer.appendChild(folderRow);

      if (!collapsed) {
        if (group.docIds.length === 0) {
          const emptyHint = document.createElement("div");
          emptyHint.className = "ty-file-folder-empty";
          emptyHint.textContent = "将文档拖入此目录…";
          attachDocOrganizerDrag(emptyHint, token, true);
          fileListContainer.appendChild(emptyHint);
        } else {
          for (const memberId of group.docIds) {
            const member = docById.get(memberId);
            if (member) fileListContainer.appendChild(createWorkspaceDocRow(member, 1));
          }
        }
      }
      continue;
    }

    if (token.startsWith("doc:")) {
      const doc = docById.get(token.slice("doc:".length));
      if (doc) fileListContainer.appendChild(createWorkspaceDocRow(doc, 0));
    }
  }
}

// 切换文档函数
function switchDocument(newDocId: string) {
  if (newDocId === activeDocId) return;
  // 该文档已在右侧分栏打开：不再在主栏重复打开，直接切到右栏对应标签并聚焦
  if (secondaryEditor && secondaryTabIds.includes(newDocId)) {
    focusPane("secondary");
    switchSecondaryDocument(newDocId);
    return;
  }
  if (!commitDrawingText()) {
    tabState = activateTab(tabState, activeDocId);
    renderTabs();
    return;
  }
  // 文档可能已被删除（标签页 / 最近文件 / 快捷入口都可能残留旧 id）。
  // 这里静默忽略并把标签栏拉回真实状态，而不是抛异常打断后续操作。
  if (!documents.some((d) => d.id === newDocId)) {
    syncTabsFromDocuments();
    return;
  }

  capturePrimaryContent();
  const result = applyDocumentSwitch({
    documents,
    activeDocId,
    nextDocId: newDocId,
    isSourceMode,
    sourceBuffer: isSourceMode ? sourceEditor.value : null,
    editorMarkdown: editor.getMarkdown(),
  });

  documents = result.documents;
  activeDocId = result.activeDocId;

  const nextDoc = documents.find((d) => d.id === activeDocId)!;
  syncTitle(nextDoc.title);

  editor.setMarkdown(result.contentForNextDoc, { resetHistory: true, resetScroll: true });

  // 切换文档后重建基线：载入的内容与保存在内存里的写法可能有细微差异
  // （例如末尾换行），不重建的话切回来会被误判成"有未保存修改"。
  if (!nextDoc.dirty) {
    recordEditorBaseline(nextDoc, editor.getMarkdown());
  }
  syncTabsFromDocuments();
  activePane = "primary";
  documentInkOverlay?.setPaneFocused(true);
  secondaryInkOverlay?.setPaneFocused(false);
  btnDocumentInk.setAttribute("aria-pressed", String(documentInkOverlay?.isDrawing ?? false));
  document.body.classList.toggle("is-drawing-mode", Boolean(documentInkOverlay?.isDrawing));
  syncInkVisibilityButton(documentInkOverlay?.isInkVisible ?? true);

  if (isSourceMode) {
    sourceEditor.value = result.contentForNextDoc;
  }

  renderFileList();
  scheduleSave();
  scheduleBacklinksRefresh();
}

/* ================= 分栏（VS Code 式左右标签组） ================= */

const SPLIT_RATIO_KEY = "markweave_split_ratio";
const secondaryTabStrip = document.getElementById("tab-strip-secondary") as HTMLElement | null;
const secondaryTabGroupEl = document.getElementById("secondary-tab-group") as HTMLElement | null;
const paneSplitterEl = document.getElementById("pane-splitter") as HTMLElement | null;
const secondaryScrollerEl = document.getElementById("editor-scroller-secondary") as HTMLElement | null;

function loadSplitRatio(): number {
  const raw = Number(localStorage.getItem(SPLIT_RATIO_KEY));
  return Number.isFinite(raw) && raw >= 0.2 && raw <= 0.8 ? raw : 0.5;
}

function persistSplitRatio(): void {
  try {
    localStorage.setItem(SPLIT_RATIO_KEY, String(Math.round(splitRatio * 1000) / 1000));
  } catch {
    /* ignore */
  }
}

function paneEditorOf(pane: PaneId): MarkWeaveEditor {
  return pane === "secondary" && secondaryEditor ? secondaryEditor : editor;
}

/** 当前真正应当响应用户命令的编辑器（源码模式下仍返回主编辑器） */
function focusedEditor(): MarkWeaveEditor {
  return isSourceMode ? editor : paneEditorOf(activePane);
}

/**
 * 执行一次撤销/重做，并在墨迹条数变化时给出提示。
 *
 * 撤墨迹本身走的是同一条 ProseMirror 历史栈（画笔画完用 closeHistory 收尾），
 * 但用户反馈「按下没反应」——因为正文里没有可见变化。这里补一条轻提示。
 */
/** 当前活动分栏的笔迹层（绘图按钮、显示开关都作用于它） */
function focusedInkOverlay(): DocumentInkOverlay | null {
  return activePane === "secondary" && secondaryInkOverlay ? secondaryInkOverlay : documentInkOverlay;
}

function runHistoryWithInkFeedback(redo: boolean, target: MarkWeaveEditor = focusedEditor()): void {
  // 提示统一由 onHistoryApplied 发出，这里只负责执行
  target.applyHistory(redo);
}

function focusedDocId(): string {
  if (isSourceMode) return activeDocId;
  return activePane === "secondary" && secondaryDocId ? secondaryDocId : activeDocId;
}

function splitIsOpen(): boolean {
  return Boolean(secondaryDocId && secondaryTabIds.length > 0 && (secondaryEditor || splitPending));
}

/** 根据分栏状态调整 DOM 与分隔条 */
function applySplitLayout(): void {
  // 右栏文档被删除后同步裁剪右栏标签列表，若为空则自动收起分栏
  secondaryTabIds = secondaryTabIds.filter((id) => documents.some((doc) => doc.id === id));
  if (!secondaryTabIds.length) {
    if (secondaryDocId) {
      secondaryDocId = null;
      activePane = "primary";
      secondaryEditor?.setMarkdown("", { resetHistory: true, resetScroll: true });
    }
  } else if (!secondaryDocId || !secondaryTabIds.includes(secondaryDocId)) {
    secondaryDocId = secondaryTabIds.at(-1) ?? null;
    const fallback = secondaryDocId ? documents.find((doc) => doc.id === secondaryDocId) : undefined;
    if (fallback && secondaryEditor) {
      secondaryEditor.setMarkdown(fallback.content, { resetHistory: true, resetScroll: true });
      if (!fallback.dirty) recordEditorBaseline(fallback, secondaryEditor.getMarkdown());
      secondaryInkOverlay?.refresh(fallback.id);
    }
  }
  const open = splitIsOpen();
  if (editorBody) editorBody.classList.toggle("has-split", open);
  if (secondaryTabGroupEl) secondaryTabGroupEl.hidden = !open;
  // 右栏 scroller 不用 hidden：hidden 的元素无法接收拖拽，用户就没法把标签拖过去。
  // 改用 class 控制显示，同时保持它整块作为分栏落点。
  if (secondaryScrollerEl) secondaryScrollerEl.classList.toggle("is-split-closed", !open);
  if (paneSplitterEl) paneSplitterEl.hidden = !open;
  if (open) {
    const ratio = Math.min(0.8, Math.max(0.2, splitRatio));
    const primary = document.getElementById("editor-scroller-primary") as HTMLElement | null;
    if (primary) primary.style.flex = `1 1 ${(1 - ratio) * 100}%`;
    if (secondaryScrollerEl) secondaryScrollerEl.style.flex = `0 0 ${ratio * 100}%`;
    const primaryGroup = document.querySelector<HTMLElement>(".ty-tab-group[data-pane='primary']");
    if (primaryGroup) primaryGroup.style.flex = `1 1 ${(1 - ratio) * 100}%`;
    if (secondaryTabGroupEl) secondaryTabGroupEl.style.flex = `0 0 ${ratio * 100}%`;
  } else {
    const primary = document.getElementById("editor-scroller-primary") as HTMLElement | null;
    if (primary) primary.style.flex = "";
    if (secondaryScrollerEl) secondaryScrollerEl.style.flex = "";
    const primaryGroupEl = document.querySelector<HTMLElement>(".ty-tab-group[data-pane='primary']");
    if (primaryGroupEl) primaryGroupEl.style.flex = "";
    if (secondaryTabGroupEl) secondaryTabGroupEl.style.flex = "";
  }
  renderPrimaryTabs();
  renderSecondaryTabs();
  if (!open) activePane = "primary";
}

/** 切换右侧分栏当前显示的标签文档 */
function switchSecondaryDocument(docId: string): void {
  if (!secondaryEditor || !secondaryTabIds.includes(docId)) return;
  if (docId === secondaryDocId) {
    focusPane("secondary");
    secondaryEditor.focus();
    return;
  }
  if (!commitDrawingText()) {
    renderSecondaryTabs();
    return;
  }
  captureSecondaryContent();
  const next = documents.find((item) => item.id === docId);
  if (!next) return;
  secondaryDocId = docId;
  secondaryEditor.setMarkdown(next.content, { resetHistory: true, resetScroll: true });
  if (!next.dirty) recordEditorBaseline(next, secondaryEditor.getMarkdown());
  secondaryInkOverlay?.setAvailable(true);
  secondaryInkOverlay?.refresh(next.id);
  focusPane("secondary");
  secondaryEditor.focus();
  renderFileList();
  scheduleSave();
}

/** 在右侧分栏打开或追加某个文档标签 */
function openSplitWith(docId: string, insertBeforeId: string | null = null): void {
  if (!documents.some((doc) => doc.id === docId)) return;
  if (!secondaryMountEl) return;
  if (secondaryTabIds.includes(docId) && secondaryEditor) {
    switchSecondaryDocument(docId);
    return;
  }
  // 若被拖的文档正是主栏「当前正在显示的那一篇」，才拒绝。
  // 注意 activeDocId 与 tabState.activeTabId 在多次切换后可能短暂不一致，
  // 因此以「主栏实际渲染的文档」为准（activeDocId 才是编辑器内容来源）。
  if (docId === activeDocId && activePane === "primary") {
    toast("同一文档不能在左右两栏同时打开", "info");
    return;
  }
  if (!commitDrawingText()) return;
  capturePrimaryContent();
  captureSecondaryContent();
  // 从主栏标签里摘掉该文档（它现在归右栏），并同步 tabState 的激活项，
  // 避免 activeDocId / activeTabId 再次失步。
  if (tabState.tabs.some((tab) => tab.docId === docId)) {
    tabState = closeTab(tabState, docId);
    if (!tabState.activeTabId && tabState.tabs.length) {
      tabState = { ...tabState, activeTabId: tabState.tabs[0].docId };
    }
    renderPrimaryTabs();
  }
  const doc = documents.find((item) => item.id === docId)!;
  if (!secondaryTabIds.includes(docId)) {
    const insertIdx = insertBeforeId ? secondaryTabIds.indexOf(insertBeforeId) : -1;
    if (insertIdx >= 0) {
      secondaryTabIds = [
        ...secondaryTabIds.slice(0, insertIdx),
        docId,
        ...secondaryTabIds.slice(insertIdx),
      ];
    } else {
      secondaryTabIds = [...secondaryTabIds, docId];
    }
  }
  secondaryDocId = docId;
  // 让容器先可见，再创建/写入编辑器：ProseMirror 需要在可见布局里接管输入
  splitPending = true;
  applySplitLayout();
  let created: MarkWeaveEditor | null = null;
  try {
    created = ensureSecondaryEditor();
  } catch (err) {
    console.error("创建右侧编辑器失败", err);
    toast("无法创建右侧分栏：" + (err instanceof Error ? err.message : String(err)), "error");
  }
  splitPending = false;
  if (!created) {
    secondaryTabIds = secondaryTabIds.filter((id) => id !== docId);
    secondaryDocId = secondaryTabIds.at(-1) ?? null;
    applySplitLayout();
    return;
  }
  created.setMarkdown(doc.content, { resetHistory: true, resetScroll: true });
  if (!doc.dirty) recordEditorBaseline(doc, created.getMarkdown());
  activePane = "secondary";
  applySplitLayout();
  // 右栏文档切换后必须刷新它自己的笔迹层（否则仍显示上一篇的笔迹）
  secondaryInkOverlay?.setAvailable(true);
  secondaryInkOverlay?.refresh(doc.id);
  focusPane("secondary");
  created.focus();
  renderFileList();
  scheduleSave();
}

/** 关闭右侧分栏；可选把全部右栏标签移回主栏 */
function closeSplit(options: { restoreToPrimary?: boolean } = {}): void {
  const restoreIds = [...secondaryTabIds];
  if (!secondaryEditor && !restoreIds.length) return;
  if (secondaryEditor && !secondaryEditor.commitMwCanvasText()) return;
  captureSecondaryContent();
  secondaryDocId = null;
  secondaryTabIds = [];
  secondaryEditor?.setMarkdown("", { resetHistory: true, resetScroll: true });
  activePane = "primary";
  if (options.restoreToPrimary && restoreIds.length) {
    const previousPrimaryActive = tabState.activeTabId;
    for (const id of restoreIds) {
      const doc = documents.find((item) => item.id === id);
      if (doc) {
        tabState = openTab(tabState, { docId: doc.id, title: doc.title, dirty: doc.dirty, pinned: false });
      }
    }
    if (previousPrimaryActive && tabState.tabs.some((tab) => tab.docId === previousPrimaryActive)) {
      tabState = activateTab(tabState, previousPrimaryActive);
    }
  }
  // 关键：让主栏的 activeDocId 与 tabState.activeTabId 重新对齐。
  // 否则后续「同一文档不能重复打开」等判断会因两个 id 不同步而误判。
  const primaryId = tabState.activeTabId && documents.some((d) => d.id === tabState.activeTabId)
    ? tabState.activeTabId
    : (documents.some((d) => d.id === activeDocId) ? activeDocId : tabState.tabs[0]?.docId ?? null);
  if (primaryId && primaryId !== activeDocId) {
    activeDocId = primaryId;
    const next = documents.find((d) => d.id === activeDocId);
    if (next) {
      syncTitle(next.title);
      editor.setMarkdown(next.content, { resetHistory: true, resetScroll: true });
      if (!next.dirty) recordEditorBaseline(next, editor.getMarkdown());
      syncActiveNoteView();
      renderOutline(editor.getHeadings());
    }
  }
  applySplitLayout();
  focusPane("primary");
  secondaryInkOverlay?.setAvailable(false);
  renderFileList();
  editor.focus();
  scheduleSave();
}

/** 聚焦某栏：同步焦点态、标题、大纲/状态栏与全局命令的目标 */
function bindPaneFocus(mount: HTMLElement, pane: PaneId): void {
  const activate = () => {
    // 同一栏内移动光标时，编辑器自己的选区事件会更新格式栏和统计信息。
    if (activePane !== pane) focusPane(pane);
  };
  mount.addEventListener("focusin", activate);
  mount.addEventListener("pointerdown", activate);
}

function focusPane(pane: PaneId): void {
  if (pane === "secondary" && !splitIsOpen()) return;
  activePane = pane;
  assistant?.sync();
  if (editorBody) editorBody.classList.toggle("pane-focused-secondary", pane === "secondary");
  const id = pane === "secondary" ? secondaryDocId : activeDocId;
  const doc = id ? documents.find((item) => item.id === id) : undefined;
  if (doc) syncTitle(doc.title);
  renderPrimaryTabs();
  renderSecondaryTabs();
  if (pane === "primary" && doc) {
    // 主栏接管大纲、状态栏与反向引用
    renderOutline(editor.getHeadings());
    syncActiveNoteView();
    updateSelectionStats();
  }
  documentInkOverlay?.setPaneFocused(pane === "primary");
  secondaryInkOverlay?.setPaneFocused(pane === "secondary");
  const activeOverlay = focusedInkOverlay();
  btnDocumentInk.setAttribute("aria-pressed", String(activeOverlay?.isDrawing ?? false));
  document.body.classList.toggle("is-drawing-mode", Boolean(activeOverlay?.isDrawing));
  // 焦点切换后，显示/隐藏按钮要反映当前分栏的笔迹可见性
  syncInkVisibilityButton(activeOverlay?.isInkVisible ?? true);
}

/**
 * 把主编辑器里正在编辑的文档内容落回文档对象（切换文档 / 切换分栏前调用），
 * 保证另一栏读到的不是旧内容。
 */
function capturePrimaryContent(): void {
  if (isSourceMode) return;
  const doc = documents.find((item) => item.id === activeDocId);
  if (!doc) return;
  const md = editor.getMarkdown();
  if (doc.content !== md) {
    doc.content = md;
    doc.dirty = isContentDirty(doc);
    doc.updatedAt = Date.now();
  }
}

function captureSecondaryContent(): void {
  if (!secondaryEditor || !secondaryDocId) return;
  const doc = documents.find((item) => item.id === secondaryDocId);
  if (!doc) return;
  const md = secondaryEditor.getMarkdown();
  if (doc.content !== md) {
    doc.content = md;
    doc.dirty = isContentDirty(doc);
    doc.updatedAt = Date.now();
  }
}

/**
 * 文档被删除后清理分栏：右栏文档消失时收起分栏。
 * 删除流程不走 switchDocument，必须显式调用。
 */
function syncSplitAfterDocRemoval(): void {
  if (!secondaryTabIds.length && !secondaryDocId) return;
  const remaining = secondaryTabIds.filter((id) => documents.some((doc) => doc.id === id));
  if (!remaining.length) {
    closeSplit();
    return;
  }
  secondaryTabIds = remaining;
  if (!secondaryDocId || !remaining.includes(secondaryDocId)) {
    const nextDoc = documents.find((doc) => doc.id === remaining[0]);
    secondaryDocId = nextDoc?.id ?? null;
    if (nextDoc && secondaryEditor) {
      secondaryEditor.setMarkdown(nextDoc.content, { resetHistory: true, resetScroll: true });
      if (!nextDoc.dirty) recordEditorBaseline(nextDoc, secondaryEditor.getMarkdown());
      secondaryInkOverlay?.refresh(nextDoc.id);
    }
  }
  renderSecondaryTabs();
}

/* ---------- 标签栏渲染（两个组共用一套渲染） ---------- */

interface TabStripHandlers {
  isActive: (docId: string) => boolean;
  onActivate: (docId: string) => void;
  onClose: (docId: string, event: MouseEvent | KeyboardEvent) => void;
  onContextMenu: (docId: string, x: number, y: number) => void;
}

function renderTabStrip(
  strip: HTMLElement,
  docIds: string[],
  pane: PaneId,
  handlers: TabStripHandlers
): void {
  if (docIds.length === 0) {
    strip.style.display = "none";
    if (strip.firstChild) strip.replaceChildren();
    lastActiveTabByPane[pane] = null;
    return;
  }
  strip.style.display = "flex";
  const docs = new Map(documents.map(doc => [doc.id, doc]));
  const tabs = docIds.flatMap(id => {
    const doc = docs.get(id);
    return doc ? [{ id, title: doc.title, dirty: !!doc.dirty, active: handlers.isActive(id) }] : [];
  });
  const activeEl = reconcileTabs(strip, tabs, (el, close, docId) => {
    close.addEventListener("mousedown", (e) => e.preventDefault());
    close.addEventListener("click", (e) => {
      e.stopPropagation();
      handlers.onClose(docId, e);
    });

    // 按下时只切焦点态，绝不重建标签 DOM（否则会取消正在进行的拖拽）
    el.addEventListener("mousedown", () => setPaneFocusOnly(pane));
    el.addEventListener("click", () => handlers.onActivate(docId));
    el.addEventListener("auxclick", (e) => {
      if (e.button === 1) {
        e.preventDefault();
        handlers.onClose(docId, e);
      }
    });
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      handlers.onContextMenu(docId, e.clientX, e.clientY);
    });

    // 拖拽：拖出本条即开始；具体落点由标签栏/编辑区的绑定器处理
    el.addEventListener("dragstart", (event) => {
      event.dataTransfer?.setData("application/x-markweave-tab", JSON.stringify({ docId, pane }));
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      el.classList.add("is-dragging");
      document.body.classList.add("is-dragging-tab");
    });
    el.addEventListener("dragend", () => {
      endTabVisualDrag();
    });
    // 手写笔 / 触控：HTML5 drag 在这些输入下几乎不触发，改用 Pointer Events。
    // 与鼠标路径并存：鼠标走原生 drag，其余指针类型走下面这套。
    el.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" || event.button !== 0) return;
      beginTabPointerDrag(event, docId, pane);
    });

  });
  const currentActiveId = activeEl?.dataset.docId ?? null;
  if (currentActiveId !== lastActiveTabByPane[pane]) {
    lastActiveTabByPane[pane] = currentActiveId;
    activeEl?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }
}

/**
 * 只切换焦点态，不重建标签 DOM。
 *
 * mousedown 时若调用完整的 focusPane() → renderPrimaryTabs() 会把正在被
 * 鼠标按住的标签元素整个替换掉，浏览器随即取消拖拽手势：表现为「拖动标签
 * 没反应」，且旧元素带着监听器进入无效状态，导致之后点击失灵。
 */
function setPaneFocusOnly(pane: PaneId): void {
  if (pane === "secondary" && !splitIsOpen()) return;
  if (activePane === pane) return;
  activePane = pane;
  assistant?.sync();
  if (editorBody) editorBody.classList.toggle("pane-focused-secondary", pane === "secondary");
  // 仅更新焦点高亮，不重建
  for (const strip of [tabStrip, secondaryTabStrip]) {
    strip?.querySelectorAll<HTMLElement>(".ty-tab").forEach((el) => {
      const elPane = el.getAttribute("data-pane");
      el.classList.toggle("is-pane-focused", elPane === pane);
    });
  }
}

/** 栏内/跨栏拖拽的悬停目标：整个标签栏与编辑区都可接收 */
/** 清理标签拖拽的临时视觉状态 */
/** 当前通过指针拖拽的标签（手写笔 / 触控路径共用） */
let dragTabPayload: { docId: string; pane: PaneId } | null = null;
let dragTabPointer: { pointerId: number; startX: number; startY: number; active: boolean } | null = null;

function endTabVisualDrag(): void {
  document.body.classList.remove("is-dragging-tab");
  document.querySelectorAll(".ty-tab.is-dragging, .is-drop-zone, .is-drop-target")
    .forEach((node) => node.classList.remove("is-dragging", "is-drop-zone", "is-drop-target"));
  dragTabPayload = null;
}

function beginTabPointerDrag(event: PointerEvent, docId: string, pane: PaneId): void {
  dragTabPointer = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false };
  dragTabPayload = { docId, pane };
}

/** 指针拖拽：移动时按坐标判定落点，抬起时提交 */
function handleTabPointerMove(event: PointerEvent): void {
  const tracking = dragTabPointer;
  if (!tracking || event.pointerId !== tracking.pointerId) return;
  if (!tracking.active) {
    if (Math.hypot(event.clientX - tracking.startX, event.clientY - tracking.startY) < 8) return;
    tracking.active = true;
    document.body.classList.add("is-dragging-tab");
    document.querySelector<HTMLElement>(`.ty-tab[data-doc-id="${CSS.escape(dragTabPayload?.docId ?? "")}"]`)?.classList.add("is-dragging");
  }
  event.preventDefault();
  // 高亮指针下方的落点区
  document.querySelectorAll(".is-drop-zone").forEach((node) => node.classList.remove("is-drop-zone"));
  resolveDropTargetAt(event.clientX, event.clientY)?.element.classList.add("is-drop-zone");
}

function handleTabPointerUp(event: PointerEvent): void {
  const tracking = dragTabPointer;
  if (!tracking || event.pointerId !== tracking.pointerId) return;
  dragTabPointer = null;
  const payload = dragTabPayload;
  const wasActive = tracking.active;
  if (wasActive && payload) {
    const hit = resolveDropTargetAt(event.clientX, event.clientY);
    if (hit) {
      const tabEl = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>(".ty-tab");
      const targetDocId = tabEl?.getAttribute("data-doc-id") ?? null;
      handleTabDrop(payload, targetDocId, hit.pane);
    }
  }
  endTabVisualDrag();
}

/**
 * 根据落点坐标判定它属于哪个栏。
 *
 * 用几何判定而不是 DOM 命中，因为分栏关闭时右栏只有 10px 宽，
 * 用户很难精确落在那条窄带上（截图反馈的问题）。
 */
function resolveDropTargetAt(x: number, y: number): { pane: PaneId; element: HTMLElement } | null {
  const bodyRect = editorBody.getBoundingClientRect();
  if (x < bodyRect.left || x > bodyRect.right || y < 0 || y > window.innerHeight) return null;
  // 右栏若已展开，以分隔条位置为界；否则以「右侧 30% 或最后 80px」为右栏落点
  const splitter = paneSplitterEl;
  const boundary = splitIsOpen() && splitter
    ? splitter.getBoundingClientRect().left
    : bodyRect.right - Math.max(80, bodyRect.width * 0.3);
  if (x >= boundary) {
    return { pane: "secondary", element: secondaryScrollerEl ?? editorBody };
  }
  return { pane: "primary", element: editorBody.querySelector<HTMLElement>("#editor-scroller-primary") ?? editorBody };
}

function bindTabDropTarget(
  target: HTMLElement,
  pane: PaneId,
  resolveTargetDoc: (event: DragEvent) => string | null
): void {
  target.addEventListener("dragover", (event) => {
    if (!event.dataTransfer?.types.includes("application/x-markweave-tab")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    target.classList.add("is-drop-zone");
  });
  target.addEventListener("dragleave", (event) => {
    if (target.contains(event.relatedTarget as Node | null)) return;
    target.classList.remove("is-drop-zone");
  });
  target.addEventListener("drop", (event) => {
    target.classList.remove("is-drop-zone");
    const raw = event.dataTransfer?.getData("application/x-markweave-tab");
    if (!raw) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      handleTabDrop(JSON.parse(raw) as { docId: string; pane: PaneId }, resolveTargetDoc(event), pane);
    } catch {
      /* ignore malformed payloads */
    }
  });
}

/** 将右侧分栏中的单个文档标签移回主栏 */
function moveSecondaryTabToPrimary(docId: string, insertBeforeId: string | null = null): void {
  const idx = secondaryTabIds.indexOf(docId);
  if (idx < 0) return;
  if (!commitDrawingText()) return;
  if (docId === secondaryDocId) captureSecondaryContent();
  const doc = documents.find((item) => item.id === docId);
  const nextSecondary = secondaryTabIds.filter((id) => id !== docId);
  secondaryTabIds = nextSecondary;
  if (doc) {
    tabState = openTab(tabState, { docId: doc.id, title: doc.title, dirty: doc.dirty, pinned: false });
    if (insertBeforeId) {
      const order = tabState.tabs.map((tab) => tab.docId).filter((id) => id !== docId);
      const to = order.indexOf(insertBeforeId);
      if (to >= 0) {
        order.splice(to, 0, docId);
        const byId = new Map(tabState.tabs.map((tab) => [tab.docId, tab]));
        tabState = { ...tabState, tabs: order.map((id) => byId.get(id)!) };
      }
    }
  }
  if (!nextSecondary.length) {
    secondaryDocId = null;
    secondaryEditor?.setMarkdown("", { resetHistory: true, resetScroll: true });
    secondaryInkOverlay?.setAvailable(false);
    applySplitLayout();
    focusPane("primary");
    switchDocument(docId);
    return;
  }
  if (secondaryDocId === docId) {
    const nextRightId = nextSecondary[Math.min(idx, nextSecondary.length - 1)];
    const nextRightDoc = documents.find((item) => item.id === nextRightId);
    secondaryDocId = nextRightId;
    if (nextRightDoc && secondaryEditor) {
      secondaryEditor.setMarkdown(nextRightDoc.content, { resetHistory: true, resetScroll: true });
      if (!nextRightDoc.dirty) recordEditorBaseline(nextRightDoc, secondaryEditor.getMarkdown());
      secondaryInkOverlay?.refresh(nextRightDoc.id);
    }
  }
  renderTabs();
  focusPane("primary");
  switchDocument(docId);
}

function handleTabDrop(payload: { docId: string; pane: PaneId }, targetDocId: string | null, targetPane: PaneId): void {
  const docId = payload.docId;
  if (!documents.some((doc) => doc.id === docId)) return;
  if (targetPane === "secondary" && payload.pane === "primary") {
    openSplitWith(docId, targetDocId);
    return;
  }
  if (payload.pane === targetPane) {
    if (targetPane === "primary" && targetDocId) {
      const order = tabState.tabs.map((tab) => tab.docId);
      const from = order.indexOf(docId);
      const to = order.indexOf(targetDocId);
      if (from >= 0 && to >= 0 && from !== to) {
        order.splice(from, 1);
        order.splice(to, 0, docId);
        const byId = new Map(tabState.tabs.map((tab) => [tab.docId, tab]));
        tabState = { ...tabState, tabs: order.map((id) => byId.get(id)!) };
        renderPrimaryTabs();
      }
    } else if (targetPane === "secondary" && targetDocId) {
      const from = secondaryTabIds.indexOf(docId);
      const to = secondaryTabIds.indexOf(targetDocId);
      if (from >= 0 && to >= 0 && from !== to) {
        const next = [...secondaryTabIds];
        next.splice(from, 1);
        next.splice(to, 0, docId);
        secondaryTabIds = next;
        renderSecondaryTabs();
      }
    }
    return;
  }
  // 跨栏移动：右栏 -> 主栏
  if (targetPane === "primary" && payload.pane === "secondary") {
    moveSecondaryTabToPrimary(docId, targetDocId);
  }
}

function renderPrimaryTabs(): void {
  const activeId = tabState.activeTabId;
  const ids = tabState.tabs.map((tab) => tab.docId);
  renderTabStrip(tabStrip, ids, "primary", {
    // 每个标签组各自标出当前文档（VS Code 语义）；焦点在哪一组由
    // is-pane-focused / body.pane-focused-secondary 单独表达。
    isActive: (docId) => docId === activeId,
    onActivate: (docId) => {
      focusPane("primary");
      switchDocument(docId);
    },
    onClose: (docId) => {
      void requestTabClose(closeTab(tabState, docId));
    },
    onContextMenu: (docId, x, y) => openTabContextMenu(docId, x, y),
  });
  docTitleEl.hidden = ids.length > 0 || splitIsOpen();
}

function renderSecondaryTabs(): void {
  if (!secondaryTabStrip) return;
  if (!secondaryTabIds.length) {
    renderTabStrip(secondaryTabStrip, [], "secondary", {
      isActive: () => false,
      onActivate: () => {},
      onClose: () => {},
      onContextMenu: () => {},
    });
    return;
  }
  renderTabStrip(secondaryTabStrip, secondaryTabIds, "secondary", {
    isActive: (docId) => docId === secondaryDocId,
    onActivate: (docId) => {
      focusPane("secondary");
      if (docId !== secondaryDocId) switchSecondaryDocument(docId);
      else secondaryEditor?.focus();
    },
    onClose: (docId) => {
      const doc = documents.find((item) => item.id === docId);
      if (doc) void requestSecondaryClose(doc);
    },
    onContextMenu: (docId, x, y) => openSecondaryTabContextMenu(docId, x, y),
  });
}

async function requestSecondaryClose(doc: StoredDocument): Promise<void> {
  if (!secondaryEditor || !secondaryTabIds.includes(doc.id)) return;
  if (!commitDrawingText()) return;
  if (doc.id === secondaryDocId) captureSecondaryContent();
  if (needsDocumentSave(doc, readDocumentMarkdown(doc))) {
    const choice = await promptUnsavedChanges([doc]);
    if (choice === "cancel") return;
    if (choice === "save") {
      if (!await saveDocumentBeforeClose(doc.id)) return;
    } else {
      const file = doc.savedContent === undefined && doc.filePath
        ? await getDesktopAPI()?.readFile?.(doc.filePath)
        : null;
      const saved = doc.savedContent ?? (file ? (await loadInkCompanion(file)).content : doc.filePath ? undefined : "");
      if (saved === undefined) {
        toast("无法读取原文件，已保留当前草稿。", "error");
        return;
      }
      doc.content = doc.savedContent = saved;
      doc.dirty = false;
      if (doc.filePath && !isMwFile(doc.filePath) && !doc.inkCompanion) delete doc.format;
      resetSessionBaseline(doc.id);
    }
  }
  const idx = secondaryTabIds.indexOf(doc.id);
  const remaining = secondaryTabIds.filter((id) => id !== doc.id);
  if (!remaining.length) {
    closeSplit({ restoreToPrimary: false });
    if (tabState.tabs.length === 0) {
      openBlankDocument(true);
    }
    return;
  }
  secondaryTabIds = remaining;
  if (doc.id === secondaryDocId) {
    const nextId = remaining[Math.min(idx, remaining.length - 1)];
    const nextDoc = documents.find((item) => item.id === nextId);
    secondaryDocId = nextDoc?.id ?? null;
    if (nextDoc) {
      secondaryEditor.setMarkdown(nextDoc.content, { resetHistory: true, resetScroll: true });
      if (!nextDoc.dirty) recordEditorBaseline(nextDoc, secondaryEditor.getMarkdown());
      secondaryInkOverlay?.refresh(nextDoc.id);
    }
  }
  renderSecondaryTabs();
  renderFileList();
  scheduleSave();
}

async function closeOtherSecondaryTabs(keepId: string): Promise<void> {
  const closingIds = secondaryTabIds.filter((id) => id !== keepId);
  if (!closingIds.length) return;
  if (!commitDrawingText()) return;
  captureSecondaryContent();
  const dirty = documents.filter((doc) => closingIds.includes(doc.id) && needsDocumentSave(doc, readDocumentMarkdown(doc)));
  if (dirty.length) {
    const choice = await promptUnsavedChanges(dirty);
    if (choice === "cancel") return;
    if (choice === "save") {
      for (const doc of dirty) {
        if (!await saveDocumentBeforeClose(doc.id)) return;
      }
    } else {
      for (const doc of dirty) {
        const file = doc.savedContent === undefined && doc.filePath
          ? await getDesktopAPI()?.readFile?.(doc.filePath)
          : null;
        const saved = doc.savedContent ?? (file ? (await loadInkCompanion(file)).content : doc.filePath ? undefined : "");
        if (saved === undefined) {
          toast("无法读取原文件，已保留当前草稿。", "error");
          return;
        }
        doc.content = doc.savedContent = saved;
        doc.dirty = false;
        if (doc.filePath && !isMwFile(doc.filePath) && !doc.inkCompanion) delete doc.format;
        resetSessionBaseline(doc.id);
      }
    }
  }
  secondaryTabIds = [keepId];
  if (secondaryDocId !== keepId) {
    switchSecondaryDocument(keepId);
  } else {
    renderSecondaryTabs();
  }
  renderFileList();
  scheduleSave();
}

function openSecondaryTabContextMenu(docId: string, x: number, y: number): void {
  const canCloseOther = secondaryTabIds.length > 1;
  openMenuAt(
    { left: x, right: x, top: y, bottom: y, width: 0, height: 0 },
    [
      {
        label: "关闭分栏中的此文档",
        onClick: () => {
          const doc = documents.find((item) => item.id === docId);
          if (doc) void requestSecondaryClose(doc);
        },
      },
      {
        label: "关闭其他分栏标签",
        disabled: !canCloseOther,
        onClick: () => void closeOtherSecondaryTabs(docId),
      },
      { label: "移回左侧", onClick: () => moveSecondaryTabToPrimary(docId) },
      {
        label: "合并全部分栏标签到左侧",
        onClick: () => closeSplit({ restoreToPrimary: true }),
      },
      { kind: "separator" },
      {
        label: "在文件夹中显示",
        disabled: !documents.find((item) => item.id === docId)?.filePath,
        onClick: () => {
          const doc = documents.find((item) => item.id === docId);
          if (doc?.filePath) void revealPath(doc.filePath);
        },
      },
    ]
  );
}

/* ---------- 视图菜单 / 快捷键入口 ---------- */

/**
 * 「在右侧分栏打开」：优先给当前文档找一个可对照的其它文档。
 * 当前文档不能与右栏重复，所以从最近打开过的其它标签 / 工作区文档里挑一个。
 */
function pickSplitCandidate(): string | null {
  const exclude = new Set([activeDocId, secondaryDocId].filter(Boolean) as string[]);
  // 1) 主栏其它已打开标签，取最近激活顺序
  for (let i = tabState.tabs.length - 1; i >= 0; i--) {
    const id = tabState.tabs[i].docId;
    if (!exclude.has(id) && documents.some((doc) => doc.id === id)) return id;
  }
  // 2) 最近关闭的标签
  for (const id of tabState.closedTabs) {
    if (!exclude.has(id) && documents.some((doc) => doc.id === id)) return id;
  }
  // 3) 工作区里其它非临时文档
  const other = documents.find((doc) => !exclude.has(doc.id) && !isBlankTemporaryDocument(doc));
  return other?.id ?? null;
}

function splitFromCommand(): void {
  if (!ensureSecondaryEditor()) return;
  // 已在分栏：再次触发时把另一个文档换进来
  const candidate = pickSplitCandidate();
  if (!candidate) {
    toast("没有可对照的其它文档。先打开另一篇笔记再分栏。", "info");
    return;
  }
  openSplitWith(candidate);
}

function toggleSplitFromCommand(): void {
  if (splitIsOpen()) {
    closeSplit({ restoreToPrimary: true });
  } else {
    splitFromCommand();
  }
}

function focusOtherPane(): void {
  if (!splitIsOpen()) return;
  focusPane(activePane === "primary" ? "secondary" : "primary");
  focusedEditor().focus();
}

/* ---------- 分隔条拖拽 ---------- */

let splitterDragging = false;
if (paneSplitterEl) {
  paneSplitterEl.addEventListener("pointerdown", (event) => {
    if (!splitIsOpen()) return;
    splitterDragging = true;
    paneSplitterEl.setPointerCapture(event.pointerId);
    paneSplitterEl.classList.add("is-dragging");
    document.body.classList.add("is-resizing-split");
    event.preventDefault();
  });
  paneSplitterEl.addEventListener("pointermove", (event) => {
    if (!splitterDragging || !editorBody) return;
    const rect = editorBody.getBoundingClientRect();
    if (!rect.width) return;
    splitRatio = Math.min(0.8, Math.max(0.2, (rect.right - event.clientX) / rect.width));
    applySplitLayout();
  });
  const endDrag = (event: PointerEvent) => {
    if (!splitterDragging) return;
    splitterDragging = false;
    if (paneSplitterEl.hasPointerCapture(event.pointerId)) paneSplitterEl.releasePointerCapture(event.pointerId);
    paneSplitterEl.classList.remove("is-dragging");
    document.body.classList.remove("is-resizing-split");
    persistSplitRatio();
    secondaryEditor?.refreshImageViews?.();
  };
  paneSplitterEl.addEventListener("pointerup", endDrag);
  paneSplitterEl.addEventListener("pointercancel", endDrag);
}

/* ---------- 初始化右侧编辑器 ---------- */

function ensureSecondaryEditor(): MarkWeaveEditor | null {
  if (secondaryEditor) return secondaryEditor;
  if (!secondaryMountEl) return null;
  secondaryEditor = createPaneEditor(secondaryMountEl, "", "secondary");
  bindPaneFocus(secondaryMountEl, "secondary");

  // 右栏独立笔迹层：挂在自己的 scroller 上，工具栏放到 noteViewControls（避免被标签重绘清空）
  if (secondaryScrollerEl) {
    secondaryInkOverlay = secondaryEditor.attachDocumentInk(
      secondaryScrollerEl,
      btnDocumentInk,
      noteViewControls,
      {
        isFocusedPane: () => activePane === "secondary",
        onActivatePane: () => focusPane("secondary"),
      },
    );
    secondaryInkOverlay.setPaneFocused(activePane === "secondary");
    secondaryInkOverlay.setAvailable(false);
    secondaryInkOverlay.onVisibilityChange((visible) => {
      if (activePane === "secondary") syncInkVisibilityButton(visible);
    });
  }
  return secondaryEditor;
}

// 初始渲染文件列表
// 先建标签再渲染文件列表：列表里要标出哪些文档"已在标签栏打开"，
// 反过来会漏掉首屏那一个。
syncTabsFromDocuments();
renderFileList();

// 拖拽落点：左右标签栏与编辑区都接收。目标文档由落点位置的标签推出。
bindTabDropTarget(tabStrip, "primary", (event) => {
  const el = (event.target as HTMLElement | null)?.closest<HTMLElement>(".ty-tab");
  return el?.getAttribute("data-doc-id") ?? null;
});
// 右栏标签栏在分栏前是隐藏的，但拖拽落点与滚轮横滚需要在容器上就位。
// 声明顺序上 secondaryTabStrip 稍后才有值，这里用 document 直接取，避免前向引用。
const secondaryTabStripForDrop = document.getElementById("tab-strip-secondary") as HTMLElement | null;
if (secondaryTabStripForDrop) {
  bindTabDropTarget(secondaryTabStripForDrop, "secondary", (event) => {
    const el = (event.target as HTMLElement | null)?.closest<HTMLElement>(".ty-tab");
    return el?.getAttribute("data-doc-id") ?? null;
  });
}
bindTabStripWheelScroll(tabStrip);
bindTabStripWheelScroll(secondaryTabStrip);
bindTabDropTarget(editorBody.querySelector<HTMLElement>("#editor-scroller-primary")!, "primary", () => null);
bindTabDropTarget(editorBody.querySelector<HTMLElement>("#editor-scroller-secondary")!, "secondary", () => null);

// 手写笔 / 触控拖拽标签的全局跟踪（鼠标仍走原生 HTML5 drag）
window.addEventListener("pointermove", handleTabPointerMove, { passive: false });
window.addEventListener("pointerup", handleTabPointerUp);
window.addEventListener("pointercancel", (event) => {
  if (dragTabPointer && event.pointerId === dragTabPointer.pointerId) {
    dragTabPointer = null;
    endTabVisualDrag();
  }
});

// 分栏初始化：恢复宽度偏好。右侧编辑器在首次分栏时才创建——
// ProseMirror 在隐藏容器里挂载时不会正确接管 DOM 观察器，
// 必须等容器可见后再实例化，否则右栏输入不会进入编辑器状态。
splitRatio = loadSplitRatio();
applySplitLayout();
editorBody.classList.remove("pane-focused-secondary");
activePane = "primary";

// 渲染实时大纲目录
function outlineFilterInput(): HTMLInputElement | null {
  return document.getElementById("outline-filter") as HTMLInputElement | null;
}

function bindOutlineToolbar(): void {
  const input = outlineFilterInput();
  if (input && !outlineFilterBound) {
    outlineFilterBound = true;
    input.addEventListener("input", () => {
      outlineQuery = input.value;
      renderOutline(outlineHeadings);
    });
  }

  const collapse = document.getElementById("btn-outline-collapse");
  const expand = document.getElementById("btn-outline-expand");
  const h2Btn = document.getElementById("btn-outline-h2");
  if (collapse && expand && !outlineCollapseBound) {
    outlineCollapseBound = true;
    h2Btn?.addEventListener("click", () => {
      collapsedOutline.clear();
      outlineHeadings
        .filter((h) => h.level >= 2 && h.level < 4)
        .forEach((h) => collapsedOutline.add(h.id));
      renderOutline(outlineHeadings);
    });
    collapse.addEventListener("click", () => {
      outlineHeadings
        .filter((h) => h.level < 4)
        .forEach((h) => collapsedOutline.add(h.id));
      renderOutline(outlineHeadings);
    });
    expand.addEventListener("click", () => {
      collapsedOutline.clear();
      renderOutline(outlineHeadings);
    });
  }
}

function scrollToOutlineItem(item: HTMLElement): void {
  const pos = parseInt(item.getAttribute("data-pos") || "-1", 10);
  if (pos >= 0) editor.scrollToHeading(pos);
}

function highlightOutlineItem(id: string | null): void {
  outlineListEl?.querySelectorAll(".ty-outline-item").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-id") === id);
  });
}

function renderOutline(headings: HeadingItem[]) {
  outlineHeadings = headings;
  bindOutlineToolbar();
  if (!outlineListEl) outlineListEl = document.getElementById("outline-list");
  const list = outlineListEl;
  if (!list) return;

  list.innerHTML = "";

  if (headings.length === 0) {
    list.innerHTML = `<div class="ty-outline-empty">暂无文档大纲<span class="ty-outline-empty-sub">在正文中使用 # 标题或 Ctrl+1~6 快速创建章节结构</span></div>`;
    return;
  }

  const items = headings.map((h, index) => ({
    id: h.id || `heading-${index + 1}`,
    level: h.level,
    text: h.text,
    pos: h.pos,
  }));

  const visible = filterOutline(items, outlineQuery);
  const visibleIds = new Set(visible.map((item) => item.id));

  const renderLevel = (nodes: OutlineNode[], depth: number) => {
    for (const node of nodes) {
      if (!visibleIds.has(node.id)) continue;

      const hasChildren = node.children.some((child) => visibleIds.has(child.id));
      const isCollapsed = collapsedOutline.has(node.id);

      const row = document.createElement("div");
      row.className = `ty-outline-row level-${node.level}`;
      row.setAttribute("data-id", node.id);
      row.setAttribute("data-pos", String(node.pos));

      if (hasChildren) {
        const toggle = document.createElement("span");
        toggle.className = `ty-outline-toggle${isCollapsed ? " is-collapsed" : ""}`;
        toggle.textContent = "▸";
        toggle.addEventListener("click", (event) => {
          event.stopPropagation();
          if (collapsedOutline.has(node.id)) collapsedOutline.delete(node.id);
          else collapsedOutline.add(node.id);
          renderOutline(outlineHeadings);
        });
        row.appendChild(toggle);
      } else {
        const spacer = document.createElement("span");
        spacer.className = "ty-outline-toggle-spacer";
        row.appendChild(spacer);
      }

      const label = document.createElement("a");
      label.className = "ty-outline-item";
      label.setAttribute("data-id", node.id);
      label.setAttribute("data-pos", String(node.pos));
      label.setAttribute("data-level", String(node.level));
      label.textContent = node.text;
      label.title = node.text;
      label.addEventListener("click", () => {
        highlightOutlineItem(node.id);
        scrollToOutlineItem(row);
      });
      row.appendChild(label);

      list.appendChild(row);

      if (hasChildren && !isCollapsed) {
        renderLevel(node.children, depth + 1);
      }
    }
  };

  const tree = buildOutlineTree(items);
  renderLevel(tree, 0);

  if (outlineActiveId) highlightOutlineItem(outlineActiveId);
}

/** 根据光标位置高亮当前标题 */
function syncActiveOutline(cursorPos: number): void {
  if (outlineHeadings.length === 0) return;
  const active = findActiveHeading(
    outlineHeadings.map((h, index) => ({
      id: h.id || `heading-${index + 1}`,
      level: h.level,
      text: h.text,
      pos: h.pos,
    })),
    cursorPos
  );
  setActiveOutlineById(active ? active.id : null);
}

function setActiveOutlineById(id: string | null): void {
  if (outlineActiveId === id) return;
  outlineActiveId = id;
  highlightOutlineItem(id);
}

// 新建文档按钮与操作
function handleNewFile() {
  openBlankDocument();
}

btnNewFile.addEventListener("click", handleNewFile);
sidebarNewGroupBtn?.addEventListener("click", () => void promptCreateDocGroup());
sidebarExpandBtn?.addEventListener("click", () => toggleAllSidebarFolders(false));
sidebarCollapsedBtn?.addEventListener("click", () => toggleAllSidebarFolders(true));

async function loadInkCompanion(file: DesktopFile): Promise<DesktopFile> {
  const api = getDesktopAPI();
  if (!api?.readInkCompanion || file.format || isMwFile(file.path)) return file;
  try {
    const companion = await api.readInkCompanion(file.path);
    if (!companion) return file;
    const { ink } = splitDocumentInk(companion);
    return ink ? { ...file, content: withDocumentInk(file.content, ink), format: "mw" } : file;
  } catch (error) {
    console.warn("读取笔迹备份失败", error);
    return file;
  }
}

async function handleFileOpened(source: DesktopFile): Promise<boolean> {
  if (!commitDrawingText()) return false;
  const file = await loadInkCompanion(source);
  const doc = documents.find((d) => d.id === activeDocId);
  const content = isSourceMode ? sourceEditor.value : editor.getMarkdown();
  if (doc && doc.content !== content) {
    doc.content = content;
    doc.dirty = isContentDirty(doc);
    doc.updatedAt = Date.now();
  }

  // 重新打开一个已经打开、且有未保存修改的文件时，先用磁盘内容覆盖会静默丢稿。
  // 拖入、最近文件、搜索、侧边栏点击都会走到这里，所以拦截放在统一入口。
  const existing = findOpenDocumentByPath(documents, file.path);
  if (wouldLoseEdits(existing, file)) {
    const confirmed = await confirmDialog(
      `「${existing!.title}」还有未保存的修改。\n\n` +
        "重新载入磁盘内容会覆盖这些修改（草稿镜像里仍留有备份）。是否继续？",
      { title: "重新载入文件", confirmLabel: "覆盖并载入" }
    );
    if (!confirmed) return false;
  }

  const result = applyOpenedFile(documents, file, activeDocId);
  const resetScroll = result.activeDocId !== activeDocId;
  documents = result.documents;
  activeDocId = result.activeDocId;

  const current = documents.find((d) => d.id === activeDocId)!;
  activeFilePath = current.filePath ?? null;
  syncTitle(current.title);
  editor.setMarkdown(current.content, { resetHistory: true, resetScroll });
  // 基线取「编辑器实际载入后的内容」，而不是磁盘原文：
  // 两者在末尾换行、行尾空白等处会有等价差异。
  current.savedContent = editor.getMarkdown();
  paperSources.loaded(current, file.content, current.savedContent);
  current.dirty = false;
  // 重新打开同一路径时也要重新取基线快照，否则会沿用上一次会话的旧基线
  resetSessionBaseline(current.id);
  if (isSourceMode) {
    sourceEditor.value = current.content;
  }
  renderFileList();
  // 同步标签页：无论来自磁盘打开还是 PDF 解析结果，表现保持一致
  syncTabsFromDocuments();
  flushSave();

  if (current.filePath) {
    rememberRecentFile(current.filePath, current.title);
    void refreshTrackedFile(current.id, current.filePath);
  }
  return true;
}

async function handleOpenFile() {
  const api = getDesktopAPI();
  if (api) {
    const file = await api.openFile();
    if (!file) return;

    await openSelectedFile(file);
  } else {
    localFileInput.click();
  }
}

async function openSelectedFile(file: DesktopFile): Promise<void> {
  if (isMarkdownFile(file.path)) await handleFileOpened(file);
  else if (isPdfFile(file.path)) await parsePdfWithMineru(file.path);
  else if (/\.txt$/i.test(file.path)) {
    const annotated = await loadInkCompanion(file);
    if (annotated.format === "mw") await handleFileOpened(annotated);
    else openLinkedOriginal(file.path, file.content, false);
  } else openLinkedOriginal(file.path, file.content, true);
}

function openLinkedOriginal(path: string, content: string, showOriginal: boolean, browserFile?: File): void {
  const title = `${extractFileName(path).replace(/\.[^.]+$/, "")}.md`;
  const doc = createDocument(uniqueTitle(documents, title), browserFile ? content : withOriginalSource(content, path));
  doc.savedContent = "";
  doc.dirty = true;
  if (browserFile) browserOriginals.set(doc.id, { name: browserFile.name, file: browserFile });
  documents.push(doc);
  switchDocument(doc.id);
  if (showOriginal) noteView?.showOriginal();
}

/* ================= 文件夹工作区 / 搜索 ================= */

function commitDrawingText(): boolean {
  const primaryOk = editor.commitMwCanvasText();
  const secondaryOk = secondaryEditor ? secondaryEditor.commitMwCanvasText() : true;
  if (primaryOk && secondaryOk) return true;
  toast("请先完成绘图文字输入", "info");
  return false;
}

function recordEditorBaseline(doc: StoredDocument, rendered: string) {
  if (doc.filePath) paperSources.redisplayed(doc, doc.content, rendered);
  doc.savedContent = rendered;
}

function readDocumentMarkdown(doc: StoredDocument): string {
  if (secondaryEditor && doc.id === secondaryDocId) return secondaryEditor.getMarkdown();
  if (doc.id !== activeDocId) return doc.content;
  return isSourceMode ? sourceEditor.value : editor.getMarkdown();
}

function searchDocument(doc: StoredDocument): SearchDocument {
  return {
    id: doc.id,
    title: doc.title,
    path: doc.filePath,
    updatedAt: doc.updatedAt,
    dirty: doc.dirty,
    content: readDocumentMarkdown(doc),
  };
}

function currentSearchDocument(): SearchDocument | undefined {
  const doc = documents.find((item) => item.id === activeDocId);
  if (doc?.filePath && !doc.dirty && workspaceIndex.wasRemoved(doc.filePath)) return undefined;
  return doc && !isBlankTemporaryDocument(doc) ? searchDocument(doc) : undefined;
}

function workspaceSearchScope(signal: AbortSignal) {
  return workspaceIndex.scope(() => {
    const current = documents.find((doc) => doc.id === activeDocId);
    const ordered = current ? [current, ...documents.filter((doc) => doc !== current)] : documents;
    return ordered.filter((doc) => !isBlankTemporaryDocument(doc)).map(searchDocument);
  }, signal);
}

function toNoteLinkCandidate(doc: StoredDocument): NoteLinkCandidate {
  const rel = doc.filePath
    ? workspaceFiles.find((f) => f.path.replace(/\\/g, "/").toLowerCase() === doc.filePath!.replace(/\\/g, "/").toLowerCase())?.relativePath ||
      extractFileName(doc.filePath)
    : doc.title;
  return {
    id: doc.id,
    title: doc.title.replace(/\.(?:md|markdown)$/i, ""),
    path: doc.filePath ?? null,
    relativePath: rel,
    content: readDocumentMarkdown(doc),
  };
}

function currentLinkableNotes(): NoteLinkCandidate[] {
  const byKey = new Map<string, NoteLinkCandidate>();
  const keyOf = (p: string | null, id: string) =>
    p ? p.replace(/\\/g, "/").toLowerCase() : `id:${id}`;

  for (const doc of documents) {
    if (isBlankTemporaryDocument(doc)) continue;
    if (doc.filePath && !doc.dirty && workspaceIndex.wasRemoved(doc.filePath)) continue;
    const item = toNoteLinkCandidate(doc);
    byKey.set(keyOf(item.path, item.id), item);
  }
  for (const cached of linkableNotesCache) {
    const key = keyOf(cached.path, cached.id);
    if (!byKey.has(key)) byKey.set(key, cached);
  }
  for (const wf of workspaceFiles) {
    const key = keyOf(wf.path, wf.path);
    if (!byKey.has(key)) {
      byKey.set(key, {
        id: wf.path,
        title: wf.name.replace(/\.(?:md|markdown)$/i, ""),
        path: wf.path,
        relativePath: wf.relativePath || wf.name,
        content: "",
      });
    }
  }
  return Array.from(byKey.values());
}

async function refreshLinkableNotesCache(): Promise<void> {
  try {
    const scope = await workspaceSearchScope(new AbortController().signal);
    const openPaths = new Set(
      documents
        .map((d) => d.filePath?.replace(/\\/g, "/").toLowerCase())
        .filter((p): p is string => Boolean(p))
    );
    linkableNotesCache = scope.documents
      .filter((doc) => !doc.path || !openPaths.has(doc.path.replace(/\\/g, "/").toLowerCase()))
      .map((doc) => ({
        id: doc.id,
        title: doc.title.replace(/\.(?:md|markdown)$/i, ""),
        path: doc.path ?? null,
        relativePath: doc.path
          ? workspaceFiles.find((f) => f.path.replace(/\\/g, "/").toLowerCase() === doc.path!.replace(/\\/g, "/").toLowerCase())?.relativePath ||
            extractFileName(doc.path)
          : doc.title,
        content: doc.content,
      }));
  } catch {
    /* ignore background index read failure */
  }
  refreshBacklinksPanel();
}

async function openNoteLink(href: string): Promise<void> {
  const [rawTarget, rawHeading] = href.split("#");
  let heading = "";
  if (rawHeading) {
    try {
      heading = decodeURIComponent(rawHeading).trim();
    } catch {
      heading = rawHeading.trim();
    }
  }

  const activeDoc = documents.find((d) => d.id === activeDocId);
  const resolved = resolveNoteLinkTarget(rawTarget || href, activeDoc?.filePath ?? null, currentLinkableNotes());
  if (!resolved) {
    toast("未找到链接目标笔记", "info");
    return;
  }

  const openMatch =
    documents.find((d) => d.id === resolved.id) ??
    (resolved.path ? findOpenDocumentByPath(documents, resolved.path) : undefined);

  if (openMatch) {
    switchDocument(openMatch.id);
    activeFilePath = openMatch.filePath ?? null;
    renderFileList();
  } else if (resolved.path) {
    const opened = await openWorkspaceFile(resolved.path);
    if (!opened) return;
  } else {
    toast("未找到链接目标笔记", "info");
    return;
  }

  if (heading) {
    const normHeading = heading.toLowerCase();
    const hit =
      editor.getHeadings().find((h) => h.text.trim().toLowerCase() === normHeading) ??
      editor.getHeadings().find((h) => h.text.trim().toLowerCase().includes(normHeading));
    if (hit) {
      editor.scrollToHeading(hit.pos);
    }
  }
}

function scheduleBacklinksRefresh(): void {
  if (backlinksTimer) clearTimeout(backlinksTimer);
  backlinksTimer = setTimeout(() => {
    backlinksTimer = null;
    refreshBacklinksPanel();
  }, 120);
}

function refreshBacklinksPanel(): void {
  if (!backlinksPanel) return;
  const activeDoc = documents.find((d) => d.id === activeDocId);
  if (!activeDoc || isBlankTemporaryDocument(activeDoc)) {
    backlinksPanel.hidden = true;
    backlinksPanel.innerHTML = "";
    return;
  }

  const notes = currentLinkableNotes();
  const entries = computeBacklinks(
    {
      id: activeDoc.id,
      title: activeDoc.title.replace(/\.(?:md|markdown)$/i, ""),
      path: activeDoc.filePath ?? null,
    },
    notes
  );

  if (entries.length === 0) {
    backlinksPanel.hidden = true;
    backlinksPanel.innerHTML = "";
    return;
  }

  backlinksPanel.hidden = false;
  backlinksPanel.innerHTML = `
    <div class="ty-backlinks-header">
      <button type="button" class="ty-backlinks-toggle" aria-expanded="${!backlinksCollapsed}">
        <span class="ty-backlinks-chevron">${backlinksCollapsed ? "▶" : "▼"}</span>
        <span>反向引用 (${entries.length})</span>
      </button>
    </div>
    <div class="ty-backlinks-list"${backlinksCollapsed ? " hidden" : ""}></div>
  `;

  const toggleBtn = backlinksPanel.querySelector<HTMLButtonElement>(".ty-backlinks-toggle");
  const listEl = backlinksPanel.querySelector<HTMLElement>(".ty-backlinks-list");
  toggleBtn?.addEventListener("click", () => {
    backlinksCollapsed = !backlinksCollapsed;
    refreshBacklinksPanel();
  });

  if (listEl && !backlinksCollapsed) {
    entries.forEach((entry) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "ty-backlinks-item";
      card.innerHTML = `<div class="ty-backlinks-title">${escapeHtml(entry.sourceTitle)}</div><div class="ty-backlinks-snippet">${escapeHtml(entry.snippet)}</div>`;
      card.addEventListener("click", () => {
        const openDoc =
          documents.find((d) => d.id === entry.sourceId) ??
          (entry.sourcePath ? findOpenDocumentByPath(documents, entry.sourcePath) : undefined);
        if (openDoc) {
          switchDocument(openDoc.id);
          activeFilePath = openDoc.filePath ?? null;
          renderFileList();
        } else if (entry.sourcePath) {
          void openWorkspaceFile(entry.sourcePath);
        }
      });
      listEl.appendChild(card);
    });
  }
}

async function openSearchDocument(source: SearchDocument, passage?: Passage, query?: string): Promise<void> {
  const existing = documents.find((doc) => doc.id === source.id) ??
    (source.path ? findOpenDocumentByPath(documents, source.path) : undefined);
  if (source.path && workspaceIndex.wasRemoved(source.path) && !existing?.dirty) {
    toast("原文件已移除或改名，请重新检索。", "info");
    return;
  }
  let jumpedIntoSecondary = false;
  if (existing && passage && source.path && !existing.dirty &&
      locatePassage(readDocumentMarkdown(existing), passage) === null) {
    if (!await openWorkspaceFile(source.path)) return;
    focusPane("primary");
  } else if (existing) {
    jumpedIntoSecondary = Boolean(secondaryEditor && secondaryTabIds.includes(existing.id));
    if (!jumpedIntoSecondary && activePane === "secondary") focusPane("primary");
    switchDocument(existing.id);
    activeFilePath = existing.filePath ?? null;
    renderFileList();
  } else if (!source.path || !await openWorkspaceFile(source.path)) {
    if (!source.path) toast("该文档已移除", "info");
    return;
  }
  if (!passage) return;
  noteView?.showNote(false);
  const targetEditor = jumpedIntoSecondary && secondaryEditor ? secondaryEditor : editor;
  const sourceModeHere = isSourceMode && targetEditor === editor;
  const current = sourceModeHere ? sourceEditor.value : targetEditor.getMarkdown();
  const located = locateSearchPassage(current, passage, query);
  if (!located) {
    toast("正文已变化，请重新检索以定位原文", "info");
    return;
  }
  const { offset, end: passageEnd } = located;
  if (sourceModeHere) {
    const range = locateQueryRangeInSlice(current, offset, passageEnd, query);
    sourceEditor.focus();
    sourceEditor.setSelectionRange(range.from, range.to);
    sourceEditor.scrollTop = sourceTopForOffset(current, range.from);
  } else {
    const { targetOffset, highlightEnd } = resolveQueryJumpRange(current, offset, passageEnd, query);
    targetEditor.scrollToMarkdownOffset(targetOffset, highlightEnd, query);
  }
}

assistant = bindAssistant(document.querySelector<HTMLButtonElement>("#btn-ai-assistant")!, {
  mount: app,
  translation: {
    current: () => literatureInput(isSourceMode ? "primary" : activePane, false),
    editTarget: currentEditTarget,
    busy: () => translationStatus.busy,
    importFile: () => void importAndTranslate(),
    tools: (tab, onClose) => void openLiteratureTools(tab, isSourceMode ? "primary" : activePane, onClose),
  },
  getCurrent: currentSearchDocument,
  getDocuments: workspaceSearchScope,
  openSettings: () => openSettingsModal("ai", "llm"),
  openDocument: openSearchDocument,
  updateDocument: (id, markdown) => {
    if (id !== activeDocId) return;
    noteView?.showNote(false);
    if (isSourceMode) {
      sourceEditor.value = markdown;
      sourceEditor.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      editor.setMarkdown(markdown);
    }
  },
  saveDocument: flushSave,
});

sidebarSearch = new SidebarSearch(filesContainer, {
  getFiles: () => {
    const folderPaths = new Set(workspaceFiles.map((file) => file.path.replace(/\\/g, "/")));
    const drafts = documents
      .filter((doc) => !isBlankTemporaryDocument(doc))
      .filter((doc) => !doc.filePath || !workspaceIndex.wasRemoved(doc.filePath))
      .filter((doc) => !doc.filePath || !folderPaths.has(doc.filePath.replace(/\\/g, "/")))
      .map((doc) => ({ name: doc.title, path: doc.filePath ?? doc.id, relativePath: "" }));
    return [...drafts, ...workspaceFiles];
  },
  load: workspaceSearchScope,
  pick: ({ file, passage }, query) => {
    if (passage) {
      void openSearchDocument(passage.document, passage, query);
      return;
    }
    const draft = documents.find((doc) => doc.id === file.path);
    void openSearchDocument(draft ? searchDocument(draft) : { id: file.path, path: file.path, title: file.name, content: "" });
  },
});

function focusSidebarSearch(): void {
  if (document.body.classList.contains("mode-focus")) btnFocusMode.click();
  setSidebarExpanded(true);
  document.querySelector<HTMLElement>('.ty-sidebar-tab[data-tab="files"]')?.click();
  sidebarSearch?.focus();
}

function updateWorkspaceBar(): void {
  if (workspaceRoot) {
    workspaceBar.style.display = "flex";
    workspacePathEl.textContent = workspaceRoot;
    workspacePathEl.title = workspaceRoot;
  } else {
    workspaceBar.style.display = "none";
  }
}

function applyWorkspace(workspace: FolderWorkspace | null): void {
  if (!workspace) return;
  workspaceRefreshId++;
  if (workspace.root !== workspaceRoot) changedWorkspacePaths.clear();
  workspaceRoot = workspace.root;
  workspaceFiles = workspace.files;
  const updated = workspaceIndex.update(workspace.root, workspaceFiles, [...changedWorkspacePaths]);
  changedWorkspacePaths.clear();
  watchOpenWorkspace(workspace.root);
  updateWorkspaceBar();
  renderFileList();
  rememberLastFolder(workspace.root);
  if (updated) assistant?.sync(true);
  void refreshLinkableNotesCache();
}

async function handleOpenFolder(): Promise<void> {
  const api = getDesktopAPI();
  if (!api?.openFolder) {
    toast("「打开文件夹」仅桌面版可用", "info");
    return;
  }
  const workspace = await openFolderWorkspace();
  if (workspace) {
    applyWorkspace(workspace);
  }
}

async function openWorkspaceFile(path: string): Promise<boolean> {
  const api = getDesktopAPI();
  if (!api?.readFile) return false;
  const file = await api.readFile(path).catch(() => null);
  if (!file) {
    toast("无法读取该文件，请刷新工作区", "error");
    return false;
  }
  if (!await handleFileOpened(file)) return false;
  activeFilePath = path;
  renderFileList();
  return true;
}

/* ================= 拖入文件打开 ================= */
/**
 * 拖拽打开文档。
 *
 * 桌面版能从 File 对象拿到磁盘路径，走与「打开文件」完全相同的流程
 * （含外部修改检测、最近文件记录）；Web 版退化为读取内容的内存文档。
 */

function ensureDropOverlay(): HTMLElement {
  if (dropOverlay && document.body.contains(dropOverlay)) return dropOverlay;

  const el = document.createElement("div");
  el.className = "ty-drop-overlay";
  el.innerHTML = `
    <div class="ty-drop-hint">
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path>
        <polyline points="7 10 12 15 17 10"></polyline>
        <line x1="12" y1="15" x2="12" y2="3"></line>
      </svg>
      <div class="ty-drop-title">松开以打开文档</div>
      <div class="ty-drop-sub">支持 .md / .markdown / .mw / .txt，拖入 PDF 会自动解析</div>
    </div>
  `;
  document.body.appendChild(el);
  dropOverlay = el;
  return el;
}

function showDropOverlay() {
  ensureDropOverlay().classList.add("is-visible");
}

function hideDropOverlay() {
  dragDepth = 0;
  dropOverlay?.classList.remove("is-visible");
}

/** 拖动进入窗口：只在携带文件时响应 */
window.addEventListener("dragenter", (event) => {
  if (!dragContainsFiles(event.dataTransfer)) return;
  event.preventDefault();
  dragDepth += 1;
  showDropOverlay();
});

window.addEventListener("dragover", (event) => {
  if (!dragContainsFiles(event.dataTransfer)) return;
  event.preventDefault();
  // 必须设置 dropEffect，否则浏览器不会触发 drop
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
});

window.addEventListener("dragleave", (event) => {
  if (!dragContainsFiles(event.dataTransfer)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  // 子元素间移动也会触发 dragleave，用计数避免闪烁
  if (dragDepth === 0) hideDropOverlay();
});

window.addEventListener("drop", (event) => {
  if (!dragContainsFiles(event.dataTransfer)) return;
  // ProseMirror 的图片插件已经处理过这次拖入（插入图片并 preventDefault），
  // 这里再按"文档拖入"处理会把 .png 报成不支持的文件类型。
  if (event.defaultPrevented) {
    hideDropOverlay();
    return;
  }
  event.preventDefault();
  hideDropOverlay();

  const droppedList = Array.from(event.dataTransfer?.files ?? []);
  // Electron 32+ 已移除 File.path，必须经 preload 的 webUtils 取真实路径
  const dropApi = getDesktopAPI();
  const { accepted, rejected } = classifyDroppedFiles(droppedList, (file) =>
    dropApi?.getPathForFile?.(file) ?? null
  );
  if (rejected.length > 0) {
    showSaveStatus(buildRejectedMessage(rejected), "error");
  }
  if (accepted.length === 0) return;

  void openDroppedFiles(accepted, droppedList);
});

/** 依次打开拖入的文档；只保留最后一个为活动标签 */
async function openDroppedFiles(files: DroppedFileInfo[], originals: File[]): Promise<void> {
  const api = getDesktopAPI();

  for (const info of files) {
    if (api && info.path && info.isPdf) {
      await parsePdfWithMineru(info.path);
    } else if (api?.readFile && info.path) {
      const file = await api.readFile(info.path);
      if (file) {
        await openSelectedFile(file);
      }
    } else {
      const original = originals.find((file) => file.name === info.name);
      if (original) await openBrowserFile(original);
    }
  }
}

async function openBrowserFile(file: File): Promise<void> {
  try {
    const markdown = isMarkdownFile(file.name);
    const plainText = /\.txt$/i.test(file.name);
    const content = markdown || plainText ? await file.text() : "";
    if (markdown) {
      const doc = createDocument(uniqueTitle(documents, file.name), content);
      if (isMwFile(file.name)) doc.format = "mw";
      documents.push(doc);
      switchDocument(doc.id);
    } else {
      openLinkedOriginal(file.name, content, !plainText, file);
    }
  } catch {
    showSaveStatus("无法读取导入文件", "error");
  }
}

/* ================= MinerU：PDF 解析流程 ================= */

/**
 * 解析 PDF 并落盘为 Markdown。
 *
 * 流程：预检凭证/运行时 → 解析 → 按设置写入 → 打开结果。
 * 默认不打断用户；只有开启「每次询问」时才弹保存对话框。
 */
async function parsePdfWithMineru(pdfPath: string): Promise<DesktopFile | undefined> {
  if (mineruBusy) {
    showSaveStatus("已有 PDF 正在解析", "idle");
    return;
  }

  const api = getDesktopAPI();
  if (!api?.mineruParseCloud && !api?.mineruParseLocal) {
    openLinkedOriginal(pdfPath, "", true);
    return;
  }

  const settings = loadSettings();
  const mineru = settings.mineru;
  const notePath = paneDoc(activePane)?.filePath ?? null;

  mineruBusy = true;
  showSaveStatus("正在解析 PDF…", "saving");

  try {
    // ---- 预检：决定用哪种方式解析 ----
    // 关键：已经配置好的方式直接使用，不再每次都弹窗询问
    const { localInfo, decision } = await detectParseMode(api, mineru.mode);

    if (decision.action !== "proceed" || !decision.mode) {
      openLinkedOriginal(pdfPath, "", true);
      showSaveStatus("已打开原文，PDF 解析未配置", "idle");
      toastWithAction("请先配置 MinerU 以解析 PDF", "前往设置", () => openSettingsModal("ai", "pdf"), "info");
      return;
    }

    const mode = decision.mode;

    if (mode !== mineru.mode) {
      // 静默切换：用户配好的是另一种方式，直接用，不打扰
      toast(
        mode === "cloud"
          ? "本地环境未就绪，已改用云端解析"
          : "云端未配置，已改用本地解析",
        "info"
      );
    }

    // Choose per paper, independent of the OS locale. A cancelled dialog never starts an upload.
    const language = mode === "cloud"
      ? await (await import("./translation/dialog")).choosePdfLanguage(extractFileName(pdfPath))
      : undefined;
    if (language === null) {
      showSaveStatus("已取消", "idle");
      return;
    }

    // MinerU 在主进程写入笔记和图片。解析终止后临时资源才会清理。
    const location = resolveOutputLocation(mineru.location, {
      pdfPath,
      notePath,
    });
    const output = {
      targetPath: joinPath(location.directory, location.fileName),
      askEachTime: mineru.location.askEachTime,
    };
    const started = Date.now();
    const result =
      mode === "local"
        ? await api.mineruParseLocal?.({
            pdfPath,
            command: localInfo?.command ?? undefined,
            version: localInfo?.version ?? undefined,
            output,
          })
        : await api.mineruParseCloud?.({
            pdfPath,
            enableOcr: true,
            enableFormula: true,
            language,
            output,
          });

    if (result?.canceled) {
      showSaveStatus("已取消", "idle");
      return;
    }
    if (!result?.ok || !result.path) {
      openLinkedOriginal(pdfPath, "", true);
      await handleMineruFailure(result, mode);
      return;
    }

    const seconds = Math.round((Date.now() - started) / 1000);
    const targetPath = result.path;
    pendingMineruResult = { path: targetPath, seconds };
    const file = await api.readFile?.(targetPath);
    if (!file) {
      showSaveStatus("已保存，无法重新读取解析结果", "error");
      toastWithAction("无法打开解析后的笔记", "查看保存位置", () => void revealLastMineruResult(), "error");
      return;
    }
    if (!await handleFileOpened(file)) return;
    if (result.missingImages) {
      toast(`解析结果包缺少 ${result.missingImages} 张图片`, "error");
    }

    showSaveStatus(`已解析（${seconds}s）`, "saved");
    toastWithAction(
      "PDF 已解析为 Markdown",
      "双栏对照校对",
      () => openPdfProofingForCurrentDoc(pdfPath),
      "success",
      7500
    );
    return file;
  } catch (error) {
    showSaveStatus("PDF 解析失败", "error");
    toast(error instanceof Error ? error.message : "无法解析 PDF", "error");
  } finally {
    mineruBusy = false;
  }
}

/**
 * 最近一次解析结果。
 * 保存位置默认不打断用户，这里保留一份记录，
 * 用户之后可以据此在资源管理器中定位或另存。
 */
pdfProofingStudio = pdfProofingPane
  ? new PdfProofingStudio({
      container: pdfProofingPane,
      isDesktop: () => Boolean(getDesktopAPI()),
      getMarkdown: () => (isSourceMode ? sourceEditor.value : editor.getMarkdown()),
      getDocTitle: () =>
        (documents.find((d) => d.id === activeDocId)?.title ?? "document").replace(/\.(?:md|markdown)$/i, ""),
      onJumpToLine: (line) => {
        const md = isSourceMode ? sourceEditor.value : editor.getMarkdown();
        const offsets = lineStartOffsets(md);
        const charOffset = offsets[Math.max(0, Math.min(offsets.length - 1, line - 1))] ?? 0;
        if (isSourceMode) {
          sourceEditor.focus();
          sourceEditor.setSelectionRange(charOffset, charOffset);
          sourceEditor.scrollTop = sourceTopForOffset(md, charOffset);
        } else {
          editor.scrollToMarkdownOffset(charOffset, charOffset + 40);
        }
      },
      onInsertCitationFootnote: (page, pdfPath) => {
        const md = isSourceMode ? sourceEditor.value : editor.getMarkdown();
        const cit = buildPdfCitationFootnote(pdfPath, page, md);
        if (isSourceMode) {
          const start = sourceEditor.selectionStart ?? md.length;
          const end = sourceEditor.selectionEnd ?? start;
          const updatedBody = `${md.slice(0, start)}${cit.ref}${md.slice(end)}`;
          const next = `${updatedBody.trimEnd()}\n\n${cit.def}\n`;
          sourceEditor.value = next;
          sourceEditor.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          const updated = `${md.trimEnd()} ${cit.ref}\n\n${cit.def}\n`;
          editor.setMarkdown(updated);
        }
        toast(`已插入第 ${page} 页学术脚注 ${cit.ref}`, "success");
      },
      onInjectMetadata: (pdfPath) => {
        const doc = documents.find((d) => d.id === activeDocId);
        const md = isSourceMode ? sourceEditor.value : editor.getMarkdown();
        const next = injectPdfAcademicMetadata(md, {
          sourcePdf: pdfPath,
          title: (doc?.title ?? "").replace(/\.(?:md|markdown)$/i, ""),
        });
        if (isSourceMode) {
          sourceEditor.value = next;
          sourceEditor.dispatchEvent(new Event("input", { bubbles: true }));
        } else {
          editor.setMarkdown(next);
        }
        toast("已写入文献溯源 Front Matter 元信息", "success");
      },
      onCopyBibtex: (bibtex) => {
        void navigator.clipboard
          ?.writeText(bibtex)
          .then(() => toast("已复制 BibTeX 引用", "success"))
          .catch(() => toast("复制失败，请手动复制", "error"));
      },
      onPickPdf: async () => {
        const api = getDesktopAPI();
        if (!api?.openFile) {
          toast("选择本地 PDF 仅桌面版可用", "info");
          return null;
        }
        const picked = await api.openFile({ pdfOnly: true });
        if (!picked?.path || !isPdfFile(picked.path)) {
          if (picked?.path) toast("请选择 .pdf 文件", "info");
          return null;
        }
        const doc = documents.find((d) => d.id === activeDocId);
        if (doc?.filePath) {
          pdfSourceByDocPath.set(doc.filePath.replace(/\\/g, "/").toLowerCase(), picked.path);
          syncActiveNoteView();
        }
        return picked.path;
      },
    })
  : null;

function openPdfProofingForCurrentDoc(overridePdf?: string | null): void {
  if (!pdfProofingStudio) return;
  noteView?.showNote(false);
  const doc = documents.find((d) => d.id === activeDocId);
  const byMap = doc?.filePath
    ? pdfSourceByDocPath.get(doc.filePath.replace(/\\/g, "/").toLowerCase()) ?? null
    : null;
  const md = isSourceMode ? sourceEditor.value : editor.getMarkdown();
  const source = originalPathFromMarkdown(md, doc?.filePath);
  pdfProofingStudio.open(overridePdf ?? byMap ?? (source && isPdfFile(source) ? source : null));
}

/** 打开最近一次解析结果所在的文件夹 */
async function revealLastMineruResult(): Promise<void> {
  const api = getDesktopAPI();
  if (!pendingMineruResult || !api?.revealInFolder) return;
  await api.revealInFolder(pendingMineruResult.path);
}

/** 统一把解析失败转成可读提示 */
async function handleMineruFailure(
  result: { error?: string; kind?: string; retryable?: boolean } | undefined,
  mode: "local" | "cloud"
): Promise<void> {
  const kind = result?.kind ?? "unknown";
  const message = result?.error ?? "解析失败";

  const hint: Record<string, string> = {
    auth: "API Key 无效或已过期。",
    quota: "超出配额，可尝试本地模式或稍后重试。",
    network: "网络连接失败，请检查网络后重试。",
    "not-configured": "尚未配置 API Key。",
    "local-not-ready": "本地 MinerU 环境未就绪。",
    parse: "该 PDF 无法解析。",
  };

  const suggestion = hint[kind] ?? "";
  const action =
    kind === "auth" || kind === "not-configured" || kind === "local-not-ready"
      ? "\n\n是否前往设置？"
      : "";

  showSaveStatus("PDF 解析失败", "error");

  if (action) {
    if (
      await confirmDialog(`${message}\n\n${suggestion}${action}`, {
        title: "解析失败",
        confirmLabel: "前往设置",
      })
    ) {
      openSettingsModal("ai", "pdf");
    }
    return;
  }

  const retryHint =
    mode === "cloud" && !result?.retryable
      ? "\n\n可尝试切换到本地模式。"
      : result?.retryable
      ? "\n\n可稍后重试。"
      : "";

  void alertDialog(
    `${message}${suggestion ? "\n\n" + suggestion : ""}${retryHint}`,
    "解析失败"
  );
}

/* ================= 外部修改检测 ================= */
async function refreshTrackedFile(docId: string, path: string): Promise<void> {
  const stat = await getFileStat(path);
  if (!stat) {
    trackedFiles.delete(docId);
    return;
  }
  const existing = trackedFiles.get(docId);
  trackedFiles.set(
    docId,
    existing && existing.path === path
      ? markLocalWrite(existing, stat)
      : createTrackedFile(docId, stat)
  );
}

/**
 * 正在弹「外部修改」对话框的文档。
 *
 * 轮询每 2 秒触发一次，而确认框是模态的、会一直 await。若不加锁，
 * 下一次轮询会在弹窗还开着时再弹一个，叠出多层对话框——用户关掉最上面
 * 一个后下面还有，表现就是"弹窗关不掉"。
 */
async function pollExternalChanges(): Promise<void> {
  if (isSourceMode) return;
  if (externalChangeRoundBusy) return;
  const api = getDesktopAPI();
  if (!api?.statFile) return;

  externalChangeRoundBusy = true;
  try {
    await runExternalChangePass(api);
  } finally {
    externalChangeRoundBusy = false;
  }
}

async function runExternalChangePass(
  api: NonNullable<ReturnType<typeof getDesktopAPI>>
): Promise<void> {
  for (const [docId, tracked] of Array.from(trackedFiles.entries())) {
    // 该文档的确认框还开着，本轮跳过，避免重复弹窗
    if (externalChangePrompting.has(docId)) continue;
    // 本轮已经问过用户一次了，剩下的留到下一轮，避免连点
    if (externalChangePrompting.size > 0) break;
    const stat = await getFileStat(tracked.path);
    if (!stat) continue;
    if (!hasExternalChange(tracked, stat)) continue;

    const doc = documents.find((d) => d.id === docId);
    if (!doc) {
      trackedFiles.delete(docId);
      continue;
    }

    // mtime/size 只是廉价的触发条件，不能作为最终判据：
    // Windows 上写入后立刻 stat 可能拿到尚未刷新的元数据，
    // 导致把自己刚保存的文件误判为"外部修改"。
    // 这里读一次磁盘内容，与编辑器里的内容按同样规则归一化后比较；
    // 一致就说明只是元数据抖动，直接刷新基线，不打扰用户。
    const rawDiskContent = await api.readFile?.(tracked.path);
    const diskContent = rawDiskContent ? await loadInkCompanion(rawDiskContent) : null;
    if (diskContent && !doc.dirty && sameMarkdown(doc.content, diskContent.content)) {
      trackedFiles.set(docId, markLocalWrite(tracked, stat));
      continue;
    }

    let reload = false;
    externalChangePrompting.add(docId);
    try {
      reload = await confirmDialog(
        `「${doc.title}」已在外部被修改。是否重新载入磁盘内容？（选择取消则保留当前编辑）`,
        { title: "文件已被外部修改", confirmLabel: "重新载入" }
      );
    } finally {
      // 无论用户怎么关闭（确定/取消/Esc/点遮罩），都要解锁
      externalChangePrompting.delete(docId);
    }
    if (!reload) {
      trackedFiles.set(docId, markLocalWrite(tracked, stat));
      continue;
    }

    const rawFile = await api.readFile?.(tracked.path);
    if (!rawFile) {
      trackedFiles.set(docId, markLocalWrite(tracked, stat));
      continue;
    }

    const file = await loadInkCompanion(rawFile);
    documents = applyReload(documents, docId, file.content);
    paperSources.forget(docId);
    const reloaded = documents.find((item) => item.id === docId);
    if (reloaded && !isMwFile(file.path)) {
      if (file.format === "mw") {
        reloaded.format = "mw";
        reloaded.inkCompanion = true;
      } else {
        delete reloaded.format;
        delete reloaded.inkCompanion;
      }
    }
    if (docId === activeDocId) {
      editor.setMarkdown(file.content, { resetHistory: true });
      if (reloaded) paperSources.loaded(reloaded, file.content, editor.getMarkdown());
      if (isSourceMode) sourceEditor.value = file.content;
      syncTitle(doc.title);
    }
    renderFileList();
    flushSave();
    trackedFiles.set(docId, markLocalWrite(tracked, stat));
  }
}

async function handleCreateWorkspaceFile(): Promise<void> {
  const root = workspaceRoot;
  if (!root) return;
  const name = await promptDialog("新建文档名称", "新建文档.md", { title: "新建文档" });
  if (name === null || workspaceRoot !== root) return;
  const existing = workspaceFiles.filter((file) => !file.relativePath.includes("/")).map((file) => file.name);
  const result = await createMarkdownFile(root, name, existing);
  if (!result.ok || !result.path) {
    await alertDialog(`新建失败：${result.error ?? "未知错误"}`, "新建失败");
    return;
  }
  await refreshWorkspace();
  await openWorkspaceFile(result.path);
}

async function renameWorkspaceFile(file: FlatFile): Promise<void> {
  if (!workspaceRoot) return;
  const next = await promptDialog("重命名文件", file.name, { title: "重命名" });
  if (next === null) return;
  const trimmed = next.trim();
  if (!trimmed || trimmed === file.name) return;
  if (!isValidFileName(trimmed)) {
    await alertDialog("文件名包含非法字符（不能含有 \ / : * ? \" < > |）", "重命名失败");
    return;
  }

  const target = normalizeMarkdownFileName(trimmed, isMwFile(file.name) ? "mw" : "md");
  if (!target) {
    await alertDialog("请输入有效的文件名", "重命名失败");
    return;
  }
  if (target === file.name) return;
  const parent = dirname(file.path);
  const nameKey = (name: string) => /^(?:[a-z]:|\/\/)/i.test(parent) ? name.toLowerCase() : name;
  if (workspaceFiles.some((f) => f.path !== file.path && dirname(f.path) === parent && nameKey(f.name) === nameKey(target))) {
    await alertDialog("同名文件已存在", "重命名失败");
    return;
  }

  const toPath = joinPath(parent, target);
  const result = await renamePath(file.path, toPath);
  if (!result.ok) {
    await alertDialog(`重命名失败：${result.error ?? "未知错误"}`, "重命名失败");
    return;
  }

  const doc = findOpenDocumentByPath(documents, file.path);
  if (doc) {
    doc.title = target;
    doc.filePath = result.path ?? toPath;
    tabState = updateTabTitle(tabState, doc.id, doc.title, doc.dirty);
    if (doc.id === activeDocId) syncTitle(target);
  }
  if (doc?.id === activeDocId || activeFilePath === file.path) activeFilePath = result.path ?? toPath;

  await refreshWorkspace();
  renderTabs();
  renderFileList();
  flushSave();
}

async function deleteWorkspaceFile(file: FlatFile): Promise<void> {
  const confirmed = await confirmDialog(`确定要将「${file.relativePath}」移入回收站吗？`, {
    title: "删除文件",
    confirmLabel: "移入回收站",
    danger: true,
  });
  if (!confirmed) return;

  const result = await trashPath(file.path);
  if (!result.ok) {
    await alertDialog(`删除失败：${result.error ?? "未知错误"}`, "删除失败");
    return;
  }

  const doc = findOpenDocumentByPath(documents, file.path);
  if (doc) {
    documents = documents.filter((d) => d.id !== doc.id);
    tabState = closeTab(tabState, doc.id);
    syncSplitAfterDocRemoval();
    if (activeDocId === doc.id) {
      const next = documents.find((d) => d.id === tabState.activeTabId) ?? documents[0];
      activeFilePath = next?.filePath ?? null;
      if (next) switchDocument(next.id);
      else openBlankDocument(true);
    }
  }
  if (activeFilePath === file.path) activeFilePath = null;

  await refreshWorkspace();
  renderTabs();
  renderFileList();
  flushSave();
}

async function refreshWorkspace(changes: readonly string[] = []): Promise<void> {
  const root = workspaceRoot;
  if (!root) return;
  for (const path of changes) changedWorkspacePaths.add(path);
  const request = ++workspaceRefreshId;
  const workspace = await refreshFolderWorkspace(root).catch(() => null);
  if (workspace && request === workspaceRefreshId && workspaceRoot === root) {
    applyWorkspace(workspace);
  }
}

function startWorkspacePolling(root: string): void {
  if (workspaceRoot !== root || workspacePolling) return;
  workspacePolling = setInterval(() => void refreshWorkspace(), 5_000);
}

function watchOpenWorkspace(root: string | null): void {
  if (watchedWorkspaceRoot === root) return;
  watchedWorkspaceRoot = root;
  clearInterval(workspacePolling);
  workspacePolling = undefined;
  const api = getDesktopAPI();
  void api?.watchWorkspace?.(root).then((watching) => {
    if (!watching && root) startWorkspacePolling(root);
  }).catch(() => {
    if (root) startWorkspacePolling(root);
  });
}

getDesktopAPI()?.onWorkspaceChanged?.((change) => {
  if (change.root !== workspaceRoot) return;
  if (change.stopped) startWorkspacePolling(change.root);
  void refreshWorkspace(change.paths);
});

btnRefreshFolder.addEventListener("click", () => void refreshWorkspace());
btnNewWorkspaceFile.addEventListener("click", () => void handleCreateWorkspaceFile());
btnCloseFolder.addEventListener("click", () => {
  workspaceRefreshId++;
  workspaceRoot = null;
  workspaceFiles = [];
  linkableNotesCache = [];
  changedWorkspacePaths.clear();
  workspaceIndex.update(null, []);
  watchOpenWorkspace(null);
  rememberLastFolder(null);
  assistant?.sync(true);
  updateWorkspaceBar();
  renderFileList();
  refreshBacklinksPanel();
});
updateWorkspaceBar();
if (workspaceRoot) void refreshWorkspace();
scheduleBacklinksRefresh();
void refreshLinkableNotesCache();

localFileInput.addEventListener("change", () => {
  const file = localFileInput.files?.[0];
  if (!file) return;
  localFileInput.value = "";
  void openBrowserFile(file);
});

// 侧边栏折叠切换
let sidebarSlide: Animation | undefined;
function setSidebarExpanded(expanded: boolean): void {
  if (expanded === !sidebar.classList.contains("collapsed")) return;
  if (!expanded && sidebar.contains(document.activeElement)) btnToggleSidebar.focus({ preventScroll: true });
  const main = app.querySelector<HTMLElement>(".ty-main-container")!;
  const animate = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const previousLeft = animate ? main.getBoundingClientRect().left : 0;
  sidebarSlide?.cancel();
  sidebar.classList.toggle("collapsed", !expanded);
  sidebar.inert = !expanded;
  btnToggleSidebar.setAttribute("aria-expanded", String(expanded));
  sidebarSearch?.setVisible(expanded && !filesContainer.hidden);
  // 布局只切换一次。反向切换从当前画面接续，避免动画期间反复排版正文和重绘墨迹。
  if (animate) {
    const dx = previousLeft - main.getBoundingClientRect().left;
    sidebarSlide = main.animate(
      [{ translate: dx + "px 0" }, { translate: "0 0" }],
      { duration: 190, easing: "cubic-bezier(.2,.75,.25,1)" }
    );
  }
}
const toggleSidebar = () => setSidebarExpanded(sidebar.classList.contains("collapsed"));
btnToggleSidebar.addEventListener("click", toggleSidebar);

// 侧边栏 Tab 切换 (大纲 vs 文件)
document.querySelectorAll(".ty-sidebar-tab").forEach((tab) => {
  tab.addEventListener("click", () => {
    document.querySelectorAll(".ty-sidebar-tab").forEach((t) => {
      t.classList.toggle("active", t === tab);
      t.setAttribute("aria-pressed", String(t === tab));
    });
    const files = tab.getAttribute("data-tab") === "files";
    outlineContainer.hidden = files;
    filesContainer.hidden = !files;
    sidebarSearch?.setVisible(files && !sidebar.classList.contains("collapsed"));
  });
});

// 源码模式切换 (Ctrl+/ 或按钮)
/** 更新视图切换指示器：主视图显示"源码模式"，源码视图显示"退出源代码模式" */


/** 更新视图切换指示器：主视图显示"源码模式"，源码视图显示"退出源代码模式" */
function syncViewToggleIndicator() {
  if (!btnViewToggle) return;
  if (isSourceMode) {
    btnViewToggle.classList.add("is-source");
    viewToggleLabel.textContent = "退出源代码模式";
    viewToggleIcon.textContent = "</>";
    btnViewToggle.title = "退出源代码模式 (Ctrl+/)";
  } else {
    btnViewToggle.classList.remove("is-source");
    viewToggleLabel.textContent = "源码模式";
    viewToggleIcon.textContent = "</>";
    btnViewToggle.title = "切换到源码模式 (Ctrl+/)";
  }
}

/**
 * 源码视图与渲染视图共用的「行高测量」。
 *
 * textarea 会按宽度自动折行，长段落占的视觉行远多于逻辑行。
 * 用镜像 DOM 逐行量真实高度，量不出来时退回 行号 × lineHeight 的估算。
 */
/**
 * 源码字符偏移 → 该偏移在 textarea 里的像素顶部（含 padding）。
 *
 * 在镜像 DOM 里重排同一段文本，用 Range 读该字符所在行的矩形。
 * 关键是把 textarea 的宽度/字体/空白处理逐项复制过去，否则折行位置会变。
 */
function sourceTopForOffset(text: string, offset: number): number {
  const cs = getComputedStyle(sourceEditor);
  const lineHeight = parseFloat(cs.lineHeight) || 24;
  const paddingTop = parseFloat(cs.paddingTop) || 0;
  const clamped = Math.max(0, Math.min(offset, text.length));

  // 关键：镜像的可用宽度必须与 textarea 的「内容宽度」一致。
  // textarea 是 border-box，padding 由控件自己扣；div 若也用 border-box，
  // 就需要 width = clientWidth 且 padding = 0（已扣过一次），宽度才对得上。
  // 这里用 content-box + 显式内容宽度，避免重复扣除 padding。
  const mirror = document.createElement("div");
  const contentWidth = Math.max(
    1,
    sourceEditor.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0")
  );
  mirror.style.cssText = [
    "position:absolute",
    "visibility:hidden",
    "top:0",
    "left:-99999px",
    `width:${contentWidth}px`,
    "padding:0",
    "border:0",
    "box-sizing:content-box",
    `font-family:${cs.fontFamily}`,
    `font-size:${cs.fontSize}`,
    `font-weight:${cs.fontWeight}`,
    `font-style:${cs.fontStyle}`,
    `line-height:${cs.lineHeight}`,
    `letter-spacing:${cs.letterSpacing}`,
    `word-spacing:${cs.wordSpacing}`,
    `text-transform:${cs.textTransform}`,
    `font-variant:${cs.fontVariant}`,
    `font-feature-settings:${cs.fontFeatureSettings}`,
    "white-space:pre-wrap",
    "overflow-wrap:break-word",
    "word-break:normal",
    "tab-size:4",
  ].join(";");
  document.body.appendChild(mirror);

  let top = Number.NaN;
  try {
    const node = mirror.firstChild;
    if (node) {
      const range = document.createRange();
      range.setStart(node, clamped);
      range.setEnd(node, Math.min(text.length, clamped + 1));
      const rects = range.getClientRects();
      if (rects.length > 0) {
        top = rects[0].top - mirror.getBoundingClientRect().top;
      }
    }
  } catch {
    top = Number.NaN;
  }
  mirror.remove();

  if (!Number.isFinite(top) || top < 0) {
    return paddingTop + (text.slice(0, clamped).split("\n").length - 1) * lineHeight;
  }
  return paddingTop + top;
}

/**
 * 切到源码视图：以「渲染视图可视区顶部的第一个块」为锚点。
 *
 * 不用光标位置——光标常停在视口外的某一行（例如搜索命中后又滚回去读），
 * 按光标同步会把用户带到看不见的地方。用户要的是"我还停在这段文字"。
 */
function enterSourceMode(): void {
  const anchor = editor.getTopVisibleBlock();
  const spans = editor.getBlockSpans();

  sourceEditor.value = editor.getMarkdown();
  sourceEditor.classList.add("visible");
  btnToggleSource.classList.add("active");

  // 1) 优先用「块 → 源码字符偏移」的精确映射（与序列化器同源，逐字一致）
  let sourceOffset: number | null = null;
  if (anchor && spans[anchor.index]) {
    sourceOffset = spans[anchor.index].start;
  }

  // 2) 块偏移与源码文本对不上时（外部粘贴、块重建等），按文字反查
  const metrics = editor.getScrollMetrics();
  const ratio = ratioFromScroll(metrics.top, metrics.scrollHeight, metrics.height);
  const nearLine = Math.round(ratio * sourceEditor.value.split("\n").length);
  if (sourceOffset === null && anchor?.text) {
    const found = findAnchorLine(anchor.text, sourceEditor.value, nearLine);
    if (found !== null) {
      sourceOffset = lineStartOffsets(sourceEditor.value)[found] ?? null;
    }
  }

  // 3) 最后兜底：按块序号估行
  if (sourceOffset === null) {
    const blocks = computeBlockStartLines(sourceEditor.value, editor.getBlockCount());
    const line = lineForBlockIndex(blocks, anchor?.index ?? editor.getCursorBlockIndex());
    sourceOffset = lineStartOffsets(sourceEditor.value)[line] ?? 0;
  }

  // 让浏览器自己算偏移位置的像素坐标：它对折行有权威数据，
  // 镜像测量在长行/表格上会偏。做法是先把光标移到锚点并聚焦，
  // 浏览器会将它滚进视野；随后读出锚点相对视口顶部的距离并校正。
  sourceEditor.focus();
  sourceEditor.setSelectionRange(sourceOffset, sourceOffset);
  sourceEditor.scrollTop = sourceTopForOffset(sourceEditor.value, sourceOffset);

  // 彻底隐藏所见即所得渲染容器，防止 Mermaid 顶栏或悬浮控件重影遮挡源码
  document.body.classList.add("is-source-mode");
  editor.blur();

  // 再用浏览器实际折行结果校正一次（差分，不依赖绝对测量）
  const settle = () => {
    sourceEditor.scrollTop = sourceTopForOffset(sourceEditor.value, sourceOffset);
  };
  requestAnimationFrame(settle);
  syncViewToggleIndicator();
}

/**
 * 切回渲染视图：以「源码可视区顶部的第一个视觉行」为锚点。
 */
function exitSourceMode(): void {
  const sourceText = sourceEditor.value;

  // 顶部锚点：用与正向完全相同的镜像测量，反查「可视区顶部那个字符」
  const anchorOffset = offsetAtSourceTop(sourceText, sourceEditor.scrollTop);

  const doc = documents.find((d) => d.id === activeDocId);
  // Entering and leaving source mode without typing must not run a second
  // Markdown conversion or mark the editor's formatting changes as edits.
  if (sourceText !== editor.getMarkdown()) {
    editor.setMarkdown(sourceText);
    if (doc && doc.content !== sourceText) {
      doc.content = sourceText;
      doc.dirty = true;
      doc.updatedAt = Date.now();
      scheduleSave();
    }
  }

  document.body.classList.remove("is-source-mode");
  sourceEditor.classList.remove("visible");
  btnToggleSource.classList.remove("active");
  editor.focus();
  syncViewToggleIndicator();

  // setMarkdown 之后 ProseMirror 的 DOM 要重建，等两帧再定位
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      // 等待期间若查找已经选中匹配项，保留刚定位的高亮行。
      if (editor.getSearchPanel()?.isOpen() && !editor.getState().selection.empty) return;
      const spans = editor.getBlockSpans();

      // 字符偏移落在哪个块，就是渲染视图该顶到哪个块
      let targetIndex = -1;
      for (let i = 0; i < spans.length; i++) {
        if (anchorOffset >= spans[i].start && anchorOffset < spans[i].end) {
          targetIndex = i;
          break;
        }
      }
      if (targetIndex < 0 && spans.length > 0) {
        targetIndex = anchorOffset >= spans[spans.length - 1].end ? spans.length - 1 : 0;
      }

      if (targetIndex >= 0) {
        // 只滚到该块顶部，不移动光标——用户在源码里未必把光标放在正在读的位置
        editor.scrollBlockToTop(targetIndex);
        return;
      }

      // 兜底：按内容比例滚动
      const ratio = sourceText.length > 0 ? anchorOffset / sourceText.length : 0;
      const m = editor.getScrollMetrics();
      const scroller = document.querySelector(".ty-editor-scroller") as HTMLElement | null;
      if (scroller) {
        scroller.scrollTop = ratio * Math.max(0, m.scrollHeight - m.height);
      }
    })
  );
}

/**
 * 源码可视区顶部的字符偏移。
 *
 * 与 sourceTopForOffset 互为逆运算，同样依赖「镜像宽度 = textarea 内容宽度」
 * 这个前提；宽度对不上时折行位置就不同，整块偏移都会错。
 */
function offsetAtSourceTop(text: string, scrollTop: number): number {
  const cs = getComputedStyle(sourceEditor);
  // textarea 的 scrollTop 0 点即内容第一行顶部，无需扣 padding
  const target = Math.max(0, scrollTop);

  const mirror = document.createElement("div");
  const contentWidth = Math.max(
    1,
    sourceEditor.clientWidth - parseFloat(cs.paddingLeft || "0") - parseFloat(cs.paddingRight || "0")
  );
  mirror.style.cssText = [
    "position:absolute",
    "visibility:hidden",
    "top:0",
    "left:-99999px",
    `width:${contentWidth}px`,
    "padding:0",
    "border:0",
    "box-sizing:content-box",
    `font-family:${cs.fontFamily}`,
    `font-size:${cs.fontSize}`,
    `font-weight:${cs.fontWeight}`,
    `font-style:${cs.fontStyle}`,
    `line-height:${cs.lineHeight}`,
    `letter-spacing:${cs.letterSpacing}`,
    `word-spacing:${cs.wordSpacing}`,
    `text-transform:${cs.textTransform}`,
    `font-variant:${cs.fontVariant}`,
    `font-feature-settings:${cs.fontFeatureSettings}`,
    "white-space:pre-wrap",
    "overflow-wrap:break-word",
    "word-break:normal",
    "tab-size:4",
  ].join(";");
  mirror.textContent = text;
  document.body.appendChild(mirror);

  let result = 0;
  try {
    const node = mirror.firstChild;
    if (node) {
      const base = mirror.getBoundingClientRect().top;
      // 二分：找第一个「行顶部 >= 视口顶部」的字符
      let lo = 0;
      let hi = text.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const range = document.createRange();
        range.setStart(node, mid);
        range.setEnd(node, Math.min(mid + 1, text.length));
        const rects = range.getClientRects();
        const top = rects.length > 0 ? rects[0].top - base : 0;
        if (top < target) lo = mid + 1;
        else hi = mid;
      }
      result = Math.min(lo, text.length);
    }
  } catch {
    result = 0;
  }
  mirror.remove();
  return result;
}

function toggleSourceMode() {
  if (!commitDrawingText()) return;
  noteView?.showNote(false);
  sourceRevision++;
  isSourceMode = !isSourceMode;
  if (isSourceMode) {
    enterSourceMode();
  } else {
    exitSourceMode();
  }
  documentInkOverlay?.setAvailable(!isSourceMode);
  noteView?.setFormattingEnabled(!isSourceMode);
  assistant?.sync();
}

btnToggleSource.addEventListener("click", toggleSourceMode);
btnViewToggle?.addEventListener("click", toggleSourceMode);

// 初始化指示器
syncViewToggleIndicator();

function showNoteEditor(): void {
  noteView?.showNote(false);
  if (isSourceMode) toggleSourceMode();
}

function handleOpenInsertTable(blockPos?: number) {
  showNoteEditor();
  const docId = activeDocId;
  if (typeof blockPos === "number") {
    editor.prepareInsertAtBlock(blockPos);
  }
  openTableInsertDialog((rows, cols) => {
    if (docId !== activeDocId) return;
    showNoteEditor();
    editor.insertTable(rows, cols);
  });
}

/** 源码模式的查找面板：按需创建，输入框与 textarea 一一对应 */
function ensureSourceSearch(): SourceSearchPanel {
  if (!sourceSearchPanel) {
    sourceSearchPanel = new SourceSearchPanel(sourceEditor);
  }
  return sourceSearchPanel;
}

/**
 * 把图片复制到系统剪贴板。
 *
 * Markdown 里的 src 可能是相对路径、data URL 或网络地址：
 * 前两种能拿到真实像素，网络地址交给浏览器读图。
 */
async function copyImageToClipboard(src: string, absolutePath: string | null): Promise<boolean> {
  const api = getDesktopAPI();
  try {
    if (/^data:/i.test(src)) {
      const r = await api?.copyImage?.({ dataUrl: src });
      return Boolean(r?.ok);
    }
    if (absolutePath) {
      const r = await api?.copyImage?.({ path: absolutePath });
      if (r?.ok) return true;
    }
    const dataUrl = await fetchImageAsDataUrl(src);
    if (dataUrl) {
      const r = await api?.copyImage?.({ dataUrl });
      return Boolean(r?.ok);
    }
  } catch (err) {
    console.warn("复制图片失败", err);
  }
  toast("无法复制这张图片", "error");
  return false;
}

/** 用浏览器把任意可加载的图片转成 data URL */
async function fetchImageAsDataUrl(src: string): Promise<string | null> {
  try {
    const response = await fetch(src);
    if (!response.ok) return null;
    const blob = await response.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * 把剪贴板 HTML 里的图片地址落盘（仅桌面版、仅已保存文档）。
 *
 * - data: → 直接写附件目录；
 * - file:// / 绝对路径 → 读成字节后写附件目录；
 * - http(s) → 先下载再写，失败则放弃（由调用方退回内联）。
 *
 * 返回写进 Markdown 的相对路径；任何一步失败都返回 null。
 */
async function persistImageSrcForDocument(src: string, docId = activeDocId): Promise<string | null> {
  const api = getDesktopAPI();
  if (!api?.saveImage) return null;
  const doc = documents.find((d) => d.id === docId);
  if (!doc?.filePath) return null;

  const assetDir = sanitizeImageAssetDir(loadSettings().imageAssetDir);
  const directory = joinPath(dirname(doc.filePath), assetDir);

  // data: 直接交给主进程落盘
  if (/^data:image\//i.test(src)) {
    const result = await api.saveImage({ directory, dataUrl: src, name: buildArchivedImageName(new File([], "pasted-image.png")) });
    if (result?.ok && result.path) return `${assetDir}/${extractFileName(result.path)}`;
    return null;
  }

  const dataUrl = await readLocalImageAsDataUrl(src, doc.filePath) ?? await fetchImageAsDataUrl(src);
  if (!dataUrl) return null;
  const result = await api.saveImage({ directory, dataUrl, name: buildArchivedImageName(new File([], "pasted-image.png")) });
  if (!result?.ok || !result.path) return null;
  return `${assetDir}/${extractFileName(result.path)}`;
}

/** 图片「另存为」：交给主进程弹保存对话框 */
async function saveImageWithDialog(src: string, suggestedName: string): Promise<boolean> {
  const api = getDesktopAPI();
  if (!api?.saveImageAs) {
    toast("仅桌面版支持另存图片", "info");
    return false;
  }
  const doc = documents.find((d) => d.id === activeDocId);
  const absolute = resolveImageFilePath(src, doc?.filePath ?? null);

  const result = /^data:/i.test(src)
    ? await api.saveImageAs({ dataUrl: src, suggestedName })
    : await api.saveImageAs({ path: absolute ?? src, suggestedName });

  if (result?.canceled) return false;
  if (result?.ok) {
    toast("图片已保存：" + extractFileName(result.path ?? suggestedName), "success");
    return true;
  }
  toast("图片保存失败", "error");
  return false;
}

function sanitizeImageAssetDir(raw: string | null | undefined): string {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .replace(/\/+$/, "");
  if (!cleaned || cleaned.split("/").some((seg) => !seg || seg === "." || seg === "..")) {
    return DEFAULT_IMAGE_ASSET_DIR;
  }
  return cleaned;
}

function buildArchivedImageName(file: File): string {
  const rawName = (file.name || "").trim();
  const extFromName = rawName.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase();
  const mime = (file.type || "").toLowerCase();
  const extFromMime =
    mime === "image/jpeg"
      ? "jpg"
      : mime === "image/webp"
      ? "webp"
      : mime === "image/gif"
      ? "gif"
      : mime === "image/svg+xml"
      ? "svg"
      : mime === "image/bmp"
      ? "bmp"
      : mime === "image/avif"
      ? "avif"
      : "png";
  const ext = extFromName || extFromMime;
  if (!rawName || /^(?:image|pasted-image|blob|clipboard)(?:\.[^.]+)?$/i.test(rawName)) {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(
      now.getHours()
    )}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    return `img-${stamp}.${ext}`;
  }
  return rawName;
}

/** 读取文本文件供 UML 预览使用（优先磁盘文件，其次浏览器临时 UML 存储） */
async function readTextFileForPreview(path: string): Promise<string | null> {
  const api = getDesktopAPI();
  if (api?.readFile) {
    try {
      const file = await api.readFile(path);
      if (file?.content !== undefined) return file.content;
    } catch {
      // ignore and fall back to web temporary storage if matching
    }
  }
  if (isWebUmlPath(path)) {
    return readWebUmlDiagram(path);
  }
  return null;
}

/**
 * 打开 UML 图形编辑器。
 *
 * 桌面端写回同一个 `.uml.json` 文件；Web 端或未绑定磁盘路径的临时画布写回浏览器临时存储；
 * 保存后刷新 Markdown 预览。
 */
async function openUmlEditorFor(path: string): Promise<void> {
  const api = getDesktopAPI();
  let initialJson: string | null = null;
  if (path && api?.readFile) {
    try {
      const file = await api.readFile(path);
      initialJson = file?.content ?? null;
    } catch {
      initialJson = null;
    }
  }
  if (initialJson === null && path && isWebUmlPath(path)) {
    initialJson = readWebUmlDiagram(path);
  }

  openUmlEditor({
    initialJson,
    dark: document.body.classList.contains("theme-night"),
    onSave: async (json) => {
      const isDiskPath = Boolean(path && /^(?:[a-zA-Z]:[\\/]|\/)/.test(path));
      if (api?.writeFile && isDiskPath) {
        const result = await api.writeFile({ path, content: json });
        if (!result?.path) {
          const detail = result?.error ? `\n错误码：${result.error}` : "";
          await alertDialog(
            `保存失败：无法写入\n\n${path}${detail}\n\n请检查目录写权限或文件是否被只读锁定。`,
            "保存失败"
          );
          return false;
        }
        toast(`已保存图形：${extractFileName(path)}`, "success");
      } else {
        writeWebUmlDiagram(path || "diagrams/diagram.uml.json", json);
        toast(`已更新临时画布：${extractFileName(path || "diagram.uml.json")}`, "success");
      }
      editor.refreshImageViews();
      return true;
    },
  });
}

/**
 * 把图片放到文档同级的资源子目录（默认 `./assets/`）下，返回写进 Markdown 的相对路径。
 *
 * 只在「文档已保存到磁盘」且桌面版可用时生效；返回 null 时编辑器会退回
 * data URL 内联，行为与之前一致（至少图片不会丢）。
 */
async function persistImageForDocument(file: File, docId = activeDocId): Promise<string | null> {
  const api = getDesktopAPI();
  if (!api?.saveImage) return null;

  const doc = documents.find((d) => d.id === docId);
  if (!doc?.filePath) return null;

  const dataUrl = await readImageAsDataUrl(file);
  if (!dataUrl) return null;

  const assetDir = sanitizeImageAssetDir(loadSettings().imageAssetDir);
  const directory = joinPath(dirname(doc.filePath), assetDir);
  const targetName = buildArchivedImageName(file);
  const result = await api.saveImage({ directory, dataUrl, name: targetName });
  if (!result?.ok || !result.path) {
    console.warn("保存图片失败，退回内联：", result?.error);
    return null;
  }

  // Markdown 里只存相对路径，文档换机器也能用
  return `${assetDir}/${extractFileName(result.path)}`;
}

/** 插入代码块（菜单 Ctrl+Shift+K，与 Typora 一致） */
function handleInsertCodeBlock() {
  showNoteEditor();
  focusedEditor().insertCodeBlock();
}

/** 插入公式块（菜单 Ctrl+Shift+M，与 Typora 一致） */
function handleInsertMathBlock() {
  showNoteEditor();
  focusedEditor().insertMathBlock();
}

/**
 * 插入图片（菜单 Ctrl+Shift+I，与 Typora 一致）。
 *
 * 目前把图片读成 data URL 内联进 Markdown——和拖入 / 粘贴图片的行为一致，
 * 至少保证这条菜单不是空壳。复制到附件目录见 README 的后续计划。
 */
/**
 * 新建一张 UML 图形并插入到文档。
 *
 * - 桌面端已保存文档：自动递归创建同级 diagrams/ 目录并生成 `.uml.json`（处理重名冲突与权限异常）
 * - Web 端或未保存草稿：使用浏览器临时画布存储（localStorage/内存），立即可绘制、预览并重开编辑
 */
async function handleInsertUml(blockPos?: number): Promise<void> {
  showNoteEditor();
  if (typeof blockPos === "number") {
    editor.prepareInsertAtBlock(blockPos);
  }

  const doc = documents.find((d) => d.id === activeDocId);
  const api = getDesktopAPI();
  const useDiskStorage = Boolean(api?.writeFile && doc?.filePath);

  if (api && doc && !doc.filePath) {
    const saveFirst = await confirmDialog(
      "当前文档尚未保存到磁盘。保存文档后可将图形存放在同级 diagrams/ 文件夹中；也可先使用临时画布预览。",
      {
        title: "先保存文档？",
        confirmLabel: "保存文档并继续",
        cancelLabel: "使用临时画布",
      }
    );
    if (saveFirst) {
      const savedOk = await saveDocumentAs(doc.id);
      if (!savedOk) return;
      return handleInsertUml(blockPos);
    }
  }

  let suggestedName = "diagram";
  while (true) {
    const name = await promptDialog(
      useDiskStorage
        ? "图形名称（将自动创建并保存至同级 diagrams/ 目录）"
        : "图形名称（浏览器临时画布，可立即预览与二次编辑）",
      suggestedName,
      {
        title: "新建 UML 图形",
        confirmLabel: "创建并编辑",
      }
    );
    if (name === null) return;

    const safe = name.trim().replace(/[\\/:*?"<>|]/g, "-").replace(/\.uml\.json$/i, "") || "diagram";
    const relative = `diagrams/${safe}.uml.json`;
    const blank = serializeUMLDocument(createEmptyDocument(1000, 700));

    if (useDiskStorage && api?.writeFile && doc?.filePath) {
      const dir = joinPath(dirname(doc.filePath), "diagrams");
      const targetPath = joinPath(dir, `${safe}.uml.json`);

      const existing = await api.statFile?.(targetPath).catch(() => null);
      if (existing) {
        const openExisting = await confirmDialog(
          `同级目录中已存在图形文件「${safe}.uml.json」，是否直接打开并嵌入该图形？点「重新命名」可更换名称。`,
          {
            title: "同名图形已存在",
            confirmLabel: "打开并嵌入",
            cancelLabel: "重新命名",
          }
        );
        if (!openExisting) {
          suggestedName = `${safe}-2`;
          continue;
        }
        const loaded = await api.readFile?.(targetPath).catch(() => null);
        openUmlEditor({
          initialJson: loaded?.content ?? blank,
          dark: document.body.classList.contains("theme-night"),
          onSave: async (json) => {
            const result = await api.writeFile?.({ path: targetPath, content: json });
            if (!result?.path) {
              await alertDialog(`保存失败：无法写入\n\n${targetPath}`, "保存失败");
              return false;
            }
            insertUmlReference(relative, safe);
            editor.refreshImageViews();
            toast(`已更新并插入图形：${safe}`, "success");
            return true;
          },
          onCancel: () => insertUmlReference(relative, safe),
        });
        return;
      }

      const written = await api.writeFile({ path: targetPath, content: blank });
      if (!written?.path) {
        const errCode = written?.error || "";
        const permissionHint =
          errCode === "EACCES" || errCode === "EPERM" || errCode === "EROFS"
            ? "当前目录可能为只读或缺少写入权限，请先将笔记「另存为…」到有写权限的目录后再试。"
            : "请检查文件路径或磁盘空间是否正常。";
        await alertDialog(
          `无法创建图形文件：\n\n${targetPath}${errCode ? `\n错误码：${errCode}` : ""}\n\n${permissionHint}`,
          "创建失败"
        );
        return;
      }

      openUmlEditor({
        initialJson: blank,
        dark: document.body.classList.contains("theme-night"),
        onSave: async (json) => {
          const result = await api.writeFile?.({ path: targetPath, content: json });
          if (!result?.path) {
            await alertDialog(`保存失败：无法写入\n\n${targetPath}`, "保存失败");
            return false;
          }
          insertUmlReference(relative, safe);
          editor.refreshImageViews();
          toast(`已插入图形引用：${safe}`, "success");
          return true;
        },
        onCancel: () => {
          insertUmlReference(relative, safe);
        },
      });
      return;
    }

    // Web 端或未落盘文档：浏览器临时画布
    if (hasWebUmlDiagram(relative)) {
      const openExisting = await confirmDialog(
        `临时画布中已存在「${safe}.uml.json」，是否打开并嵌入？`,
        {
          title: "同名图形已存在",
          confirmLabel: "打开并嵌入",
          cancelLabel: "重新命名",
        }
      );
      if (!openExisting) {
        suggestedName = `${safe}-2`;
        continue;
      }
    } else {
      writeWebUmlDiagram(relative, blank);
    }

    const currentJson = readWebUmlDiagram(relative) ?? blank;
    openUmlEditor({
      initialJson: currentJson,
      dark: document.body.classList.contains("theme-night"),
      onSave: async (json) => {
        writeWebUmlDiagram(relative, json);
        insertUmlReference(relative, safe);
        editor.refreshImageViews();
        toast(`已插入临时 UML 图形：${safe}`, "success");
        return true;
      },
      onCancel: () => {
        insertUmlReference(relative, safe);
      },
    });
    return;
  }
}

/** 在光标处插入 UML 图形引用 */
function insertUmlReference(relativePath: string, alt: string): void {
  showNoteEditor();
  editor.insertImage(relativePath, alt);
}

function handleInsertImage(blockPos?: number) {
  showNoteEditor();
  const docId = activeDocId;
  if (typeof blockPos === "number") {
    editor.prepareInsertAtBlock(blockPos);
  }
  pickLocalImage((file) => {
    void (async () => {
      if (docId !== activeDocId) return;
      // 已保存的文档优先落到 attachments/，只有拿不到路径时才内联
      const persisted = await persistImageForDocument(file);
      if (docId !== activeDocId) return;
      if (persisted) {
        showNoteEditor();
        editor.insertImage(persisted, file.name.replace(/\.[^.]+$/, ""));
        return;
      }
      const dataUrl = await readImageAsDataUrl(file);
      if (docId !== activeDocId) return;
      if (!dataUrl) {
        toast("无法读取这张图片", "error");
        return;
      }
      showNoteEditor();
      editor.insertImage(dataUrl, file.name.replace(/\.[^.]+$/, ""));
    })();
  });
}

function readImageAsDataUrl(file: File): Promise<string | null> {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}


/** 按偏好处理行尾符与末尾换行后，再进行磁盘写入 */
function prepareContentForDisk(content: string): string {
  const settings = loadSettings();
  const withEnding = convertLineEnding(content, settings.lineEnding);
  return ensureFinalNewline(withEnding, settings.finalNewline);
}

function documentInkBackup(doc: StoredDocument, raw: string): { markdown: string; annotated: string } | undefined {
  if (!isMwDocument(doc)) return undefined;
  const state = doc.id === activeDocId && !isSourceMode
    ? editor.getState().doc
    : (doc.id === secondaryDocId && secondaryEditor ? secondaryEditor.getState().doc : null);
  const version = state
    ? { markdown: docToMarkdown(state, { includeDocumentInk: false }), ink: getDocumentInk(state) }
    : splitDocumentInk(raw);
  return {
    markdown: prepareContentForDisk(version.markdown),
    annotated: prepareContentForDisk(withDocumentInk(version.markdown, version.ink ?? { version: 1, strokes: [] })),
  };
}

async function handleSave(): Promise<void> {
  if (!commitDrawingText()) return;
  // 右侧分栏有焦点时保存右栏文档，否则保存主栏
  const targetId = focusedDocId();
  const doc = documents.find((item) => item.id === targetId);
  if (!doc) return;
  if (!getDesktopAPI() && isMwDocument(doc)) doDownloadFile(readDocumentMarkdown(doc), suggestedSaveName(documents, doc.id));
  else if (!getDesktopAPI()) downloadMarkdown();
  else if (doc.filePath) await runManualSave();
  else await saveDocumentAs(doc.id);
}

async function saveDocumentAs(docId: string): Promise<boolean> {
  if (docId === activeDocId && !commitDrawingText()) return false;
  const api = getDesktopAPI();
  const doc = documents.find((item) => item.id === docId);
  if (!api || !doc) return false;
  const markdown = readDocumentMarkdown(doc);
  const format = isMwDocument(doc) ? "mw" : undefined;
  const inkBackup = documentInkBackup(doc, markdown);
  const content = inkBackup?.annotated ?? prepareContentForDisk(markdown);
  showSaveStatus("保存中…", "saving");
  const result = await api.saveFile({
    content,
    ...(format ? { format } : {}),
    ...(inkBackup ? { inkBackup } : {}),
    ...(format === "mw" && desktopStorageConfig?.defaultMwDir
      ? { defaultMwDir: desktopStorageConfig.defaultMwDir }
      : {}),
    suggestedName: suggestedSaveName(documents, docId),
    sourceDocumentPath: doc.filePath ?? doc.assetSourcePath,
    ...(!doc.filePath && isNewDocumentTitle(doc.title) ? {
      uniqueSuggestedName: true,
      defaultDirectory: workspaceRoot ?? undefined,
    } : {}),
  });
  if (!result?.path || (format === "mw" && !isMwFile(result.path))) {
    showSaveStatus("已取消", "idle");
    return false;
  }
  await applyDiskSave(docId, result.path, markdown, extractFileName(result.path), content);
  showSaveStatus("已保存", "saved");
  return true;
}

async function handleSaveAs(): Promise<void> {
  if (getDesktopAPI()) await saveDocumentAs(focusedDocId());
  else await handleSave();
}

window.addEventListener("keydown", (e) => {
  // 全局命令面板 (Ctrl+Shift+P)
  if (!e.isComposing && (e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "p") {
    e.preventDefault();
    if (isCommandPaletteOpen()) closeActiveCommandPalette();
    else openGlobalCommandPalette();
    return;
  }
  // 快捷键总览 (F1)
  if (e.key === "F1") {
    e.preventDefault();
    openShortcutOverviewDialog();
    return;
  }
  // 演示文稿模式 (F5)
  if (e.key === "F5") {
    e.preventDefault();
    void openPresentationMode();
    return;
  }
  // 专注模式 (F8) / 打字机模式 (F9)
  if (e.key === "F8") {
    e.preventDefault();
    btnFocusMode.click();
    return;
  }
  if (e.key === "F9") {
    e.preventDefault();
    btnTypewriterMode.click();
    return;
  }
  // 切换侧边栏 (Ctrl+Shift+L) / 切换 AI 侧栏 (Ctrl+Shift+A)
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "l") {
    e.preventDefault();
    btnToggleSidebar.click();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === "a") {
    e.preventDefault();
    document.getElementById("btn-ai-assistant")?.click();
    return;
  }
  // 偏好设置 (Ctrl+,)
  if ((e.ctrlKey || e.metaKey) && e.key === ",") {
    e.preventDefault();
    openSettingsModal();
    return;
  }
  // 侧栏搜索，保留原来的 Ctrl+P 入口
  if (!e.isComposing && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && /^(k|p)$/i.test(e.key)) {
    e.preventDefault();
    focusSidebarSearch();
    return;
  }
  // 打开文件夹 (Ctrl+Shift+O)
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "o") {
    e.preventDefault();
    void handleOpenFolder();
    return;
  }
  // 查找 / 替换 (Ctrl+F / Ctrl+H)
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
    e.preventDefault();
    noteView?.showNote(false);
    if (isSourceMode) {
      ensureSourceSearch().open(false);
    } else {
      editor.toggleSearch(false);
    }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "h") {
    e.preventDefault();
    noteView?.showNote(false);
    if (isSourceMode) {
      ensureSourceSearch().open(true);
    } else {
      editor.openSearch(true);
    }
    return;
  }
  // 插入表格快捷键 (Ctrl+Alt+T / Cmd+Alt+T)
  if ((e.ctrlKey || e.metaKey) && e.altKey && e.key.toLowerCase() === "t") {
    e.preventDefault();
    handleOpenInsertTable();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key === "/") {
    e.preventDefault();
    toggleSourceMode();
    return;
  }
  // Ctrl+S / Ctrl+Shift+S 保存文件
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
    e.preventDefault();
    if (e.shiftKey) {
      void handleSaveAs();
    } else {
      void handleSave();
    }
  }
});

// 导出/保存 Markdown 功能实现 (支持识别 MarkWeave 形式 Mermaid 并提供双重兼容选项)
function hasMarkWeaveMermaid(markdown: string): boolean {
  return (
    /%%\s*\{(?:typemark|markweave)_positions:.*?\}\s*%%/.test(markdown) ||
    /%%\s*\{markweave_links:\s*\{.*?\}\s*\}\s*%%/.test(markdown) ||
    /%%\{init:\s*\{.*?\}\s*\}\s*%%/.test(markdown)
  );
}

function cleanMermaidForCompatibility(markdown: string): string {
  // 彻底清洗并剥离 MarkWeave 专有位置/索引注释与自定义 init，生成 100% 外部通用标准语法
  return stripMermaidNodeLinks(markdown)
    .replace(/%%\s*\{(?:typemark|markweave)_positions:.*?\}\s*%%\n?/g, "")
    .replace(/%%\{init:\s*\{.*?\}\s*\}\s*%%\n?/g, "");
}

function doDownloadFile(content: string, filename: string) {
  const blob = new Blob([content], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function showExportModal(rawContent: string, defaultFilename: string) {
  const handle = openDialog({
    title: "导出 Markdown 格式选项",
    titleInfo: "当前文档包含 MarkWeave 自定义拖拽排版的 Mermaid 图表，可保留增强排版元数据或清洗为标准兼容语法。",
    maxWidth: 560,
    body: `
      <div class="ty-export-options">
        <label class="ty-export-option-card selected" id="opt-card-markweave">
          <input type="radio" name="export-mode" value="markweave" checked />
          <div class="ty-export-option-content">
            <div class="ty-export-option-title">保留 MarkWeave 增强格式</div>
            <div class="ty-export-option-desc">
              完整保留图表组件拖拽的位置微调与排版元数据，再次用 MarkWeave 打开可无损恢复布局并继续可视化编辑。
            </div>
          </div>
        </label>
        <label class="ty-export-option-card" id="opt-card-compat">
          <input type="radio" name="export-mode" value="compatible" />
          <div class="ty-export-option-content">
            <div class="ty-export-option-title">导出通用兼容格式</div>
            <div class="ty-export-option-desc">
              剥离专有排版注释并转换为标准 Mermaid 语法，确保在 GitHub、Typora、Notion、Obsidian 等平台正常渲染。
            </div>
          </div>
        </label>
      </div>
    `,
    actions: [
      { label: "取消" },
      {
        label: "确认导出",
        variant: "primary",
        onClick: () => {
          const isCompat =
            handle.query<HTMLInputElement>('input[value="compatible"]')?.checked ?? false;
          const content = isCompat ? cleanMermaidForCompatibility(rawContent) : rawContent;
          doDownloadFile(content, defaultFilename);
        },
      },
    ],
  });

  const cardMarkweave = handle.query<HTMLElement>("#opt-card-markweave");
  const cardCompat = handle.query<HTMLElement>("#opt-card-compat");
  const radioMarkweave = handle.query<HTMLInputElement>('input[value="markweave"]');
  const radioCompat = handle.query<HTMLInputElement>('input[value="compatible"]');

  cardMarkweave?.addEventListener("click", () => {
    if (radioMarkweave) radioMarkweave.checked = true;
    cardMarkweave.classList.add("selected");
    cardCompat?.classList.remove("selected");
  });

  cardCompat?.addEventListener("click", () => {
    if (radioCompat) radioCompat.checked = true;
    cardCompat.classList.add("selected");
    cardMarkweave?.classList.remove("selected");
  });
}

function downloadMarkdown() {
  const currentDoc = documents.find((d) => d.id === activeDocId);
  const content = isSourceMode ? sourceEditor.value : editor.getMarkdown();
  const filename = currentDoc ? currentDoc.title.replace(/\.mw$/i, ".md") : "document.md";

  const exportPolicy = localStorage.getItem("markweave_default_export_policy") || "ask";

  if (hasMarkWeaveMermaid(content)) {
    if (exportPolicy === "markweave") {
      doDownloadFile(content, filename);
    } else if (exportPolicy === "compatible") {
      const cleanContent = cleanMermaidForCompatibility(content);
      doDownloadFile(cleanContent, filename);
    } else {
      // 识别到 MarkWeave 形式 Mermaid，提示用户双重导出方式
      showExportModal(content, filename);
    }
  } else {
    // 纯文本无专有标记，直接导出
    doDownloadFile(content, filename);
  }
}

(window as any).__MARKWEAVE_EXPORT__ = {
  hasMarkWeaveMermaid,
  cleanMermaidForCompatibility,
  downloadMarkdown,
  showExportModal,
};

export interface MarkWeaveSettings {
  /** 插入图片的默认对齐（center / left / right） */
  imageDefaultAlign: "center" | "left" | "right";
  /** 粘贴/拖入图片的本地归档子目录（相对当前笔记，默认 assets） */
  imageAssetDir: string;
  mermaidDefaultMode: "custom" | "standard";
  mermaidDefaultCurve: "step-round" | "step" | "basis" | "linear";
  mermaidTheme: MermaidThemePreference;
  gridSnap: boolean;
  exportScale: number;
  fontSize: string;
  lineHeight: string;
  /** 正文字体：西文 / 中文 分开 */
  bodyLatinFont: string;
  bodyCJKFont: string;
  customBodyLatin: string;
  customBodyCJK: string;
  /** 代码字体：西文 / 中文 分开 */
  monoLatinFont: string;
  monoCJKFont: string;
  customMonoLatin: string;
  customMonoCJK: string;
  exportPolicy: "ask" | "markweave" | "compatible";
  theme: ThemeSetting;
  language: Language;
  editorTheme: string;
  pdf: PdfOptions;
  autoPair: boolean;
  smartPunctuation: boolean;
  indentSize: number;
  lineEnding: LineEnding;
  finalNewline: boolean;
  autoSave: AutoSaveSettings;
  behavior: EditorBehaviorSettings;
  markdownSyntax: MarkdownSyntaxOptions;
  mineru: MineruSettings;
}

function loadPdfOptions(): PdfOptions {
  try {
    const raw = localStorage.getItem("markweave_pdf_options");
    if (!raw) return DEFAULT_PDF_OPTIONS;
    return normalizePdfOptions(JSON.parse(raw));
  } catch {
    return DEFAULT_PDF_OPTIONS;
  }
}

/** MinerU 设置的本地存档（密钥本身不在这里，走 safeStorage） */
function loadMineruSettings(): MineruSettings {
  try {
    const raw = localStorage.getItem("markweave_mineru");
    if (!raw) return { ...DEFAULT_MINERU_SETTINGS };

    const parsed = JSON.parse(raw) as any;
    return {
      mode: parsed.mode === "cloud" ? "cloud" : "local",
      cloud: {
        endpoint: typeof parsed.cloud?.endpoint === "string" ? parsed.cloud.endpoint : "",
        hasApiKey: parsed.cloud?.hasApiKey === true,
        keySource: "none",
      },
      location: normalizeOutputLocation(parsed.location),
      cloudUploadConfirmed: parsed.cloudUploadConfirmed === true,
    };
  } catch {
    return { ...DEFAULT_MINERU_SETTINGS };
  }
}

function loadMarkdownSyntax(): MarkdownSyntaxOptions {
  try {
    const raw = localStorage.getItem("markweave_markdown_syntax");
    if (!raw) return { ...DEFAULT_SYNTAX_OPTIONS };
    const parsed = JSON.parse(raw) as Partial<MarkdownSyntaxOptions>;
    return {
      softBreaksAsHardBreaks:
        typeof parsed.softBreaksAsHardBreaks === "boolean"
          ? parsed.softBreaksAsHardBreaks
          : DEFAULT_SYNTAX_OPTIONS.softBreaksAsHardBreaks,
      autoLink:
        typeof parsed.autoLink === "boolean"
          ? parsed.autoLink
          : DEFAULT_SYNTAX_OPTIONS.autoLink,
    };
  } catch {
    return { ...DEFAULT_SYNTAX_OPTIONS };
  }
}

function loadEditorBehavior(): EditorBehaviorSettings {
  try {
    const raw = localStorage.getItem("markweave_editor_behavior");
    if (!raw) return { ...DEFAULT_EDITOR_BEHAVIOR };
    return normalizeEditorBehavior(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_EDITOR_BEHAVIOR };
  }
}

function loadAutoSaveSettings(): AutoSaveSettings {
  try {
    const raw = localStorage.getItem("markweave_autosave");
    if (!raw) return { ...DEFAULT_AUTO_SAVE };
    return normalizeAutoSaveSettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_AUTO_SAVE };
  }
}

/** 归一化图片默认对齐设置 */
function normalizeImageAlign(raw: string | null): "center" | "left" | "right" {
  return raw === "left" || raw === "right" ? raw : "center";
}

function loadSettings(): MarkWeaveSettings {
  return {
    mermaidDefaultMode: (localStorage.getItem("markweave_mermaid_default_mode") as any) || "custom",
    mermaidDefaultCurve: (localStorage.getItem("markweave_mermaid_default_curve") as any) || "step-round",
    mermaidTheme: normalizeMermaidTheme(localStorage.getItem("markweave_mermaid_theme")),
    gridSnap: localStorage.getItem("markweave_grid_snap") !== "false",
    exportScale: parseInt(localStorage.getItem("markweave_export_scale") || "2", 10) || 2,
    fontSize: localStorage.getItem("markweave_font_size") || "16px",
    lineHeight: localStorage.getItem("markweave_line_height") || "1.65",
    bodyLatinFont: normalizeFontIdForGroup("bodyLatin", localStorage.getItem("markweave_body_latin_font")),
    bodyCJKFont: normalizeFontIdForGroup("bodyCJK", localStorage.getItem("markweave_body_cjk_font")),
    customBodyLatin: localStorage.getItem("markweave_custom_body_latin") || "",
    customBodyCJK: localStorage.getItem("markweave_custom_body_cjk") || "",
    monoLatinFont: normalizeFontIdForGroup("monoLatin", localStorage.getItem("markweave_mono_latin_font")),
    monoCJKFont: normalizeFontIdForGroup("monoCJK", localStorage.getItem("markweave_mono_cjk_font")),
    customMonoLatin: localStorage.getItem("markweave_custom_mono_latin") || "",
    customMonoCJK: localStorage.getItem("markweave_custom_mono_cjk") || "",
    exportPolicy: (localStorage.getItem("markweave_default_export_policy") as any) || "ask",
    theme: (localStorage.getItem("markweave_theme") as any) || "light",
    language: normalizeLanguage(localStorage.getItem("markweave_language")),
    editorTheme: normalizeThemeId(localStorage.getItem("markweave_editor_theme")),
    imageDefaultAlign: normalizeImageAlign(localStorage.getItem("markweave_image_align")),
    imageAssetDir: sanitizeImageAssetDir(localStorage.getItem("markweave_image_asset_dir")),
    pdf: normalizePdfOptions(loadPdfOptions()),
    autoPair: localStorage.getItem("markweave_auto_pair") !== "false",
    smartPunctuation: localStorage.getItem("markweave_smart_punctuation") !== "false",
    indentSize: parseInt(localStorage.getItem("markweave_indent_size") || "2", 10) || 2,
    lineEnding: (localStorage.getItem("markweave_line_ending") as LineEnding) || "lf",
    finalNewline: localStorage.getItem("markweave_final_newline") !== "false",
    autoSave: loadAutoSaveSettings(),
    behavior: loadEditorBehavior(),
    markdownSyntax: loadMarkdownSyntax(),
    mineru: loadMineruSettings(),
  };
}

function saveSettings(settings: MarkWeaveSettings) {
  localStorage.setItem("markweave_mermaid_default_mode", settings.mermaidDefaultMode);
  localStorage.setItem("markweave_mermaid_default_curve", settings.mermaidDefaultCurve);
  localStorage.setItem("markweave_mermaid_theme", settings.mermaidTheme);
  localStorage.setItem("markweave_grid_snap", String(settings.gridSnap));
  localStorage.setItem("markweave_export_scale", String(settings.exportScale));
  localStorage.setItem("markweave_font_size", settings.fontSize);
  localStorage.setItem("markweave_line_height", settings.lineHeight);
  localStorage.setItem("markweave_body_latin_font", settings.bodyLatinFont);
  localStorage.setItem("markweave_body_cjk_font", settings.bodyCJKFont);
  localStorage.setItem("markweave_custom_body_latin", settings.customBodyLatin);
  localStorage.setItem("markweave_custom_body_cjk", settings.customBodyCJK);
  localStorage.setItem("markweave_mono_latin_font", settings.monoLatinFont);
  localStorage.setItem("markweave_mono_cjk_font", settings.monoCJKFont);
  localStorage.setItem("markweave_custom_mono_latin", settings.customMonoLatin);
  localStorage.setItem("markweave_custom_mono_cjk", settings.customMonoCJK);
  localStorage.setItem("markweave_default_export_policy", settings.exportPolicy);
  localStorage.setItem("markweave_theme", settings.theme);
  localStorage.setItem("markweave_language", settings.language);
  localStorage.setItem("markweave_editor_theme", settings.editorTheme);
  localStorage.setItem("markweave_image_align", settings.imageDefaultAlign);
  localStorage.setItem("markweave_image_asset_dir", sanitizeImageAssetDir(settings.imageAssetDir));
  localStorage.setItem("markweave_pdf_options", JSON.stringify(settings.pdf));
  localStorage.setItem("markweave_auto_pair", String(settings.autoPair));
  localStorage.setItem("markweave_smart_punctuation", String(settings.smartPunctuation));
  localStorage.setItem("markweave_indent_size", String(settings.indentSize));
  localStorage.setItem("markweave_line_ending", settings.lineEnding);
  localStorage.setItem("markweave_final_newline", String(settings.finalNewline));
  localStorage.setItem("markweave_autosave", JSON.stringify(settings.autoSave));
  localStorage.setItem("markweave_editor_behavior", JSON.stringify(settings.behavior));
  localStorage.setItem("markweave_markdown_syntax", JSON.stringify(settings.markdownSyntax));
  localStorage.setItem(
    "markweave_mineru",
    JSON.stringify({
      mode: settings.mineru.mode,
      cloud: {
        endpoint: settings.mineru.cloud.endpoint,
        // 只记录是否已配置，密钥本体在 safeStorage
        hasApiKey: settings.mineru.cloud.hasApiKey,
      },
      location: settings.mineru.location,
      cloudUploadConfirmed: settings.mineru.cloudUploadConfirmed,
    })
  );

  applySettings(settings);
}

/** 把编辑器行为设置应用到 DOM：拼写检查、代码换行等 */
function applyEditorBehavior(behavior: EditorBehaviorSettings) {
  // 拼写检查：正文可编辑区
  const editable = mountEl;
  if (editable) {
    editable.setAttribute("spellcheck", behavior.spellcheck ? "true" : "false");
  }

  // 代码块自动换行
  document.body.classList.toggle("code-wrap", behavior.codeWrap);

  // 自动链接由输入规则插件在运行时读取，这里只需持久化
}

/** 把语法开关写入解析器；变更后需重新解析当前文档才生效 */
function applyMarkdownSyntax(syntax: MarkdownSyntaxOptions) {
  setMarkdownSyntaxOptions(syntax);
}

function applyVisualSettings(
  settings: Pick<
    MarkWeaveSettings,
    | "theme"
    | "editorTheme"
    | "fontSize"
    | "lineHeight"
    | "bodyLatinFont"
    | "bodyCJKFont"
    | "customBodyLatin"
    | "customBodyCJK"
    | "monoLatinFont"
    | "monoCJKFont"
    | "customMonoLatin"
    | "customMonoCJK"
  >
) {
  const root = document.documentElement;
  root.style.setProperty("--editor-font-size", settings.fontSize);
  root.style.setProperty("--editor-line-height", settings.lineHeight);

  // 正文：西文候选在前、中文候选在后，最后只留一个 generic。
  // 浏览器按字形逐字回退，所以英文命中前面的西文字体，中文落到后面的中文字体。
  const bodyStack = [
    ...resolveFontFamilies("bodyLatin", settings.bodyLatinFont, settings.customBodyLatin),
    ...resolveFontFamilies("bodyCJK", settings.bodyCJKFont, settings.customBodyCJK),
    genericFor("bodyLatin"),
  ];
  root.style.setProperty("--editor-font-family", bodyStack.join(", "));

  const monoStack = [
    ...resolveFontFamilies("monoLatin", settings.monoLatinFont, settings.customMonoLatin),
    ...resolveFontFamilies("monoCJK", settings.monoCJKFont, settings.customMonoCJK),
    genericFor("monoLatin"),
  ];
  root.style.setProperty("--monospace", monoStack.join(", "));

  // 主题应用
  const wasNight = document.body.classList.contains("theme-night");
  const prefersDark = Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const effectiveTheme = resolveTheme(settings.theme, prefersDark);
  const isNight = effectiveTheme === "night";

  document.body.classList.toggle("theme-night", isNight);
  applyBuiltInTheme(effectiveEditorTheme(settings.editorTheme, isNight));
  btnToggleTheme.setAttribute("aria-pressed", String(isNight));
  btnToggleTheme.title = isNight ? "切换到日间模式" : "切换到夜间模式";
  getDesktopAPI()?.titleBar?.setDark(isNight);

  if (wasNight !== isNight) {
    window.dispatchEvent(new CustomEvent("theme-change"));
  }
}

function applySettings(settings: MarkWeaveSettings) {
  applyVisualSettings(settings);
  applyAutoSaveSettings(settings.autoSave);
  applyEditorBehavior(settings.behavior);
  applyMarkdownSyntax(settings.markdownSyntax);

  const api = getDesktopAPI();
  if (api && typeof api.setLanguage === "function") {
    void api.setLanguage(settings.language);
  }

  const previousMermaidTheme = currentMermaidThemePreference;
  currentMermaidThemePreference = settings.mermaidTheme;
  if (typeof localStorage !== "undefined") {
    localStorage.setItem("markweave_mermaid_theme", settings.mermaidTheme);
  }

  if (previousMermaidTheme !== settings.mermaidTheme) {
    window.dispatchEvent(
      new CustomEvent("markweave-mermaid-theme-change", { detail: settings.mermaidTheme })
    );
  }

  window.dispatchEvent(
    new CustomEvent("markweave-default-mode-change", { detail: { mode: settings.mermaidDefaultMode } })
  );
  window.dispatchEvent(
    new CustomEvent("markweave-settings-updated", { detail: settings })
  );
}

/**
 * 偏好设置面板 (Settings Modal)
 * 提供分类清晰的多 Tab 导航与丰富的图表、排版、主题、导出设置
 */
function openSettingsModal(initialTab = "charts", aiPart = "llm") {
  if (document.getElementById("settings-modal-overlay")) return;
  const currentSettings = loadSettings();

  const modalOverlay = document.createElement("div");
  modalOverlay.className = "ty-modal-overlay";
  modalOverlay.id = "settings-modal-overlay";

  modalOverlay.innerHTML = `
    <div class="ty-modal-card ty-settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-dialog-title">
      <div class="ty-modal-header ty-settings-header">
        <div class="ty-modal-title" id="settings-dialog-title">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <circle cx="12" cy="12" r="3"></circle>
            <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
          </svg>
          偏好设置
        </div>
        <button class="ty-modal-close" id="btn-close-settings-x" aria-label="关闭">&times;</button>
      </div>

      <div class="ty-settings-nav" id="settings-tabs-nav" role="tablist" aria-label="设置分类">
        <button class="ty-settings-tab-btn active" data-tab="charts">${workspaceIcon("Workflow").outerHTML}图表设置</button>
        <button class="ty-settings-tab-btn" data-tab="editor">${workspaceIcon("Type").outerHTML}字体排版</button>
        <button class="ty-settings-tab-btn" data-tab="appearance">${workspaceIcon("Palette").outerHTML}外观主题</button>
        <button class="ty-settings-tab-btn" data-tab="storage">${workspaceIcon("HardDrive").outerHTML}存储与导出</button>
        <button class="ty-settings-tab-btn" data-tab="ai">${workspaceIcon("Sparkles").outerHTML}AI 设置</button>
        <button class="ty-settings-tab-btn" data-tab="about">${workspaceIcon("Info").outerHTML}关于系统</button>
      </div>

      <div class="ty-modal-body ty-settings-body">
        <!-- Tab 1: 图表设置 -->
        <div class="ty-settings-panel active" id="tab-panel-charts">
          <div class="ty-settings-section-title">Mermaid 图表默认预览模式</div>
          <div class="ty-settings-section-desc">控制新加载或创建 Markdown 图表时的默认渲染引擎与交互体系</div>

          <div class="ty-export-options">
            <label class="ty-export-option-card ${currentSettings.mermaidDefaultMode === "custom" ? "selected" : ""}" id="setting-card-custom">
              <input type="radio" name="mermaid-default-mode" value="custom" ${currentSettings.mermaidDefaultMode === "custom" ? "checked" : ""} />
              <div class="ty-export-option-content">
                <div class="ty-export-option-title">
                  增强模式 <span class="ty-badge-recommended">默认推荐</span>
                </div>
                <div class="ty-export-option-desc">
                  展示 MarkWeave 独创样式与全部功能，支持拖拽排版、正交拐角圆弧/直角折线、箭头反转、行内修改连线文字等完整功能。
                </div>
              </div>
            </label>

            <label class="ty-export-option-card ${currentSettings.mermaidDefaultMode === "standard" ? "selected" : ""}" id="setting-card-standard">
              <input type="radio" name="mermaid-default-mode" value="standard" ${currentSettings.mermaidDefaultMode === "standard" ? "checked" : ""} />
              <div class="ty-export-option-content">
                <div class="ty-export-option-title">
                  兼容模式
                </div>
                <div class="ty-export-option-desc">
                  展示主流标准 Mermaid 样式，仅保留纵横向排布转换功能，保证与 GitHub、Typora 等平台预览完全一致。
                </div>
              </div>
            </label>
          </div>

          <div class="ty-settings-row" style="margin-top: 14px;">
            <div class="ty-settings-info">
              <span class="ty-settings-label">默认折线拐角风格</span>
              <span class="ty-settings-desc">新图表或未指定折线风格时的默认连线形态</span>
            </div>
            <select class="ty-settings-select" id="setting-select-curve" aria-label="默认折线拐角风格">
              <option value="step-round" ${currentSettings.mermaidDefaultCurve === "step-round" ? "selected" : ""}>正交圆角折线（推荐）</option>
              <option value="step" ${currentSettings.mermaidDefaultCurve === "step" ? "selected" : ""}>正交直角折线</option>
              <option value="basis" ${currentSettings.mermaidDefaultCurve === "basis" ? "selected" : ""}>平滑贝塞尔曲线</option>
              <option value="linear" ${currentSettings.mermaidDefaultCurve === "linear" ? "selected" : ""}>经典折线</option>
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">节点拖拽吸附网格</span>
              <span class="ty-settings-desc">拖拽节点时自动吸附对齐到 20px 网格，连线更规整</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-grid" ${currentSettings.gridSnap ? "checked" : ""} aria-label="节点拖拽吸附网格" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">预览图复制分辨率</span>
              <span class="ty-settings-desc">在预览模式下一键复制图片到剪贴板的分辨率倍数</span>
            </div>
            <select class="ty-settings-select" id="setting-select-scale" aria-label="预览图复制分辨率">
              <option value="1" ${currentSettings.exportScale === 1 ? "selected" : ""}>标准（1x / 72 DPI）</option>
              <option value="2" ${currentSettings.exportScale === 2 ? "selected" : ""}>高清（2x / 144 DPI，推荐）</option>
              <option value="3" ${currentSettings.exportScale === 3 ? "selected" : ""}>超清（3x / 216 DPI）</option>
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">Mermaid 主题</span>
              <span class="ty-settings-desc">设置 Mermaid 图表渲染色彩模式</span>
            </div>
            <select class="ty-settings-select" id="setting-select-mermaid-theme" aria-label="Mermaid 主题">
              <option value="auto" ${currentSettings.mermaidTheme === "auto" ? "selected" : ""}>跟随界面主题（默认）</option>
              <option value="light" ${currentSettings.mermaidTheme === "light" ? "selected" : ""}>始终浅色（夜间推荐）</option>
              <option value="dark" ${currentSettings.mermaidTheme === "dark" ? "selected" : ""}>始终深色</option>
            </select>
          </div>
        </div>

        <!-- Tab 2: 编辑排版 -->
        <div class="ty-settings-panel" id="tab-panel-editor">
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">正文字体大小</span>
              <span class="ty-settings-desc">主编辑区域段落与正文的渲染字号</span>
            </div>
            <select class="ty-settings-select" id="setting-select-font-size" aria-label="正文字体大小">
              <option value="14px" ${currentSettings.fontSize === "14px" ? "selected" : ""}>14px（紧凑）</option>
              <option value="15px" ${currentSettings.fontSize === "15px" ? "selected" : ""}>15px（较小）</option>
              <option value="16px" ${currentSettings.fontSize === "16px" ? "selected" : ""}>16px（默认推荐）</option>
              <option value="18px" ${currentSettings.fontSize === "18px" ? "selected" : ""}>18px（较大）</option>
              <option value="20px" ${currentSettings.fontSize === "20px" ? "selected" : ""}>20px（演示）</option>
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">正文行间距</span>
              <span class="ty-settings-desc">段落文字的垂直行高比例</span>
            </div>
            <select class="ty-settings-select" id="setting-select-line-height" aria-label="正文行间距">
              <option value="1.5" ${currentSettings.lineHeight === "1.5" ? "selected" : ""}>1.5（紧凑）</option>
              <option value="1.65" ${currentSettings.lineHeight === "1.65" ? "selected" : ""}>1.65（标准推荐）</option>
              <option value="1.8" ${currentSettings.lineHeight === "1.8" ? "selected" : ""}>1.8（宽松）</option>
              <option value="2.0" ${currentSettings.lineHeight === "2.0" ? "selected" : ""}>2.0（双倍）</option>
            </select>
          </div>

          <div class="ty-settings-section-title">正文字体</div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">正文 · 西文</span>
              <span class="ty-settings-desc">英文字母与数字使用的字体</span>
            </div>
            <select class="ty-settings-select" id="setting-select-body-latin" aria-label="正文 · 西文">
              ${BODY_LATIN_FONTS.map(
                (font) =>
                  `<option value="${font.id}" ${
                    currentSettings.bodyLatinFont === font.id ? "selected" : ""
                  }>${font.label}</option>`
              ).join("")}
            </select>
          </div>

          <div class="ty-settings-row" id="row-custom-body-latin" style="display: ${
            currentSettings.bodyLatinFont === "custom" ? "flex" : "none"
          };">
            <div class="ty-settings-info">
              <span class="ty-settings-label">自定义西文字体</span>
              <span class="ty-settings-desc">填写本机已安装的字体名，可用逗号分隔多个候选</span>
            </div>
            <input class="ty-settings-input ty-settings-input-wide" type="text" id="setting-input-body-latin"
              placeholder="例如：EB Garamond, Garamond"
              value="${currentSettings.customBodyLatin.replace(/"/g, "&quot;")}" aria-label="自定义西文字体" />
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">正文 · 中文</span>
              <span class="ty-settings-desc">中文字符使用的字体，与西文独立</span>
            </div>
            <select class="ty-settings-select" id="setting-select-body-cjk" aria-label="正文 · 中文">
              ${BODY_CJK_FONTS.map(
                (font) =>
                  `<option value="${font.id}" ${
                    currentSettings.bodyCJKFont === font.id ? "selected" : ""
                  }>${font.label}</option>`
              ).join("")}
            </select>
          </div>

          <div class="ty-settings-row" id="row-custom-body-cjk" style="display: ${
            currentSettings.bodyCJKFont === "custom" ? "flex" : "none"
          };">
            <div class="ty-settings-info">
              <span class="ty-settings-label">自定义中文字体</span>
              <span class="ty-settings-desc">填写本机已安装的中文字体名</span>
            </div>
            <input class="ty-settings-input ty-settings-input-wide" type="text" id="setting-input-body-cjk"
              placeholder="例如：Source Han Sans SC"
              value="${currentSettings.customBodyCJK.replace(/"/g, "&quot;")}" aria-label="自定义中文字体" />
          </div>

          <div class="ty-settings-section-title" style="margin-top: 18px;">代码字体</div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">代码 · 西文</span>
              <span class="ty-settings-desc">代码块中英文代码使用的等宽字体</span>
            </div>
            <select class="ty-settings-select" id="setting-select-mono-latin" aria-label="代码 · 西文">
              ${MONO_LATIN_FONTS.map(
                (font) =>
                  `<option value="${font.id}" ${
                    currentSettings.monoLatinFont === font.id ? "selected" : ""
                  }>${font.label}</option>`
              ).join("")}
            </select>
          </div>

          <div class="ty-settings-row" id="row-custom-mono-latin" style="display: ${
            currentSettings.monoLatinFont === "custom" ? "flex" : "none"
          };">
            <div class="ty-settings-info">
              <span class="ty-settings-label">自定义代码西文字体</span>
              <span class="ty-settings-desc">填写本机已安装的等宽字体名</span>
            </div>
            <input class="ty-settings-input ty-settings-input-wide" type="text" id="setting-input-mono-latin"
              placeholder="例如：JetBrains Mono"
              value="${currentSettings.customMonoLatin.replace(/"/g, "&quot;")}" aria-label="自定义代码西文字体" />
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">代码 · 中文</span>
              <span class="ty-settings-desc">代码块中注释等中文字符使用的字体</span>
            </div>
            <select class="ty-settings-select" id="setting-select-mono-cjk" aria-label="代码 · 中文">
              ${MONO_CJK_FONTS.map(
                (font) =>
                  `<option value="${font.id}" ${
                    currentSettings.monoCJKFont === font.id ? "selected" : ""
                  }>${font.label}</option>`
              ).join("")}
            </select>
          </div>

          <div class="ty-settings-row" id="row-custom-mono-cjk" style="display: ${
            currentSettings.monoCJKFont === "custom" ? "flex" : "none"
          };">
            <div class="ty-settings-info">
              <span class="ty-settings-label">自定义代码中文字体</span>
              <span class="ty-settings-desc">填写本机已安装的中文等宽字体名</span>
            </div>
            <input class="ty-settings-input ty-settings-input-wide" type="text" id="setting-input-mono-cjk"
              placeholder="例如：Sarasa Mono SC"
              value="${currentSettings.customMonoCJK.replace(/"/g, "&quot;")}" aria-label="自定义代码中文字体" />
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">自动配对括号与引号</span>
              <span class="ty-settings-desc">输入 ( [ { 与引号时自动补全右半部分</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-autopair" ${currentSettings.autoPair ? "checked" : ""} aria-label="自动配对括号与引号" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">智能标点</span>
              <span class="ty-settings-desc">输入时把 -- 与 --- 转换为短横线/长横线</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-smartpunct" ${currentSettings.smartPunctuation ? "checked" : ""} aria-label="智能标点" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">列表与引用缩进</span>
              <span class="ty-settings-desc">保存时使用的缩进空格数</span>
            </div>
            <select class="ty-settings-select" id="setting-select-indent" aria-label="列表与引用缩进">
              <option value="2" ${currentSettings.indentSize === 2 ? "selected" : ""}>2 空格（默认）</option>
              <option value="3" ${currentSettings.indentSize === 3 ? "selected" : ""}>3 空格</option>
              <option value="4" ${currentSettings.indentSize === 4 ? "selected" : ""}>4 空格</option>
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">行尾符</span>
              <span class="ty-settings-desc">保存文件时使用的换行风格</span>
            </div>
            <select class="ty-settings-select" id="setting-select-line-ending" aria-label="行尾符">
              <option value="lf" ${currentSettings.lineEnding === "lf" ? "selected" : ""}>LF (Unix)</option>
              <option value="crlf" ${currentSettings.lineEnding === "crlf" ? "selected" : ""}>CRLF (Windows)</option>
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">保存时保留末尾换行</span>
              <span class="ty-settings-desc">保证文件以换行结尾（推荐）</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-finalnewline" ${currentSettings.finalNewline ? "checked" : ""} aria-label="保存时保留末尾换行" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-section-title" style="margin-top: 18px;">编辑行为</div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">拼写检查</span>
              <span class="ty-settings-desc">正文中拼错的单词显示波浪下划线</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-spellcheck" ${currentSettings.behavior.spellcheck ? "checked" : ""} aria-label="拼写检查" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">代码块自动换行</span>
              <span class="ty-settings-desc">长代码行折行显示，而不是横向滚动</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-codewrap" ${currentSettings.behavior.codeWrap ? "checked" : ""} aria-label="代码块自动换行" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">手指绘图</span>
              <span class="ty-settings-desc">开启后单指可在正文落墨；关闭时手指只用于滚动与选择（笔始终可写）</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-touchdraw" ${currentSettings.behavior.touchDraw ? "checked" : ""} aria-label="手指绘图" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">恢复上次会话</span>
              <span class="ty-settings-desc">启动时打开上次的文档与光标位置</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-restore" ${currentSettings.behavior.restoreSession ? "checked" : ""} aria-label="恢复上次会话" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">图片默认对齐</span>
              <span class="ty-settings-desc">插入图片时的默认对齐方式；单张图片可在右键菜单里单独调整</span>
            </div>
            <select class="ty-settings-select" id="setting-select-image-align" aria-label="图片默认对齐">
              <option value="center" ${currentSettings.imageDefaultAlign === "center" ? "selected" : ""}>居中（推荐）</option>
              <option value="left" ${currentSettings.imageDefaultAlign === "left" ? "selected" : ""}>左对齐</option>
              <option value="right" ${currentSettings.imageDefaultAlign === "right" ? "selected" : ""}>右对齐</option>
            </select>
          </div>

          <div class="ty-settings-section-title" style="margin-top: 18px;">Markdown 语法</div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">单个换行视为换行</span>
              <span class="ty-settings-desc">开启后段落内换行直接断行；关闭时需空行才分段</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-softbreak" ${currentSettings.markdownSyntax.softBreaksAsHardBreaks ? "checked" : ""} aria-label="单个换行视为换行" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">自动识别网址</span>
              <span class="ty-settings-desc">把裸网址自动转成可点击链接</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-syntax-autolink" ${currentSettings.markdownSyntax.autoLink ? "checked" : ""} aria-label="自动识别网址" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-preview-box">
            <div class="ty-settings-preview-tag">实时排版预览（调整上方字号、行距或字体后即时生效，取消自动回滚）</div>
            <div>MarkWeave 即时排版演示：兼顾中文阅读节奏与英文技术术语，例如 <code>const theme = "MarkWeave";</code>。</div>
          </div>
        </div>

        <!-- Tab 3: 外观主题 -->
        <div class="ty-settings-panel" id="tab-panel-appearance">
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">界面主题模式</span>
              <span class="ty-settings-desc">选择编辑器的色彩外观风格</span>
            </div>
            <select class="ty-settings-select" id="setting-select-theme" aria-label="界面主题模式">
              <option value="light" ${currentSettings.theme === "light" ? "selected" : ""}>浅色明亮</option>
              <option value="night" ${currentSettings.theme === "night" ? "selected" : ""}>夜间深色</option>
              <option value="system" ${currentSettings.theme === "system" ? "selected" : ""}>跟随系统</option>
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">排版主题</span>
              <span class="ty-settings-desc">排版主题与界面明暗不匹配时暂用经典排版，切回后自动恢复。</span>
            </div>
            <select class="ty-settings-select" id="setting-select-editor-theme" aria-label="排版主题">
              ${getAllThemes()
                .map(
                  (theme) =>
                    `<option value="${theme.id}" ${
                      currentSettings.editorTheme === theme.id ? "selected" : ""
                    }>${theme.label}${theme.custom ? "（自定义）" : ""}</option>`
                )
                .join("")}
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">菜单栏语言</span>
              <span class="ty-settings-desc">设置桌面原生菜单栏语言（Web 端不受影响）</span>
            </div>
            <select class="ty-settings-select" id="setting-select-language" aria-label="菜单栏语言">
              <option value="zh" ${currentSettings.language === "zh" ? "selected" : ""}>中文（默认）</option>
              <option value="en" ${currentSettings.language === "en" ? "selected" : ""}>英文</option>
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">自定义主题文件夹</span>
              <span class="ty-settings-desc">将 .css 主题文件放入该目录后，会出现在上方的“排版主题”列表中</span>
            </div>
            <button class="ty-settings-action" id="setting-btn-themes-folder" ${getDesktopAPI()?.openThemesFolder ? "" : "disabled"}>
              打开主题目录
            </button>
          </div>

          <div class="ty-settings-preview-box">
            <div class="ty-settings-preview-tag">实时主题预览（切换外观模式或排版主题后即时对比画布配色与字形）</div>
            <div>配色示例：正文文字、<code>行内代码</code> 与高亮对比度会同步更新。</div>
          </div>
        </div>

        <!-- Tab 4: 存储与导出 -->
        <div class="ty-settings-panel" id="tab-panel-storage">
          <div class="ty-settings-section-title" style="margin-top: 18px;">自动保存</div>
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">自动保存模式</span>
              <span class="ty-settings-desc">默认关闭；开启后按下方方式自动写回原文件</span>
            </div>
            <select class="ty-settings-select" id="setting-select-autosave-mode" aria-label="自动保存模式">
              <option value="off" ${currentSettings.autoSave.mode === "off" ? "selected" : ""}>关闭（手动保存）</option>
              <option value="onChange" ${currentSettings.autoSave.mode === "onChange" ? "selected" : ""}>每次修改后</option>
              <option value="interval" ${currentSettings.autoSave.mode === "interval" ? "selected" : ""}>按固定间隔</option>
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">自动保存间隔</span>
              <span class="ty-settings-desc">选择「按固定间隔」时生效，单位分钟</span>
            </div>
            <input class="ty-settings-input" type="number" id="setting-input-autosave-interval"
              min="1" max="120" step="1" value="${currentSettings.autoSave.intervalMinutes}" aria-label="自动保存间隔" />
          </div>

          <div class="ty-settings-section-title" style="margin-top: 18px;">绘图与绑定备份位置</div>
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">默认 .mw 文件存储位置</span>
              <span class="ty-settings-desc">新建或另存为独立 .mw 绘图文档时的默认目录，避免散落在 .md 文档同级目录中被误删；留空使用应用默认目录</span>
            </div>
            <div class="ty-settings-inline ty-settings-storage-inline">
              <input class="ty-settings-input ty-settings-input-wide" type="text" id="setting-input-default-mw-dir"
                placeholder="${escapeHtml(desktopStorageConfig?.defaults.defaultMwDir ?? "应用数据目录/mw-documents")}"
                value="${escapeHtml(desktopStorageConfig?.customDefaultMwDir ?? "")}"
                aria-label="默认 .mw 文件存储位置" />
              <button type="button" class="ty-settings-action" id="setting-btn-default-mw-dir" ${getDesktopAPI()?.chooseDirectory ? "" : "disabled"}>选择…</button>
              <button type="button" class="ty-settings-action" id="setting-btn-open-mw-dir" ${getDesktopAPI()?.openStorageDirectory ? "" : "disabled"} title="在资源管理器中打开目录">打开</button>
              <button type="button" class="ty-settings-action" id="setting-btn-reset-mw-dir" title="恢复应用默认存储目录">默认</button>
            </div>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">墨迹与历史备份绑定目录</span>
              <span class="ty-settings-desc">统一存放各 .md 文档的墨迹伴生文件与历史恢复快照（按文档路径哈希独立建夹并写入 binding.json，不再在 .md 同级生成 .markweave-history）；旧版遗留数据仍自动兼容读取</span>
            </div>
            <div class="ty-settings-inline ty-settings-storage-inline">
              <input class="ty-settings-input ty-settings-input-wide" type="text" id="setting-input-history-dir"
                placeholder="${escapeHtml(desktopStorageConfig?.defaults.backupDir ?? "应用数据目录/document-backups")}"
                value="${escapeHtml(desktopStorageConfig?.customBackupDir || currentSettings.autoSave.historyDir)}"
                aria-label="墨迹与历史备份绑定目录" />
              <button type="button" class="ty-settings-action" id="setting-btn-history-dir" ${getDesktopAPI()?.chooseDirectory ? "" : "disabled"}>选择…</button>
              <button type="button" class="ty-settings-action" id="setting-btn-open-history-dir" ${getDesktopAPI()?.openStorageDirectory ? "" : "disabled"} title="在资源管理器中打开目录">打开</button>
              <button type="button" class="ty-settings-action" id="setting-btn-reset-history-dir" title="恢复应用默认存储目录">默认</button>
            </div>
          </div>

          <div class="ty-settings-section-title" style="margin-top: 18px;">保存与恢复</div>
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">保留草稿与历史版本</span>
              <span class="ty-settings-desc">随时把当前编辑内容镜像到绑定备份目录，崩溃或误操作后可恢复；与自动保存开关无关，默认开启</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-history" ${currentSettings.autoSave.historyEnabled ? "checked" : ""} aria-label="保留草稿与历史版本" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">快照总份数</span>
              <span class="ty-settings-desc">第 1 份是当前草稿，其余是可回退的历史版本；文件总数始终不超过这个值</span>
            </div>
            <input class="ty-settings-input" type="number" id="setting-input-history-max"
              min="1" max="20" step="1" value="${currentSettings.autoSave.maxHistory}" aria-label="快照总份数" />
          </div>

          <div class="ty-settings-section-title" style="margin-top: 18px;">图片与媒体归档</div>
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">图片归档子目录</span>
              <span class="ty-settings-desc">在已保存文档中粘贴或拖入图片时，自动保存到文档同级的该相对目录并插入相对路径，默认 assets。</span>
            </div>
            <input class="ty-settings-input" type="text" id="setting-input-image-asset-dir"
              placeholder="assets" value="${escapeHtml(currentSettings.imageAssetDir)}" aria-label="图片归档子目录" />
          </div>

          <div class="ty-settings-section-title" style="margin-top: 18px;">导出</div>
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">导出 Markdown 默认行为</span>
              <span class="ty-settings-desc">导出含 MarkWeave 排版图表时的默认处理机制</span>
            </div>
            <select class="ty-settings-select" id="setting-select-export-policy" aria-label="导出 Markdown 默认行为">
              <option value="ask" ${currentSettings.exportPolicy === "ask" ? "selected" : ""}>每次弹出选择（推荐）</option>
              <option value="markweave" ${currentSettings.exportPolicy === "markweave" ? "selected" : ""}>保留增强排版</option>
              <option value="compatible" ${currentSettings.exportPolicy === "compatible" ? "selected" : ""}>清洗为兼容语法</option>
            </select>
          </div>

          <div class="ty-settings-section-title" style="margin-top: 18px;">PDF 导出</div>
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">纸张尺寸</span>
              <span class="ty-settings-desc">导出 PDF 时使用的页面大小</span>
            </div>
            <select class="ty-settings-select" id="setting-select-paper" aria-label="纸张尺寸">
              ${(["A4", "A3", "Letter", "Legal", "Tabloid"] as const)
                .map(
                  (size) =>
                    `<option value="${size}" ${
                      currentSettings.pdf.paper === size ? "selected" : ""
                    }>${size}</option>`
                )
                .join("")}
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">横向排版</span>
              <span class="ty-settings-desc">以横向纸张导出</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-pdf-landscape" ${
                currentSettings.pdf.landscape ? "checked" : ""
              } aria-label="横向排版" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">打印背景色</span>
              <span class="ty-settings-desc">保留代码块、表头与高亮的底色</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-pdf-background" ${
                currentSettings.pdf.printBackground ? "checked" : ""
              } aria-label="打印背景色" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>
        </div>

        <!-- Tab 5: 关于系统 -->
        <div class="ty-settings-panel" id="tab-panel-ai">
          <details class="mw-ai-preference" data-ai-part="llm" open>
            <summary>语言模型</summary>
            <div id="setting-llm" class="mw-ai-preference-body"></div>
          </details>
          <details class="mw-ai-preference" data-ai-part="embedding">
            <summary>语义检索 · 嵌入模型</summary>
            <div id="setting-embedding" class="mw-ai-preference-body"></div>
          </details>
          <details class="mw-ai-preference" data-ai-part="pdf">
            <summary>PDF 解析（MinerU）</summary>
            <div class="mw-ai-preference-body">
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">默认解析模式</span>
              <span class="ty-settings-desc">本地无需网络与费用；云端需要 API Key，速度更快</span>
            </div>
            <select class="ty-settings-select" id="setting-select-mineru-mode" aria-label="默认解析模式">
              <option value="local" ${currentSettings.mineru.mode === "local" ? "selected" : ""}>本地解析</option>
              <option value="cloud" ${currentSettings.mineru.mode === "cloud" ? "selected" : ""}>云端 API</option>
            </select>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">本地环境状态</span>
              <span class="ty-settings-desc">首次使用需安装 MinerU 并下载模型</span>
            </div>
            <div class="ty-settings-inline">
              <span class="ty-mineru-status" id="mineru-local-status" aria-live="polite">检查中…</span>
              <button class="ty-settings-action" id="btn-mineru-detect">重新检测</button>
            </div>
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">云端 API Key</span>
              <span class="ty-settings-desc">密钥加密保存在本机，不会写入文档或配置</span>
            </div>
            <div class="ty-settings-inline">
              <span class="ty-mineru-status" id="mineru-key-status" aria-live="polite">未配置</span>
              <input class="ty-settings-input" type="password" id="setting-input-mineru-key"
                placeholder="粘贴 API Key" aria-label="MinerU 云端 API Key" autocomplete="off" />
              <button class="ty-settings-action" id="btn-mineru-save-key">保存</button>
              <button class="ty-settings-action" id="btn-mineru-test-key">测试连接</button>
              <button class="ty-settings-action" id="btn-mineru-clear-key">清除</button>
            </div>
          </div>

          <div class="ty-settings-section-title" style="margin-top: 18px;">解析结果存放位置</div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">保存位置</span>
              <span class="ty-settings-desc">解析完成后自动保存，不打断当前操作</span>
            </div>
            <select class="ty-settings-select" id="setting-select-mineru-location" aria-label="解析结果保存位置">
              ${(["same-as-pdf", "fixed-folder", "same-as-note", "subfolder-of-note"] as OutputLocationMode[])
                .map(
                  (mode) =>
                    `<option value="${mode}" ${
                      currentSettings.mineru.location.mode === mode ? "selected" : ""
                    }>${LOCATION_MODE_LABELS[mode]}</option>`
                )
                .join("")}
            </select>
          </div>

          <div class="ty-settings-row" id="row-mineru-fixed" style="display: ${
            currentSettings.mineru.location.mode === "fixed-folder" ? "flex" : "none"
          };">
            <div class="ty-settings-info">
              <span class="ty-settings-label">固定文件夹</span>
              <span class="ty-settings-desc">所有解析结果都保存到这里</span>
            </div>
            <div class="ty-settings-inline">
              <input class="ty-settings-input ty-settings-input-wide" type="text" id="setting-input-mineru-folder"
                placeholder="D:/parsed" aria-label="固定文件夹"
                value="${currentSettings.mineru.location.fixedFolder.replace(/"/g, "&quot;")}" />
              <button class="ty-settings-action" id="btn-mineru-folder">选择…</button>
            </div>
          </div>

          <div class="ty-settings-row" id="row-mineru-subfolder" style="display: ${
            currentSettings.mineru.location.mode === "subfolder-of-note" ? "flex" : "none"
          };">
            <div class="ty-settings-info">
              <span class="ty-settings-label">子文件夹名称</span>
              <span class="ty-settings-desc">在笔记所在目录下创建的子目录</span>
            </div>
            <input class="ty-settings-input" type="text" id="setting-input-mineru-subfolder"
              aria-label="子文件夹名称"
              value="${currentSettings.mineru.location.subfolderName.replace(/"/g, "&quot;")}" />
          </div>

          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">每次解析后询问保存位置</span>
              <span class="ty-settings-desc">开启后每次解析完成都会弹出保存对话框</span>
            </div>
            <label class="ty-settings-toggle">
              <input type="checkbox" id="setting-toggle-mineru-ask" ${currentSettings.mineru.location.askEachTime ? "checked" : ""} aria-label="每次解析后询问保存位置" />
              <span class="ty-toggle-slider"></span>
            </label>
          </div>

            </div>
          </details>
        </div>

        <!-- Tab 6: 关于系统 -->
        <div class="ty-settings-panel" id="tab-panel-about">
          <section class="mw-about" aria-labelledby="mw-about-name">
            <div class="mw-about-brand">
              <img src="./favicon.svg" width="42" height="42" alt="" />
              <h2 id="mw-about-name">MarkWeave</h2>
              <span id="about-version">v${PACKAGE_VERSION}</span>
            </div>
            <p class="mw-about-lead">本地优先的 Markdown 写作与文献阅读工作区</p>
            <ul>
              <li>${workspaceIcon("FileText").outerHTML}<span><strong>读论文</strong>　对照中英文 PDF，按语境翻译术语，悬停编号查看图表和引文。</span></li>
              <li>${workspaceIcon("Workflow").outerHTML}<span><strong>写笔记</strong>　在正文中编辑公式与表格，拖动 Mermaid 和 UML 图形，手写批注。</span></li>
              <li>${workspaceIcon("Sparkles").outerHTML}<span><strong>整理成果</strong>　离线搜索本地笔记，用 AI 助手核对资料，导出 HTML 或 PDF。</span></li>
            </ul>
            <div class="mw-about-actions">
              <a href="https://github.com/ZFHNB/MarkWeave/tree/main/examples/three-minute" target="_blank" rel="noopener noreferrer" class="ty-btn ty-btn-primary">三分钟演示示例</a>
              <a href="https://github.com/ZFHNB/MarkWeave" target="_blank" rel="noopener noreferrer" class="ty-btn">GitHub 仓库</a>
            </div>
          </section>

          <div class="ty-settings-section-title" style="margin-top: 20px;">更新</div>
          <div class="ty-settings-row">
            <div class="ty-settings-info">
              <span class="ty-settings-label">检查更新</span>
              <span class="ty-settings-desc">查询是否有新版本可用</span>
            </div>
            <div class="ty-settings-inline">
              <span class="ty-update-status" id="update-status" aria-live="polite"></span>
              <button class="ty-settings-action" id="btn-check-update">检查更新</button>
            </div>
          </div>
        </div>
      </div>

      <div class="ty-modal-footer">
        <button class="ty-btn" id="btn-cancel-settings">取消</button>
        <button class="ty-btn ty-btn-primary" id="btn-save-settings">保存并应用</button>
      </div>
    </div>
  `;

  document.body.appendChild(modalOverlay);

  // Tab 切换交互
  const tabBtns = modalOverlay.querySelectorAll<HTMLButtonElement>(".ty-settings-tab-btn");
  const tabPanels = modalOverlay.querySelectorAll<HTMLElement>(".ty-settings-panel");
  let tooltipController: TooltipController | undefined;
  type AiBinding = { validate: () => boolean; save: () => Promise<boolean>; destroy: () => void };
  let aiBindings: Promise<AiBinding[]> | undefined;
  function loadAiSettings(): Promise<AiBinding[]> {
    return aiBindings ??= (async () => {
      const [llm, embedding] = await Promise.all([
        import("./ai/qoder/model-settings"), import("./ai/qoder/embedding-preferences"),
      ]);
      if (!modalOverlay.isConnected) return [];
      const modelHost = modalOverlay.querySelector<HTMLElement>("#setting-llm")!;
      modelHost.innerHTML = llm.modelSettingsMarkup();
      const bindings = await Promise.all([
        llm.bindModelSettings(modelHost),
        embedding.bindEmbeddingSettings(modalOverlay.querySelector<HTMLElement>("#setting-embedding")!),
      ]);
      if (!modalOverlay.isConnected) {
        bindings.forEach((binding) => binding.destroy());
      } else {
        tooltipController?.refresh();
      }
      return bindings;
    })();
  }
  function switchTab(target: string): void {
    if (!modalOverlay.querySelector(`.ty-settings-tab-btn.active[data-tab="${target}"]`)) {
      modalOverlay.querySelector<HTMLElement>(".ty-settings-body")!.scrollTop = 0;
    }
    tabBtns.forEach((button) => {
      const active = button.dataset.tab === target;
      button.classList.toggle("active", active);
      button.tabIndex = active ? 0 : -1;
      button.setAttribute("aria-selected", String(active));
    });
    tabPanels.forEach((panel) => panel.classList.toggle("active", panel.id === `tab-panel-${target}`));
    if (target === "ai") void loadAiSettings().catch(() => {
      modalOverlay.querySelector("#setting-llm")!.textContent = "无法加载模型设置。";
    });
  }
  tabBtns.forEach((button, index) => {
    const name = button.dataset.tab!;
    button.id = "settings-tab-" + name;
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", "tab-panel-" + name);
    const panel = modalOverlay.querySelector<HTMLElement>("#tab-panel-" + name)!;
    panel.setAttribute("role", "tabpanel");
    panel.setAttribute("aria-labelledby", button.id);
    button.addEventListener("click", () => switchTab(name));
    button.addEventListener("keydown", (event) => {
      let next: number;
      switch (event.key) {
        case "ArrowDown": case "ArrowRight": next = (index + 1) % tabBtns.length; break;
        case "ArrowUp": case "ArrowLeft": next = (index + tabBtns.length - 1) % tabBtns.length; break;
        case "Home": next = 0; break;
        case "End": next = tabBtns.length - 1; break;
        default: return;
      }
      event.preventDefault();
      switchTab(tabBtns[next].dataset.tab!);
      tabBtns[next].focus();
    });
  });
  switchTab(initialTab);
  if (initialTab === "ai") modalOverlay.querySelectorAll<HTMLDetailsElement>("[data-ai-part]")
    .forEach((section) => { section.open = section.dataset.aiPart === aiPart; });

  const cardCustom = modalOverlay.querySelector("#setting-card-custom") as HTMLElement;
  const cardStandard = modalOverlay.querySelector("#setting-card-standard") as HTMLElement;
  const radioCustom = cardCustom?.querySelector("input") as HTMLInputElement;
  const radioStandard = cardStandard?.querySelector("input") as HTMLInputElement;

  cardCustom?.addEventListener("click", () => {
    if (radioCustom) radioCustom.checked = true;
    cardCustom.classList.add("selected");
    cardStandard?.classList.remove("selected");
  });

  cardStandard?.addEventListener("click", () => {
    if (radioStandard) radioStandard.checked = true;
    cardStandard.classList.add("selected");
    cardCustom?.classList.remove("selected");
  });

  // 说明文字收进问号标的二级提示，保持面板简洁
  tooltipController = enhanceSettingsDescriptions(modalOverlay);

  // 记录打开前的焦点，关闭后归还，保证键盘用户不会丢失位置
  const previouslyFocused = document.activeElement as HTMLElement | null;

  // 有没有动过设置：Esc / 点遮罩这类"直接丢弃"的关闭方式要提醒一句，
  // 否则用户改了半天以为已经生效。
  let settingsDirty = false;
  let savingSettings = false;
  let settingsCommitted = false;
  const markSettingsDirty = () => {
    settingsDirty = true;
  };
  modalOverlay.addEventListener("input", markSettingsDirty, true);
  modalOverlay.addEventListener("change", markSettingsDirty, true);
  modalOverlay.addEventListener("click", (event) => {
    // 卡片式单选项（增强/兼容模式、导出格式）没有触发 input/change
    if ((event.target as HTMLElement | null)?.closest(".ty-export-option-card")) {
      markSettingsDirty();
    }
  });

  const readPreviewVisualSettings = () => {
    const readVal = (selector: string) =>
      (modalOverlay.querySelector(selector) as HTMLInputElement | HTMLSelectElement | null)?.value || "";
    return {
      theme: ((readVal("#setting-select-theme") || currentSettings.theme) as MarkWeaveSettings["theme"]),
      editorTheme: normalizeThemeId(readVal("#setting-select-editor-theme") || currentSettings.editorTheme),
      fontSize: readVal("#setting-select-font-size") || currentSettings.fontSize,
      lineHeight: readVal("#setting-select-line-height") || currentSettings.lineHeight,
      bodyLatinFont: normalizeFontIdForGroup("bodyLatin", readVal("#setting-select-body-latin")),
      bodyCJKFont: normalizeFontIdForGroup("bodyCJK", readVal("#setting-select-body-cjk")),
      customBodyLatin: readVal("#setting-input-body-latin"),
      customBodyCJK: readVal("#setting-input-body-cjk"),
      monoLatinFont: normalizeFontIdForGroup("monoLatin", readVal("#setting-select-mono-latin")),
      monoCJKFont: normalizeFontIdForGroup("monoCJK", readVal("#setting-select-mono-cjk")),
      customMonoLatin: readVal("#setting-input-mono-latin"),
      customMonoCJK: readVal("#setting-input-mono-cjk"),
    };
  };

  const closeModal = () => {
    if (!settingsCommitted) {
      applyVisualSettings(currentSettings);
    }
    void aiBindings?.then((bindings) => bindings.forEach((binding) => binding.destroy())).catch(() => {});
    tooltipController?.destroy();
    modalOverlay.remove();
    document.removeEventListener("keydown", onDialogKeyDown, true);
    previouslyFocused?.focus?.();
  };

  /** 有未保存改动时先确认，避免静默丢弃 */
  const requestClose = async () => {
    if (savingSettings) return;
    if (!settingsDirty) {
      closeModal();
      return;
    }
    const discard = await confirmDialog("设置还没有保存，确定要放弃这些修改吗？", {
      title: "放弃修改",
      confirmLabel: "放弃",
      cancelLabel: "继续编辑",
      danger: true,
    });
    if (discard) closeModal();
  };

  /** Esc 关闭 + Tab 焦点循环，避免焦点跑出弹窗 */
  const onDialogKeyDown = (event: KeyboardEvent) => {
    if (Array.from(document.querySelectorAll(".ty-modal-overlay")).at(-1) !== modalOverlay) return;
    if (event.key === "Escape") {
      event.preventDefault();
      void requestClose();
      return;
    }
    if (event.key !== "Tab") return;

    const focusables = modalOverlay.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    );
    if (focusables.length === 0) return;

    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;

    if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    }
  };

  document.addEventListener("keydown", onDialogKeyDown, true);

  // 打开后把焦点移到第一个可聚焦控件
  requestAnimationFrame(() => {
    const firstControl = modalOverlay.querySelector<HTMLElement>(
      'button, input, select, textarea'
    );
    firstControl?.focus();
  });

  modalOverlay.querySelector("#btn-close-settings-x")?.addEventListener("click", () => {
    void requestClose();
  });

  // 字体选择切换到「自定义」时显示输入框
  const bindCustomFontToggle = (selectId: string, rowId: string) => {
    const select = modalOverlay.querySelector<HTMLSelectElement>(selectId);
    const row = modalOverlay.querySelector<HTMLElement>(rowId);
    select?.addEventListener("change", () => {
      if (row) row.style.display = select.value === "custom" ? "flex" : "none";
    });
  };
  bindCustomFontToggle("#setting-select-body-latin", "#row-custom-body-latin");
  bindCustomFontToggle("#setting-select-body-cjk", "#row-custom-body-cjk");
  bindCustomFontToggle("#setting-select-mono-latin", "#row-custom-mono-latin");
  bindCustomFontToggle("#setting-select-mono-cjk", "#row-custom-mono-cjk");

  /* ---- MinerU 交互 ---- */

  const mineruLocalStatus = modalOverlay.querySelector<HTMLElement>("#mineru-local-status");
  const mineruKeyStatus = modalOverlay.querySelector<HTMLElement>("#mineru-key-status");

  const refreshLocalStatus = async () => {
    const api = getDesktopAPI();
    if (!api?.mineruDetectLocal) {
      if (mineruLocalStatus) mineruLocalStatus.textContent = "仅桌面版支持";
      return;
    }
    if (mineruLocalStatus) mineruLocalStatus.textContent = "检查中…";
    const info = await api.mineruDetectLocal();
    if (mineruLocalStatus) {
      mineruLocalStatus.textContent = info.available
        ? `就绪：${info.command}${info.version ? " " + info.version : ""}`
        : "未就绪（未检测到本地命令）";
      mineruLocalStatus.dataset.state = info.available ? "ok" : "warn";
      mineruLocalStatus.title = info.detail;
    }
  };

  const refreshKeyStatus = async () => {
    const api = getDesktopAPI();
    if (!api?.mineruLoadKey) {
      if (mineruKeyStatus) mineruKeyStatus.textContent = "仅桌面版支持";
      return;
    }
    const loaded = await api.mineruLoadKey();
    if (mineruKeyStatus) {
      if (!loaded.present) {
        mineruKeyStatus.textContent = "未配置";
        mineruKeyStatus.dataset.state = "warn";
      } else if (loaded.source === "env") {
        mineruKeyStatus.textContent = `环境变量 ${loaded.masked ?? ""}`;
        mineruKeyStatus.dataset.state = "ok";
      } else {
        mineruKeyStatus.textContent = `已保存 ${loaded.masked ?? ""}`;
        mineruKeyStatus.dataset.state = "ok";
      }
      if (loaded.error) {
        mineruKeyStatus.textContent = `读取失败（${loaded.error}）`;
        mineruKeyStatus.dataset.state = "error";
      }
    }
  };

  void refreshLocalStatus();
  void refreshKeyStatus();

  modalOverlay.querySelector("#btn-mineru-detect")?.addEventListener("click", () => {
    void refreshLocalStatus();
  });

  // 保存密钥：只进 safeStorage，不进 localStorage
  modalOverlay.querySelector("#btn-mineru-save-key")?.addEventListener("click", async () => {
    const api = getDesktopAPI();
    const input = modalOverlay.querySelector<HTMLInputElement>("#setting-input-mineru-key");
    const value = input?.value.trim();
    if (!api?.mineruSaveKey || !value) return;

    const saved = await api.mineruSaveKey(value);
    if (saved.ok) {
      if (input) input.value = "";
      await refreshKeyStatus();
    } else if (saved.error === "encryption-unavailable") {
      await alertDialog("当前系统不支持安全存储，无法保存 API Key。", "无法保存");
    } else {
      await alertDialog("保存失败，请查看日志。", "保存失败");
    }
  });

  // 测试连接：先用输入框里的新密钥，没有则用已保存的
  modalOverlay.querySelector("#btn-mineru-test-key")?.addEventListener("click", async () => {
    const api = getDesktopAPI();
    const btn = modalOverlay.querySelector<HTMLButtonElement>("#btn-mineru-test-key");
    const input = modalOverlay.querySelector<HTMLInputElement>("#setting-input-mineru-key");
    if (!api?.mineruTestConnection) {
      if (mineruKeyStatus) {
        mineruKeyStatus.textContent = "仅桌面版支持";
        mineruKeyStatus.dataset.state = "error";
      }
      return;
    }

    const candidate = input?.value.trim();

    if (btn) {
      btn.disabled = true;
      btn.textContent = "测试中…";
    }
    if (mineruKeyStatus) {
      mineruKeyStatus.textContent = "正在连接…";
      mineruKeyStatus.dataset.state = "";
    }

    try {
      const result = await api.mineruTestConnection(candidate || undefined);

      if (mineruKeyStatus) {
        const elapsed = result.elapsedMs ? ` · ${Math.round(result.elapsedMs)}ms` : "";
        mineruKeyStatus.textContent = result.ok
          ? `连接正常${elapsed}`
          : `${result.message}${elapsed}`;
        mineruKeyStatus.dataset.state = result.ok ? "ok" : "error";
        mineruKeyStatus.title = result.message;
      }

      // 测试成功且输入框里有密钥：提示是否一并保存
      if (result.ok && candidate && !candidate.includes("…")) {
        const loaded = await api.mineruLoadKey?.();
        if (!loaded?.present || loaded.source !== "env") {
          const saveIt = await confirmDialog("连接正常。是否保存这个 API Key？", {
            title: "验证通过",
            confirmLabel: "保存",
          });
          if (saveIt) {
            const saved = await api.mineruSaveKey?.(candidate);
            if (saved?.ok) {
              if (input) input.value = "";
              await refreshKeyStatus();
              if (mineruKeyStatus) {
                mineruKeyStatus.textContent = "已保存并验证";
                mineruKeyStatus.dataset.state = "ok";
              }
            }
          }
        }
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = "测试连接";
      }
    }
  });

  // 清除密钥
  modalOverlay.querySelector("#btn-mineru-clear-key")?.addEventListener("click", async () => {
    const api = getDesktopAPI();
    if (!api?.mineruClearKey) return;
    if (
      !(await confirmDialog("确定要清除已保存的 API Key 吗？", {
        title: "清除 API Key",
        confirmLabel: "清除",
        danger: true,
      }))
    )
      return;
    await api.mineruClearKey();
    await refreshKeyStatus();
  });

  // 固定文件夹选择
  modalOverlay.querySelector("#btn-mineru-folder")?.addEventListener("click", async () => {
    const api = getDesktopAPI();
    if (!api?.chooseDirectory) return;
    const dir = await api.chooseDirectory();
    const input = modalOverlay.querySelector<HTMLInputElement>("#setting-input-mineru-folder");
    if (dir && input) input.value = dir;
  });

  // 保存位置下拉：切换时显示对应输入项
  modalOverlay.querySelector("#setting-select-mineru-location")?.addEventListener("change", (e) => {
    const value = (e.target as HTMLSelectElement).value;
    const fixed = modalOverlay.querySelector<HTMLElement>("#row-mineru-fixed");
    const sub = modalOverlay.querySelector<HTMLElement>("#row-mineru-subfolder");
    if (fixed) fixed.style.display = value === "fixed-folder" ? "flex" : "none";
    if (sub) sub.style.display = value === "subfolder-of-note" ? "flex" : "none";
  });

  // 默认 .mw 绘图文档存储目录
  modalOverlay.querySelector("#setting-btn-default-mw-dir")?.addEventListener("click", async () => {
    const api = getDesktopAPI();
    if (!api?.chooseDirectory) return;
    const dir = await api.chooseDirectory();
    const input = modalOverlay.querySelector<HTMLInputElement>("#setting-input-default-mw-dir");
    if (dir && input) {
      input.value = dir;
      markSettingsDirty();
    }
  });
  modalOverlay.querySelector("#setting-btn-open-mw-dir")?.addEventListener("click", async () => {
    const api = getDesktopAPI();
    if (!api?.openStorageDirectory) return;
    const input = modalOverlay.querySelector<HTMLInputElement>("#setting-input-default-mw-dir");
    const target = input?.value.trim() || desktopStorageConfig?.defaultMwDir || "";
    if (target) await api.openStorageDirectory(target);
  });
  modalOverlay.querySelector("#setting-btn-reset-mw-dir")?.addEventListener("click", () => {
    const input = modalOverlay.querySelector<HTMLInputElement>("#setting-input-default-mw-dir");
    if (input) {
      input.value = "";
      markSettingsDirty();
    }
  });

  // 选择、打开、重置墨迹与历史绑定备份目录
  modalOverlay.querySelector("#setting-btn-history-dir")?.addEventListener("click", async () => {
    const api = getDesktopAPI();
    if (!api?.chooseDirectory) return;
    const dir = await api.chooseDirectory();
    const input = modalOverlay.querySelector<HTMLInputElement>("#setting-input-history-dir");
    if (dir && input) {
      input.value = dir;
      markSettingsDirty();
    }
  });
  modalOverlay.querySelector("#setting-btn-open-history-dir")?.addEventListener("click", async () => {
    const api = getDesktopAPI();
    if (!api?.openStorageDirectory) return;
    const input = modalOverlay.querySelector<HTMLInputElement>("#setting-input-history-dir");
    const target = input?.value.trim() || desktopStorageConfig?.backupDir || "";
    if (target) await api.openStorageDirectory(target);
  });
  modalOverlay.querySelector("#setting-btn-reset-history-dir")?.addEventListener("click", () => {
    const input = modalOverlay.querySelector<HTMLInputElement>("#setting-input-history-dir");
    if (input) {
      input.value = "";
      markSettingsDirty();
    }
  });

  // 关于页：填入真实版本号，并接上更新通道
  void (async () => {
    const api = getDesktopAPI();
    const info = await api?.getInfo?.();
    const version = info?.version ?? PACKAGE_VERSION;
    const badge = modalOverlay.querySelector("#about-version");
    if (badge) badge.textContent = `v${version}`;

    const channel = getUpdateChannel(version);
    const statusEl = modalOverlay.querySelector<HTMLElement>("#update-status");
    const checkBtn = modalOverlay.querySelector<HTMLButtonElement>("#btn-check-update");

    const render = (state: UpdateState) => {
      if (!statusEl) return;
      const map: Record<UpdateStatus, string> = {
        idle: "",
        checking: "检查中…",
        available: `有新版本 v${state.info?.version ?? ""}`,
        "up-to-date": "已是最新版本",
        downloading: `下载中 ${state.progress}%`,
        ready: "可重启安装",
        error: state.error ?? "检查失败",
        unsupported: "当前构建未接入更新服务",
      };
      statusEl.textContent = map[state.status];
      statusEl.dataset.state = state.status;
    };

    if (!channel.isSupported() && checkBtn) {
      checkBtn.setAttribute("aria-disabled", "true");
    }

    checkBtn?.addEventListener("click", async () => {
      if (checkBtn.disabled) return;
      checkBtn.disabled = true;
      render({ ...INITIAL_UPDATE_STATE, status: "checking", current: version });
      const state = await channel.check();
      render(state);
      checkBtn.disabled = false;
    });
  })();

  // 选择固定配色的排版时同步显式模式，保留“跟随系统”。
  modalOverlay.querySelector("#setting-select-editor-theme")?.addEventListener("change", (e) => {
    const themeId = (e.target as HTMLSelectElement).value;
    const picked = getTheme(themeId);
    const uiThemeSelect = modalOverlay.querySelector<HTMLSelectElement>("#setting-select-theme");
    if (picked.id !== "default" && uiThemeSelect && uiThemeSelect.value !== "system") {
      uiThemeSelect.value = picked.dark ? "night" : "light";
    }
  });

  // 主题与排版修改实时预览到预览条及背后编辑器画布；取消时回滚
  const liveVisualSelectors = [
    "#setting-select-theme",
    "#setting-select-editor-theme",
    "#setting-select-font-size",
    "#setting-select-line-height",
    "#setting-select-body-latin",
    "#setting-select-body-cjk",
    "#setting-input-body-latin",
    "#setting-input-body-cjk",
    "#setting-select-mono-latin",
    "#setting-select-mono-cjk",
    "#setting-input-mono-latin",
    "#setting-input-mono-cjk",
  ];
  liveVisualSelectors.forEach((sel) => {
    const el = modalOverlay.querySelector(sel);
    el?.addEventListener("change", () => applyVisualSettings(readPreviewVisualSettings()));
    if (el instanceof HTMLInputElement) {
      el.addEventListener("input", () => applyVisualSettings(readPreviewVisualSettings()));
    }
  });

  // 打开自定义主题目录，并在用户回到窗口后刷新主题列表
  modalOverlay.querySelector("#setting-btn-themes-folder")?.addEventListener("click", async () => {
    const api = getDesktopAPI();
    if (!api?.openThemesFolder) return;
    await api.openThemesFolder();
    await refreshCustomThemes();
    const select = modalOverlay.querySelector<HTMLSelectElement>("#setting-select-editor-theme");
    if (select) {
      const selected = normalizeThemeId(select.value);
      select.innerHTML = getAllThemes()
        .map(
          (theme) =>
            `<option value="${theme.id}" ${selected === theme.id ? "selected" : ""}>${theme.label}${
              theme.custom ? "（自定义）" : ""
            }</option>`
        )
        .join("");
    }
  });
  modalOverlay.querySelector("#btn-cancel-settings")?.addEventListener("click", () => { if (!savingSettings) closeModal(); });
  modalOverlay.addEventListener("click", (e) => {
    if (e.target === modalOverlay) void requestClose();
  });

  modalOverlay.querySelector("#btn-save-settings")?.addEventListener("click", async () => {
    if (savingSettings) return;
    savingSettings = true;
    const saveButton = modalOverlay.querySelector<HTMLButtonElement>("#btn-save-settings")!;
    saveButton.disabled = true;
    try {
      const bindings = await aiBindings ?? [];
      const sections = modalOverlay.querySelectorAll<HTMLDetailsElement>("[data-ai-part]");
      for (const [index, binding] of bindings.entries()) {
        if (binding.validate()) continue;
        switchTab("ai");
        sections[index].open = true;
        return;
      }
      for (const [index, binding] of bindings.entries()) {
        if (await binding.save()) continue;
        switchTab("ai");
        sections[index].open = true;
        return;
      }
    } catch {
      toast("无法保存 AI 设置，请重新打开偏好设置后重试。", "error");
      return;
    } finally {
      savingSettings = false;
      saveButton.disabled = false;
    }
    const selectedMode = radioStandard?.checked ? "standard" : "custom";
    const selectCurve = ((modalOverlay.querySelector("#setting-select-curve") as HTMLSelectElement)?.value as any) || "step-round";
    const toggleGrid = (modalOverlay.querySelector("#setting-toggle-grid") as HTMLInputElement)?.checked ?? true;
    const selectScale = parseInt((modalOverlay.querySelector("#setting-select-scale") as HTMLSelectElement)?.value || "2", 10) || 2;
    const selectFontSize = (modalOverlay.querySelector("#setting-select-font-size") as HTMLSelectElement)?.value || "16px";
    const selectLineHeight = (modalOverlay.querySelector("#setting-select-line-height") as HTMLSelectElement)?.value || "1.65";
    const readVal = (selector: string) =>
      (modalOverlay.querySelector(selector) as HTMLInputElement | HTMLSelectElement | null)?.value || "";
    const bodyLatinFont = normalizeFontIdForGroup("bodyLatin", readVal("#setting-select-body-latin"));
    const bodyCJKFont = normalizeFontIdForGroup("bodyCJK", readVal("#setting-select-body-cjk"));
    const customBodyLatin = readVal("#setting-input-body-latin");
    const customBodyCJK = readVal("#setting-input-body-cjk");
    const monoLatinFont = normalizeFontIdForGroup("monoLatin", readVal("#setting-select-mono-latin"));
    const monoCJKFont = normalizeFontIdForGroup("monoCJK", readVal("#setting-select-mono-cjk"));
    const customMonoLatin = readVal("#setting-input-mono-latin");
    const customMonoCJK = readVal("#setting-input-mono-cjk");
    const selectExportPolicy = ((modalOverlay.querySelector("#setting-select-export-policy") as HTMLSelectElement)?.value as any) || "ask";
    const selectTheme = ((modalOverlay.querySelector("#setting-select-theme") as HTMLSelectElement)?.value as any) || "light";
    const selectLanguage = normalizeLanguage((modalOverlay.querySelector("#setting-select-language") as HTMLSelectElement)?.value);
    const selectMermaidTheme = normalizeMermaidTheme((modalOverlay.querySelector("#setting-select-mermaid-theme") as HTMLSelectElement)?.value);
    const selectEditorTheme = normalizeThemeId((modalOverlay.querySelector("#setting-select-editor-theme") as HTMLSelectElement)?.value);
    const imageDefaultAlign = normalizeImageAlign(
      (modalOverlay.querySelector("#setting-select-image-align") as HTMLSelectElement)?.value
    );
    const imageAssetDir = sanitizeImageAssetDir(readVal("#setting-input-image-asset-dir"));
    const selectPaper = ((modalOverlay.querySelector("#setting-select-paper") as HTMLSelectElement)?.value as PaperSize) || "A4";
    const pdfLandscape = (modalOverlay.querySelector("#setting-pdf-landscape") as HTMLInputElement)?.checked ?? false;
    const pdfBackground = (modalOverlay.querySelector("#setting-pdf-background") as HTMLInputElement)?.checked ?? true;
    const autoPair = (modalOverlay.querySelector("#setting-toggle-autopair") as HTMLInputElement)?.checked ?? true;
    const smartPunctuation = (modalOverlay.querySelector("#setting-toggle-smartpunct") as HTMLInputElement)?.checked ?? true;
    const indentSize = parseInt((modalOverlay.querySelector("#setting-select-indent") as HTMLSelectElement)?.value || "2", 10) || 2;
    const lineEnding = ((modalOverlay.querySelector("#setting-select-line-ending") as HTMLSelectElement)?.value as LineEnding) || "lf";
    const finalNewline = (modalOverlay.querySelector("#setting-toggle-finalnewline") as HTMLInputElement)?.checked ?? true;
    const spellcheck = (modalOverlay.querySelector("#setting-toggle-spellcheck") as HTMLInputElement)?.checked ?? false;
    // 「自动链接」只保留 Markdown 语法页里那一个开关，这里沿用旧值避免配置丢失
    const autoLink = currentSettings.behavior.autoLink;
    const codeWrap = (modalOverlay.querySelector("#setting-toggle-codewrap") as HTMLInputElement)?.checked ?? false;
    const touchDraw = (modalOverlay.querySelector("#setting-toggle-touchdraw") as HTMLInputElement)?.checked ?? false;
    const restoreSession = (modalOverlay.querySelector("#setting-toggle-restore") as HTMLInputElement)?.checked ?? true;
    const softBreaksAsHardBreaks = (modalOverlay.querySelector("#setting-toggle-softbreak") as HTMLInputElement)?.checked ?? false;
    const syntaxAutoLink = (modalOverlay.querySelector("#setting-toggle-syntax-autolink") as HTMLInputElement)?.checked ?? true;

    const mineruMode = ((modalOverlay.querySelector("#setting-select-mineru-mode") as HTMLSelectElement)?.value === "cloud"
      ? "cloud"
      : "local") as MineruMode;
    const mineruLocationMode = ((modalOverlay.querySelector("#setting-select-mineru-location") as HTMLSelectElement)?.value as OutputLocationMode) || "same-as-pdf";
    const mineruFixedFolder = (modalOverlay.querySelector("#setting-input-mineru-folder") as HTMLInputElement)?.value || "";
    const mineruSubfolder = (modalOverlay.querySelector("#setting-input-mineru-subfolder") as HTMLInputElement)?.value || "attachments";
    const mineruAsk = (modalOverlay.querySelector("#setting-toggle-mineru-ask") as HTMLInputElement)?.checked ?? false;
    const autoSaveMode = ((modalOverlay.querySelector("#setting-select-autosave-mode") as HTMLSelectElement)?.value as AutoSaveSettings["mode"]) || "off";
    const autoSaveInterval = parseInt((modalOverlay.querySelector("#setting-input-autosave-interval") as HTMLInputElement)?.value || "5", 10) || 5;
    const defaultMwDirInput = (modalOverlay.querySelector("#setting-input-default-mw-dir") as HTMLInputElement)?.value.trim() || "";
    const historyDir = (modalOverlay.querySelector("#setting-input-history-dir") as HTMLInputElement)?.value.trim() || "";
    const historyMax = parseInt((modalOverlay.querySelector("#setting-input-history-max") as HTMLInputElement)?.value || "3", 10) || 3;
    const historyEnabled = (modalOverlay.querySelector("#setting-toggle-history") as HTMLInputElement)?.checked ?? true;

    const desktopStorageApi = getDesktopAPI();
    let effectiveBackupInput = historyDir;
    if (desktopStorageApi?.setStorageConfig) {
      try {
        desktopStorageConfig = await desktopStorageApi.setStorageConfig({
          customDefaultMwDir: defaultMwDirInput,
          customBackupDir: historyDir,
        });
        effectiveBackupInput = desktopStorageConfig.customBackupDir;
      } catch (err) {
        console.warn("更新桌面存储目录配置失败", err);
      }
    }

    const newSettings: MarkWeaveSettings = {
      mermaidDefaultMode: selectedMode,
      mermaidDefaultCurve: selectCurve,
      mermaidTheme: selectMermaidTheme,
      gridSnap: toggleGrid,
      exportScale: selectScale,
      fontSize: selectFontSize,
      lineHeight: selectLineHeight,
      bodyLatinFont,
      bodyCJKFont,
      customBodyLatin,
      customBodyCJK,
      monoLatinFont,
      monoCJKFont,
      customMonoLatin,
      customMonoCJK,
      exportPolicy: selectExportPolicy,
      theme: selectTheme,
      language: selectLanguage,
      editorTheme: selectEditorTheme,
      imageDefaultAlign,
      imageAssetDir,
      pdf: normalizePdfOptions({ ...loadPdfOptions(), paper: selectPaper, landscape: pdfLandscape, printBackground: pdfBackground }),
      autoPair,
      smartPunctuation,
      indentSize,
      lineEnding,
      finalNewline,
      behavior: normalizeEditorBehavior({ spellcheck, autoLink, codeWrap, restoreSession, touchDraw }),
      markdownSyntax: { softBreaksAsHardBreaks, autoLink: syntaxAutoLink },
      mineru: {
        mode: mineruMode,
        // hasApiKey 由界面上的保存/清除按钮单独维护，这里沿用已有值
        cloud: { ...loadMineruSettings().cloud },
        location: normalizeOutputLocation({
          mode: mineruLocationMode,
          fixedFolder: mineruFixedFolder,
          subfolderName: mineruSubfolder,
          askEachTime: mineruAsk,
        }),
        cloudUploadConfirmed: loadMineruSettings().cloudUploadConfirmed,
      },
      autoSave: normalizeAutoSaveSettings({
        mode: autoSaveMode,
        intervalMinutes: autoSaveInterval,
        historyDir: effectiveBackupInput,
        maxHistory: historyMax,
        historyEnabled,
      }),
    };

    settingsCommitted = true;
    saveSettings(newSettings);
    closeModal();
  });
}

/** 将已验证的图表写入当前文档或 UML 画布。 */
function openAiDiagramDialog(options: Omit<AiDiagramDialogOptions, "onApply"> & {
  onApplyCode?: (newCode: string) => boolean | void;
} = {}): void {
  const targetDocId = activeDocId;
  showAiDiagramDialog({
    ...options,
    onApply: async (source, kind) => {
      if (activeDocId !== targetDocId) return "当前文档已切换，请重新打开图表窗口。";
      showNoteEditor();
      if (options.onApplyCode) {
        if (options.onApplyCode(source) === false) return "原图表已修改或移除，请重新打开重构窗口。";
        toast("已替换原图表", "success");
        return;
      }
      if (kind !== "uml") {
        editor.insertMermaidBlock(source);
        toast("已插入 Mermaid 图表", "success");
        return;
      }

      const doc = documents.find((item) => item.id === targetDocId);
      const api = getDesktopAPI();
      const slug = `ai-diagram-${Date.now().toString(36)}`;
      const relative = `diagrams/${slug}.uml.json`;
      const desktopPath = api?.writeFile && doc?.filePath ? joinPath(dirname(doc.filePath), relative) : null;
      const desktopSaved = desktopPath ? await api?.writeFile?.({ path: desktopPath, content: source }) : null;
      if (activeDocId !== targetDocId) return "当前文档已切换，请重新打开图表窗口。";
      const reference = desktopSaved?.path ? relative : `web-uml://${slug}.uml.json`;
      if (!desktopSaved?.path) writeWebUmlDiagram(reference, source);
      insertUmlReference(reference, "AI 架构图");
      editor.refreshImageViews();
      openUmlEditor({
        initialJson: source,
        dark: document.body.classList.contains("theme-night"),
        onSave: async (updatedJson) => {
          if (desktopSaved?.path && desktopPath) {
            const result = await api?.writeFile?.({ path: desktopPath, content: updatedJson });
            if (!result?.path) return false;
          } else {
            writeWebUmlDiagram(reference, updatedJson);
          }
          editor.refreshImageViews();
          return true;
        },
      });
    },
  });
}

window.addEventListener("markweave-open-ai-diagram", (e: Event) => {
  const detail = (e as CustomEvent<{ text?: string }>).detail;
  openAiDiagramDialog({ initialText: detail?.text });
});

window.addEventListener("markweave-ai-refactor-mermaid", (e: Event) => {
  const detail = (e as CustomEvent<{
    code?: string;
    mode?: MermaidPreviewMode;
    apply?: (next: string) => boolean | void;
  }>).detail;
  if (typeof detail?.code !== "string" || typeof detail.apply !== "function") return;
  openAiDiagramDialog({ existingCode: detail.code, previewMode: detail.mode, onApplyCode: detail.apply });
});

interface BindDiagramLinkDetail {
  nodeKey: string;
  label: string;
  currentTarget: string;
  onApply: (nextTarget: string) => void;
}

function openBindDiagramLinkDialog(detail: BindDiagramLinkDetail): void {
  const notes = currentLinkableNotes();
  const [curFileRaw, curHeadingRaw] = (detail.currentTarget || "").split("#");
  let curHeading = curHeadingRaw || "";
  try {
    if (curHeading) curHeading = decodeURIComponent(curHeading);
  } catch {
    /* keep raw */
  }

  const optionsHtml = [
    `<option value="">— 不关联（移除绑定）—</option>`,
    ...notes.map((n) => {
      const value = n.relativePath || n.title;
      const selected =
        curFileRaw &&
        (curFileRaw === value || curFileRaw === n.title || curFileRaw.endsWith(`/${value}`))
          ? "selected"
          : "";
      return `<option value="${escapeHtml(value)}" data-note-id="${escapeHtml(n.id)}" ${selected}>${escapeHtml(
        n.title
      )} (${escapeHtml(n.relativePath || n.title)})</option>`;
    }),
  ].join("");

  const handle = openDialog({
    title: `为节点「${detail.label}」绑定知识索引`,
    titleInfo: "绑定后在图表非编辑模式下点击该节点，可直接跳转至目标笔记或指定章节标题。",
    maxWidth: 520,
    body: `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <label style="font-size:12px;font-weight:600;">目标笔记</label>
        <select id="diag-bind-note" class="ty-settings-select" style="width:100%;">${optionsHtml}</select>
        <label style="font-size:12px;font-weight:600;">可选：章节标题锚点（可从下方自动候选点选或手动输入）</label>
        <input id="diag-bind-heading" class="ty-settings-input" style="width:100%;" placeholder="例如：缓存策略（留空则跳转到文档开头）" value="${escapeHtml(curHeading)}" />
        <div id="diag-bind-headings-list" style="display:flex;flex-wrap:wrap;gap:6px;"></div>
      </div>
    `,
    actions: [
      { label: "取消" },
      ...(detail.currentTarget
        ? [
            {
              label: "清除绑定",
              variant: "danger" as const,
              onClick: () => {
                detail.onApply("");
                toast(`已清除节点「${detail.label}」的链接绑定`, "info");
              },
            },
          ]
        : []),
      {
        label: "保存绑定",
        variant: "primary" as const,
        onClick: () => {
          const noteVal = handle.query<HTMLSelectElement>("#diag-bind-note")?.value.trim() || "";
          const headingVal = handle.query<HTMLInputElement>("#diag-bind-heading")?.value.trim() || "";
          const next = noteVal
            ? headingVal
              ? `${noteVal}#${headingVal}`
              : noteVal
            : "";
          detail.onApply(next);
          toast(next ? `已绑定至 ${next}` : "已清除节点链接绑定", "success");
        },
      },
    ],
  });

  const noteSel = handle.query<HTMLSelectElement>("#diag-bind-note")!;
  const headingInput = handle.query<HTMLInputElement>("#diag-bind-heading")!;
  const chipWrap = handle.query<HTMLElement>("#diag-bind-headings-list")!;

  const renderHeadingChips = () => {
    chipWrap.innerHTML = "";
    const selectedOpt = noteSel.selectedOptions[0];
    const noteId = selectedOpt?.dataset.noteId;
    const matchedNote = notes.find((n) => n.id === noteId);
    if (!matchedNote) return;
    const headings = extractMarkdownHeadings(matchedNote.content).slice(0, 12);
    headings.forEach((h) => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "ty-pdf-chip";
      chip.textContent = `# ${h}`;
      chip.addEventListener("click", () => {
        headingInput.value = h;
      });
      chipWrap.appendChild(chip);
    });
  };
  noteSel.addEventListener("change", renderHeadingChips);
  renderHeadingChips();
}

function openDiagramDriftDialog(
  entries: DiagramBoundNode[],
  allNodes?: Array<{ nodeKey: string; label: string; currentTarget: string }>,
  onBindNode?: (nodeKey: string, nextTarget: string) => void
): void {
  const activeDoc = documents.find((d) => d.id === activeDocId);
  const items = detectDiagramDrift(entries, activeDoc?.filePath ?? null, currentLinkableNotes());
  const issueCount = items.filter((item) => item.status !== "ok").length;

  const listHtml =
    items.length === 0
      ? `<p class="ty-modal-desc">当前图表中尚无节点绑定知识库笔记。在图表中右键任意节点（或在 UML 属性面板填写「关联笔记锚点」），即可把架构图变为可跳转的活索引。</p>`
      : `<div class="ty-drift-list">${items
          .map((item, idx) => {
            const badge =
              item.status === "ok"
                ? `<span class="ty-drift-badge is-ok">✓ 有效</span>`
                : item.status === "missing-heading"
                ? `<span class="ty-drift-badge is-warn">⚠ 章节锚点已变更</span>`
                : `<span class="ty-drift-badge is-err">✕ 目标笔记缺失</span>`;
            return `
              <div class="ty-drift-row" data-drift-index="${idx}">
                <div class="ty-drift-main">
                  <div class="ty-drift-title">${badge} <strong>${escapeHtml(item.label)}</strong> → <code>${escapeHtml(item.linkTarget)}</code></div>
                </div>
                <div class="ty-drift-actions">
                  ${item.status !== "missing-note" ? `<button type="button" class="ty-btn" data-jump-target="${escapeHtml(item.linkTarget)}">跳转</button>` : ""}
                  ${onBindNode ? `<button type="button" class="ty-btn" data-rebind-idx="${idx}">重绑</button>` : ""}
                </div>
              </div>
            `;
          })
          .join("")}</div>`;

  const unlinkedHtml =
    allNodes && onBindNode
      ? `<div style="margin-top:12px;border-top:1px solid var(--border-color);padding-top:10px;">
          <div style="font-size:12px;font-weight:600;margin-bottom:6px;">快速绑定/修改节点索引</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;">
            ${allNodes
              .map(
                (n, i) =>
                  `<button type="button" class="ty-btn" data-quick-bind="${i}">${escapeHtml(
                    n.label
                  )}${n.currentTarget ? " ↗" : ""}</button>`
              )
              .join("")}
          </div>
        </div>`
      : "";

  const handle = openDialog({
    title:
      items.length === 0
        ? "图表知识索引管理"
        : issueCount === 0
        ? `图表索引体检通过（共 ${items.length} 处）`
        : `图表索引体检：发现 ${issueCount} 处漂移`,
    maxWidth: 640,
    body: `${listHtml}${unlinkedHtml}`,
    actions: [{ label: "关闭", variant: "primary" }],
  });

  handle.overlay.querySelectorAll<HTMLButtonElement>("[data-jump-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.jumpTarget;
      handle.close();
      if (target) void openNoteLink(target);
    });
  });

  handle.overlay.querySelectorAll<HTMLButtonElement>("[data-rebind-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.rebindIdx);
      const item = items[idx];
      if (!item || !onBindNode) return;
      handle.close();
      openBindDiagramLinkDialog({
        nodeKey: item.nodeId,
        label: item.label,
        currentTarget: item.linkTarget,
        onApply: (nextTarget) => onBindNode(item.nodeId, nextTarget),
      });
    });
  });

  handle.overlay.querySelectorAll<HTMLButtonElement>("[data-quick-bind]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.dataset.quickBind);
      const node = allNodes?.[idx];
      if (!node || !onBindNode) return;
      handle.close();
      openBindDiagramLinkDialog({
        nodeKey: node.nodeKey,
        label: node.label,
        currentTarget: node.currentTarget,
        onApply: (nextTarget) => onBindNode(node.nodeKey, nextTarget),
      });
    });
  });
}

window.addEventListener("markweave:open-note-link", (e: Event) => {
  const target = (e as CustomEvent<{ target?: string }>).detail?.target;
  if (target) void openNoteLink(target);
});

window.addEventListener("markweave:bind-diagram-link", (e: Event) => {
  const detail = (e as CustomEvent<BindDiagramLinkDetail>).detail;
  if (detail) openBindDiagramLinkDialog(detail);
});

window.addEventListener("markweave:diagram-drift-check", (e: Event) => {
  const detail = (
    e as CustomEvent<{
      entries?: DiagramBoundNode[];
      allNodes?: Array<{ nodeKey: string; label: string; currentTarget: string }>;
      onBindNode?: (nodeKey: string, nextTarget: string) => void;
    }>
  ).detail;
  openDiagramDriftDialog(detail?.entries ?? [], detail?.allNodes, detail?.onBindNode);
});

async function openSynthesisStudioDialog(initialTopic = ""): Promise<void> {
  // 拉取最新工作区正文快照，保证跨文件综合也能读取完整内容
  let notesPool: SynthesisSourceNote[] = currentLinkableNotes().map((n) => ({
    id: n.id,
    title: n.title,
    path: n.path,
    content: n.content,
  }));
  try {
    const scope = await workspaceSearchScope(new AbortController().signal);
    if (scope.documents.length > 0) {
      const merged = new Map<string, SynthesisSourceNote>();
      for (const n of notesPool) {
        if (n.content.trim()) merged.set(n.id, n);
      }
      for (const d of scope.documents) {
        merged.set(d.id, {
          id: d.id,
          title: d.title.replace(/\.(?:md|markdown)$/i, ""),
          path: d.path ?? null,
          content: d.content,
        });
      }
      notesPool = Array.from(merged.values()).filter((n) => n.content.trim().length > 0);
    }
  } catch {
    notesPool = notesPool.filter((n) => n.content.trim().length > 0);
  }

  if (notesPool.length === 0) {
    toast("当前没有可用于综合分析的笔记正文", "info");
    return;
  }

  const defaultSelected = new Set<string>(notesPool.slice(0, Math.min(5, notesPool.length)).map((n) => n.id));
  if (activeDocId && notesPool.some((n) => n.id === activeDocId)) {
    defaultSelected.add(activeDocId);
  }

  const handle = openDialog({
    title: "跨笔记综合研报生成台",
    titleInfo: "勾选多篇笔记并输入研究主题，自动抽取要点生成包含对比表、Mermaid 概览与行级原文引用的研报草稿。",
    maxWidth: 620,
    body: `
      <div style="display:flex;flex-direction:column;gap:10px;">
        <label style="font-size:12px;font-weight:600;" for="syn-topic-input">研究主题 / 综合分析问题</label>
        <input id="syn-topic-input" class="ty-settings-input" style="width:100%;" placeholder="例如：对比系统架构方案、缓存策略与风险点" value="${escapeHtml(initialTopic)}" />
        <div style="display:flex;align-items:center;justify-content:space-between;margin-top:4px;">
          <span style="font-size:12px;font-weight:600;">选择来源笔记（共 ${notesPool.length} 篇）</span>
          <div style="display:flex;gap:6px;">
            <button type="button" class="ty-btn" id="syn-select-all">全选</button>
            <button type="button" class="ty-btn" id="syn-clear-all">清空</button>
          </div>
        </div>
        <div class="ty-syn-list" id="syn-note-list">
          ${notesPool
            .map(
              (n) => `
                <label class="ty-syn-item">
                  <input type="checkbox" class="syn-note-cb" value="${escapeHtml(n.id)}" ${defaultSelected.has(n.id) ? "checked" : ""} />
                  <span class="ty-syn-title">${escapeHtml(n.title)}</span>
                  <span class="ty-syn-len">${n.content.length} 字</span>
                </label>
              `
            )
            .join("")}
        </div>
        <div id="syn-status" style="font-size:12px;color:var(--meta-mark-color);">已就绪：已配置外部大模型时自动融合 AI 总结，本地/离线环境使用确定性溯源综合引擎。</div>
      </div>
    `,
    actions: [
      { label: "取消" },
      {
        label: "生成研报草稿",
        variant: "primary",
        close: false,
        onClick: async () => {
          const checkedIds = new Set(
            Array.from(handle.overlay.querySelectorAll<HTMLInputElement>(".syn-note-cb:checked")).map(
              (el) => el.value
            )
          );
          const selected = notesPool.filter((n) => checkedIds.has(n.id));
          if (selected.length === 0) {
            toast("请至少勾选一篇来源笔记", "info");
            return;
          }
          const topic = handle.query<HTMLInputElement>("#syn-topic-input")?.value.trim() || "多文档知识综合研报";
          const statusEl = handle.query<HTMLElement>("#syn-status");
          if (statusEl) statusEl.textContent = `正在融合 ${selected.length} 篇笔记生成研报…`;

          const result = await buildMultiNoteSynthesisReport({
            topic,
            notes: selected,
          });
          handle.close();

          const safeName = topic.replace(/[\\/:*?"<>|]/g, "-").slice(0, 32) || "综合研报";
          const title = uniqueTitle(documents, `综合研报-${safeName}.md`);
          const newDoc = createDocument(title, result.markdown);
          documents.push(newDoc);
          tabState = openTab(tabState, {
            docId: newDoc.id,
            title: newDoc.title,
            dirty: newDoc.dirty,
            pinned: false,
          });
          renderTabs();
          renderFileList();
          switchDocument(newDoc.id);
          toast(`已生成跨笔记综合研报（融合 ${result.sourceCount} 篇笔记）`, "success");
        },
      },
    ],
  });

  handle.query("#syn-select-all")?.addEventListener("click", () => {
    handle.overlay.querySelectorAll<HTMLInputElement>(".syn-note-cb").forEach((cb) => {
      cb.checked = true;
    });
  });
  handle.query("#syn-clear-all")?.addEventListener("click", () => {
    handle.overlay.querySelectorAll<HTMLInputElement>(".syn-note-cb").forEach((cb) => {
      cb.checked = false;
    });
  });
}

window.addEventListener("markweave:open-synthesis-studio", (e: Event) => {
  const topic = (e as CustomEvent<{ topic?: string }>).detail?.topic ?? "";
  void openSynthesisStudioDialog(topic);
});

function currentEditTarget(): EditTarget | undefined {
  const pane = isSourceMode ? "primary" : activePane;
  const doc = paneDoc(pane);
  if (!doc) return;
  const path = doc.filePath ?? doc.id;
  const active = () => paneDoc(pane)?.id === doc.id && (paneDoc(pane)?.filePath ?? doc.id) === path;
  if (!isSourceMode) {
    const target = paneEditorOf(pane);
    return target.editTarget(() => active() && !isSourceMode && activePane === pane && paneEditorOf(pane) === target, path);
  }
  const markdown = sourceEditor.value;
  const revision = sourceRevision;
  const current = () => active() && isSourceMode && sourceRevision === revision && sourceEditor.value === markdown;
  return { path, markdown, current,
    selection: { start: sourceEditor.selectionStart, end: sourceEditor.selectionEnd },
    apply: ({ start, before, after }) => {
      if (!current() || !markdown.startsWith(before, start)) return false;
      sourceEditor.focus();
      sourceEditor.setSelectionRange(start, start + before.length);
      // Chromium records this as one native undo step, unlike assigning textarea.value.
      if (!document.execCommand("insertText", false, after)) return false;
      sourceEditor.setSelectionRange(start, start + after.length);
      sourceEditor.scrollTop = sourceTopForOffset(sourceEditor.value, start);
      return true;
    },
  };
}

getDesktopAPI()?.onPaperConfirmation?.(async prompt => {
  const { confirmPaper } = await import("./translation/paper-confirmation");
  return confirmPaper(prompt);
});

function translatePaper(source: PaperOrigin | PaperOrigin[], action: PaperAction = "start") {
  const api = getDesktopAPI();
  if (!api?.pdf2zh || translationStatus.busy) return;
  translationStatus.paper(api.pdf2zh, source, action, () => loadMineruSettings().mode, async path => {
    const existing = findOpenDocumentByPath(documents, path);
    if (existing) {
      focusPane(secondaryTabIds.includes(existing.id) ? "secondary" : "primary");
      switchDocument(existing.id);
      noteView?.showNote(false);
      return readDocumentMarkdown(existing);
    }
    const result = await api.readFile?.(path);
    if (!result || !await handleFileOpened(result)) return;
    focusPane("primary");
    noteView?.showNote(false);
    assistant?.translate();
    return result.content;
  }, () => openSettingsModal("ai", "pdf"));
}

async function importAndTranslate() {
  const api = getDesktopAPI();
  if (!api?.saveTranslation) return;
  if (translationStatus.busy) return toast("请先在状态栏完成或结束当前翻译。", "info");
  const file = await api.openFile({ literature: true });
  if (!file || translationStatus.busy) return;
  let imported: DesktopFile | undefined;
  if (isPdfFile(file.path)) {
    translatePaper(file.path);
    return;
  } else if (isMarkdownFile(file.path)) {
    const existing = findOpenDocumentByPath(documents, file.path);
    if (existing) {
      const pane = secondaryTabIds.includes(existing.id) ? "secondary" : "primary";
      focusPane(pane);
      switchDocument(existing.id);
      if (paneDoc(pane)?.id === existing.id) assistant?.translate();
      return;
    }
    if (await handleFileOpened(file)) imported = file;
  }
  if (!imported) return;
  focusPane("primary");
  const doc = paneDoc("primary");
  if (!doc || doc.filePath !== imported.path) return;
  paperSources.loaded(doc, imported.content, editor.getMarkdown());
  assistant?.translate();
}

function literatureInput(pane: PaneId, withSelection: boolean): LiteratureInput | undefined {
  const doc = paneDoc(pane);
  if (!doc) return;
  const api = getDesktopAPI();
  const origin = { id: doc.id, title: doc.title, source: doc.filePath, assetPath: doc.assetSourcePath };
  const selection = !withSelection ? undefined : isSourceMode && pane === "primary"
    ? { text: sourceEditor.value.slice(sourceEditor.selectionStart, sourceEditor.selectionEnd), start: sourceEditor.selectionStart }
    : paneEditorOf(pane).getMarkdownSelection();
  const current = readDocumentMarkdown(doc);
  const raw = paperSources.read(doc, current, !!selection?.text);
  const markdown = splitDocumentInk(raw).markdown;
  const display = raw !== current ? paperSources.firstDisplay(doc, current) : undefined;
  const original = browserOriginals.get(doc.id);
  return {
    id: origin.id, title: origin.title, markdown, selection,
    display: display ? splitDocumentInk(display).markdown : undefined,
    sourcePath: origin.source,
    onPaper: api?.pdf2zh ? translatePaper : undefined,
    onPaperReview: api?.pdf2zh && origin.source ? async (source, mono, dual) => {
      try {
        const { checkPaper } = await import("./translation/paper-check");
        const check = await checkPaper(source, mono);
        const { viewPaperReview } = await import("./translation/paper-review");
        if (!translationCorrections.target(origin.source!)) return toast("请切回要检查的译文。", "info");
        viewPaperReview([{ source, mono, dual, check, file: origin.source }], translationCorrections);
      } catch (error) {
        toast(error instanceof Error ? error.message : "检查译文失败。", "error");
      }
    } : undefined,
    onBackground: api?.saveTranslation && !translationStatus.busy ? plan => {
      translationStatus.start(origin, plan, api.saveTranslation!, async path => {
        const file = await api.readFile?.(path);
        if (!file || !await handleFileOpened(file)) return false;
        focusPane("primary");
        noteView?.showNote(false);
        return true;
      });
    } : undefined,
    openModelSettings: () => openSettingsModal("ai", "llm"),
    pdf: original?.file && /\.pdf$/i.test(original.name) ? { name: original.name, file: original.file } : undefined,
    linkedPdf: api ? linkDesktopPdf(api, markdown, origin.source ?? origin.assetPath,
      origin.source ? pdfSourceByDocPath.get(origin.source.replace(/\\/g, "/").toLowerCase()) : undefined) : undefined,
    create: (name, content, kind) => {
      const safe = name.replace(/[\\/:*?"<>|\r\n]/g, "-").slice(0, 100) || "文献";
      const created = createDocument(uniqueTitle(documents, safe + ".md"), content);
      created.savedContent = "";
      created.dirty = true;
      if (kind === "translation") created.assetSourcePath = origin.source ?? origin.assetPath;
      documents.push(created);
      switchDocument(created.id);
      return created.id;
    },
  };
}

async function openLiteratureTools(tab: "translate" | "clip" | "pdf" | "service" | "bilingual" | "batch" = "translate", pane: PaneId = isSourceMode ? "primary" : activePane, onClose?: () => void) {
  if ((tab === "translate" || tab === "batch") && translationStatus.busy) return toast("请先在状态栏完成或结束当前翻译。", "info");
  const input = literatureInput(pane, tab === "translate");
  if (!input) return;
  const { openLiterature } = await import("./translation/dialog");
  openLiterature({ ...input, tab, onClose });
}

/** 打开全局命令面板 (Ctrl+Shift+P) */
function openGlobalCommandPalette(): void {
  if (isCommandPaletteOpen()) {
    closeActiveCommandPalette();
    return;
  }

  const snapshot = loadSettings();
  const isDesktopApp = Boolean(getDesktopAPI());
  const themeItems: CommandItem[] = getAllThemes().map((theme) => ({
    id: `theme-${theme.id}`,
    category: "外观主题",
    title: `切换主题：${theme.label}`,
    keywords: ["theme", "主题", "配色", theme.id, theme.label, theme.dark ? "暗色" : "浅色"],
    onPreview: () => {
      applyVisualSettings({
        ...snapshot,
        theme: theme.dark ? "night" : "light",
        editorTheme: theme.id,
      });
    },
    run: () => {
      const next = loadSettings();
      next.theme = theme.dark ? "night" : "light";
      next.editorTheme = theme.id;
      saveSettings(next);
      toast(`已切换为主题：${theme.label}`, "success");
    },
  }));

  const items: CommandItem[] = [
    {
      id: "file-new",
      category: "文件",
      title: "新建 Markdown 文档",
      keywords: ["new", "create", "新建", "文档"],
      shortcut: "Ctrl+N",
      run: () => handleNewFile(),
    },
    {
      id: "file-open",
      category: "文件",
      title: "打开文件…",
      keywords: ["open", "file", "打开"],
      shortcut: "Ctrl+O",
      run: () => void handleOpenFile(),
    },
    {
      id: "folder-open",
      category: "文件",
      title: "打开文件夹工作区…",
      keywords: ["folder", "workspace", "文件夹", "工作区"],
      shortcut: "Ctrl+Shift+O",
      run: () => void handleOpenFolder(),
    },
    {
      id: "file-save",
      category: "文件",
      title: "保存当前文档",
      keywords: ["save", "保存"],
      shortcut: "Ctrl+S",
      run: () => void handleSave(),
    },
    {
      id: "file-save-as",
      category: "文件",
      title: "另存为…",
      keywords: ["save as", "另存为"],
      shortcut: "Ctrl+Shift+S",
      run: () => void handleSaveAs(),
    },
    {
      id: "file-restore",
      category: "文件",
      title: "恢复历史版本快照…",
      keywords: ["history", "snapshot", "restore", "快照", "恢复"],
      run: () => void openRestoreDialog(),
    },
    {
      id: "file-props",
      category: "文件",
      title: "查看文档属性与字数统计…",
      keywords: ["properties", "stats", "属性"],
      run: () => void openDocumentProperties(),
    },
    {
      id: "view-sidebar",
      category: "视图与模式",
      title: "切换左侧边栏",
      keywords: ["sidebar", "outline", "files", "侧边栏"],
      shortcut: "Ctrl+Shift+L",
      run: () => toggleSidebar(),
    },
    {
      id: "view-source",
      category: "视图与模式",
      title: "切换源码与即时渲染视图",
      keywords: ["source", "markdown", "源码"],
      shortcut: "Ctrl+/",
      run: () => toggleSourceMode(),
    },
    {
      id: "view-focus",
      category: "视图与模式",
      title: "切换专注模式",
      keywords: ["focus", "专注"],
      shortcut: "F8",
      run: () => btnFocusMode.click(),
    },
    {
      id: "view-typewriter",
      category: "视图与模式",
      title: "切换打字机模式",
      keywords: ["typewriter", "打字机"],
      shortcut: "F9",
      run: () => btnTypewriterMode.click(),
    },
    {
      id: "view-split",
      category: "视图与模式",
      title: "在右侧分栏打开另一篇文档（左右对照）",
      keywords: ["split", "pane", "split view", "分栏", "并排", "对照", "左右"],
      shortcut: "Ctrl+Shift+\\",
      run: () => splitFromCommand(),
    },
    {
      id: "view-toggle-split",
      category: "视图与模式",
      title: "切换左右分栏（关闭分栏或将文档移回左侧）",
      keywords: ["split", "toggle", "关闭分栏", "分栏"],
      run: () => toggleSplitFromCommand(),
    },
    {
      id: "view-focus-pane",
      category: "视图与模式",
      title: "在左右分栏间切换焦点",
      keywords: ["pane", "focus", "焦点", "分栏"],
      shortcut: "Ctrl+Shift+Right",
      run: () => focusOtherPane(),
    },
    {
      id: "view-slides",
      category: "视图与模式",
      title: "开启全屏演示文稿模式",
      keywords: ["slides", "presentation", "ppt", "演示", "幻灯片"],
      shortcut: "F5",
      run: () => void openPresentationMode(),
    },
    {
      id: "view-search",
      category: "视图与模式",
      title: "全文与文件名混合搜索",
      keywords: ["search", "find", "搜索"],
      shortcut: "Ctrl+K",
      run: () => focusSidebarSearch(),
    },
    ...themeItems,
    {
      id: "insert-table",
      category: "插入与图表",
      title: "插入 Markdown 表格…",
      keywords: ["table", "表格"],
      shortcut: "Ctrl+Alt+T",
      run: () => handleOpenInsertTable(),
    },
    {
      id: "insert-code",
      category: "插入与图表",
      title: "插入代码块",
      keywords: ["code", "fence", "代码"],
      shortcut: "Ctrl+Shift+K",
      run: () => handleInsertCodeBlock(),
    },
    {
      id: "insert-math",
      category: "插入与图表",
      title: "插入 LaTeX 公式块",
      keywords: ["math", "katex", "公式"],
      shortcut: "Ctrl+Shift+M",
      run: () => handleInsertMathBlock(),
    },
    {
      id: "insert-image",
      category: "插入与图表",
      title: "插入本地图片…",
      keywords: ["image", "picture", "图片"],
      shortcut: "Ctrl+Shift+I",
      run: () => handleInsertImage(),
    },
    {
      id: "insert-mermaid",
      category: "插入与图表",
      title: "插入 Mermaid 流程图",
      keywords: ["mermaid", "diagram", "流程图"],
      run: () => executeToolbarInsertAction("mermaid"),
    },
    {
      id: "insert-uml",
      category: "插入与图表",
      title: "新建独立 UML 图形画布…",
      keywords: ["uml", "画板", "架构图"],
      run: () => void handleInsertUml(),
    },
    {
      id: "insert-mw-canvas",
      category: "插入与图表",
      title: "插入自由画布（绘图块）",
      keywords: ["draw", "canvas", "free", "绘图", "画布", "手绘", "白板"],
      run: () => { focusedEditor()?.executeInsertAction("mw_canvas"); },
    },
    {
      id: "drawing-ink-toggle",
      category: "插入与图表",
      title: "切换正文手绘批注模式",
      keywords: ["ink", "draw", "annotation", "批注", "手绘", "墨迹", "标注"],
      run: () => {
        const toggleBtn = document.getElementById("btn-document-ink") as HTMLButtonElement | null;
        toggleBtn?.click();
      },
    },
    {
      id: "ai-toggle",
      category: "AI 与知识库",
      title: "切换 AI 助手与知识图谱侧栏",
      keywords: ["ai", "chat", "graph", "助手", "知识图谱"],
      shortcut: "Ctrl+Shift+A",
      run: () => document.getElementById("btn-ai-assistant")?.click(),
    },
    {
      id: "ai-diagram",
      category: "AI 与知识库",
      title: "AI 自然语言生成 Mermaid / UML 图表…",
      keywords: ["ai", "diagram", "mermaid", "uml", "生成图表"],
      run: () => void openAiDiagramDialog({}),
    },
    {
      id: "translation-sidebar",
      category: "AI 与知识库",
      title: "AI 边栏 · 文献翻译与译文校对",
      keywords: ["translate", "文献", "全文翻译", "校对"],
      run: () => assistant?.translate(),
    },
    {
      id: "import-translate",
      category: "导入与导出",
      title: "导入文献并翻译…",
      keywords: ["import", "translate", "论文", "PDF", "全文翻译"],
      run: () => void importAndTranslate(),
    },
    {
      id: "literature-tools",
      category: "AI 与知识库",
      title: "文献翻译与术语校对…",
      keywords: ["translate", "translation", "术语", "文献", "翻译", "英译中", "服务连接"],
      run: () => void openLiteratureTools(),
    },
    {
      id: "literature-bilingual",
      category: "导入与导出",
      title: "双语 PDF 阅读与导出…",
      keywords: ["bilingual", "pdf", "双语", "对照", "译文", "阅读", "论文"],
      run: () => void openLiteratureTools("bilingual"),
    },
    {
      id: "literature-clip",
      category: "导入与导出",
      title: "网页剪藏为新笔记…",
      keywords: ["clip", "网页", "导入", "网址"],
      run: () => void openLiteratureTools("clip"),
    },
    {
      id: "literature-pdf",
      category: "导入与导出",
      title: "使用后端解析 PDF 文献…",
      keywords: ["pdf", "mineru", "文献", "后端"],
      run: () => void openLiteratureTools("pdf"),
    },
    {
      id: "ai-synthesis",
      category: "AI 与知识库",
      title: "生成多笔记跨笔记综合研报…",
      keywords: ["ai", "synthesis", "report", "bge", "综合", "研报", "汇总"],
      run: () => void openSynthesisStudioDialog(),
    },
    {
      id: "kb-reindex",
      category: "AI 与知识库",
      title: "刷新双链与本地语义索引",
      keywords: ["index", "bge", "backlinks", "语义", "索引", "双链"],
      run: () => {
        void refreshLinkableNotesCache();
        assistant?.sync(true);
        sidebarSearch?.invalidate();
        toast("已刷新双链与语义索引", "success");
      },
    },
    ...(isDesktopApp
      ? [
          {
            id: "pdf-import",
            category: "导入与导出",
            title: "导入 PDF 并使用 MinerU 解析…",
            keywords: ["pdf", "mineru", "导入", "解析"],
            run: () => void importPdfFromMenu(),
          } satisfies CommandItem,
        ]
      : []),
    {
      id: "pdf-proofing",
      category: "导入与导出",
      title: "打开 PDF 原文双栏对照校对…",
      keywords: ["pdf", "proofing", "mineru", "bib", "citation", "对照", "校对", "脚注"],
      run: () => openPdfProofingForCurrentDoc(),
    },
    {
      id: "export-md",
      category: "导入与导出",
      title: "导出为 Markdown (.md)",
      keywords: ["export", "markdown", "导出"],
      run: () => downloadMarkdown(),
    },
    {
      id: "export-html",
      category: "导入与导出",
      title: "导出为独立离线 HTML…",
      keywords: ["export", "html", "导出"],
      run: () => void exportHtml(),
    },
    {
      id: "export-html-template",
      category: "导入与导出",
      title: "按学术/规范/简历/公众号模板导出 HTML…",
      keywords: ["export", "html", "template", "学术", "规范", "简历", "公众号", "模板"],
      run: () => openHtmlTemplateExportDialog(),
    },
    {
      id: "export-slides",
      category: "导入与导出",
      title: "导出为离线 HTML 演示文稿 (.slides.html)",
      keywords: ["slides", "html", "export", "演示稿", "幻灯片"],
      run: () => void exportSlidesHtml(),
    },
    {
      id: "export-pdf",
      category: "导入与导出",
      title: "导出为 PDF 文档…",
      keywords: ["export", "pdf", "打印"],
      shortcut: "Ctrl+Alt+P",
      run: () => void exportPdf(),
    },
    {
      id: "export-pandoc",
      category: "导入与导出",
      title: "导出为 Word / EPUB / LaTeX…",
      keywords: ["pandoc", "word", "docx", "epub", "latex"],
      run: () => void openPandocExportDialog(),
    },
    {
      id: "settings-open",
      category: "偏好与帮助",
      title: "打开偏好设置…",
      keywords: ["preferences", "settings", "设置"],
      shortcut: "Ctrl+,",
      run: () => openSettingsModal(),
    },
    {
      id: "shortcuts-help",
      category: "偏好与帮助",
      title: "查看快捷键总览",
      keywords: ["shortcuts", "help", "快捷键"],
      shortcut: "F1",
      run: () => openShortcutOverviewDialog(),
    },
  ];

  openCommandPalette({
    items,
    onPreviewEnd: () => {
      applyVisualSettings(snapshot);
    },
  });
}

/** 打开统一快捷键总览弹窗 (F1) */
function openShortcutOverviewDialog(): void {
  const groups = [
    {
      title: "文件与检索",
      items: [
        ["新建文档", "Ctrl+N"],
        ["打开文件 / 文件夹", "Ctrl+O / Ctrl+Shift+O"],
        ["保存 / 另存为", "Ctrl+S / Ctrl+Shift+S"],
        ["全文与文件名搜索", "Ctrl+K"],
        ["文内查找 / 替换", "Ctrl+F / Ctrl+H"],
      ],
    },
    {
      title: "视图与写作模式",
      items: [
        ["切换源码模式", "Ctrl+/"],
        ["切换左侧边栏", "Ctrl+Shift+L"],
        ["专注模式", "F8"],
        ["打字机模式", "F9"],
        ["演示文稿模式", "F5"],
        ["切换 AI 侧栏", "Ctrl+Shift+A"],
      ],
    },
    {
      title: "排版与偏好设置",
      items: [
        ["全局命令面板", "Ctrl+Shift+P"],
        ["导出 PDF", "Ctrl+Alt+P"],
        ["插入表格", "Ctrl+Alt+T"],
        ["设置一到六级标题", "Ctrl+1 ~ 6"],
        ["偏好设置", "Ctrl+,"],
        ["快捷键总览", "F1"],
      ],
    },
    {
      title: "正文手绘批注与自由画布",
      items: [
        ["切换正文手绘批注", "顶部笔形图标 / 命令面板"],
        ["退出正文批注", "Esc"],
        ["笔迹撤销 / 重做（批注或画布）", "Ctrl+Z / Ctrl+Shift+Z"],
        ["临时手形平移（自由画布）", "按住 Space 或鼠标中键拖动"],
        ["缩放自由画布", "Ctrl+滚轮 或点击工具栏缩放按钮"],
      ],
    },
  ];
  const body = `<div class="ty-shortcuts-grid">${groups
    .map(
      (g) => `<section class="ty-shortcuts-group">
        <div class="ty-shortcuts-group-title">${escapeHtml(g.title)}</div>
        ${g.items
          .map(
            ([label, key]) =>
              `<div class="ty-shortcut-row"><span>${escapeHtml(label)}</span><kbd>${escapeHtml(key)}</kbd></div>`
          )
          .join("")}
      </section>`
    )
    .join("")}</div>`;
  openDialog({
    title: "快捷键总览",
    maxWidth: 740,
    body,
    actions: [{ label: "关闭", variant: "primary" }],
  });
}

document.getElementById("btn-shortcuts-help")?.addEventListener("click", () => {
  openShortcutOverviewDialog();
});

(window as any).__MARKWEAVE_SETTINGS__ = {
  openSettingsModal,
  loadSettings,
  saveSettings,
  applySettings,
  getDefaultMode: () => localStorage.getItem("markweave_mermaid_default_mode") || "custom",
  setDefaultMode: (mode: "custom" | "standard") => {
    const s = loadSettings();
    s.mermaidDefaultMode = mode;
    saveSettings(s);
  },
};

// 顶部「保存」按钮：优先写回原文件，未命名文档走「另存为」
// 点击可操作的状态提示：定位最近的解析结果
saveStatusEl?.addEventListener("click", () => {
  if (!saveStatusEl.classList.contains("is-actionable")) return;
  void revealLastMineruResult();
});

btnSaveFile?.addEventListener("click", () => {
  const doc = documents.find((d) => d.id === focusedDocId());
  if (doc?.filePath) {
    void runManualSave();
  } else {
    void handleSaveAs();
  }
});

/** 手动保存：写盘 + 历史副本 + 状态反馈 */
async function runManualSave(): Promise<void> {
  if (!commitDrawingText()) return;
  const doc = documents.find((d) => d.id === focusedDocId());
  if (!doc) return;

  if (!doc.filePath) {
    await handleSaveAs();
    return;
  }

  showSaveStatus("保存中…", "saving");
  try {
    await writeHistoryCopy(doc.id);
    const ok = await writeDocumentToDisk(doc.id);
    showSaveStatus(ok ? "已保存" : "保存失败", ok ? "saved" : "error");
  } catch (err) {
    console.error("保存失败", err);
    showSaveStatus("保存失败", "error");
  }
}

// 主题切换 (明亮 / 暗色)
function toggleTheme() {
  const currentSettings = loadSettings();
  const prefersDark = Boolean(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const currentResolved = resolveTheme(currentSettings.theme, prefersDark);
  const nextTheme: "light" | "night" = currentResolved === "night" ? "light" : "night";
  currentSettings.theme = nextTheme;
  saveSettings(currentSettings);
}

btnToggleTheme.addEventListener("click", toggleTheme);

// 监听 prefers-color-scheme 变化：当设置为 system 时重新应用设置并触发主题事件
if (window.matchMedia) {
  const colorSchemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
  const handleColorSchemeChange = () => {
    const currentSettings = loadSettings();
    if (currentSettings.theme === "system") {
      applySettings(currentSettings);
    }
  };
  if (colorSchemeQuery.addEventListener) {
    colorSchemeQuery.addEventListener("change", handleColorSchemeChange);
  } else if ((colorSchemeQuery as any).addListener) {
    (colorSchemeQuery as any).addListener(handleColorSchemeChange);
  }
}

// 点击正文左右两侧空白：编辑器失焦，当前块回到解析后的排版形态（与 Typora 一致）
document.addEventListener("mousedown", (e: MouseEvent) => {
  if (isSourceMode) return;
  // e.target 可能是 document 或文本节点（无 closest），必须按 Element 判定
  if (!(e.target instanceof Element)) return;
  const target = e.target;

  const scroller = target.closest(".ty-editor-scroller");
  const inProseMirror = target.closest(".ProseMirror");
  if (scroller && !inProseMirror) {
    // 点击的是正文区域内的空白（左右留白或块与块之间的空隙）
    editor.blur();
  }
});

// 空文档下点击页面空白区域聚焦首行
document.addEventListener("click", (e: MouseEvent) => {
  if (isSourceMode) return;

  const current = documents.find((d) => d.id === activeDocId);
  if (!current || current.content.trim() !== "") return;

  if (!(e.target instanceof Element)) return;
  const target = e.target;

  const interactiveSelector =
    'button, input, textarea, select, a, [role="button"], [contenteditable="true"], .ty-file-item, .ty-outline-item, .ty-sidebar-tab, .ty-icon-btn, .ty-settings-tab-btn, .ty-modal-overlay, .md-fences-toolbar, .md-table-toolbar, .md-diagram-toolbar-wrap';

  if (target.closest(interactiveSelector)) return;

  editor.focusStart();
});

/* ================= 自动保存、历史副本与关闭提醒 ================= */
/** 顶部保存状态反馈：保存中 / 已保存 / 已自动保存 */
function showSaveStatus(text: string, tone: "idle" | "saving" | "saved" | "error" = "idle") {
  if (!saveStatusEl) return;
  saveStatusEl.textContent = text;
  saveStatusEl.dataset.tone = tone;
  saveStatusEl.classList.add("is-visible");
  // 只有「解析完成」这类带后续动作的提示才可点击
  saveStatusEl.classList.toggle("is-actionable", Boolean(pendingMineruResult) && tone === "saved");

  if (statusResetTimer) clearTimeout(statusResetTimer);
  if (tone === "saved" || tone === "error") {
    statusResetTimer = setTimeout(() => {
      saveStatusEl.classList.remove("is-visible");
      statusResetTimer = null;
    }, 2200);
  }
}

function clearAutoSaveTimer() {
  if (autoSaveTimer) {
    clearInterval(autoSaveTimer);
    autoSaveTimer = null;
  }
  if (autoSaveOnChangeTimer) {
    clearTimeout(autoSaveOnChangeTimer);
    autoSaveOnChangeTimer = null;
  }
}

/** 应用自动保存设置：重建定时器 */
function applyAutoSaveSettings(settings: AutoSaveSettings) {
  autoSaveSettings = settings;
  clearAutoSaveTimer();

  const interval = autoSaveIntervalMs(settings);
  if (interval !== null) {
    autoSaveTimer = setInterval(() => {
      void runAutoSave("interval");
    }, interval);
  }
}

/** 把当前文档内容写回磁盘（不弹保存对话框；无路径时跳过） */
async function writeDocumentToDisk(docId: string): Promise<boolean> {
  const api = getDesktopAPI();
  const doc = documents.find((d) => d.id === docId);
  if (!api || !doc?.filePath) return false;
  const path = doc.filePath;

  // 以编辑器当前内容为准，避免 doc.content 因程序化 setMarkdown 而滞后
  const raw = readDocumentMarkdown(doc);
  const standalone = isMwFile(path);
  const inkBackup = documentInkBackup(doc, raw);
  const content = inkBackup ? (standalone ? inkBackup.annotated : inkBackup.markdown) : prepareContentForDisk(raw);
  const result = await api.saveFile({
    path, content,
    ...(standalone ? { format: "mw" } : {}),
    ...(inkBackup ? { inkBackup } : {}),
  });
  if (!result?.path) return false;

  // A concurrent Save As may already have changed the document's binding.
  if (documents.find((item) => item.id === docId)?.filePath !== path) return true;
  if (inkBackup && !standalone) {
    doc.format = "mw";
    doc.inkCompanion = true;
  }
  await applyDiskSave(docId, result.path, raw, undefined, content);
  return true;
}

async function applyDiskSave(docId: string, path: string, saved: string, title?: string, diskContent = saved): Promise<void> {
  workspaceIndex.recordSave(path, diskContent);
  const doc = documents.find((item) => item.id === docId);
  if (!doc) return;
  const moved = doc.filePath !== path;
  const standalone = isMwFile(path);
  const hadCompanion = doc.inkCompanion === true;
  const current = readDocumentMarkdown(doc);
  doc.filePath = path;
  if (standalone) {
    doc.format = "mw";
    delete doc.inkCompanion;
  }
  delete doc.temporary;
  doc.content = standalone && hadCompanion ? readDocumentMarkdown(doc) : current;
  doc.savedContent = current === saved ? doc.content : saved;
  paperSources.forget(docId);
  doc.dirty = isContentDirty(doc);
  doc.updatedAt = Date.now();
  if (title) doc.title = title;
  if (docId === activeDocId) {
    activeFilePath = path;
    syncTitle(doc.title);
    if (moved) {
      editor.refreshFileResources();
      syncActiveNoteView();
    }
  }
  tabState = updateTabTitle(tabState, docId, doc.title, doc.dirty);
  renderTabs();
  renderFileList();
  flushSave();
  await refreshTrackedFile(docId, path);
}

/** 文档换了路径或重新打开时，重置镜像节流状态 */
function resetSessionBaseline(docId: string): void {
  draftMirrorAt.delete(docId);
  archivedThisSession.delete(docId);
  const timer = draftMirrorTimers.get(docId);
  if (timer) {
    clearTimeout(timer);
    draftMirrorTimers.delete(docId);
  }
}

/** 当前有效的集中式备份根目录（优先用户自定义，其次桌面默认 document-backups） */
function effectiveBackupRootDir(): string {
  return autoSaveSettings.historyDir.trim() || desktopStorageConfig?.backupDir || "";
}

/** 快照目录与单份快照的路径（按特定 .md 文件路径哈希隔离绑定） */
function snapshotPaths(doc: { filePath: string }) {
  const root = effectiveBackupRootDir();
  const dir = root
    ? resolveBoundBackupDir(doc.filePath, root)
    : resolveHistoryDir(doc.filePath, autoSaveSettings);
  const pathFor = (slot: number): string => {
    const name = snapshotFileName(doc.filePath, slot).replace(/\\/g, "/").split("/").pop()!;
    return joinPath(dir, name);
  };
  return { dir, pathFor };
}

/**
 * 刷新「当前内容镜像」——槽位 1。
 *
 * 这份快照的唯一目的是**防止误操作丢稿**：编辑器里改过但还没落盘的内容，
 * 要能在崩溃、误关、手滑之后被找回。因此：
 * - 与自动保存开关**无关**，只要内容变了就写；
 * - 写的是编辑器此刻的内容，而不是磁盘上的旧内容。
 */
async function mirrorDraft(docId: string): Promise<void> {
  const api = getDesktopAPI();
  const doc = documents.find((d) => d.id === docId);
  if (!api?.writeHistory || !doc?.filePath || !autoSaveSettings.historyEnabled) return;

  const filePath: string = doc.filePath;
  const raw =
    doc.id === activeDocId
      ? isSourceMode
        ? sourceEditor.value
        : editor.getMarkdown()
      : doc.content;

  const { dir, pathFor } = snapshotPaths({ filePath });

  try {
    await api.writeHistory({ path: pathFor(1), content: prepareContentForDisk(raw), sourcePath: filePath });
    draftMirrorAt.set(docId, Date.now());

    // 顺手清掉旧方案留下的时间戳副本
    if (api.listHistory && api.removeHistory) {
      const files = await api.listHistory(dir);
      const legacy = files.filter((name) => isLegacyTimestampCopy(name, filePath));
      if (legacy.length > 0) await api.removeHistory({ dir, names: legacy });
    }
  } catch (err) {
    console.warn("写入草稿镜像失败", err);
  }
}

/** 内容变化后按节流调度一次草稿镜像 */
function scheduleDraftMirror(docId: string): void {
  if (!autoSaveSettings.historyEnabled) return;

  const last = draftMirrorAt.get(docId) ?? 0;
  const elapsed = Date.now() - last;

  const existing = draftMirrorTimers.get(docId);
  if (existing) clearTimeout(existing);

  const delay = elapsed >= DRAFT_MIRROR_DEBOUNCE_MS ? 0 : DRAFT_MIRROR_DEBOUNCE_MS - elapsed;
  const timer = setTimeout(() => {
    draftMirrorTimers.delete(docId);
    void mirrorDraft(docId);
  }, delay);
  draftMirrorTimers.set(docId, timer);
}

/**
 * 写盘前的快照归档：把磁盘上的**旧内容**推进历史槽位，再刷新镜像。
 *
 * 与草稿镜像的区别：这里的槽位 2 存的是"即将被覆盖的那一版"，
 * 也就是用户真正需要回退到的上一个已保存状态。
 *
 * 失败不影响主保存流程。
 */
async function archiveSnapshot(docId: string): Promise<void> {
  const api = getDesktopAPI();
  const doc = documents.find((d) => d.id === docId);
  if (!api?.writeHistory || !doc?.filePath || !autoSaveSettings.historyEnabled) return;

  const filePath: string = doc.filePath;
  const maxSlots = Math.max(1, Math.floor(autoSaveSettings.maxHistory));
  const { dir, pathFor } = snapshotPaths({ filePath });

  try {
    const files = api.listHistory ? await api.listHistory(dir) : [];
    const snapshots = listSnapshots(files, filePath);
    const plan = planSnapshotWrite(snapshots, maxSlots, "commit");

    // 先搬移旧历史（已按从深到浅排序，不会互相覆盖）
    for (const move of plan.moves) {
      const from = snapshots.find((s) => s.slot === move.from);
      if (!from) continue;
      const src = await api.readFile?.(joinPath(dir, from.name));
      if (!src) continue;
      await api.writeHistory({ path: pathFor(move.to), content: src.content, sourcePath: filePath });
    }

    // 磁盘上被覆盖前的旧内容 → 历史槽位 2
    const diskFile = await api.readFile?.(filePath);
    const previous = diskFile ? await loadInkCompanion(diskFile) : null;
    for (const write of plan.writes) {
      if (write.source === "previous") {
        if (!previous) continue; // 文件还没落过盘，没有历史可存
        await api.writeHistory({ path: pathFor(write.slot), content: previous.content, sourcePath: filePath });
      }
      // 镜像（slot 1）交给 mirrorDraft，这里不重复写
    }

    if (api.removeHistory) {
      const doomed = [
        ...plan.expired,
        ...files.filter((name) => isLegacyTimestampCopy(name, filePath)),
      ];
      if (doomed.length > 0) await api.removeHistory({ dir, names: doomed });
    }
  } catch (err) {
    console.warn("归档保存快照失败", err);
  }
}

/** 写盘成功后：旧实现的名字保留，语义变为「归档 + 刷新镜像」 */
async function writeHistoryCopy(docId: string): Promise<void> {
  // 本次会话已经归档过：只刷新槽位 1（当前内容镜像），不再轮转历史槽位。
  // 否则自动保存每 800ms 一次就会把历史版本全部挤成"上一毫秒"。
  if (!archivedThisSession.has(docId)) {
    await archiveSnapshot(docId);
    archivedThisSession.add(docId);
  }
  await mirrorDraft(docId);
}

/* ================= 恢复历史版本 ================= */

interface SnapshotEntry {
  slot: number;
  name: string;
  path: string;
  content: string;
  /** 字符数，给用户一个大致规模印象 */
  chars: number;
}

/** 槽位语义：1 = 当前草稿，2+ = 历史版本 */
function slotLabel(slot: number): string {
  if (slot === 1) return "当前草稿（未保存的编辑）";
  if (slot === 2) return "上一次保存前";
  if (slot === 3) return "更早一版";
  return `历史版本 ${slot - 1}`;
}

/** 列出当前文档所有可恢复的快照（优先 bound 绑定目录，兼容回退旧同级 .markweave-history） */
async function listSnapshotEntries(docId: string): Promise<SnapshotEntry[]> {
  const api = getDesktopAPI();
  const doc = documents.find((d) => d.id === docId);
  if (!api?.listHistory || !api.readFile || !doc?.filePath) return [];

  const primaryDir = snapshotPaths({ filePath: doc.filePath }).dir;
  const legacyDir = resolveHistoryDir(doc.filePath, { ...autoSaveSettings, historyDir: "" });
  const candidateDirs =
    primaryDir.replace(/\\/g, "/").toLowerCase() === legacyDir.replace(/\\/g, "/").toLowerCase()
      ? [primaryDir]
      : [primaryDir, legacyDir];

  for (const dir of candidateDirs) {
    const files = await api.listHistory(dir);
    const snapshots = listSnapshots(files, doc.filePath);
    if (snapshots.length === 0) continue;

    const entries: SnapshotEntry[] = [];
    for (const snap of snapshots) {
      const full = joinPath(dir, snap.name);
      const file = await api.readFile(full);
      if (!file) continue;
      entries.push({
        slot: snap.slot,
        name: snap.name,
        path: full,
        content: file.content,
        chars: file.content.length,
      });
    }
    if (entries.length > 0) return entries;
  }
  return [];
}

/**
 * 把某份快照的内容载入编辑器。
 *
 * 只改编辑器内容、标记为未保存，不写盘——用户确认后可以再 Ctrl+S，
 * 也可以继续改。这样「恢复」本身永远不会破坏当前文件。
 */
function applySnapshotContent(content: string): void {
  editor.setMarkdown(content, { resetHistory: true });
  if (isSourceMode) sourceEditor.value = content;

  const doc = documents.find((d) => d.id === activeDocId);
  if (doc) {
    doc.content = content;
    doc.dirty = true;
    doc.updatedAt = Date.now();
    syncTitle(doc.title);
  }
  flushSave();
}

/** 打开「恢复历史版本」对话框 */
async function openRestoreDialog(): Promise<void> {
  const doc = documents.find((d) => d.id === activeDocId);
  if (!doc?.filePath) {
    await alertDialog("当前文档还没有保存到磁盘，没有历史版本可恢复。", "无可恢复内容");
    return;
  }

  const entries = await listSnapshotEntries(doc.id);
  if (entries.length === 0) {
    await alertDialog(
      "还没有生成快照。\n\n快照会在你编辑文档时自动创建，" +
        "保存在「墨迹与历史备份绑定目录」中与当前文档绑定的专属子目录下。",
      "没有可恢复的版本"
    );
    return;
  }

  const current = editor.getMarkdown();

  const rows = entries
    .map((entry) => {
      const same = entry.content === current;
      const preview = entry.content
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 120);
      return `
        <button class="ty-snapshot-row${entry.slot === 1 ? " is-draft" : ""}"
                data-slot="${entry.slot}">
          <div class="ty-snapshot-head">
            <span class="ty-snapshot-label">${escapeHtml(slotLabel(entry.slot))}</span>
            <span class="ty-snapshot-meta">${escapeHtml(entry.name)} · ${entry.chars} 字符${
        same ? " · 与当前相同" : ""
      }</span>
          </div>
          <div class="ty-snapshot-preview">${escapeHtml(preview) || "<em>（空）</em>"}</div>
        </button>`;
    })
    .join("");

  const handle = openDialog({
    title: "恢复历史版本",
    maxWidth: 620,
    body: `<p class="ty-snapshot-hint">点击任意历史快照即可恢复到编辑器并标记为未保存，确认无误后再按 Ctrl+S 写回原文件。</p><div class="ty-snapshot-list">${rows}</div>`,
    actions: [{ label: "取消" }],
  });

  handle.overlay.querySelectorAll<HTMLElement>(".ty-snapshot-row").forEach((row) => {
    row.addEventListener("click", async () => {
      const slot = Number(row.dataset.slot);
      const entry = entries.find((e) => e.slot === slot);
      if (!entry) return;

      if (entry.content === current) {
        toast("所选版本与当前内容相同", "info");
        return;
      }

      const ok = await confirmDialog(
        `用「${slotLabel(slot)}」覆盖编辑器里的当前内容？\n\n` +
          "当前未保存的修改会被替换（草稿镜像里仍有备份）。",
        { title: "确认恢复", confirmLabel: "恢复此版本" }
      );
      if (!ok) return;

      applySnapshotContent(entry.content);
      handle.close();
      toast(`已恢复到「${slotLabel(slot)}」，记得保存`, "success");
    });
  });
}

/* ================= 文件菜单 ================= */

/** 打开「最近文件」对话框 */
function openRecentFilesDialog(): void {
  const recent = loadRecentFiles();
  const currentDoc = documents.find((d) => d.id === activeDocId);

  if (recent.length === 0) {
    void alertDialog("还没有打开过文件。", "最近文件");
    return;
  }

  const rows = recent
    .map(
      (entry) => `
      <button class="ty-recent-item" data-path="${escapeHtml(entry.path)}"
              title="${escapeHtml(entry.path)}">
        <span class="ty-recent-name">${escapeHtml(entry.title)}</span>
        <span class="ty-recent-path">${escapeHtml(entry.path)}</span>
      </button>`
    )
    .join("");

  const handle = openDialog({
    title: `最近打开的文件（${recent.length}）`,
    maxWidth: 620,
    body: `<div class="ty-recent-list">${rows}</div>`,
    actions: [
      {
        label: "清空列表",
        variant: "danger",
        close: false,
        onClick: async () => {
          const ok = await confirmDialog("确定要清空最近文件列表吗？\n\n（不会删除任何文件）", {
            title: "清空最近文件",
            confirmLabel: "清空",
            danger: true,
          });
          if (!ok) return;
          clearRecentFiles();
          handle.close();
          toast("已清空最近文件列表", "success");
        },
      },
      { label: "关闭" },
    ],
  });

  handle.overlay.querySelectorAll<HTMLElement>(".ty-recent-item").forEach((row) => {
    row.addEventListener("click", () => {
      const path = row.dataset.path;
      if (!path) return;
      handle.close();
      void openWorkspaceFile(path);
    });
  });

  void currentDoc;
}

/** 在资源管理器中定位当前文件 */
async function revealCurrentFile(): Promise<void> {
  const doc = documents.find((d) => d.id === activeDocId);
  if (!doc?.filePath) {
    await alertDialog("当前文档还没有保存到磁盘。", "无法定位");
    return;
  }
  const ok = await revealPath(doc.filePath);
  if (!ok) toast("无法打开文件所在位置", "error");
}

/** 在侧边栏中显示当前文件（若所在目录尚未挂载为工作区，自动挂载父目录并展示兄弟文档） */
async function showCurrentFileInSidebar(): Promise<void> {
  const doc = documents.find((d) => d.id === activeDocId);
  const sidebarTab = document.querySelector<HTMLElement>('.ty-sidebar-tab[data-tab="files"]');
  setSidebarExpanded(true);
  sidebarTab?.click();
  sidebarSearch?.clear();

  if (doc?.filePath) {
    const parentDir = shouldMountParentFolder(workspaceRoot, doc.filePath);
    if (parentDir) {
      const workspace = await refreshFolderWorkspace(parentDir).catch(() => null);
      if (workspace) {
        applyWorkspace(workspace);
      }
    }
    activeFilePath = doc.filePath;
    // 若该文件位于折叠子目录内，先展开其祖先目录确保可见
    const wsMatch = workspaceFiles.find((f) => f.path === doc.filePath);
    const expandKeys = ["sec:workspace"];
    if (wsMatch?.relativePath) {
      const segs = wsMatch.relativePath.replace(/\\/g, "/").split("/").filter(Boolean);
      let acc = "";
      for (let i = 0; i < segs.length - 1; i++) {
        acc = acc ? `${acc}/${segs[i]}` : segs[i];
        expandKeys.push(`ws:${acc}`);
      }
    }
    docOrganizerState = setAllOrganizerKeysCollapsed(docOrganizerState, expandKeys, false);
    saveDocOrganizerState();
    renderFileList();

    // 滚动到对应行
    requestAnimationFrame(() => {
      const row = fileListContainer.querySelector<HTMLElement>(
        `[data-workspace-path="${CSS.escape(doc.filePath!)}"]`
      );
      row?.scrollIntoView({ block: "nearest" });
    });
  }
}

/** 把当前文档移到另一个目录 */
async function moveCurrentFile(): Promise<void> {
  const api = getDesktopAPI();
  const doc = documents.find((d) => d.id === activeDocId);
  if (!doc?.filePath || !api?.chooseDirectory || !api.renamePath) {
    await alertDialog("当前文档还没有保存到磁盘，无法移动。", "无法移动");
    return;
  }

  const targetDir = await api.chooseDirectory();
  if (!targetDir) return;

  const name = extractFileName(doc.filePath);
  const toPath = joinPath(targetDir, name);

  if (toPath.replace(/\\/g, "/") === doc.filePath.replace(/\\/g, "/")) {
    toast("已在该目录下", "info");
    return;
  }

  const result = await api.renamePath({ from: doc.filePath, to: toPath });
  if (!result?.path) {
    await alertDialog(
      `移动失败：${result?.error ?? "未知错误"}\n\n目标目录已存在同名文件时也会失败。`,
      "移动失败"
    );
    return;
  }

  documents = markDocumentSaved(documents, doc.id, result.path);
  const updated = documents.find((d) => d.id === doc.id);
  if (updated) {
    updated.title = extractFileName(result.path);
    if (doc.id === activeDocId) syncTitle(updated.title);
    await refreshTrackedFile(doc.id, result.path);
  }
  if (activeFilePath === doc.filePath) activeFilePath = result.path;
  resetSessionBaseline(doc.id);

  renderFileList();
  flushSave();
  toast("已移动到新位置", "success");
}

/** 删除当前文件（移入回收站） */
async function deleteCurrentFile(): Promise<void> {
  const doc = documents.find((d) => d.id === activeDocId);
  if (!doc?.filePath) {
    await alertDialog("当前文档还没有保存到磁盘。", "无法删除");
    return;
  }

  const ok = await confirmDialog(
    `确定要把「${doc.title}」移入回收站吗？\n\n${doc.filePath}`,
    { title: "删除文件", confirmLabel: "移入回收站", danger: true }
  );
  if (!ok) return;

  const result = await trashPath(doc.filePath);
  if (!result.ok) {
    await alertDialog(`删除失败：${result.error ?? "未知错误"}`, "删除失败");
    return;
  }

  // 从工作区移除这份文档；只剩一篇时保留空白文档
  if (documents.length > 1) {
    documents = documents.filter((d) => d.id !== doc.id);
    tabState = closeTab(tabState, doc.id);
    syncSplitAfterDocRemoval();
    const next = documents[0];
    activeDocId = next.id;
    syncTitle(next.title);
    editor.setMarkdown(next.content, { resetHistory: true, resetScroll: true });
    if (!next.dirty) recordEditorBaseline(next, editor.getMarkdown());
    renderTabs();
  } else {
    doc.dirty = false;
    doc.filePath = undefined;
    doc.title = "未命名文档.md";
    doc.content = "";
    syncTitle(doc.title);
    editor.setMarkdown("", { resetHistory: true, resetScroll: true });
  }

  activeFilePath = null;
  renderFileList();
  flushSave();
  toast("已移入回收站", "success");
}

/** 保存全部打开的文档 */
async function saveAllDocuments(): Promise<void> {
  if (!commitDrawingText()) return;
  const dirty = documents.filter((d) => d.dirty && (d.filePath || isMwDocument(d)));
  if (dirty.length === 0) {
    toast("没有需要保存的修改", "info");
    return;
  }

  let saved = 0;
  for (const doc of dirty) {
    if (!doc.filePath) {
      if (await saveDocumentAs(doc.id)) saved += 1;
      continue;
    }
    await writeHistoryCopy(doc.id);
    if (await writeDocumentToDisk(doc.id)) saved += 1;
  }
  toast(saved > 0 ? `已保存 ${saved} 个文件` : "保存失败", saved > 0 ? "success" : "error");
}

/** 打开文档属性对话框 */
async function openDocumentProperties(): Promise<void> {
  const doc = documents.find((d) => d.id === activeDocId);
  if (!doc) return;

  const content = isSourceMode ? sourceEditor.value : editor.getMarkdown();
  const stats = computeSelectionStats(content, false);
  const api = getDesktopAPI();
  const info = await api?.getInfo?.();

  const rows: [string, string][] = [
    ["标题", doc.title],
    ["路径", doc.filePath ?? "（尚未保存）"],
    ["字符数", String(stats.chars)],
    ["词数", String(stats.words)],
    ["行数", String(content.split("\n").length)],
    ["状态", doc.dirty ? "有未保存的修改" : "已保存"],
  ];

  if (doc.filePath) {
    const stat = await getFileStat(doc.filePath);
    if (stat) {
      rows.push(["磁盘大小", `${(stat.size / 1024).toFixed(1)} KB`]);
      rows.push(["最后修改", new Date(stat.mtime).toLocaleString("zh-CN")]);
    }
  }
  rows.push(["应用版本", `v${info?.version ?? PACKAGE_VERSION}`]);

  openDialog({
    title: "文档属性",
    maxWidth: 560,
    body: `
      <dl class="ty-props-list">
        ${rows
          .map(
            ([k, v]) =>
              `<dt>${escapeHtml(k)}</dt><dd title="${escapeHtml(v)}">${escapeHtml(v)}</dd>`
          )
          .join("")}
      </dl>
    `,
    actions: [{ label: "关闭", variant: "primary" }],
  });
}

/** 从文件菜单选择 PDF，选择后检查解析环境并打开结果或原文。 */
async function importPdfFromMenu(): Promise<void> {
  const api = getDesktopAPI();
  if (!api?.openFile) {
    localFileInput.click();
    return;
  }

  const file = await api.openFile({ pdfOnly: true });
  if (!file) return;
  await openSelectedFile(file);
}

/** 构建文件菜单的条目 */
function buildFileMenuItems(): MenuItem[] {
  const doc = documents.find((d) => d.id === activeDocId);
  const hasPath = Boolean(doc?.filePath);
  const recent = loadRecentFiles();
  const isDesktopApp = Boolean(getDesktopAPI());

  const items: MenuItem[] = [
    { label: "新建文件", shortcut: "Ctrl+N", onClick: () => handleNewFile() },
    { label: "打开文件…", shortcut: "Ctrl+O", onClick: () => void handleOpenFile() },
    { label: "打开文件夹…", shortcut: "Ctrl+Shift+O", onClick: () => void handleOpenFolder() },
    { kind: "separator" },
    { label: "搜索…", shortcut: "Ctrl+K", onClick: focusSidebarSearch },
    { label: "打开最近文件", onClick: openRecentFilesDialog, disabled: recent.length === 0 },
    { label: "重新打开关闭的文件", shortcut: "Ctrl+Shift+T", onClick: reopenLastTab },
    { kind: "separator" },
    { label: "保存", shortcut: "Ctrl+S", onClick: () => void handleSave() },
    { label: "另存为…", shortcut: "Ctrl+Shift+S", onClick: () => void handleSaveAs() },
    { label: "保存全部文件", onClick: () => void saveAllDocuments() },
    { kind: "separator" },
    { label: "恢复历史版本…", onClick: () => void openRestoreDialog(), disabled: !hasPath },
    { kind: "separator" },
    {
      label: "导入文献并翻译…",
      onClick: () => void importAndTranslate(),
      disabled: !isDesktopApp,
    },
    {
      label: "文献翻译与译文校对",
      onClick: () => assistant?.translate(),
    },
    {
      label: "导入 PDF 并解析…",
      onClick: () => void importPdfFromMenu(),
      disabled: !isDesktopApp,
    },
    {
      label: "PDF 原文对照与校对…",
      onClick: () => openPdfProofingForCurrentDoc(),
    },
    {
      label: "新建 UML 图形…",
      onClick: () => void handleInsertUml(),
    },
    {
      label: "生成跨笔记综合研报…",
      onClick: () => void openSynthesisStudioDialog(),
    },
    {
      label: "演示文稿模式",
      shortcut: "F5",
      onClick: () => void openPresentationMode(),
    },
    {
      label: "导出",
      submenu: buildExportMenuItems(),
    },
    { kind: "separator" },
    { label: "文档属性…", onClick: () => void openDocumentProperties() },
    {
      label: "打开文件所在位置",
      onClick: () => void revealCurrentFile(),
      disabled: !hasPath,
    },
    {
      label: "在侧边栏中显示",
      onClick: () => void showCurrentFileInSidebar(),
    },
    { label: "移动到…", onClick: () => void moveCurrentFile(), disabled: !hasPath },
    {
      label: "删除…",
      onClick: () => void deleteCurrentFile(),
      disabled: !hasPath,
    },
    { kind: "separator" },
    { label: "偏好设置…", shortcut: "Ctrl+,", onClick: () => openSettingsModal() },
  ];

  return items;
}

/** 构建导出二级菜单条目 */
function buildExportMenuItems(): MenuItem[] {
  return [
    { kind: "heading", label: "Markdown 与网页" },
    { label: "Markdown (.md)", onClick: () => downloadMarkdown() },
    { label: "HTML", onClick: () => void exportHtml() },
    { label: "HTML（选择排版模板…）", onClick: () => openHtmlTemplateExportDialog() },
    { label: "离线演示稿 (.slides.html)", onClick: () => void exportSlidesHtml() },
    { kind: "separator" },
    { kind: "heading", label: "打印与文档" },
    { label: "PDF", shortcut: "Ctrl+Alt+P", onClick: () => void exportPdf() },
    {
      label: "Word / EPUB / LaTeX…",
      onClick: () => void openPandocExportDialog(),
    },
  ];
}

/** 构建顶栏「插入」下拉菜单 */
function buildInsertMenuItems(): MenuItem[] {
  const byGroup = (group: "common" | "diagram" | "structure") =>
    INSERT_CATALOG.filter((entry) => entry.group === group).map((entry) => ({
      label: `${entry.icon}  ${entry.label}`,
      shortcut: entry.shortcut,
      onClick: () => executeToolbarInsertAction(entry.id),
    }));

  return [
    { kind: "heading", label: "基础与标题" },
    ...byGroup("common"),
    { kind: "separator" },
    { kind: "heading", label: "可视化图表" },
    ...byGroup("diagram"),
    { kind: "separator" },
    { kind: "heading", label: "列表与结构" },
    ...byGroup("structure"),
  ];
}

function executeToolbarInsertAction(action: InsertActionId): void {
  showNoteEditor();
  focusedEditor().executeInsertAction(action);
}

/** 绑定文件菜单与插入菜单按钮 */
if (btnFileMenu) btnFileMenu.addEventListener("click", () => openMenu(btnFileMenu, buildFileMenuItems()));
if (btnInsertMenu) btnInsertMenu.addEventListener("click", () => openMenu(btnInsertMenu, buildInsertMenuItems()));

btnOpenSettingsQuick?.addEventListener("click", () => openSettingsModal());

/**
 * 自动保存入口：按设置决定是否真正落盘。
 *
 * 关键：**不能只看 activeDocId**。右栏文档同样可能变脏，
 * 而 activeDocId 只代表左栏（审查 P0：右栏随改随存漏写）。
 * 因此按文档 ID 遍历所有「脏 + 有路径」的文档，逐份串行写盘。
 */
async function runAutoSave(reason: "change" | "interval" | "manual"): Promise<void> {
  if (tabClosePending || windowClosePending) return;
  if (reason === "change" && !shouldSaveOnChange(autoSaveSettings, true)) return;

  const pending = documents.filter((d) => d.dirty && d.filePath);
  if (!pending.length) return;

  showSaveStatus(reason === "interval" ? "自动保存中…" : "保存中…", "saving");
  let ok = true;
  for (const doc of pending) {
    // 每份文档独立串行：先留基线快照再写盘
    await writeHistoryCopy(doc.id);
    if (!await writeDocumentToDisk(doc.id)) ok = false;
  }
  showSaveStatus(
    ok ? (reason === "interval" ? "已自动保存" : "已保存") : "保存失败",
    ok ? "saved" : "error"
  );
}

/** 内容变化后按设置调度自动保存 */
function scheduleAutoSaveOnChange() {
  if (autoSaveSettings.mode !== "onChange") return;
  if (autoSaveOnChangeTimer) clearTimeout(autoSaveOnChangeTimer);
  // 合并连续输入，避免每敲一个字就写盘
  autoSaveOnChangeTimer = setTimeout(() => {
    autoSaveOnChangeTimer = null;
    void runAutoSave("change");
  }, 800);
}

/**
 * 关闭窗口时若仍有未保存修改：
 * 先弹窗询问 → 需要保存则立刻写盘 → 再关闭。
 * 同步返回无法 await，因此在 Electron 里通过主进程的 close 事件协调。
 */
/**
 * 是否存在"真正需要保存"的内容。
 *
 * 只判断 dirty 是不够的：新建的空白文档也会被标记为 dirty，
 * 但用户什么都没写时不该弹窗打扰。
 * 因此额外要求内容非空白。
 */
/**
 * 是否存在"真正需要保存"的内容。
 *
 * 三条规则：
 * - 已落盘文件：dirty 就说明与磁盘不一致；
 * - 未命名文档：只有写了字才算未保存（空白临时文档不打扰用户）；
 * - 空白临时文档（关掉全部标签后自动生成的那张）：同样按"有字才算"处理，
 *   因此用户没输入时直接退出，输入过才提示保存。
 */
/**
 * 两段 Markdown 是否等价（忽略末尾换行、行尾空白、换行符风格）。
 *
 * 用于区分"文件真的被外部改了"与"只是元数据抖动"：
 * 保存后立刻轮询时，Windows 可能还没刷新 stat 信息，mtime/size
 * 对不上但内容其实一模一样。
 */
function sameMarkdown(a: string, b: string): boolean {
  return normalizeForCompare(a) === normalizeForCompare(b);
}

function unsavedDocuments(): StoredDocument[] {
  return documents.filter((doc) => needsDocumentSave(doc, readDocumentMarkdown(doc)));
}

type CloseChoice = "save" | "discard" | "cancel";

function promptUnsavedChanges(dirty: StoredDocument[], exiting = false): Promise<CloseChoice> {
  return new Promise((resolve) => {
    let choice: CloseChoice = "cancel";
    const target = dirty.length === 1 ? `「${dirty[0].title}」` : `${dirty.length} 篇文档`;
    const action = exiting ? "退出应用" : "关闭标签";
    const message = `${target}有未保存的修改。${action}前要保存吗？`;
    const handle = openDialog({
      title: "未保存的修改",
      body: `<p class="ty-modal-desc">${escapeHtml(message)}</p>`,
      actions: [
        { label: "取消" },
        { label: "不保存", onClick: () => { choice = "discard"; } },
        {
          label: exiting ? "保存并退出" : "保存并关闭",
          variant: "primary",
          onClick: () => { choice = "save"; },
        },
      ],
      onClose: () => resolve(choice),
    });
    const prefix = exiting ? "close-confirm" : "tab-close-confirm";
    handle.overlay.id = `${prefix}-overlay`;
    handle.overlay.querySelectorAll<HTMLButtonElement>("[data-action-index]").forEach((button, index) => {
      button.id = `${prefix}-${["cancel", "discard", "save"][index]}`;
    });
  });
}

async function saveDocumentBeforeClose(docId: string): Promise<boolean> {
  const doc = documents.find((item) => item.id === docId);
  if (!doc || !needsDocumentSave(doc, readDocumentMarkdown(doc))) return true;
  if (!getDesktopAPI()) {
    const markdown = readDocumentMarkdown(doc);
    doDownloadFile(markdown, suggestedSaveName(documents, doc.id));
    doc.content = doc.savedContent = markdown;
    doc.dirty = false;
    return true;
  }
  if (!doc.filePath) return saveDocumentAs(docId);
  showSaveStatus("保存中…", "saving");
  await writeHistoryCopy(docId);
  const saved = await writeDocumentToDisk(docId);
  showSaveStatus(saved ? "已保存" : "保存失败", saved ? "saved" : "error");
  return saved;
}

/** 关闭流程：必要时提醒、保存，再真正关闭 */
async function handleCloseRequest(): Promise<void> {
  if (tabClosePending || windowClosePending) return;
  windowClosePending = true;
  const api = getDesktopAPI();
  let shouldClose = true;

  try {
    if (!commitDrawingText()) {
      shouldClose = false;
      return;
    }
    const dirty = unsavedDocuments();
    if (dirty.length) {
      const choice = await promptUnsavedChanges(dirty, true);
      if (choice === "cancel") {
        shouldClose = false;
      } else if (choice === "save") {
        // 逐个保存所有脏文档，确保关窗不丢内容
        for (const doc of dirty) {
          if (!await saveDocumentBeforeClose(doc.id)) {
            shouldClose = false;
            break;
          }
        }
        if (unsavedDocuments().length) shouldClose = false;
      }
    }
  } catch (err) {
    console.error("关闭前保存失败", err);
    shouldClose = false;
  } finally {
    windowClosePending = false;
    // 无论成功与否都要给主进程一个明确答复，
    // 否则用户再点关闭按钮将没有任何反应。
    if (shouldClose) {
      api?.confirmClose?.();
    }
  }
}

// 桌面版：主进程拦截关窗后交给渲染层处理
getDesktopAPI()?.onCloseRequested?.(() => {
  void handleCloseRequest();
});

// 自动化测试钩子：在页面内触发一次关闭流程（不真正退出进程）
(window as any).__MARKWEAVE_TEST_CLOSE__ = () => handleCloseRequest();

// 自动化测试钩子：弹出统一的确认框，用于验证样式一致性
(window as any).__MARKWEAVE_TEST_CONFIRM__ = () =>
  confirmDialog("这是一个用于验证样式的确认框。", {
    title: "统一对话框验证",
    confirmLabel: "确定",
  });

// 自动化测试钩子：列出当前文档可恢复的快照
(window as any).__MARKWEAVE_TEST_SNAPSHOTS__ = () => listSnapshotEntries(activeDocId);

// Web 版：使用浏览器原生离校提示
window.addEventListener("beforeunload", (event) => {
  if (editor.commitMwCanvasText() && !unsavedDocuments().length) return;
  event.preventDefault();
  event.returnValue = "";
});

// 初始化加载并应用设置
applySettings(loadSettings());

/**
 * 载入自定义主题（桌面版读取 %userData%/themes/*.css）。
 * 失败时静默降级为内置主题，不影响启动。
 */
async function refreshCustomThemes(): Promise<void> {
  const api = getDesktopAPI();
  if (!api?.listCustomThemes) return;
  try {
    const themes = await api.listCustomThemes();
    if (!Array.isArray(themes)) return;
    registerCustomThemes(
      themes.map((theme) => ({
        id: theme.id,
        label: theme.label,
        dark: false,
        description: `自定义主题：${theme.label}`,
        css: theme.css,
      }))
    );
    const settings = loadSettings();
    // 之前选中的自定义主题现在可以真正生效
    applyBuiltInTheme(effectiveEditorTheme(settings.editorTheme, document.body.classList.contains("theme-night")));
  } catch (err) {
    console.warn("加载自定义主题失败", err);
  }
}

void refreshCustomThemes();

async function refreshDesktopStorageConfig(): Promise<void> {
  const api = getDesktopAPI();
  if (!api?.getStorageConfig) return;
  try {
    let cfg = await api.getStorageConfig();
    const legacyCustomHistoryDir = autoSaveSettings.historyDir.trim();
    if (legacyCustomHistoryDir && !cfg.customBackupDir && api.setStorageConfig) {
      cfg = await api.setStorageConfig({ customBackupDir: legacyCustomHistoryDir });
    }
    desktopStorageConfig = cfg;
  } catch (err) {
    console.warn("加载桌面存储目录配置失败", err);
  }
}

void refreshDesktopStorageConfig();

// 外部修改轮询（仅桌面版有 statFile 时生效）
if (getDesktopAPI()?.statFile) {
  const active = documents.find((d) => d.id === activeDocId);
  if (active?.filePath) void refreshTrackedFile(active.id, active.filePath);
  setInterval(() => void pollExternalChanges(), POLL_INTERVAL_MS);
}

// 专注模式
btnFocusMode.addEventListener("click", () => {
  const active = document.body.classList.toggle("mode-focus");
  btnFocusMode.setAttribute("aria-pressed", String(active));
});

// 打字机模式
btnTypewriterMode.addEventListener("click", () => {
  const active = document.body.classList.toggle("mode-typewriter");
  btnTypewriterMode.setAttribute("aria-pressed", String(active));
});

/**
 * 导出独立 HTML：内联排版主题、KaTeX 样式与预渲染的 Mermaid 图，
 * 生成的文件可离线直接打开。
 */
/**
 * 获取更新通道。
 *
 * 目前返回空实现（界面显示「未接入更新服务」）。
 * 未来接入时把这里换成真实实现即可，调用方无需改动。
 */
function getUpdateChannel(currentVersion: string): UpdateChannel {
  return createUnsupportedChannel(currentVersion);
}

/** 读取当前文档的 YAML front matter（没有则返回空对象） */
function currentFrontMatter(): FrontMatter {
  // 源码模式下的修改还没同步进 ProseMirror 文档，导出必须读 textarea
  if (isSourceMode) {
    return frontMatterFromNode(extractSourceFrontMatterText(sourceEditor.value));
  }
  const doc = editor.getDocument();
  let content: string | null = null;
  doc.forEach((node) => {
    if (content === null && node.type.name === "yaml_frontmatter") {
      content = node.attrs.content ?? "";
    }
  });
  return frontMatterFromNode(content);
}

/** 取出 Markdown 文本开头的 YAML front matter（去掉 --- 分隔行） */
function extractSourceFrontMatterText(markdown: string): string | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  return match ? match[1] : null;
}

/**
 * 把文档里的图片 src 读成 data URL，供独立 HTML 导出内联。
 * 网络地址 / data URL 原样返回；读不到的返回 null（导出时保留原 src）。
 */
async function readLocalImageAsDataUrl(
  src: string,
  documentPath: string | null
): Promise<string | null> {
  if (!src) return null;
  if (/^(?:data:|https?:)/i.test(src)) return src;
  if (!documentPath) return null;

  const api = getDesktopAPI();
  if (!api?.readFile) return null;

  // 相对路径按文档目录展开；file:// 前缀去掉后直接读
  let absolute: string;
  if (/^file:\/\//i.test(src)) {
    absolute = decodeURI(src.replace(/^file:\/\//i, "")).replace(/^\/([a-zA-Z]:)/, "$1");
  } else if (/^[a-zA-Z]:[\\/]/.test(src)) {
    absolute = src;
  } else {
    absolute = joinPath(dirname(documentPath), src.replace(/^\.\//, ""));
  }

  try {
    const result = await api.readImage?.(absolute);
    return result?.dataUrl ?? null;
  } catch {
    return null;
  }
}

/**
 * 导出用的文档快照。
 * 源码模式下编辑器的 ProseMirror 文档是旧的（编辑只写进了 textarea），
 * 必须把 textarea 内容解析成文档再导出，否则导出的是上一次的内容。
 */
function documentForExport(): PMNode {
  if (isSourceMode) {
    return markdownToDoc(sourceEditor.value, schema);
  }
  return editor.getDocument();
}

async function exportHtml(templateId?: ExportTemplateId): Promise<void> {
  const currentDoc = documents.find((d) => d.id === activeDocId);
  const rawTitle = currentDoc ? currentDoc.title : "MarkWeave 导出文档";
  const settings = loadSettings();
  const doc = documentForExport();

  // front matter 里的 title 优先于文件名
  const front = currentFrontMatter();
  const title = resolveHtmlTitle(front, rawTitle.replace(/\.md$/, ""));

  let mermaidSvgs: string[] = [];
  try {
    mermaidSvgs = await renderMermaidForExport(doc, {
      dark: document.body.classList.contains("theme-night"),
    });
  } catch (err) {
    console.warn("Mermaid 预渲染失败，导出将保留源代码块", err);
  }

  // KaTeX 字体体积较大，仅在导出时按需载入并内联
  let katexFontCss = "";
  try {
    const { buildKatexFontCss } = await import("./export/katex-fonts");
    katexFontCss = buildKatexFontCss();
  } catch (err) {
    console.warn("KaTeX 字体内联失败，公式将回退到系统字体", err);
  }

  const htmlContent = await toStandaloneHtml(doc, {
    title,
    themeId: effectiveEditorTheme(settings.editorTheme, document.body.classList.contains("theme-night")),
    templateId,
    dark: document.body.classList.contains("theme-night"),
    mermaidSvgs,
    katexFontCss,
    // front matter 里 toc: true 时生成目录
    toc: front.toc === true,
    tocDepth: front.tocDepth ?? 3,
    resolveImage: (src) => readLocalImageAsDataUrl(src, currentDoc?.filePath ?? null),
  });

  const blob = new Blob([htmlContent], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title}.html`;
  a.click();
  URL.revokeObjectURL(url);
}

async function renderSlidesHtml(markdown: string, dark: boolean): Promise<{ title: string; slidesHtml: string[] }> {
  const currentDoc = documents.find((d) => d.id === activeDocId);
  const baseTitle = (currentDoc?.title ?? "演示文稿").replace(/\.(?:md|markdown)$/i, "");
  const deck = splitMarkdownIntoSlides(markdown, baseTitle);

  const slidesHtml: string[] = [];
  for (const slide of deck.slides) {
    const slideDoc = markdownToDoc(slide.markdown, schema);
    let svgs: string[] = [];
    try {
      svgs = await renderMermaidForExport(slideDoc, { dark });
    } catch {
      svgs = [];
    }
    let html = toHtml(slideDoc, false);
    if (svgs.length > 0) {
      let idx = 0;
      html = html.replace(/<pre><code([^>]*)>([\s\S]*?)<\/code><\/pre>/g, (whole, attrs: string) => {
        if (!/class="language-(mermaid|graph|flowchart)"/.test(attrs)) return whole;
        const svg = svgs[idx++];
        return svg ? `<div class="md-diagram-preview">${svg}</div>` : whole;
      });
    }
    slidesHtml.push(html);
  }
  return { title: deck.title, slidesHtml };
}

async function exportSlidesHtml(): Promise<void> {
  const markdown = isSourceMode ? sourceEditor.value : editor.getMarkdown();
  const dark = document.body.classList.contains("theme-night");
  const { title, slidesHtml } = await renderSlidesHtml(markdown, dark);
  const htmlContent = buildStandaloneSlideHtml({ title, slidesHtml, dark });
  const blob = new Blob([htmlContent], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${title}.slides.html`;
  a.click();
  URL.revokeObjectURL(url);
  toast(`已导出离线演示稿 ${title}.slides.html`, "success");
}

async function openPresentationMode(): Promise<void> {
  const markdown = isSourceMode ? sourceEditor.value : editor.getMarkdown();
  const dark = document.body.classList.contains("theme-night");
  const { title, slidesHtml } = await renderSlidesHtml(markdown, dark);
  openSlideModeOverlay({
    title,
    slidesHtml,
    dark,
    onExportSlides: () => void exportSlidesHtml(),
  });
}

function openHtmlTemplateExportDialog(): void {
  const cards = EXPORT_TEMPLATES.map(
    (tpl) => `
      <label class="ty-export-option-card ${tpl.id === "academic-thesis" ? "selected" : ""}" data-tpl="${tpl.id}">
        <input type="radio" name="html-export-tpl" value="${tpl.id}" ${tpl.id === "academic-thesis" ? "checked" : ""} />
        <div class="ty-export-option-content">
          <div class="ty-export-option-title">${escapeHtml(tpl.label)}</div>
          <div class="ty-export-option-desc">${escapeHtml(tpl.description)}</div>
        </div>
      </label>
    `
  ).join("");

  const handle = openDialog({
    title: "选择排版模板导出 HTML",
    titleInfo: "内置学术论文、技术规范、极简简历与公众号排版样式模板，与所选主题叠加输出离线可读网页。",
    maxWidth: 560,
    body: `<div class="ty-pandoc-formats">${cards}</div>`,
    actions: [
      { label: "取消" },
      {
        label: "导出 HTML",
        variant: "primary",
        onClick: () => {
          const tpl =
            (handle.query<HTMLInputElement>('input[name="html-export-tpl"]:checked')
              ?.value as ExportTemplateId) || "default";
          void exportHtml(tpl);
        },
      },
    ],
  });

  handle.overlay.querySelectorAll<HTMLElement>(".ty-export-option-card").forEach((card) => {
    card.addEventListener("click", () => {
      handle.overlay
        .querySelectorAll(".ty-export-option-card")
        .forEach((c) => c.classList.remove("selected"));
      card.classList.add("selected");
    });
  });
}

/** 打开格式选择对话框，并在选择后执行转换 */
async function openPandocExportDialog(): Promise<void> {
  const api = getDesktopAPI();

  if (!api?.convertWithPandoc) {
    await alertDialog("Pandoc 导出仅在桌面版可用。", "仅桌面版");
    return;
  }
  // 收窄后的引用，供闭包使用
  const pandocConvert = api.convertWithPandoc;

  // 先检测 pandoc 是否可用，避免用户选完格式才失败
  const detected = await api.detectPandoc?.();
  if (detected && !detected.available) {
    await alertDialog(
      `未检测到 pandoc。\n\n${detected.error ?? ""}\n\n` +
        "请先安装 pandoc（https://pandoc.org/installing.html），安装后重启本程序。",
      "未找到 pandoc"
    );
    return;
  }

  const currentDoc = documents.find((d) => d.id === activeDocId);
  const front = currentFrontMatter();
  const baseTitle = resolveHtmlTitle(
    front,
    (currentDoc?.title ?? "document").replace(/\.md$/i, "")
  );

  const formatCards = PANDOC_FORMATS.map(
    (f) => `
      <label class="ty-export-option-card ${f.id === "docx" ? "selected" : ""}"
             data-format="${f.id}">
        <input type="radio" name="pandoc-format" value="${f.id}" ${f.id === "docx" ? "checked" : ""} />
        <div class="ty-export-option-content">
          <div class="ty-export-option-title">${f.label}</div>
          <div class="ty-export-option-desc">${f.description}</div>
        </div>
      </label>`
  ).join("");

  const pandocHint = detected?.version
    ? `通过 pandoc（${detected.version}）转换，适合输出到 Word、EPUB、LaTeX 等多种格式。`
    : "通过 pandoc 转换，适合输出到 Word、EPUB、LaTeX 等多种格式。";

  const templateOpts = EXPORT_TEMPLATES.map(
    (tpl) => `<option value="${tpl.id}">${escapeHtml(tpl.label)}</option>`
  ).join("");

  const handle = openDialog({
    title: "导出为其他格式",
    titleInfo: pandocHint,
    maxWidth: 560,
    body: `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;">
        <label for="pandoc-template-select" style="font-size:12.5px;font-weight:600;">出版排版模板</label>
        <select id="pandoc-template-select" class="ty-settings-select">${templateOpts}</select>
      </div>
      <div class="ty-pandoc-formats">${formatCards}</div>
    `,
    actions: [
      { label: "取消" },
      {
        label: "导出",
        variant: "primary",
        onClick: () => {
          const selected =
            handle.query<HTMLInputElement>('input[name="pandoc-format"]:checked')?.value ??
            "docx";
          const templateId =
            (handle.query<HTMLSelectElement>("#pandoc-template-select")?.value as ExportTemplateId) ||
            "default";
          void runPandocExport(selected, templateId);
        },
      },
    ],
  });

  // 卡片选中态
  handle.overlay.querySelectorAll<HTMLElement>(".ty-export-option-card").forEach((card) => {
    card.addEventListener("click", () => {
      handle.overlay
        .querySelectorAll(".ty-export-option-card")
        .forEach((c) => c.classList.remove("selected"));
      card.classList.add("selected");
    });
  });

  /** 执行实际的 pandoc 转换 */
  async function runPandocExport(selected: string, templateId: ExportTemplateId): Promise<void> {
    const format = getFormat(selected);

    showSaveStatus("导出中…", "saving");

    const markdown = isSourceMode ? sourceEditor.value : editor.getMarkdown();
    const result = await pandocConvert({
      // 相对路径图片在 Word/EPUB 里会被 pandoc 当成不存在的文件，
      // 导出前展开成绝对路径（临时文件在别的目录，相对路径必然失效）
      markdown: absolutizeImagePaths(markdown, currentDoc?.filePath ?? null),
      format: selected,
      suggestedName: `${baseTitle}.${format.extension}`,
      metadata: {
        ...buildExportMeta(front, baseTitle).metadata,
        ...buildTemplatePandocMetadata(templateId),
      },
    });

    if (result?.ok) {
      showSaveStatus("已导出", "saved");
      toast(`已导出为 ${format.label}`, "success");
    } else if (result?.canceled) {
      showSaveStatus("已取消", "idle");
    } else {
      showSaveStatus("导出失败", "error");
      await alertDialog(`导出失败：${result?.error ?? "未知错误"}`, "导出失败");
    }
  }
}

async function exportPdf(): Promise<void> {
  const api = getDesktopAPI();
  noteView?.showNote(false);
  const currentDoc = documents.find((d) => d.id === activeDocId);
  // 源码模式下编辑器 DOM 里是旧内容，导出前先把 textarea 同步进 ProseMirror，
  // 否则 printToPDF 打印的是上一次渲染的结果。
  if (isSourceMode) {
    const doc0 = documents.find((d) => d.id === activeDocId);
    if (doc0) {
      doc0.content = sourceEditor.value;
      doc0.dirty = true;
      doc0.updatedAt = Date.now();
    }
    editor.setMarkdown(sourceEditor.value);
  }
  const front = currentFrontMatter();
  const title = resolveHtmlTitle(
    front,
    currentDoc ? currentDoc.title.replace(/\.md$/, "") : "document"
  );

  if (!api?.printToPdf) {
    window.print();
    return;
  }

  const settings = loadSettings();
  // front matter 的 papersize 覆盖设置里的默认纸张
  const frontPaper = resolvePaperSize(front, Object.keys(PAPER_SIZES_MICRONS));
  const options = frontPaper
    ? normalizePdfOptions({ ...settings.pdf, paper: frontPaper as PaperSize })
    : settings.pdf;

  // 默认位置：文档旁边；没有路径时交给主进程退回系统「文档」目录。
  // 用户仍会在保存对话框里确认最终位置（与 HTML / Markdown 导出一致）。
  const suggestedPath = currentDoc?.filePath
    ? joinPath(dirname(currentDoc.filePath), `${title}.pdf`)
    : undefined;

  showSaveStatus("导出中…", "saving");
  const result = await api.printToPdf({
    path: suggestedPath,
    suggestedName: `${title}.pdf`,
    options: toElectronPdfOptions(options),
  });

  if (result?.canceled) {
    showSaveStatus("已取消", "idle");
    return;
  }
  if (result?.path) {
    showSaveStatus("已导出", "saved");
    toast(`已导出 PDF：${extractFileName(result.path)}`, "success");
    return;
  }

  showSaveStatus("导出失败", "error");
  await alertDialog(
    `PDF 导出失败${result?.error ? `：${result.error}` : ""}`,
    "导出失败"
  );
}


// Electron 桌面菜单与文件打开集成
const desktopAPI = getDesktopAPI();
if (desktopAPI) {
  const insertActions: Partial<Record<string, InsertActionId>> = {
    "insert-heading-1": "heading_1",
    "insert-heading-2": "heading_2",
    "insert-heading-3": "heading_3",
    "insert-mermaid": "mermaid",
    "insert-mw-canvas": "mw_canvas",
    "insert-task-list": "task_list",
    "insert-bullet-list": "bullet_list",
    "insert-ordered-list": "ordered_list",
    "insert-blockquote": "blockquote",
    "insert-horizontal-rule": "horizontal_rule",
    "insert-front-matter": "front_matter",
  };
  desktopAPI.onMenuAction((action: string) => {
    const insertAction = insertActions[action];
    if (insertAction) {
      executeToolbarInsertAction(insertAction);
      return;
    }
    switch (action) {
      case "undo":
      case "redo":
        runNativeEditHistory(action, isSourceMode || noteView?.isShowingOriginal()
          ? undefined
          : (redo) => runHistoryWithInkFeedback(redo));
        break;
      case "new-file":
        handleNewFile();
        break;
      case "open-file":
        void handleOpenFile();
        break;
      case "open-folder":
        void handleOpenFolder();
        break;
      case "quick-open":
        focusSidebarSearch();
        break;
      case "open-recent":
        openRecentFilesDialog();
        break;
      case "reopen-closed":
        reopenLastTab();
        break;
      case "save":
        void handleSave();
        break;
      case "save-as":
        void handleSaveAs();
        break;
      case "save-all":
        void saveAllDocuments();
        break;
      case "restore-snapshot":
        void openRestoreDialog();
        break;
      case "import-pdf":
        void importPdfFromMenu();
        break;
      case "pdf-proofing":
        openPdfProofingForCurrentDoc();
        break;
      case "translation-sidebar":
        assistant?.translate();
        break;
      case "import-translate":
        void importAndTranslate();
        break;
      case "literature-tools":
        void openLiteratureTools();
        break;
      case "synthesis-studio":
        void openSynthesisStudioDialog();
        break;
      case "presentation":
        void openPresentationMode();
        break;
      case "export-markdown":
        downloadMarkdown();
        break;
      case "export-html":
        void exportHtml();
        break;
      case "export-html-template":
        openHtmlTemplateExportDialog();
        break;
      case "export-slides":
        void exportSlidesHtml();
        break;
      case "export-pdf":
        void exportPdf();
        break;
      case "export-pandoc":
        void openPandocExportDialog();
        break;
      case "doc-properties":
        void openDocumentProperties();
        break;
      case "reveal-file":
        void revealCurrentFile();
        break;
      case "show-in-sidebar":
        void showCurrentFileInSidebar();
        break;
      case "move-file":
        void moveCurrentFile();
        break;
      case "delete-file":
        void deleteCurrentFile();
        break;
      case "preferences":
        openSettingsModal();
        break;
      case "insert-table":
        handleOpenInsertTable();
        break;
      case "insert-code-fence":
        handleInsertCodeBlock();
        break;
      case "insert-math-block":
        handleInsertMathBlock();
        break;
      case "insert-image":
        handleInsertImage();
        break;
      case "new-uml":
      case "insert-uml":
        void handleInsertUml();
        break;
      case "command-palette":
        openGlobalCommandPalette();
        break;
      case "toggle-source":
        toggleSourceMode();
        break;
      case "toggle-sidebar":
        toggleSidebar();
        break;
      case "toggle-theme":
        toggleTheme();
        break;
      case "split-right":
        splitFromCommand();
        break;
      case "toggle-split":
        toggleSplitFromCommand();
        break;
      case "focus-pane":
        focusOtherPane();
        break;
    }
  });

  const openDirectoryAsWorkspace = async (dirPath: string) => {
    if (!dirPath) return;
    const workspace = await refreshFolderWorkspace(dirPath).catch(() => null);
    if (!workspace) return;
    applyWorkspace(workspace);
    setSidebarExpanded(true);
    document.querySelector<HTMLElement>('.ty-sidebar-tab[data-tab="files"]')?.click();
    if (workspace.files.length > 0) {
      const hasFileFromWorkspace = documents.some(
        (d) =>
          d.filePath &&
          d.filePath.replace(/\\/g, "/").toLowerCase().startsWith(
            `${workspace.root.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()}/`
          )
      );
      if (!hasFileFromWorkspace) {
        await openWorkspaceFile(workspace.files[0].path);
      }
    }
  };

  desktopAPI.onOpenPath(async (filePath: string) => {
    if (!filePath) return;
    try {
      if (isPdfFile(filePath)) {
        await parsePdfWithMineru(filePath);
      } else if (desktopAPI.readFile) {
        const file = await desktopAPI.readFile(filePath);
        if (file) {
          await openSelectedFile(file);
        }
      }
    } catch (err) {
      console.error("Failed to open path from desktop API:", filePath, err);
    }
  });

  desktopAPI.onOpenFolder?.((dirPath: string) => {
    void openDirectoryAsWorkspace(dirPath);
  });

  void desktopAPI.getLaunchTarget?.().then(async (target) => {
    if (!target) return;
    if (target.type === "folder") {
      await openDirectoryAsWorkspace(target.path);
    } else if (target.type === "file" && isPdfFile(target.path)) {
      await parsePdfWithMineru(target.path);
    } else if (target.type === "file" && desktopAPI.readFile) {
      const file = await desktopAPI.readFile(target.path);
      if (file) await openSelectedFile(file);
    }
  });
}

