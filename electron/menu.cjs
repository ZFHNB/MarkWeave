"use strict";

/**
 * Chinese and English dictionaries for native menu labels.
 */
const DICTIONARIES = {
  zh: {
    file: "文件",
    "new-file": "新建文件",
    "open-file": "打开文件…",
    "open-folder": "打开文件夹…",
    "quick-open": "搜索…",
    "open-recent": "打开最近文件",
    "reopen-closed": "重新打开关闭的文件",
    save: "保存",
    "save-as": "另存为…",
    "save-all": "保存全部文件",
    "restore-snapshot": "恢复历史版本…",
    "import-pdf": "导入 PDF 并解析…",
    "translation-sidebar": "文献翻译与译文校对",
    "literature-tools": "逐段翻译、网页剪藏与 PDF 解析…",
    "import-translate": "导入文献并翻译…",
    "pdf-proofing": "PDF 原文对照与校对…",
    "new-uml": "新建 UML 图形…",
    "synthesis-studio": "生成跨笔记综合研报…",
    presentation: "演示文稿模式",
    export: "导出",
    "export-markdown": "Markdown (.md)",
    "export-html": "HTML",
    "export-html-template": "HTML（选择排版模板…）",
    "export-slides": "离线演示稿 (.slides.html)",
    "export-pdf": "PDF",
    "export-pandoc": "Word / EPUB / LaTeX…",
    "doc-properties": "文档属性…",
    "reveal-file": "打开文件所在位置",
    "show-in-sidebar": "在侧边栏中显示",
    "move-file": "移动到…",
    "delete-file": "删除…",
    preferences: "偏好设置…",
    quit: "退出",
    edit: "编辑",
    undo: "撤销",
    redo: "重做",
    cut: "剪切",
    copy: "复制",
    paste: "粘贴",
    selectAll: "全选",
    find: "查找…",
    insert: "插入",
    "insert-heading-1": "一级标题",
    "insert-heading-2": "二级标题",
    "insert-heading-3": "三级标题",
    "insert-table": "插入表格",
    "insert-code-fence": "插入代码块",
    "insert-math-block": "插入公式块",
    "insert-image": "插入图片",
    "insert-mermaid": "Mermaid 流程图",
    "insert-mw-canvas": "自由画布（绘图块）",
    "insert-uml": "插入 UML 图形",
    "insert-task-list": "任务列表",
    "insert-bullet-list": "无序列表",
    "insert-ordered-list": "有序列表",
    "insert-blockquote": "引用块",
    "insert-horizontal-rule": "分割线",
    "insert-front-matter": "YAML Front Matter",
    view: "视图",
    "toggle-sidebar": "切换侧边栏",
    "command-palette": "命令面板…",
    "toggle-source": "切换源码视图",
    "toggle-theme": "切换主题",
    "split-right": "在右侧分栏打开",
    "toggle-split": "切换左右分栏",
    "focus-pane": "在左右分栏间切换焦点",
    "reset-zoom": "实际大小",
    "zoom-in": "放大",
    "zoom-out": "缩小",
    reload: "重新加载",
    "toggle-devtools": "开发者工具",
    help: "帮助",
    about: "关于 MarkWeave",
    "online-docs": "在线文档"
  },
  en: {
    file: "&File",
    "new-file": "New File",
    "open-file": "Open File…",
    "open-folder": "Open Folder…",
    "quick-open": "Search…",
    "open-recent": "Open Recent",
    "reopen-closed": "Reopen Closed File",
    save: "Save",
    "save-as": "Save As…",
    "save-all": "Save All Files",
    "restore-snapshot": "Restore Previous Version…",
    "import-pdf": "Import PDF…",
    "translation-sidebar": "Translate and Proofread",
    "literature-tools": "Translate a Passage, Clip or Parse PDF…",
    "import-translate": "Import and Translate…",
    "pdf-proofing": "Compare and Proofread PDF…",
    "new-uml": "New UML Diagram…",
    "synthesis-studio": "Generate Cross-Note Report…",
    presentation: "Presentation Mode",
    export: "Export",
    "export-markdown": "Markdown (.md)",
    "export-html": "HTML",
    "export-html-template": "HTML with Template…",
    "export-slides": "Offline Slides (.slides.html)",
    "export-pdf": "PDF",
    "export-pandoc": "Word / EPUB / LaTeX…",
    "doc-properties": "Document Properties…",
    "reveal-file": "Show in Folder",
    "show-in-sidebar": "Show in Sidebar",
    "move-file": "Move To…",
    "delete-file": "Delete…",
    preferences: "Preferences…",
    quit: "Quit",
    edit: "&Edit",
    undo: "Undo",
    redo: "Redo",
    cut: "Cut",
    copy: "Copy",
    paste: "Paste",
    selectAll: "Select All",
    find: "Find…",
    insert: "&Insert",
    "insert-heading-1": "Heading 1",
    "insert-heading-2": "Heading 2",
    "insert-heading-3": "Heading 3",
    "insert-table": "Insert Table",
    "insert-code-fence": "Insert Code Block",
    "insert-math-block": "Insert Math Block",
    "insert-image": "Insert Image",
    "insert-mermaid": "Mermaid Flowchart",
    "insert-mw-canvas": "Free Canvas",
    "insert-uml": "Insert UML Diagram",
    "insert-task-list": "Task List",
    "insert-bullet-list": "Bullet List",
    "insert-ordered-list": "Numbered List",
    "insert-blockquote": "Block Quote",
    "insert-horizontal-rule": "Horizontal Rule",
    "insert-front-matter": "YAML Front Matter",
    view: "&View",
    "toggle-sidebar": "Toggle Sidebar",
    "command-palette": "Command Palette…",
    "toggle-source": "Toggle Source View",
    "toggle-theme": "Toggle Theme",
    "split-right": "Open to the Side",
    "toggle-split": "Toggle Split View",
    "focus-pane": "Focus Other Pane",
    "reset-zoom": "Actual Size",
    "zoom-in": "Zoom In",
    "zoom-out": "Zoom Out",
    reload: "Reload",
    "toggle-devtools": "Toggle Developer Tools",
    help: "&Help",
    about: "About MarkWeave",
    "online-docs": "Documentation"
  }
};

/**
 * Builds the Electron application menu template.
 * @param {(action: string) => void} sendAction Callback to dispatch menu actions to renderer.
 * @param {{ isDev?: boolean, language?: string, platform?: string }} [options] Menu configuration.
 * @returns {Array<Object>} Electron menu template.
 */
function buildMenuTemplate(sendAction, options = {}) {
  const isDev = Boolean(options && options.isDev);
  const lang = options && typeof options.language === "string" && options.language.toLowerCase() === "en" ? "en" : "zh";
  const dict = DICTIONARIES[lang] || DICTIONARIES.zh;
  const action = typeof sendAction === "function" ? sendAction : () => {};
  const command = (id, accelerator) => ({
    id,
    label: dict[id],
    ...(accelerator ? { accelerator } : {}),
    click: () => action(id)
  });
  const historyCommand = (id, accelerator) =>
    (options?.platform ?? process.platform) === "win32"
      // Keep the shortcut visible while the focused editor handles the real keypress.
      ? { ...command(id, accelerator), registerAccelerator: false }
      : { id, label: dict[id], role: id };

  const template = [
    {
      id: "file",
      label: dict.file,
      submenu: [
        {
          id: "new-file",
          label: dict["new-file"],
          accelerator: "CmdOrCtrl+N",
          click: () => action("new-file")
        },
        {
          id: "open-file",
          label: dict["open-file"],
          accelerator: "CmdOrCtrl+O",
          click: () => action("open-file")
        },
        {
          id: "open-folder",
          label: dict["open-folder"],
          accelerator: "CmdOrCtrl+Shift+O",
          click: () => action("open-folder")
        },
        { type: "separator" },
        {
          id: "quick-open",
          label: dict["quick-open"],
          accelerator: "CmdOrCtrl+K",
          click: () => action("quick-open")
        },
        {
          id: "open-recent",
          label: dict["open-recent"],
          click: () => action("open-recent")
        },
        {
          id: "reopen-closed",
          label: dict["reopen-closed"],
          accelerator: "CmdOrCtrl+Shift+T",
          click: () => action("reopen-closed")
        },
        { type: "separator" },
        {
          id: "save",
          label: dict.save,
          accelerator: "CmdOrCtrl+S",
          click: () => action("save")
        },
        {
          id: "save-as",
          label: dict["save-as"],
          accelerator: "CmdOrCtrl+Shift+S",
          click: () => action("save-as")
        },
        {
          id: "save-all",
          label: dict["save-all"],
          click: () => action("save-all")
        },
        { type: "separator" },
        {
          id: "restore-snapshot",
          label: dict["restore-snapshot"],
          click: () => action("restore-snapshot")
        },
        { type: "separator" },
        {
          id: "import-pdf",
          label: dict["import-pdf"],
          click: () => action("import-pdf")
        },
        command("import-translate"),
        command("translation-sidebar"),
        command("literature-tools"),
        command("pdf-proofing"),
        command("new-uml"),
        command("synthesis-studio"),
        command("presentation", "F5"),
        {
          id: "export",
          label: dict.export,
          submenu: [
            {
              id: "export-markdown",
              label: dict["export-markdown"],
              click: () => action("export-markdown")
            },
            {
              id: "export-html",
              label: dict["export-html"],
              click: () => action("export-html")
            },
            command("export-html-template"),
            command("export-slides"),
            { type: "separator" },
            {
              id: "export-pdf",
              label: dict["export-pdf"],
              accelerator: "CmdOrCtrl+Alt+P",
              click: () => action("export-pdf")
            },
            { type: "separator" },
            {
              id: "export-pandoc",
              label: dict["export-pandoc"],
              click: () => action("export-pandoc")
            }
          ]
        },
        { type: "separator" },
        {
          id: "doc-properties",
          label: dict["doc-properties"],
          click: () => action("doc-properties")
        },
        {
          id: "reveal-file",
          label: dict["reveal-file"],
          click: () => action("reveal-file")
        },
        {
          id: "show-in-sidebar",
          label: dict["show-in-sidebar"],
          click: () => action("show-in-sidebar")
        },
        {
          id: "move-file",
          label: dict["move-file"],
          click: () => action("move-file")
        },
        {
          id: "delete-file",
          label: dict["delete-file"],
          click: () => action("delete-file")
        },
        { type: "separator" },
        {
          id: "preferences",
          label: dict.preferences,
          accelerator: "CmdOrCtrl+,",
          click: () => action("preferences")
        },
        { type: "separator" },
        {
          id: "quit",
          label: dict.quit,
          accelerator: "CmdOrCtrl+Q",
          role: "quit",
          click: () => action("quit")
        }
      ]
    },
    {
      id: "edit",
      label: dict.edit,
      submenu: [
        historyCommand("undo", "Ctrl+Z"),
        historyCommand("redo", "Ctrl+Y"),
        { type: "separator" },
        { id: "cut", label: dict.cut, role: "cut" },
        { id: "copy", label: dict.copy, role: "copy" },
        { id: "paste", label: dict.paste, role: "paste" },
        { type: "separator" },
        { id: "selectAll", label: dict.selectAll, role: "selectAll" }
      ]
    },
    {
      id: "insert",
      label: dict.insert,
      submenu: [
        command("insert-heading-1"),
        command("insert-heading-2"),
        command("insert-heading-3"),
        command("insert-table", "CmdOrCtrl+T"),
        command("insert-code-fence", "CmdOrCtrl+Shift+K"),
        command("insert-math-block", "CmdOrCtrl+Shift+M"),
        command("insert-image", "CmdOrCtrl+Shift+I"),
        { type: "separator" },
        command("insert-mermaid"),
        command("insert-uml"),
        command("insert-mw-canvas"),
        { type: "separator" },
        command("insert-task-list"),
        command("insert-bullet-list"),
        command("insert-ordered-list"),
        command("insert-blockquote"),
        command("insert-horizontal-rule"),
        command("insert-front-matter")
      ]
    },
    {
      id: "view",
      label: dict.view,
      submenu: [
        {
          id: "command-palette",
          label: dict["command-palette"],
          accelerator: "CmdOrCtrl+Shift+P",
          click: () => action("command-palette")
        },
        { type: "separator" },
        {
          id: "toggle-sidebar",
          label: dict["toggle-sidebar"],
          accelerator: "CmdOrCtrl+Shift+L",
          click: () => action("toggle-sidebar")
        },
        {
          id: "toggle-source",
          label: dict["toggle-source"],
          accelerator: "CmdOrCtrl+/",
          click: () => action("toggle-source")
        },
        {
          id: "toggle-theme",
          label: dict["toggle-theme"],
          accelerator: "CmdOrCtrl+Shift+D",
          click: () => action("toggle-theme")
        },
        { type: "separator" },
        {
          id: "split-right",
          label: dict["split-right"],
          accelerator: "CmdOrCtrl+\\",
          click: () => action("split-right")
        },
        {
          id: "toggle-split",
          label: dict["toggle-split"],
          click: () => action("toggle-split")
        },
        {
          id: "focus-pane",
          label: dict["focus-pane"],
          accelerator: "CmdOrCtrl+Shift+Right",
          click: () => action("focus-pane")
        },
        { type: "separator" },
        {
          id: "reset-zoom",
          label: dict["reset-zoom"],
          accelerator: "CmdOrCtrl+0",
          role: "resetZoom",
          click: () => action("reset-zoom")
        },
        {
          id: "zoom-in",
          label: dict["zoom-in"],
          accelerator: "CmdOrCtrl+Plus",
          role: "zoomIn",
          click: () => action("zoom-in")
        },
        {
          id: "zoom-out",
          label: dict["zoom-out"],
          accelerator: "CmdOrCtrl+-",
          role: "zoomOut",
          click: () => action("zoom-out")
        },
        ...(isDev
          ? [
              { type: "separator" },
              {
                id: "reload",
                label: dict.reload,
                accelerator: "CmdOrCtrl+R",
                role: "reload",
                click: () => action("reload")
              },
              {
                id: "toggle-devtools",
                label: dict["toggle-devtools"],
                accelerator: "CmdOrCtrl+Shift+I",
                role: "toggleDevTools",
                click: () => action("toggle-devtools")
              }
            ]
          : [])
      ]
    },
    {
      id: "help",
      label: dict.help,
      submenu: [
        {
          id: "about",
          label: dict.about,
          click: () => action("about")
        }
      ]
    }
  ];

  return template;
}

module.exports = { buildMenuTemplate };
