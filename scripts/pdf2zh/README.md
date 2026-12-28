# MarkWeave 的本机 PDF 翻译服务

桌面端通过回环地址 `http://127.0.0.1:8890` 调用 [zotero-pdf2zh Server 4.3.6](https://github.com/guaguastandup/zotero-pdf2zh/releases/tag/v4.3.6)。选择 PDF2zh Next、Hy-MT 本地模型和左右双语布局。应用每次仅向本机提交一个页段，最多 6 页。模型、运行时和字体文件需要另行安装。服务端与 MarkWeave 均会在本机保留任务和文件。

## Windows 专用环境

按上游说明在 D 盘建立独立目录，放入官方 `server` 和 Python 3.12 虚拟环境 `runtime`。启动器使用同一目录的 `home`、`tmp` 和 `tools/bin`，避免依赖系统 PATH。此配置用于 `pdf2zh_next 2.10.2`、`BabelDOC 0.8.2`、Hy-MT3 1.8B Q8_0 和 CPU 版 llama.cpp。安装依赖时按上游兼容性脚本检查版本。请勿在自己的 Zotero 共用目录上应用以下适配。

在独立服务停止时运行以下命令。把示例中的目录替换为实际位置。已配置好的目录可只运行带 `--check` 的命令。

```powershell
$root = 'D:\MW-PDF'
& "$root\runtime\Scripts\python.exe" scripts\pdf2zh\configure-local.py $root
& "$root\runtime\Scripts\python.exe" scripts\pdf2zh\configure-local.py $root --check
& "$root\Start-MarkWeave-PDF.cmd"
```

配置脚本核验上游四份文件的版本，保留原文件副本。BabelDOC 直接从文件加载版面模型，减少 Windows CPU 的内存分配。Hy-MT 使用 PDF2zh Next 自带的进程内翻译路径，保留服务端为每批创建的独立进程，减少重复加载。Hy-MT 丢失公式占位符或样式标签时，保留原标记，分开重试文字，仍有异常则报告失败。启用保留参考文献时，额外检查拆页后连续编号且含年份、出版信息的题录。原服务的内存保护继续启用。若需恢复，可在服务停止时将根目录下四个 `*-original.py` 文件分别放回脚本列出的路径。

日常双击配置目录内的 **Start-MarkWeave-PDF.cmd**。启动器只监听本机，有兼容服务时直接复用。查看 `startup.log` 和 `startup-error.log` 可定位模型启动或内存不足。启动模型需要至少 4 GiB 空闲物理内存和系统提交余量，版面识别还会占用额外空间。

### 可选的本机轻量模式

本机资源紧张时，可在同一目录放置一个名为 `light` 的独立 Python 环境。当前环境使用 Python 3.12、`ctranslate2 4.9.5` 和 `sentencepiece 0.2.1`。将 [Argos 英中模型 1.9](https://argos-net.com/v1/translate-en_zh-1_9.argosmodel) 中的 `sentencepiece.model` 和 `model` 文件夹放入独立目录的 `en_zh`。模型和依赖需要自行准备，安装与缓存目录均在 D 盘。运行配置脚本后，用 `Start-MarkWeave-Argos.ps1` 启动。

本机的 `MarkWeave` 目录与专用服务目录并列时，双击 `Start-MarkWeave-Translation.cmd` 可启动本机服务和应用。启动器优先使用与项目版本匹配的 Windows 目录版。缺少该版本时，才尝试使用工作区已构建的桌面资源和本地 Electron。运行 `Start-MarkWeave-Translation.cmd --check` 可检查服务并显示将要启动的程序路径。服务只监听回环地址。已启动的服务会继续运行，关闭应用不会同时停止服务。

当空闲内存低于 4.5 GiB、上次因内存不足中断或已使用轻量模式时，且检测到轻量服务，全文翻译确认框会提供 **轻量模式**。仅在选中此模式并确认开始或继续翻译后，PDF2zh 才通过 OpenAI 兼容接口连接 `127.0.0.1:8891`。这里不使用云端大模型或外部 API 密钥。轻量服务会复用本机相同英中语言对和空术语表的 Hy-MT 缓存，其余文字使用 Argos。翻译质量可能不同，特别需要检查专业术语和公式附近的文字。客户端会核实本地服务的模型名及错误计数。

专用配置还会检查整页旋转 90° 的数字表格。如发现匹配的英文表注未译，会用本次任务所选翻译引擎补译表注，并直接保留原表中的方法名、数据与线条。重排后比对原表与译表中的小数值，合并重复字体。带批注的页面、混排正文和多张表不适用此规则。

## 中断恢复

主进程在用户数据目录的 `paper-translations` 下记录原件路径、摘要、各段任务编号、校验值和本地结果。重新选择同一文件会继续未完成的页段。重新翻译原件需再次确认。PDF2zh 返回的警告包含 `HYMT_MEMORY` 或 `HYMT_PARTIAL` 时，MarkWeave 会保留已确认页段，拒绝把有问题的页段当作成品。

翻译成功后可选择整页双语对照、按左右栏逐栏并排的单列对照、仅中文 PDF 和中文 Markdown。默认保存到发起翻译的原笔记或 PDF 所在目录。只保存 PDF 时不调用 MinerU。单列对照会保留跨栏内容，无法安全分栏的页面保留整页对照。

选择 Markdown 时，程序检测本地命令和已配置的云端密钥。两种都可用时使用 PDF 设置中的首选方式，本地不可用且云端已配置时会显示云端解析提示。上传前需单独确认，只发送合并后的中文单语 PDF。上传成功后保存批次编号，轮询中断或下载失败后再次解析会优先查询这个批次。独立的“导入 PDF 并解析”保留原有行为，适用于只提取原文的情况。
