# MarkWeave

<p align="center">
  <strong>用 Markdown 写作、批注文献，逐段对照阅读英文论文与中文译文</strong>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Version-v0.5.3-428bca?style=flat-square" alt="MarkWeave v0.5.3" />
  <img src="https://img.shields.io/badge/TypeScript-6.x-blue?style=flat-square&logo=typescript" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Vite-8.x-purple?style=flat-square&logo=vite" alt="Vite" />
  <img src="https://img.shields.io/badge/ProseMirror-AST-orange?style=flat-square" alt="ProseMirror" />
  <img src="https://img.shields.io/badge/Electron-44-47848F?style=flat-square&logo=electron" alt="Electron" />
  <img src="https://img.shields.io/badge/Mermaid-12-green?style=flat-square" alt="Mermaid" />
  <img src="https://img.shields.io/badge/KaTeX-0.19-red?style=flat-square" alt="KaTeX" />
</p>

---

## 项目简介

**MarkWeave** 是一款所见即所得的 Markdown 编辑器，提供 Windows 桌面版和 Web 版。你可以把 PDF 解析成带公式、表格和图片的笔记，翻译英文正文，对照原页检查术语与数据，再把阅读笔记导出为 Markdown、HTML 或 PDF。

写作时可以切换源码、编辑 Mermaid 和 UML、搜索本地笔记。桌面版还支持直接在正文上手写批注。普通编辑和内置语义检索可离线使用。翻译需要配置模型，云端 PDF 解析和文字送译分别征得同意。

[从源码运行](#从源码运行) · [翻译与续译](#翻译与续译) · [双语对照](#双语对照) · [交叉引用](#在文献里查看交叉引用) · [手写批注](MW-FORMAT.md) · [可选后端](server/README.md#启动可选后端)

---

## 翻译与续译

1. 在 **偏好设置 → AI → 语言模型** 选择支持 OpenAI 兼容接口的模型。使用已有接口时，无需另外部署后端。
2. 打开英文笔记，在右侧选 **AI 助手 → 文献翻译 → 全文翻译**。只翻译一段时，选中文字后点 **翻译**。桌面版还可从 **文件 → 导入文献并翻译** 选择 Markdown 或 PDF。
3. 选择文章类型，按需填写专业方向或导入 CSV 术语表。核对目标模型与发送范围，勾选同意后开始翻译。模型调用可能产生费用。桌面版可在右下角查看进度、暂停任务。
4. 全文完成后，桌面版在原 Markdown 旁新建 `原名-译文.md`，同名时自动编号。Web 版可新建译文笔记或下载 Markdown。原稿保持独立。

### 翻到一半或有段落未通过校验

在同一设备上重新打开原稿，进入 **文献翻译**。客户端会先在本机复检旧候选，复用与当前原文和设置匹配的译段，保留人工确认的译文。

| 当前状态 | 下一步 |
| --- | --- |
| 任务已暂停或连接中断 | 点 **继续全文翻译**，从未完成的部分接着翻译。 |
| 仍有段落未通过校验 | 确认发送范围后点 **自动补译剩余 N 段**。一次处理所有剩余段落，无需逐段点击。 |
| 自动补译后仍有疑点 | 展开校订，按原稿行号核对原因。可确认修订、保留原文，或 **导出校订稿** 离线处理。 |
| 本地复检后全部完成 | 桌面版可直接点 **保存并打开译文**，无需再次请求模型。 |

校验会检查数字、术语、公式和引用。比如原文先写性能增幅，再写耗时，中文可以把耗时放在前面。能核对两组数值各自对应的比较对象时，译文可通过校验。复杂片段重试时，模型可分段翻译文字，由客户端在本地还原受保护的内容。重要结论和数据仍建议对照原文核实。

### 术语与校对

在 **专业翻译 → 本地识别** 查看候选领域、缩写和原文定义。同一个词可以有多个义项。比如在 “The API validates the access token before counting input tokens.” 中，`access token` 可译为“访问令牌”，`input tokens` 可译为“输入词元”。已识别但含义不明确的术语会保留英文，供读者核对。

修改译法可选 **仅此处**、**本篇同义项** 或 **同一学科与义项**。打开译文后，还可以在 **译文校对** 中描述修改要求，预览差异后点 **应用此处修改**。详见[术语表 CSV 格式与校对示例](server/README.md#文章类型和术语校对)。

## 双语对照

在文献工具中点 **双语 PDF → 选择原始 PDF**，载入与译文对应、带文字层的英文 PDF。桌面版也可按 `Ctrl+Shift+P` 搜索 **双语 PDF 阅读与导出**，Web 版从右上角的 **译** 进入。匹配与导出在本机完成。

| 阅读场景 | 操作 |
| --- | --- |
| 双栏论文 | 选 **单栏对照**，按先左后右的顺序阅读。检查跨栏图表时切到 **原页对照**。 |
| 窄屏阅读 | 选 **上下对照** 或 **仅看译页**，按需裁掉白边。 |
| 核对数据 | 悬停同步高亮原译段，单击固定，按 `Ctrl+F` 查找。未匹配的内容保留原貌，可展开 **未对齐的译文** 查看。 |
| 导出或换设备 | **导出 PDF** 沿用当前版式。要恢复交互式对照，请用 **保存译段** 导出 JSON，并保留对应的原始 PDF。 |

扫描版 PDF 需要先取得文字层。不同版本的论文、旋转文字和复杂公式可能影响对齐。[查看阅读快捷键与导出说明](server/README.md#双语-pdf-阅读与导出)

### 批量翻译与网页剪藏

- **批量翻译** 支持多选 Markdown、TXT 和 PDF。设置模型单价与本批预算后，预计下次调用会超支时暂停。批量 PDF 解析需要连接支持 MinerU 的后端，解析费用单独计算。[查看批量续译与预算计算方法](server/README.md#多篇翻译与预算)
- **网页剪藏** 通过[可选后端](server/README.md#启动可选后端)提取公开网页的正文，生成附来源链接的 Markdown 笔记。需要登录或动态加载的页面可能无法提取。

## 在文献里查看交叉引用

在桌面版或 Web 版的**笔记**视图，将鼠标停在带颜色的编号上，可直接预览目标。浮窗内可以滚动。单击编号或浮窗的 **定位**，编辑器会跳到目标并短暂高亮。点 **返回引用处** 或按 **Alt+←** 回到原来的阅读位置。按 **Esc** 关闭预览。编辑编号时可按住 **Ctrl**（macOS 为 **⌘**）单击，光标在编号处时可按 **Alt+Enter** 跳转。

| 正文中的写法 | 文档中的定位依据 |
| --- | --- |
| `[5]`、`[3, 5–7]` | **参考文献** 或 **References** 下的方括号编号、Markdown 有序列表 |
| `图 2`、`Figure 11a–11c` | 图片旁的编号题注或带编号的图片替代文本。多张子图可分别标注 `(a)`、`(b)`、`(c)`，在最后一张下方写总图注 |
| `表 3`、`Table 3` | Markdown 表格上方或下方的编号题注 |
| `§4.3`、`Section 4.3`、`第 2 章` | 带对应编号的 Markdown 标题 |
| `公式（2）`、`Eq. (2)` | 含 `\tag{2}` 的独立公式 |

交叉引用在本机识别，不改写 Markdown。编号缺失或重复时请检查题注、标题和文献条目。原始 PDF 预览仍使用 PDF 自带的链接。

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
- **AI 对话** 默认引用正在阅读的笔记，标签随当前页切换。选择其他笔记后会保留原有选择。点标签上的 × 移除单篇，点「清空」取消全部引用，点「当前笔记」恢复跟随。模型接收所选笔记的正文或相关节选，点击来源可定位原文。
- 对话输入区会随 AI 侧栏宽度自动分行。侧栏较窄时，「生成图表」和「综合研报」仍在同一组，「选择模型」和「发送」一起移到下一行。过长的模型名会省略显示，悬停可查看全名。
- **摘要、关联推荐与知识图谱**：自动提炼文章摘要，基于标签、链接与语义相似度构建笔记关联网络与交互式知识图谱

### 4. 🔍 本地离线语义与混合检索

- 内置轻量化 **BGE 中文语义嵌入模型**（支持 Web / Electron 本地离线推理），并可选用外部自定义嵌入接口
- 将全文关键词精确匹配与向量语义相似度融合排序，侧边栏搜索支持实时定位原文位置

### 5. 📄 文件导入、原文预览与 MinerU

- 通过文档上方的「笔记」和「原文预览」切换编辑与查看。笔记工具栏提供行内格式、链接、标题、引用与列表，原文预览可查看 PDF、TXT 和常见图片。
- **桌面端**可从「文件 → 导入 PDF 并解析…」使用本地 MinerU 或云端 API，将 PDF 转为含公式、表格和图片的 Markdown，并保存到原文所在目录或设置指定的目录。也可直接预览 PDF 并写笔记，保存后通过文件路径关联原文。
- MinerU 结果中的**引用图片**随笔记写入 `.markweave-assets`，Markdown 使用相对路径。桌面版另存为到其他目录时会复制所需的导入图片。
- **Web 端**通过左侧「导入」读取 Markdown 和 TXT，或为 PDF 和图片建立笔记。浏览器支持内置 PDF 查看时可直接预览，也可下载原件。IndexedDB 可保留原文件供刷新后预览，仅使用 localStorage 时可重新选择原文件。连接支持 MinerU 的后端后，可在文献工具中另行确认上传并解析 PDF。

### 6. 📐 数学公式与代码块

- 块级与行内 KaTeX 公式即时渲染，点击即可编辑 LaTeX，导出 HTML 时内联字体保障离线不乱码
- 多语言代码高亮、快速语言选择器、复制源码或一键复制高清 Mermaid PNG 预览图

### 7. 📑 工作区、草稿镜像与历史版本

- 侧边栏大纲（支持标题过滤）、工作区文件树、多标签页管理、外部文件修改检测与拖入打开
- 桌面版可在两个分栏分别阅读和编辑。点顶栏的 **正文绘图** 可直接标注段落，用套索移动、旋转或缩放笔迹。保存时正文仍为 Markdown，笔迹随同一文档的历史备份保存在绑定目录。需要把正文和笔迹放在一个文件里时，可保存为 [`.mw` 绘图文档](MW-FORMAT.md)。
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
| 文献工具与可选后端 | PDF.js、pdf-lib、Node.js、TypeScript、Fastify |
| 构建与测试 | Vite 8 + TypeScript 6 + Vitest + Puppeteer E2E |

---

## 从源码运行

### 环境要求

- 推荐 Node.js 24，后端要求 22.18.0 或更高版本
- npm 10+

### 安装与开发

```bash
git clone https://github.com/ZFHNB/MarkWeave.git
cd MarkWeave
npm ci
npm run electron:start   # 构建并启动桌面版
```

如需在浏览器里使用独立 Web 版，在仓库根目录运行 `npx vite --config vite.web.config.ts --host 127.0.0.1`，然后打开终端显示的网址。桌面端与 Web 端各自保存本地数据。

如需网页剪藏、模型代理或云端 PDF 解析，按 [server/README.md](server/README.md#启动可选后端) 单独安装、配置并启动后端。请勿把密钥写入客户端或提交 `server/.env`。

### 常用命令

```bash
npm run build        # 构建（含类型检查）
npm test             # 单元测试
npm run dev          # 启动桌面渲染进程的开发服务器
npm run electron:dev # 在另一终端打开开发中的桌面应用
npx vite build --config vite.web.config.ts  # 独立 Web 版，输出到 dist-web/
```

端到端测试需要 Chrome 和运行中的开发服务器。若默认端口 5173 不可用，可用 `npm run dev -- --port 3000` 启动，在运行测试的 PowerShell 窗口先执行 `$env:MARKWEAVE_E2E_PORT = '3000'`，再运行 `npm run test:e2e`。

### 打包

产物统一输出到 `released/v<版本号>/`：

```bash
npm run package          # 默认构建目录版（快，日常试用）
npm run package:dir      # 构建目录版
npm run package:portable # 按需构建便携单文件版
```

同版本构建沿用原发布路径。更新前请保存工作、退出应用并备份需要保留的版本。只想验证新包时运行 `node scripts/package.mjs --dir --stage-only`，产物位于 `.package-staging/`，原发布目录保持不变。

---

## 🖥️ 桌面版说明

### 两种分发形式

| 形式 | 冷启动 | 适用场景 |
|---|---|---|
| **目录版** `MarkWeave-<版本>-win-x64/` | 约 1.5 秒 | 日常自用，直接运行 `MarkWeave.exe` |
| 便携单文件 `MarkWeave-<版本>-portable.exe` | 约 17 秒 | 拷贝给他人、U 盘携带 |

便携版每次启动需把约 475MB 解压到临时目录，因此慢很多；功能与目录版完全一致。

### 数据目录

目录版使用系统应用数据目录。便携版默认使用可执行文件旁的 `MarkWeaveData/`。可在 **偏好设置 → 存储与导出** 查看或修改 **墨迹与历史备份绑定目录**，默认位于应用数据目录的 `document-backups/` 下。

翻译进度、术语和原译段落关联保存在本机。迁移文档时请同时保留相对路径引用的图片、原始 PDF 和导出的译段。移动文件或清除浏览器站点数据可能导致已有进度或对照关系无法恢复。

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
├── drawing/                # 正文手绘与绘图块
├── ai/                     # AI 助手（多模型对话 / 摘要 / 关联推荐 / 知识图谱）
├── translation/            # 文献翻译、术语、校验、断点续译与双语 PDF
├── search/                 # 本地 BGE 语义嵌入与混合检索引擎
├── workspace/              # 工作区、标签页、文件操作、自动保存、MinerU 定位
├── export/                 # HTML / Pandoc / MinerU / Front Matter
├── platform/               # 主题、字体、PDF 选项、更新通道
├── ui/                     # 对话框、菜单与圆形 ? 说明提示
└── main.ts                 # 应用装配
electron/                   # 主进程、preload、原生菜单、安全凭据与模型下载
server/                     # 可选本机服务（模型代理、网页剪藏与 MinerU）
web/                        # Web 版笔记管理器与知识工作区
tests/                      # Vitest 单元测试套件
scripts/                    # 打包与 Puppeteer 端到端测试脚本
```

---

## ✅ 质量保障

```bash
npm run build    # 类型检查 + 构建
npm test         # 运行全部 Vitest 单元测试
npm run test:e2e # 开发服务器运行时，在另一终端执行
npm --prefix server run check # 后端类型检查，需先安装 server 依赖
npm --prefix server test      # 后端测试
```

性能基线（1200 段 / 2400 块）：

```
输入延迟中位数   8–11 ms
选区更新中位数   6–7 ms
冷启动（目录版） 约 1.5 秒
```

可用 `npx vitest run tests/translation` 单独检查文献功能。回归用例覆盖同词多义、数字错配、重排语序、片段恢复、批量补译和双语页面布局。后端与文献工具的模拟测试见[验证说明](server/README.md#验证)。

---

## 开发状态

自动更新接口已预留（`src/platform/update-channel.ts`），尚未接入更新服务。

---

## 📜 许可证

见 [LICENSE](LICENSE)。
