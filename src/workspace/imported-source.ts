import { isAbsoluteLocalPath, toLocalAppUrl } from "../platform/local-file-url";
import { extractSourcePdfFromMarkdown } from "./pdf-proofing";
import type { MarkWeaveDesktopAPI } from "../platform/desktop";

export type OriginalPreviewContent =
  | { kind: "pdf" | "image"; url: string; revoke?: () => void }
  | { kind: "text"; text: string }
  | { kind: "message"; text: string };

export interface OriginalPreview {
  name: string;
  load: () => Promise<OriginalPreviewContent>;
  action?: { label: string; run: () => void };
}

export interface BrowserOriginal {
  name: string;
  /** IndexedDB stores the original bytes using structured clone. */
  file?: Blob;
}

export function isMarkdownFile(name: string): boolean {
  return /\.(?:md|markdown|mdown|mkd|mw)$/i.test(name);
}

export function originalPreviewKind(name: string): "pdf" | "text" | "image" | "external" {
  if (/\.pdf$/i.test(name)) return "pdf";
  if (/\.txt$/i.test(name)) return "text";
  if (/\.(?:png|jpe?g|gif|webp|svg|bmp|avif|ico)$/i.test(name)) return "image";
  return "external";
}

export function withOriginalSource(markdown: string, path: string): string {
  const source = `source_file: ${JSON.stringify(path)}`;
  const clean = markdown.replace(/^\uFEFF/, "");
  const marker = /^---(\r?\n)/.exec(clean);
  if (marker && /^---[ \t]*\r?$/m.test(clean.slice(marker[0].length))) {
    return `${marker[0]}${source}${marker[1]}${clean.slice(marker[0].length)}`;
  }
  return `---\n${source}\n---\n\n${clean}`;
}

export function originalPathFromMarkdown(markdown: string, documentPath?: string): string | null {
  const frontMatter = /^(?:\uFEFF)?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown)?.[1];
  const source = frontMatter?.match(/^source_file\s*:[ \t]*(.*)$/m)?.[1];
  let originalPath = extractSourcePdfFromMarkdown(markdown);
  if (source) {
    try {
      const value = JSON.parse(source);
      if (typeof value === "string") originalPath = value;
    } catch {
      // Plain and single-quoted YAML paths are common in external notes.
      // Limit this fallback to PDFs and preserve older source_pdf links.
      const path = source.trim().replace(/^'([^']+)'$/, "$1");
      if (/^[^"'][^\r\n]*\.pdf$/i.test(path)) originalPath = path;
    }
  }
  if (!originalPath || /[\0\r\n]/.test(originalPath) || isMarkdownFile(originalPath)) return null;
  if (isAbsoluteLocalPath(originalPath)) return originalPath;
  if (/^[a-z][a-z\d+.-]*:/i.test(originalPath) || !documentPath) return null;
  const path = documentPath.replace(/\\/g, "/");
  return isAbsoluteLocalPath(path) ? `${path.slice(0, path.lastIndexOf("/") + 1)}${originalPath}` : null;
}

export function desktopOriginalPreview(path: string, api: MarkWeaveDesktopAPI): OriginalPreview {
  const name = path.replace(/\\/g, "/").split("/").pop() || path;
  return {
    name,
    action: api.revealInFolder ? { label: "在文件夹中显示", run: () => void api.revealInFolder?.(path) } : undefined,
    load: async () => {
      if (api.statFile && !await api.statFile(path)) {
        return { kind: "message", text: "找不到原文件。请确认文件的位置。" };
      }
      const kind = originalPreviewKind(path);
      if (kind === "text") {
        const original = await api.readFile?.(path, 1024 * 1024);
        return original
          ? { kind, text: original.content }
          : { kind: "message", text: "无法在应用中读取此纯文本文件。你可以在文件夹中打开它。" };
      }
      if (kind === "external") {
        return { kind: "message", text: "此格式需要在系统应用中打开。" };
      }
      return { kind, url: toLocalAppUrl(path) };
    },
  };
}

export function browserOriginalPreview(original: BrowserOriginal, reselect?: () => void): OriginalPreview {
  const { file, name } = original;
  return {
    name,
    action: file ? {
      label: "下载原文件",
      run: () => {
        const url = URL.createObjectURL(file);
        const anchor = document.createElement("a");
        anchor.download = name;
        anchor.href = url;
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
    } : reselect ? { label: "重新选择原文件", run: reselect } : undefined,
    load: async () => {
      if (!file) return { kind: "message", text: "当前浏览器未保留原文件，你可以重新选择它。" };
      const kind = originalPreviewKind(name);
      if (kind === "text") return { kind, text: await file.text() };
      if (kind === "external" || (kind === "pdf" && navigator.pdfViewerEnabled === false)) {
        return { kind: "message", text: "此格式需要下载后查看。" };
      }
      // File.type can be empty or derive from a client-specific association.
      const previewFile = kind === "pdf" ? file.slice(0, file.size, "application/pdf") : file;
      const url = URL.createObjectURL(previewFile);
      return { kind, url, revoke: () => URL.revokeObjectURL(url) };
    },
  };
}
