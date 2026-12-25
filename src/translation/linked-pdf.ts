import type { MarkWeaveDesktopAPI } from "../platform/desktop";
import { toLocalAppUrl } from "../platform/local-file-url";
import { originalPathFromMarkdown } from "../workspace/imported-source";
import { localRead, localWrite } from "./review";

export interface ReadingFile { name: string; file: Blob }
export interface LinkedPdf {
  load: (signal: AbortSignal) => Promise<ReadingFile | undefined>;
  remember: (file: File) => void;
}

function localPdf(path: unknown): path is string {
  return typeof path === "string" && /^(?:[a-z]:[\\/]|\/(?![\\/]))/i.test(path) &&
    !/[\r\n\0]/.test(path) && /\.pdf$/i.test(path);
}

// Only resolve a file when opening the reader. Parsing a PDF in the cloud
// must still use its own, explicitly selected file and upload consent.
export function linkDesktopPdf(api: Pick<MarkWeaveDesktopAPI, "statFile" | "getPathForFile">,
    markdown: string, notePath?: string, proofingPath?: string): LinkedPdf {
  const key = notePath && "markweave.reading.pdf.v1." + notePath.replace(/\\/g, "/").toLowerCase();
  return {
    async load(signal) {
      const original = originalPathFromMarkdown(markdown, notePath);
      const sibling = notePath?.replace(/(?:-译文(?: \(\d+\))?)?\.(?:md|markdown|mw)$/i, ".pdf");
      const paths = [key && localRead<string | null>(key, null), proofingPath, original, sibling];
      for (const path of new Set(paths.filter(localPdf))) {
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
