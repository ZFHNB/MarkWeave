import { openDialog } from "../ui/components";
import { action, correctionTools, uniqueOffset, type CorrectionHost } from "./correction";
import { englishPassages, matchingSentence, type PaperCheck } from "./paper-check";
import { previewPaper } from "./pdf2zh";
import "./paper-confirmation.css";
import "./paper-review.css";

export interface PaperReview {
  source: string; mono: string; dual?: string;
  check: PaperCheck;
  file?: string;
  missingImages?: number;
  warning?: boolean;
}

export function viewPaperReview(reports: PaperReview[], host?: CorrectionHost, open?: (file: string) => Promise<unknown>) {
  const dialog = openDialog({
    title: "翻译与解析检查", maxWidth: 690,
    body: '<div class="mw-issues"></div>',
    actions: [{ label: "返回", variant: "primary" }],
  });
  dialog.overlay.classList.add("mw-paper-confirm", "mw-review");
  const root = dialog.query(".mw-issues")!;
  function render() {
    root.replaceChildren();
    for (const paper of reports) {
      const { check, source, mono, dual, file } = paper;
      const group = document.createElement("section");
      root.append(group);
      const name = document.createElement("strong");
      name.textContent = (file || source).split(/[\\/]/).at(-1)!;
      group.append(name);
      const target = file && host?.target(file);
      const row = (title: string, detail?: string) => {
        const item = document.createElement("div");
        item.className = "mw-issue";
        const heading = document.createElement("strong");
        heading.textContent = title;
        item.append(heading);
        if (detail) {
          const description = document.createElement("p");
          description.textContent = detail;
          item.append(description);
        }
        group.append(item);
        return item;
      };
      if (file && !target && open) {
        const item = row("切换到对应的 Markdown 后可逐段修改。");
        const button = action(item, "打开译文", async () => {
          button.disabled = true;
          try {
            await open(file);
            if (host?.target(file)) render();
            else button.textContent = "打开失败，重试";
          } finally { button.disabled = false; }
        });
      }
      if (target && host) {
        for (const issue of englishPassages(target.markdown)) {
          const item = row("Markdown 第 " + issue.line + " 行 · 疑似漏译", issue.text);
          correctionTools(item, target, host, issue.start, issue.text, dialog.close);
        }
        if ((target.markdown.match(/\p{Script=Han}/gu)?.length ?? 0) < check.chars * .65) {
          const item = row("中文正文比 PDF 少得多，请检查解析范围。");
          action(item, "查看中文 PDF", () => previewPaper("中文 PDF", mono));
        }
      }
      for (const issue of check.issues ?? []) {
        const item = row("PDF 第 " + issue.page + " 页", issue.message);
        const sentence = issue.numbers && target ? matchingSentence(target.markdown, issue.numbers) : undefined;
        if (issue.numbers) {
          const pair = document.createElement("div");
          pair.className = "mw-issue-pair";
          const excerpt = (label: string, text: string) => {
            const block = document.createElement("div");
            const heading = document.createElement("small");
            heading.textContent = label;
            block.append(heading, text);
            pair.append(block);
          };
          excerpt("英文原文", issue.numbers.original);
          excerpt(sentence ? "Markdown 第 " + sentence.line + " 行" : "中文 PDF", sentence?.text ?? issue.numbers.translated);
          item.append(pair);
        }
        const actions = document.createElement("div");
        actions.className = "mw-correction";
        item.append(actions);
        if (dual) action(actions, "原译对照", () => previewPaper("双语 PDF", dual, issue.page));
        action(actions, "英文原页", () => previewPaper("英文原文", source, issue.page));
        action(actions, "中文译页", () => previewPaper("中文 PDF", mono, issue.page));
        if (target && host && sentence) {
          correctionTools(item, target, host, sentence.start, sentence.text, dialog.close);
        } else if (target && host) {
          const text = issue.anchors.find(anchor => uniqueOffset(target.markdown, anchor) >= 0);
          if (text) correctionTools(actions, target, host, target.markdown.indexOf(text), text, dialog.close, true);
        }
      }
      if (paper.warning) {
        const item = row("PDF2zh 提示部分内容可能未译，请对照原文。");
        if (dual) action(item, "原译对照", () => previewPaper("双语 PDF", dual));
        else action(item, "英文原文", () => previewPaper("英文原文", source));
      }
      if (paper.missingImages) {
        const item = row("解析包中缺少 " + paper.missingImages + " 张图片。");
        action(item, "查看中文 PDF", () => previewPaper("中文 PDF", mono));
      }
      if (!group.querySelector(".mw-issue")) row("当前未检出需要复核的内容。");
    }
  }
  render();
}
