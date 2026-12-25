import { runTranslation, translated, translationOutput } from "./job";
import { localRead, localWrite, prepareReview, readDraft, type Correction } from "./review";
import { BudgetError } from "./meter";
import type { Translate } from "./protocol";

export interface PaperFile { name: string; markdown: string; id: string }
export function paperStore(id: string) { return "markweave.translation.v1.queue." + id; }
export async function paperFile(name: string, markdown: string): Promise<PaperFile> {
  const bytes = new TextEncoder().encode(markdown);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return { name, markdown, id: Array.from(hash, v => v.toString(16).padStart(2, "0")).join("") };
}
export function loadPaper(paper: PaperFile) {
  const key = paperStore(paper.id);
  const draft = readDraft(key + ".document");
  const review = prepareReview(paper.markdown, draft.options, [
    ...localRead<Correction[]>("markweave.translation.domain.v1", []),
    ...localRead<Correction[]>(key + ".paper", []), ...draft.corrections,
  ], [paper.name]);
  return { draft, review, key };
}
export function paperProgress({ draft, review }: ReturnType<typeof loadPaper>) {
  const done = review.entries.filter(e => translated(e, draft.progress)).length;
  return { done, total: review.entries.length, output: translationOutput(review, draft.progress) };
}
export async function runQueue(files: PaperFile[], request: Translate, signal: AbortSignal,
    report: (file: PaperFile, message: string) => void) {
  for (const file of files) {
    signal.throwIfAborted();
    const plan = loadPaper(file);
    const { draft, review, key } = plan;
    if (!review.entries.length) { report(file, "无英文正文"); continue; }
    report(file, "正在翻译");
    try {
      await runTranslation({ review, draft, request, signal, onProgress(_i, done) {
        if (!localWrite(key + ".document", draft)) throw new BudgetError("本机空间不足，已暂停。请释放空间后重新选择文件续译。");
        report(file, done + " / " + review.entries.length);
      } });
      signal.throwIfAborted();
      const { done, total } = paperProgress(plan);
      report(file, done === total ? "已完成" : (total - done) + " 段需校订");
    } catch (error) {
      if (signal.aborted || error instanceof BudgetError) {
        report(file, "已暂停");
        throw error;
      }
      report(file, error instanceof Error ? error.message : "调用失败，可重试");
    }
  }
}
