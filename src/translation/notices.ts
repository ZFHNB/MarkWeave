import { openDialog, toast } from "../ui/components";
import { correctionTools, uniqueOffset, type CorrectionHost } from "./correction";
import "./paper-review.css";
import { progressLabel, type TranslationReport } from "./job";

// A source draft is never a correction target. Match only the saved result.
export function viewNotices(report: TranslationReport, title?: string, saved?: string, host?: CorrectionHost) {
  if (!report.notices.length) return;
  const dialog = openDialog({
    title: "翻译疑点", maxWidth: 720,
    body: '<div class="mw-lit mw-lit-notices"></div>',
    actions: [{ label: "继续阅读", variant: "primary" }],
  });
  const root = dialog.query<HTMLElement>(".mw-lit-notices")!;
  const summary = document.createElement("small");
  summary.textContent = [title, progressLabel(report),
    report.tables && "表格断词 " + report.tables + " 段",
    report.retained.length && "人工校订保留英文 " + report.retained.length + " 处",
  ].filter(Boolean).join(" · ");
  root.append(summary);
  const output = saved && host?.target(saved);
  for (const notice of report.notices) {
    const row = document.createElement("details");
    row.open = report.notices.length === 1;
    const heading = document.createElement("summary");
    heading.textContent = "第 " + notice.number + " 段　" + notice.label;
    const reason = document.createElement("small");
    reason.textContent = notice.reason;
    const original = document.createElement("p");
    original.lang = "en";
    original.textContent = notice.original;
    row.append(heading, reason, original);
    if (notice.text !== notice.original) {
      const target = document.createElement("p");
      target.textContent = notice.text;
      row.append(target);
    }
    if (host && output) {
      const offset = uniqueOffset(output.markdown, notice.text);
      if (offset >= 0) correctionTools(row, output, host, offset, notice.text, dialog.close);
    }
    root.append(row);
  }
}

export function noticeLabel(report: TranslationReport) {
  return !report.content ? "未生成译文" : !report.notices.length ? "翻译完成"
    : report.fallback.length ? report.fallback.length + " 段可补译" : report.notices.length + " 段有疑点";
}

// Web and selection results open in a new note. Keep the notice accessible
// outside the original panel until the reader dismisses it or opens a new result.
export function notifyReader(report: TranslationReport, title?: string) {
  document.querySelector(".mw-lit-complete")?.remove();
  if (!report.notices.length) {
    toast("翻译完成");
    return;
  }
  const root = document.createElement("div");
  root.className = "mw-lit mw-lit-complete";
  root.setAttribute("role", "status");
  const label = document.createElement("span");
  label.textContent = noticeLabel(report);
  const view = document.createElement("button");
  view.type = "button";
  view.textContent = "查看疑点";
  view.onclick = () => viewNotices(report, title);
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "关闭";
  close.onclick = () => root.remove();
  root.append(label, view, close);
  document.body.append(root);
}
