/**
 * 统一的块级/元素插入目录（供顶部「插入」菜单、右键「插入 >」、块旁 `+` 按钮、`/` 快捷菜单共享）。
 */

export type InsertActionId =
  | "table"
  | "code_block"
  | "math_block"
  | "mermaid"
  | "uml"
  | "mw_canvas"
  | "image"
  | "horizontal_rule"
  | "task_list"
  | "bullet_list"
  | "ordered_list"
  | "blockquote"
  | "heading_1"
  | "heading_2"
  | "heading_3"
  | "front_matter";

export interface InsertCatalogEntry {
  id: InsertActionId;
  label: string;
  description: string;
  shortcut?: string;
  keywords: string[];
  icon: string;
  group: "common" | "diagram" | "structure";
}

export const INSERT_CATALOG: InsertCatalogEntry[] = [
  {
    id: "heading_1",
    label: "一级标题",
    description: "大章节标题",
    shortcut: "Ctrl+1",
    keywords: ["h1", "heading", "biaoti", "标题", "一级"],
    icon: "H1",
    group: "common",
  },
  {
    id: "heading_2",
    label: "二级标题",
    description: "子章节标题",
    shortcut: "Ctrl+2",
    keywords: ["h2", "heading", "biaoti", "标题", "二级"],
    icon: "H2",
    group: "common",
  },
  {
    id: "heading_3",
    label: "三级标题",
    description: "小节标题",
    shortcut: "Ctrl+3",
    keywords: ["h3", "heading", "biaoti", "标题", "三级"],
    icon: "H3",
    group: "common",
  },
  {
    id: "table",
    label: "表格…",
    description: "插入自定义行列与对齐表格",
    shortcut: "Ctrl+T",
    keywords: ["table", "biaoge", "表格", "grid"],
    icon: "▦",
    group: "common",
  },
  {
    id: "code_block",
    label: "代码块",
    description: "多语言高亮代码块",
    shortcut: "Ctrl+Shift+K",
    keywords: ["code", "fence", "daimakuai", "代码块", "```"],
    icon: "</>",
    group: "common",
  },
  {
    id: "math_block",
    label: "数学公式块",
    description: "独立 LaTeX / KaTeX 公式块",
    shortcut: "Ctrl+Shift+M",
    keywords: ["math", "latex", "katex", "gongshi", "公式"],
    icon: "∑",
    group: "common",
  },
  {
    id: "mermaid",
    label: "Mermaid 流程图",
    description: "可视化拖拽与双向源码流程图",
    keywords: ["mermaid", "flowchart", "diagram", "liuchengtu", "流程图", "图表"],
    icon: "❖",
    group: "diagram",
  },
  {
    id: "uml",
    label: "UML 图形…",
    description: "独立画布创建并嵌入可视化架构图",
    keywords: ["uml", "diagram", "tuxing", "架构图", "图形"],
    icon: "◇",
    group: "diagram",
  },
  {
    id: "mw_canvas",
    label: "自由画布",
    description: "在文档内嵌入可缩放的自由绘图与图文标注画布",
    keywords: ["draw", "canvas", "free", "huatu", "huabu", "绘图", "绘图块", "自由画布", "手绘", "白板"],
    icon: "✎",
    group: "diagram",
  },
  {
    id: "image",
    label: "图片…",
    description: "插入本地或网络图片",
    shortcut: "Ctrl+Shift+I",
    keywords: ["image", "img", "tupian", "图片"],
    icon: "🖼",
    group: "common",
  },
  {
    id: "task_list",
    label: "任务列表",
    description: "可勾选的待办清单",
    keywords: ["todo", "task", "checkbox", "renwu", "任务"],
    icon: "☑",
    group: "structure",
  },
  {
    id: "bullet_list",
    label: "无序列表",
    description: "项目符号列表",
    keywords: ["bullet", "ul", "list", "liebiao", "无序"],
    icon: "•",
    group: "structure",
  },
  {
    id: "ordered_list",
    label: "有序列表",
    description: "数字编号列表",
    keywords: ["ordered", "ol", "list", "bianhao", "有序"],
    icon: "1.",
    group: "structure",
  },
  {
    id: "blockquote",
    label: "引用块",
    description: "缩进引用段落",
    shortcut: "Ctrl+Q",
    keywords: ["quote", "blockquote", "yinyong", "引用"],
    icon: "❝",
    group: "structure",
  },
  {
    id: "horizontal_rule",
    label: "分割线",
    description: "水平分隔线",
    keywords: ["hr", "divider", "line", "fengexian", "分割线"],
    icon: "―",
    group: "structure",
  },
  {
    id: "front_matter",
    label: "YAML Front Matter",
    description: "文档头部元数据卡片",
    keywords: ["yaml", "frontmatter", "meta", "元数据"],
    icon: "ⓘ",
    group: "structure",
  },
];

export const DEFAULT_MERMAID_TEMPLATE = `flowchart TD
    A[开始节点] --> B{条件判断}
    B -->|通过| C[执行核心步骤]
    B -->|异常| D[回退处理]`;
