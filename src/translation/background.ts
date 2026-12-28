import type { MarkWeaveDesktopAPI } from "../platform/desktop";
import type { PaperAction, PaperOrigin } from "./paper-output";
import type { PaperReview } from "./paper-review";
import type { CorrectionHost } from "./correction";
import { confirmDialog, toast } from "../ui/components";
import { runTranslation, translationReport, type TranslationPlan, type TranslationReport } from "./job";
import { noticeLabel, viewNotices } from "./notices";
import { localWrite, resultFor } from "./review";
import { saveAlignment } from "./edit";

type Source = { id: string; title: string; source?: string; assetPath?: string };
type Save = NonNullable<MarkWeaveDesktopAPI["saveTranslation"]>;
type Action = [string, () => void];

export function createTranslationStatus(root: HTMLElement, changed?: () => void, corrections?: CorrectionHost) {
  let busy = false;
  let timeout: ReturnType<typeof setTimeout>;
  const label = document.createElement("span");
  label.setAttribute("role", "status");
  const bar = document.createElement("progress");
  bar.setAttribute("aria-label", "全文翻译进度");

  function show(text: string, ...actions: Action[]) {
    clearTimeout(timeout);
    label.textContent = text;
    root.hidden = false;
    root.replaceChildren(label);
    if (busy) root.append(bar);
    for (const [name, handler] of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name;
      button.onclick = handler;
      root.append(button);
    }
  }
  function clear() {
    clearTimeout(timeout);
    root.hidden = true;
    root.replaceChildren();
    busy = false;
    changed?.();
  }

  return {
    get busy() { return busy; },
    paper(run: NonNullable<MarkWeaveDesktopAPI["pdf2zh"]>, files: PaperOrigin | PaperOrigin[], action: PaperAction,
        mode: () => "local" | "cloud", open: (path: string) => Promise<string | undefined>, settings: () => void) {
      if (busy) return;
      const entries = new Map<string, { source: string; note?: string }>();
      for (const file of Array.isArray(files) ? files : [files]) {
        const entry = typeof file === "string" ? { source: file } : file;
        const key = entry.source.replace(/\\/g, "/").replace(/^[a-z]:.*/i, s => s.toLowerCase());
        if (!entries.has(key)) entries.set(key, entry);
      }
      const queue = [...entries.values()];
      let origin = queue.shift();
      if (!origin) return;
      const reviews: PaperReview[] = [];
      const review = (list: PaperReview[]) => {
        void import("./paper-review").then(({ viewPaperReview }) => viewPaperReview(list, corrections, open));
      };
      const close: Action = ["关闭", clear];
      const showPdf = (file: string): Action => ["中文 PDF", () => {
        void import("./pdf2zh").then(({ previewPaper }) => previewPaper("中文 PDF", file));
      }];
      function finish(text: string, ...actions: Action[]) {
        busy = false;
        show(text, ...actions, close);
        changed?.();
      }
      async function process(next: typeof action) {
        if (busy || !origin) return;
        const { source: current, note } = origin;
        const name = current.split(/[\\/]/).pop() || "PDF";
        root.title = name;
        busy = true;
        changed?.();
        bar.max = 100;
        bar.removeAttribute("value");
        show("正在检查本机翻译任务…");
        let mono: string | undefined;
        let retry: PaperAction = next === "parse" || next === "export" ? next : "start";
        try {
          let task = await run(next === "parse" || next === "export" ? "state" : next, current);
          let cancel = false;
          const started = Date.now();
          while (task.active && !task.failed && !task.canceled) {
            if (task.progress) bar.value = task.progress;
            const done = task.completed ?? 0;
            const seconds = Math.floor((Date.now() - started) / 1000);
            const elapsed = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
            const range = task.current === 1 ? String(done + 1) : (done + 1) + "–" + (done + (task.current ?? 0));
            const label = task.total && task.current
              ? "翻译 " + range + " / " + task.total + " 页 · " + elapsed
              : "正在合并与核对 PDF…";
            root.title = name + " · 已核验 " + done + " 页 · 本次已等待 " + elapsed;
            show(label, ["取消翻译", () => {
              cancel = true;
              show("正在请求取消…");
            }]);
            await new Promise(done => setTimeout(done, 2000));
            if (cancel) {
              cancel = false;
              const stopped = await run("cancel", current);
              if (stopped.failed) throw Error(stopped.message);
              show("正在等待取消确认…");
            }
            task = await run("poll", current);
          }
          if (task.canceled) { clear(); return; }
          if (task.failed) throw Error(task.message);
          root.title = name;
          mono = task.mono;
          if (!mono) throw Error("未找到中文 PDF，请检查本地翻译任务。");
          bar.removeAttribute("value");
          show("正在核对译文页数与正文…");
          const { checkPaper, checkMarkdown } = await import("./paper-check");
          const checked = await checkPaper(current, mono);
          const report: PaperReview = { source: current, mono, dual: task.dual, check: checked, warning: task.warning };
          const flagged = !!(checked.issues?.length || task.warning);
          const nextPaper = () => {
            if (!queue.length) return false;
            origin = queue.shift();
            busy = false;
            void process("start");
            return true;
          };
          const showIssues: Action = ["查看疑点", () => review(reviews)];
          if (next === "parse" || next === "export" || !task.markdown) {
            let parser: "local" | "cloud" | null = null;
            if (task.waitingForMineru && next !== "export") {
              parser = "cloud";
            } else {
              const { choosePaperOutput } = await import("./paper-output");
              show("等待选择保存方式…");
              const result = await choosePaperOutput({
                source: current, total: checked.pages, note, preferred: mode, settings,
                retryDirectory: next === "parse" && !task.markdown ? task.saved?.directory : undefined,
                reparse: next === "parse" || (next === "start" && !!task.saved?.files.length),
                review: flagged ? () => review([report]) : undefined,
              });
              if (!result) {
                finish("翻译已完成", ["保存成果", () => void process("export")], showPdf(mono));
                return;
              }
              const { output } = result;
              if (output.formats.includes("columns")) {
                const { columnPlans } = await import("./paper-columns");
                output.columns = await columnPlans(current, mono, (n, total) => show("正在检查分栏 " + n + " / " + total + " 页"));
              }
              show("正在保存翻译成果…");
              task = await run("export", current, output);
              if (task.failed || !task.saved) throw Error(task.message || "无法保存翻译成果。");
              const saved = task.saved;
              if (output.formats.includes("columns") && !saved.divided)
                toast("未检测到可安全拆分的双栏，单列对照文件保留了整页对照。", "info");
              if (!output.markdown) {
                if (flagged) reviews.push(report);
                if (nextPaper()) return;
                root.title = saved.files.join("\n");
                const reveal: Action = ["查看文件", () => void window.markweave?.revealInFolder?.(saved.files[0])];
                finish("已保存 " + saved.files.length + " 份 PDF", reveal, reviews.length ? showIssues :
                  ["保存选项", () => void process("export")]);
                return;
              }
              parser = result.mode;
            }
            if (!parser) throw Error("请先配置本地 MinerU 或云端密钥。");
            retry = "parse";
            show(task.waitingForMineru ? "正在获取解析结果…" : "正在用 MinerU 解析中文 PDF…");
            task = await run("parse", current, parser);
            if (task.canceled) {
              finish("已保留中文 PDF", showPdf(mono), ["继续解析", () => void process("parse")]);
              return;
            }
            if (task.failed || !task.markdown) throw Error(task.message || "解析未完成");
          }
          retry = "start";
          if (!task.markdown) throw Error("找不到已保存的译文。");
          show("正在打开中文 Markdown…");
          const md = await open(task.markdown);
          if (md === undefined) throw Error("译文已保存，无法打开文件。");
          if (flagged || task.missingImages || checkMarkdown(md, checked).length)
            reviews.push({ ...report, file: task.markdown, missingImages: task.missingImages });
          if (nextPaper()) return;
          if (reviews.length) finish("译文已打开", showIssues, showPdf(mono));
          else finish("已打开译文 · " + checked.pages + " 页", showPdf(mono));
        } catch (error) {
          const reason = error instanceof Error ? error.message : "连接中断";
          if (mono) {
            finish("已保留中文 PDF", showPdf(mono), ["重试", () => void process(retry)],
              ["解析设置", settings]);
          } else {
            finish("PDF 翻译未完成", ["重试", () => void process("start")]);
          }
          root.title = reason;
          toast(reason, "error", 8500);
        }
      }
      void process(action);
    },
    start(origin: Source, plan: TranslationPlan, save: Save, open: (path: string) => Promise<boolean>) {
      const { source, title, assetPath } = origin;
      const { draft, review, storageKey } = plan;
      busy = true;
      changed?.();
      root.title = title;
      bar.max = review.entries.length;
      let report: TranslationReport;
      const attempted = new Set<number>();
      review.entries.forEach((entry, i) => {
        const item = resultFor(entry, draft.progress);
        if (item && !item.failed && !item.interrupted && item.text.trim()) attempted.add(i);
      });
      bar.value = attempted.size;
      let saved: string | undefined;
      let stored = true;
      const dismiss: Action = ["结束", async () => {
        if (stored || saved || await confirmDialog("进度未能存入本机，结束任务会丢失尚未保存的翻译。确定结束？")) clear();
      }];

      function finish() {
        busy = false;
        const actions: Action[] = report.notices.length
          ? [["查看疑点", () => viewNotices(report, title, saved, corrections)], ["关闭", clear]] : [];
        show(noticeLabel(report), ...actions);
        if (!actions.length) timeout = setTimeout(clear, 5500);
        changed?.();
      }

      async function write(saveAs = false) {
        const content = report.content;
        if (!content) return;
        if (!saved) {
          show("正在保存译文");
          const actions: Action[] = [["另存为", () => void write(true)], dismiss];
          try {
            const result = await save({ source: source ?? assetPath, title, content, saveAs: saveAs || !source });
            if (!result) { show("译文未保存", ...actions); return; }
            saved = result.path;
            if (!saveAlignment(saved, plan)) toast("译文已保存。本机空间不足，无法保存原译段落对照。", "info");
          } catch {
            show("保存失败", ["重试保存", () => void write()], ...actions);
            toast("译文已保留。请检查文件夹权限或另存到其他目录。", "error");
            return;
          }
        }
        show("正在打开译文");
        if (!await open(saved).catch(() => false)) {
          root.title = saved;
          show("译文已保存", ["重新打开", () => void write()], dismiss);
          return;
        }
        finish();
      }

      async function run() {
        const stop = new AbortController();
        const count = () => bar.value + "/" + bar.max;
        show("翻译 " + count(), ["暂停", () => {
          stop.abort();
          show("正在暂停");
        }]);
        try {
          const request = await plan.request;
          if (request) await runTranslation({ review, draft, request, autoRepair: true, signal: stop.signal, onProgress(i) {
            if (!draft.progress[review.entries[i].key]?.interrupted) attempted.add(i);
            bar.value = attempted.size;
            label.textContent = "翻译 " + count();
            const ok = localWrite(storageKey, draft);
            if (stored && !ok) toast("本机空间不足，进度仅保留在当前窗口。", "error");
            stored = ok;
          } });
          stop.signal.throwIfAborted();
          report = translationReport(review, draft.progress);
          if (!report.content) {
            if (!stored) throw new Error("进度未能保存到本机。请释放空间后续译。");
            if (!report.pending) { finish(); return; }
            busy = false;
            show("尚有 " + report.pending + " 段未处理", ["关闭", clear]);
            changed?.();
            return;
          }
        } catch (error) {
          if (!stop.signal.aborted) toast(error instanceof Error ? error.message : "翻译失败", "error");
          show((stop.signal.aborted ? "已暂停 " : "未完成 ") + count(), ["续译", () => void run()], dismiss);
          return;
        }
        await write();
      }
      void run();
    },
  };
}
