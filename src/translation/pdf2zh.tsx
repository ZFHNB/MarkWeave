import { useEffect, useState, type ReactNode } from "react";
import type { LiteratureInput } from "./dialog";
import type { PaperTask } from "../platform/desktop";
import { openDialog } from "../ui/components";
import { savedPaperPdfs } from "./linked-pdf";
import { originalPathFromMarkdown } from "../workspace/imported-source";
import { toLocalAppUrl } from "../platform/local-file-url";

export function previewPaper(title: string, file: string, page?: number) {
  const dialog = openDialog({
    title, maxWidth: 1200, body: '<iframe class="mw-paper-frame"></iframe>',
    actions: [{ label: "返回笔记" }],
  });
  const frame = dialog.query<HTMLIFrameElement>(".mw-paper-frame")!;
  frame.title = title;
  frame.src = toLocalAppUrl(file) + (page ? "#page=" + page : "");
}

// Selections and ordinary Markdown keep their own editor. A linked PDF takes
// precedence for the whole paper, even if an older Markdown draft exists.
export function PaperPanel({ input, selection, children }: {
  input: LiteratureInput; selection?: boolean; children: ReactNode;
}) {
  const run = window.markweave?.pdf2zh;
  const available = !!(run && input.onPaper && input.linkedPdf?.locate && !selection);
  const linkedPath = available ? originalPathFromMarkdown(input.markdown, input.sourcePath) : undefined;
  const saved = available ? savedPaperPdfs(input.markdown, input.sourcePath) : undefined;
  const [paper, setPaper] = useState<PaperTask | null>();
  const [showText, setShowText] = useState(false);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    if (!available || !run) return;
    let closed = false;
    setPaper(undefined);
    setShowText(false);
    void input.linkedPdf!.locate!().then(async path => {
      if (closed) return;
      if (!path) { setPaper(saved ? { active: false, ready: false } : null); return; }
      const state = await run("state", path);
      if (!closed) setPaper({ ...state, source: path });
    }).catch(() => {
      if (!closed) setPaper({ active: false, ready: false, message: "无法读取 PDF 翻译记录，请重新导入原件。" });
    });
    return () => { closed = true; };
  }, [available, run, input.id, input.sourcePath, linkedPath, saved?.mono]);

  if (!available || paper === null) return <>{children}</>;
  if (!paper) return <small role="status">正在查找 PDF 原件…</small>;
  const source = paper.source;
  const mono = saved?.mono ?? paper.mono;
  const dual = saved?.dual ?? paper.dual;
  const reading = !!saved || (paper.markdown && input.sourcePath === paper.markdown);
  const name = source?.split(/[\\/]/).pop();
  const start = (action: "start" | "parse" | "redo" | "export") => source && input.onPaper!({ source, note: input.sourcePath }, action);
  return <div className="mw-lit mw-lit-paper">
    {source && <small className="mw-lit-title" title={source}>原件 · {name}</small>}
    {paper.message && <small role="status">{paper.message}</small>}
    {paper.total && !paper.ready && <small>已核验 {paper.completed ?? 0} / {paper.total} 页</small>}
    {source && !reading && <button type="button" className="ty-btn ty-btn-primary" onClick={() => start("start")}>
      {paper.markdown ? "打开中文 Markdown" : paper.active || (!paper.ready && paper.completed) ? "继续 PDF 翻译" : paper.waitingForMineru ? "继续解析中文 PDF" : paper.ready ? "保存翻译成果" : "开始全文翻译"}
    </button>}
    {source && !reading && !paper.ready && !paper.active && <small>将翻译关联的 PDF 原件，完成后可选择 PDF 版式和中文笔记。当前 Markdown 保持不变。</small>}
    {paper.ready && !paper.markdown && <small>已保留翻译结果，可选择 PDF 版式和是否生成中文笔记，无需再次翻译。</small>}
    {paper.warning && <small>PDF2zh 提示部分内容可能未翻译，请对照原文。</small>}
    <div className="mw-lit-row">
      {source && <button className="ty-btn" onClick={() => previewPaper("英文原文", source)}>英文原文</button>}
      {mono && <button className="ty-btn" onClick={() => previewPaper("中文 PDF", mono)}>中文 PDF</button>}
      {dual && <button className="ty-btn" onClick={() => previewPaper("双语 PDF", dual)}>双语 PDF</button>}
    </div>
    {source && reading && mono && input.onPaperReview &&
      <button className="ty-btn" disabled={checking} onClick={async () => {
        setChecking(true);
        try { await input.onPaperReview!(source, mono, dual); }
        finally { setChecking(false); }
      }}>{checking ? "正在检查…" : "检查译文疑点"}</button>}
    <details className="mw-lit-options">
      <summary>更多选项</summary>
      <div className="mw-lit-options-body">
        {source && (reading || paper.ready || paper.message || paper.active) && <div className="mw-lit-row">
          {paper.ready && (reading || paper.markdown) && (!saved || paper.markdown === input.sourcePath) &&
            <button className="ty-btn" onClick={() => start("export")}>另存翻译成果</button>}
          {paper.ready && paper.markdown && (!saved || paper.markdown === input.sourcePath) && <button className="ty-btn" onClick={() => start("parse")}>重新解析中文 PDF</button>}
          <button className="ty-btn" onClick={() => start("redo")}>重新翻译原始 PDF</button>
        </div>}
        <button className="ty-btn" aria-expanded={showText} onClick={() => setShowText(!showText)}>
          {showText ? "收起文本工具" : reading ? "译文校对与文本工具" : "仅处理 Markdown 与已有进度"}
        </button>
        {showText && children}
      </div>
    </details>
  </div>;
}
