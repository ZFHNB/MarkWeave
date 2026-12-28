import type { MarkWeaveDesktopAPI } from "../platform/desktop";
import { toLocalAppUrl } from "../platform/local-file-url";
import { originalPathFromMarkdown } from "../workspace/imported-source";
import { localRead, localWrite } from "./review";

export interface ReadingFile { name: string; file: Blob }
export interface LinkedPdf {
  locate?: () => Promise<string | undefined>;
  load: (signal: AbortSignal) => Promise<ReadingFile | undefined>;
  remember: (file: File) => void;
}

function localPdf(path: unknown): path is string {
  return typeof path === "string" && /^(?:[a-z]:[\\/]|\/(?![\\/]))/i.test(path) &&
    !/[\r\n\0]/.test(path) && /\.pdf$/i.test(path);
}

// A saved translation keeps its own version even if a later job replaces
// the active checkpoint. These two paths are for local preview only.
export function savedPaperPdfs(markdown: string, notePath?: string) {
  if (!notePath || !/^(?:[a-z]:[\\/]|\/(?![\\/]))/i.test(notePath)) return;
  const header = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown)?.[1] || "";
  const folder = /^mono_pdf: "\.markweave-assets\/(mw-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\/mono\.pdf"\r?$/im.exec(header)?.[1];
  if (!folder || !header.includes('dual_pdf: ".markweave-assets/' + folder + '/dual.pdf"')) return;
  const root = notePath.replace(/[^\\/]+$/, "").replace(/\\/g, "/") + ".markweave-assets/" + folder + "/";
  return { mono: root + "mono.pdf", dual: root + "dual.pdf" };
}

// The translation panel probes metadata only. Loading and sending are separate actions.
export function linkDesktopPdf(api: Pick<MarkWeaveDesktopAPI, "statFile" | "getPathForFile">,
    markdown: string, notePath?: string, proofingPath?: string): LinkedPdf {
  const key = notePath && "markweave.reading.pdf.v1." + notePath.replace(/\\/g, "/").toLowerCase();
  const candidates = (translation = false) => {
    const original = originalPathFromMarkdown(markdown, notePath);
    const sibling = notePath?.replace(/(?:-(?:译文|阅读稿)(?: \(\d+\))?)?\.(?:md|markdown|mw)$/i, ".pdf");
    const remembered = key && localRead<string | null>(key, null);
    // A PDF selected for page-by-page reading must not override a note's
    // explicit original when starting a full-paper translation.
    const paths = translation
      ? [original, remembered, proofingPath, sibling]
      : [remembered, proofingPath, original, sibling];
    return new Set(paths.filter(localPdf));
  };
  return {
    async locate() {
      if (!api.statFile) return;
      for (const path of candidates(true)) {
        const file = await api.statFile(path).catch(() => null);
        if (file) return localPdf(file.path) ? file.path : path;
      }
    },
    async load(signal) {
      for (const path of candidates()) {
        signal.throwIfAborted();
        try {
          if (api.statFile && !(await api.statFile(path))) continue;
          signal.throwIfAborted();
          const response = await fetch(toLocalAppUrl(path), { signal, cache: "no-store" });
          if (!response.ok) continue;
          const file = await response.blob();
          if (!(await file.slice(0, 1024).text()).includes("%PDF-")) continue;
          signal.throwIfAborted();
          return { name: path.split(/[\\/]/).at(-1)!, file };
        } catch {
          signal.throwIfAborted();
        }
      }
    },
    remember(file) {
      if (!key) return;
      try {
        const path = api.getPathForFile?.(file);
        if (localPdf(path)) localWrite(key, path);
      } catch { /* A failed preference write must not prevent reading. */ }
    },
  };
}
