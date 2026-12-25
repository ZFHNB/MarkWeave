import type { MarkWeaveDesktopAPI } from "../platform/desktop";
import { confirmDialog, toast } from "../ui/components";
import { runTranslation, translated, translationOutput, type TranslationPlan } from "./job";
import { localWrite, resultFor } from "./review";
import { saveAlignment } from "./edit";

type Source = { id: string; title: string; source?: string; assetPath?: string };
type Save = NonNullable<MarkWeaveDesktopAPI["saveTranslation"]>;
type Action = [string, () => void];

export function createTranslationStatus(root: HTMLElement, changed?: () => void) {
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
    root.replaceChildren(label, bar);
    for (const [name, handler] of actions) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = name;
      button.onclick = handler;
      root.append(button);
    }
  }
  function clear() {
    root.hidden = true;
    root.replaceChildren();
    busy = false;
    changed?.();
  }

  return {
    get busy() { return busy; },
    parsing(title: string) {
      busy = true;
      root.title = title;
      bar.removeAttribute("value");
      show("正在解析 PDF");
      changed?.();
      return clear;
    },
    start(origin: Source, plan: TranslationPlan, save: Save, open: (path: string) => Promise<boolean>) {
      const { source, title, assetPath } = origin;
      const { draft, review, storageKey } = plan;
      busy = true;
      changed?.();
      root.title = title;
      bar.max = review.entries.length;
      bar.value = review.entries.filter(entry => translated(entry, draft.progress)).length;
      let content: string | undefined;
      let saved: string | undefined;
      let stored = true;
      const dismiss: Action = ["结束", async () => {
        if (stored || saved || await confirmDialog("进度未能存入本机，结束任务会丢失尚未保存的翻译。确定结束？")) clear();
      }];

      async function write(saveAs = false) {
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
        busy = false;
        changed?.();
        const reviewCount = review.entries.filter(e => resultFor(e, draft.progress)?.review).length;
        show("翻译完成" + (reviewCount ? " · " + reviewCount + " 段待复核" : ""));
        timeout = setTimeout(clear, 5500);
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
          if (request) await runTranslation({ review, draft, request, signal: stop.signal, onProgress(_i, done) {
            bar.value = done;
            label.textContent = "翻译 " + count();
            const ok = localWrite(storageKey, draft);
            if (stored && !ok) toast("本机空间不足，进度仅保留在当前窗口。", "error");
            stored = ok;
          } });
          stop.signal.throwIfAborted();
          content = translationOutput(review, draft.progress);
          // Once checkpoints are durable the sidebar can own any outstanding
          // corrections. Never offer to resume an older snapshot over them.
          if (!content && stored) {
            busy = false;
            show("未完成 " + count() + " · 可在「文献翻译」中自动补译剩余段落", ["关闭", clear]);
            changed?.();
            return;
          }
          if (!content) throw new Error("未完成的译文未能保存到本机。请释放空间后续译。");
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
