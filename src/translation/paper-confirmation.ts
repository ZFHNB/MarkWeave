import type { PaperChoice, PaperConfirmation } from "../platform/desktop";
import { escapeHtml, openDialog } from "../ui/components";
import { workspaceIcon } from "../ui/workspace-icons";
import "./paper-confirmation.css";

function modes() {
  return `<fieldset class="mw-paper-modes">
    <legend>本机翻译模式</legend>
    <label>
      <input type="radio" name="paper-engine" value="local" checked>
      <span><strong>标准模式</strong> <small>Hy-MT</small></span>
      <span>适合一般论文</span>
    </label>
    <label>
      <input type="radio" name="paper-engine" value="light">
      <span><strong>轻量模式</strong> <small>Argos</small></span>
      <span>内存占用较低，译法可能有差异</span>
    </label>
  </fieldset>`;
}

export function confirmPaper(prompt: PaperConfirmation): Promise<PaperChoice> {
  const cloud = prompt.kind === "cloud";
  const resume = !cloud && prompt.resume;
  const light = !cloud && prompt.offerLight;
  const name = prompt.source.split(/[\\/]/).pop() || prompt.source;
  const title = cloud ? "使用 MinerU 云端解析" : resume ? "继续全文翻译" : prompt.redo ? "重新翻译全文" : "全文翻译";
  const start = cloud ? "同意上传并解析" : resume ? "继续翻译" : prompt.redo ? "重新翻译" : "开始翻译";
  const subtitle = cloud ? "中文单语 PDF" : "英文 → 简体中文" + (light ? "" : " · 本机 Hy-MT");
  const flow = cloud
    ? "仅将生成的中文 PDF 上传到 MinerU，用于提取 Markdown、图片和公式。英文原件和双语 PDF 留在本机。"
    : "本机翻译完成后，可选择要保存的 PDF 版式和位置，也可用 MinerU 生成可编辑的 Markdown。";
  const note = cloud ? "中文 PDF 可能仍含英文。云端解析可能消耗额度或产生费用。"
    : "原件和已有译文都会保留。使用云端解析前会单独确认。";

  return new Promise(resolve => {
    const previous = document.activeElement;
    let choice: PaperChoice = "cancel";
    const handle = openDialog({
      title, maxWidth: 525, autoFocus: '[data-action-index="0"]',
      body: `<div class="mw-paper-file">
          ${workspaceIcon("FileText", 22).outerHTML}
          <div><strong title="${escapeHtml(prompt.source)}">${escapeHtml(name)}</strong>
          <span>${prompt.total} 页 · ${subtitle}</span></div>
        </div>
        ${resume ? `<p class="mw-paper-resume">已完成 ${prompt.completed} 页，将从第 ${prompt.completed + 1} 页继续。</p>` : ""}
        ${light ? modes() : ""}
        <div class="mw-paper-flow"><p>${flow}</p><p>${note}</p></div>
        <details class="mw-paper-detail">
          <summary tabindex="0">${cloud ? "查看原件路径" : "查看处理详情"}</summary>
          <bdi>${escapeHtml(prompt.source)}</bdi>
          ${cloud ? "" : `<p>本机 PDF2zh Next（127.0.0.1:8890）每批处理最多 6 页，保留任务和文件。首次使用可能下载模型和字体。</p>
          ${light ? "<p>轻量模式会复用本机已缓存的译文，其余文字交给本机 Argos（127.0.0.1:8891）处理。</p>" : ""}`}
        </details>`,
      actions: [
        { label: cloud ? "仅保留 PDF" : "取消" },
        { label: start, variant: "primary", onClick: () => {
          choice = cloud ? "cloud" : light && handle.query('input[value="light"]:checked') ? "light" : "local";
        } },
      ],
      onClose() {
        if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
        resolve(choice);
      },
    });
    handle.overlay.classList.add("mw-paper-confirm");
  });
}
