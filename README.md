# MarkWeave

<p align="center">
  <strong>AI 增强的所见即所得 Markdown 与可视化绘图工作区</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-v0.3.1-428bca?style=flat-square" alt="Version" />
  <img src="https://img.shields.io/badge/TypeScript-6.x-blue?style=flat-square&logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-8.x-purple?style=flat-square&logo=vite" alt="Vite" />
  <img src="https://img.shields.io/badge/ProseMirror-AST-orange?style=flat-square" alt="ProseMirror" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?style=flat-square&logo=electron" alt="Electron" />
  <img src="https://img.shields.io/badge/Mermaid-12-green?style=flat-square" alt="Mermaid" />
  <img src="https://img.shields.io/badge/KaTeX-0.19-red?style=flat-square" alt="KaTeX" />
</p>

---

## 📖 项目简介

**MarkWeave（v0.3.1）** 是一款专为深度写作、技术设计与知识整理打造的所见即所得 Markdown 编辑器。它采用 **ProseMirror AST 状态机**与**光标驱动的即时语法折叠机制**，在单一编辑界面中兼顾流畅排版与纯正源码体验。

围绕现代知识创作场景，MarkWeave 集成了 **Mermaid 图表可视化拖拽排版与独立 UML 图形交互编辑**、**多模型 AI 助手**（对话问答、文档摘要、关联推荐与知识图谱）、**基于内置 BGE 模型的本地离线语义混合检索**、**MinerU PDF 智能解析导入**、**多格式离线导出**（独立 HTML / PDF / Pandoc）以及**草稿镜像与多槽位历史版本保护**，全部排版与图形元数据均以标准格式持久化，确保可读可迁移。

---

## ✨ 核心特性

### 1. ⚡ 所见即所得与即时语法折叠

- 光标移开时标记自动折叠，进入当前语法作用域时即时展开
- 支持 **加粗**、*斜体*、~~删除线~~、==高亮==、^上标^、~下标~、`行内代码`、链接与行内公式
- 块级语法：多级标题、引用、有序/无序与任务列表、交互式表格、代码块、公式块、脚注、YAML Front Matter
- 悬停正文块或列表项时，拖动左侧手柄**调整顺序**，横线会标出插入位置。子列表随父项移动，有序列表自动重新编号。拖动、撤销和重做时保留阅读位置。

### 2. 🎨 Mermaid 可视化排版与独立 UML 编辑

- **自由拖拽与网格吸附**：画布上直接拖动 Mermaid 节点并对齐网格，布局以标准注释（`%% {markweave_positions: ...} %%`）保存回 Markdown
- **线型与排布切换**：一键切换纵横向排布（TD / LR）与正交圆角 / 正交直角 / 贝塞尔 / 直线风格，支持反转箭头与双击原地修改连线文字
- **增强预览**按实际宽度为中英文混排长标签换行，并安排节点、分组和连线。宽图可横向滚动，也可点击「适应」缩放到容器宽度。切换「兼容」可查看原生 Mermaid 布局，默认模式可在设置中调整。
- 在 Mermaid 工具栏打开 **AI 重构**，选用模板和布局参数，在多行修改要求框中编辑说明。可以用本地规则调整布局，也可以用已配置的模型重构图表。使用 Ctrl+滚轮或加减按钮缩放重构前后的预览，候选源码通过渲染校验后即可确认替换。
- **独立 UML 图形编辑器**支持从图形库选图形，再在画布上单击放置，或按住鼠标拖出所需尺寸。双击图形可编辑文字，选中后可用八向控制柄调整大小。按 `Esc` 可取消当前操作，放置、移动、缩放和折点拖动均支持撤销与重做。`.uml.json` 文件可以在正文中预览。

### 3. 🤖 内置多模型 AI 助手与知识图谱

- 支持 **DeepSeek、智谱 GLM、Kimi、OpenAI、通义千问、硅基流动、Ollama（本机）** 及自定义 OpenAI 兼容接口（桌面端系统级加密保存 API Key），同时提供零配置纯本地模式
- **AI 对话**：支持指定当前笔记、多篇笔记或全工作区范围引用，定位回答来源段落并支持一键复制或插入正文
- 对话输入区会随 AI 侧栏宽度自动分行。侧栏较窄时，「生成图表」和「综合研报」仍在同一组，「选择模型」和「发送」一起移到下一行。过长的模型名会省略显示，悬停可查看全名。
- **摘要、关联推荐与知识图谱**：自动提炼文章摘要，基于标签、链接与语义相似度构建笔记关联网络与交互式知识图谱

### 4. 🔍 本地离线语义与混合检索

- 内置轻量化 **BGE 中文语义嵌入模型**（支持 Web / Electron 本地离线推理），并可选用外部自定义嵌入接口
- 将全文关键词精确匹配与向量语义相似度融合排序，侧边栏搜索支持实时定位原文位置

### 5. 📄 文件导入、原文预览与 MinerU

- 通过文档上方的「笔记」和「原文预览」切换编辑与查看。笔记工具栏提供行内格式、链接、标题、引用与列表，原文预览可查看 PDF、TXT 和常见图片。
- **桌面端**可从「文件 → 导入 PDF 并解析…」使用本地 MinerU 或云端 API，将 PDF 转为含公式、表格和图片的 Markdown，并保存到原文所在目录或设置指定的目录。也可直接预览 PDF 并写笔记，保存后通过文件路径关联原文。
- MinerU 结果中的**引用图片**随笔记写入 `.markweave-assets`，Markdown 使用相对路径。桌面版另存为到其他目录时会复制所需的导入图片。
- **Web 端**通过左侧「导入」读取 Markdown 和 TXT，或为 PDF 和图片建立笔记。浏览器支持内置 PDF 查看时可直接预览，也可下载原件。IndexedDB 可保留原文件供刷新后预览，仅使用 localStorage 时可重新选择原文件。MinerU 转换在桌面端运行。

### 6. 📐 数学公式与代码块

- 块级与行内 KaTeX 公式即时渲染，点击即可编辑 LaTeX，导出 HTML 时内联字体保障离线不乱码
- 多语言代码高亮、快速语言选择器、复制源码或一键复制高清 Mermaid PNG 预览图

### 7. 📑 工作区、草稿镜像与历史版本

- 侧边栏大纲（支持标题过滤）、工作区文件树、多标签页管理、外部文件修改检测与拖入打开
- 桌面左侧的文件与大纲面板和右侧 AI 面板使用相同的展开与收起过渡，遵循系统的减少动态效果设置。收起的面板会退出键盘导航。
- 桌面版通过原生「文件」和「插入」菜单操作。文件菜单提供动态的最近文件列表，导出子菜单含 HTML 排版模板和离线演示稿。插入菜单可添加标题、列表、Mermaid 和 YAML Front Matter。
- **自动保存与防丢稿**：支持手动 / 修改后 / 固定间隔自动保存；独立维护实时草稿镜像及可回退历史版本快照，支持预览对比并一键恢复

### 8. 📤 多格式离线导出

| 格式 | 说明 |
|---|---|
| Markdown | 支持保留 MarkWeave 增强排版或清洗为通用兼容语法 |
| 独立 HTML | 内联样式主题、KaTeX 字体与预渲染 Mermaid SVG，单文件离线可读 |
| PDF | 可配置纸张尺寸、横向排版与背景色打印 |
| Pandoc 多格式 | 支持导出 Word (.docx)、EPUB、LaTeX、RTF、PPTX 等 10 种格式 |

全部导出入口收拢于 **文件 → 导出** 菜单，并自动读取文档 YAML Front Matter（`title`、`author`、`date`、`toc`、`papersize` 等）设置输出属性。

### 9. 🎨 外观主题、排版与可访问性

- **内置主题与自定义 CSS**：内置 MarkWeave 经典、GitHub、Newsprint、Pixyll、Whitey、Night 六款排版主题，支持从用户主题目录加载自定义 `.css`
- **四组独立字体**：正文西文 / 正文中文 / 代码西文 / 代码中文独立配置
- **界面明暗与菜单语言**：支持浅色明亮、夜间深色与跟随系统切换，支持桌面端中/英文原生菜单
- **全局无障碍与大文档性能**：统一模态对话框与圆形 `?` 二级说明提示，完备的 `:focus-visible` 焦点环、键盘导航与 `Esc` 退出支持；1200 段大文档输入延迟中位数约 8–11 ms

---

## 🛠️ 技术栈

| 层 | 选型 |
|---|---|
| 编辑器内核 | ProseMirror（schema / state / view / tables） |
| Markdown | markdown-it + 自定义扩展规则 |
| AI 与界面组件 | React 19 + Zustand + Tailwind CSS 4 |
| 离线语义检索 | Transformers.js + 内置 BGE 模型 + ORT WASM |
| 代码高亮与数学 | lowlight / highlight.js + KaTeX 0.19 |
| 图表与 UML | Mermaid 12（按需加载） + 自研 UML 画布编辑器 |
| 桌面壳 | Electron 44（contextIsolation + sandbox） |
| 构建与测试 | Vite 8 + TypeScript 6 + Vitest + Puppeteer E2E |

---

## 🚀 快速上手

### 环境要求

- Node.js 20+
- npm 10+

### 安装与开发

```bash
git clone https://github.com/ZFHNB/MarkWeave.git
cd MarkWeave
npm install
npm run dev          # http://localhost:5173
```

### 常用命令

```bash
npm run build        # 构建（含类型检查）
npm test             # 单元测试
npm run dev          # 先起开发服务器（E2E 依赖 5173 端口）
npm run test:e2e     # 端到端测试
npm run electron:start  # 构建并启动桌面版
```

> Windows 有时会把 5173 等端口划进系统保留段（`netsh interface ipv4 show
> excludedportrange protocol=tcp` 可查），此时用
> `MARKWEAVE_E2E_PORT=3000 npm run dev` 换端口，并同样带上该环境变量跑 E2E。

### 打包

产物统一输出到 `released/v<版本号>/`：

```bash
npm run package          # 默认构建目录版（快，日常试用）
npm run package:dir      # 构建目录版
npm run package:portable # 按需构建便携单文件版
```

版本号修改 `package.json` 的 `version` 字段即可。同版本构建沿用现有的目录版路径和便携文件名。构建完成后再覆盖应用文件，目录版中的旧资料会留在原处。

---

## 🖥️ 桌面版说明

### 两种分发形式

| 形式 | 冷启动 | 适用场景 |
|---|---|---|
| **目录版** `MarkWeave-<版本>-win-x64/` | 约 1.5 秒 | 日常自用，直接运行 `MarkWeave.exe` |
| 便携单文件 `MarkWeave-<版本>-portable.exe` | 约 17 秒 | 拷贝给他人、U 盘携带 |

便携版每次启动需把约 475MB 解压到临时目录，因此慢很多；功能与目录版完全一致。

### 数据目录

便携版的数据存放在 exe 同级的 `MarkWeaveData/`，包含：

- 应用配置
- 自定义主题（`themes/*.css`）
- 草稿镜像与历史版本（默认在文档同级的 `.markweave-history/`，固定槽位，不会越存越多）

### 桌面版独有能力

以下功能依赖 Electron 主进程，Web 版不可用：

- 保存 / 另存为 / 自动保存 / 保存快照
- 关闭前未保存提醒
- 外部文件修改检测
- 自定义主题目录
- PDF 导出、Pandoc 导出
- 拖入文件打开的完整路径支持

---

## 📂 目录结构

```
src/
├── editor/                 # 编辑器内核
│   ├── schema.ts           # ProseMirror schema
│   ├── serializer/         # Markdown 双向转换
│   ├── plugins/            # 语法折叠、块拖动、粘贴、自动配对等
│   ├── nodeviews/          # 代码块、公式、图表、图片、任务项
│   ├── diagram/            # Mermaid 交互式拖拽与布局排版
│   ├── table/              # 表格命令与工具条
│   └── source-mapping.ts   # 源码视图位置同步
├── diagram/uml/            # 独立 UML 图形编辑器与序列化
├── ai/                     # AI 助手（多模型对话 / 摘要 / 关联推荐 / 知识图谱）
├── search/                 # 本地 BGE 语义嵌入与混合检索引擎
├── workspace/              # 工作区、标签页、文件操作、自动保存、MinerU 定位
├── export/                 # HTML / Pandoc / MinerU / Front Matter
├── platform/               # 主题、字体、PDF 选项、更新通道
├── ui/                     # 对话框、菜单与圆形 ? 说明提示
└── main.ts                 # 应用装配
electron/                   # 主进程、preload、原生菜单、安全凭据与模型下载
web/                        # Web 版笔记管理器与知识工作区
tests/                      # Vitest 单元测试套件
scripts/                    # 打包与 Puppeteer 端到端测试脚本
docs/                       # 路线图与 QA 清单
```

---

## ✅ 质量保障

```bash
npm run build    # 类型检查 + 构建
npm test         # 运行全部 Vitest 单元测试
npm run test:e2e # 运行 Puppeteer 端到端测试
```

性能基线（1200 段 / 2400 块）：

```
输入延迟中位数   8–11 ms
选区更新中位数   6–7 ms
冷启动（目录版） 约 1.5 秒
```

详细的人工检查项见 [`docs/QA_CHECKLIST.md`](docs/QA_CHECKLIST.md)。

---

## 🗺️ 开发状态（v0.3.1）

核心能力均已完备：ProseMirror 所见即所得与即时语法折叠、Mermaid 可视化拖拽与独立 UML 图形编辑、多模型 AI 助手与知识图谱、本地 BGE 离线语义混合检索、MinerU PDF 解析导入、多格式离线导出（HTML / PDF / Pandoc）、草稿镜像与历史版本保护及全套无障碍交互。

自动更新接口已预留（`src/platform/update-channel.ts`），尚未接入更新服务。

---

## 📜 许可证

见 [LICENSE](LICENSE)。
