import type { PaperFormat, PaperOutput } from "../platform/desktop";
import { detectParseMode, type ParseMode } from "../platform/mineru-mode";
import { escapeHtml, openDialog } from "../ui/components";
import { workspaceIcon } from "../ui/workspace-icons";
import "./paper-confirmation.css";
import "./paper-output.css";

export type PaperOrigin = string | { source: string; note?: string };
export type PaperAction = "start" | "redo" | "parse" | "export";

interface Options {
  source: string;
  note?: string;
  retryDirectory?: string;
  total: number;
  preferred: () => ParseMode;
  reparse: boolean;
  review?: () => void;
  settings: () => void;
}
export interface PaperSelection { output: PaperOutput; mode: ParseMode | null }

export function originDirectory(source: string, note?: string) {
  const from = note && /^(?:[a-z]:[\\/]|\/)/i.test(note) ? note : source;
  return from.replace(/[^\\/]+$/, "").replace(/([^:\\/])[\\/]$/, "$1");
}

const formats: [PaperFormat, string, string][] = [
  ["dual", "双语对照", "原文与中文整页并排"],
  ["columns", "单列对照", "先左栏后右栏，原译并排"],
  ["mono", "仅中文", "只保留中文译页"],
];

export function choosePaperOutput(options: Options): Promise<PaperSelection | null> {
  const api = window.markweave;
  const { source, note, total, reparse, review } = options;
  const name = source.split(/[\\/]/).at(-1) || source;
  let directory = options.retryDirectory || originDirectory(source, note);
  const pdfs = formats.map(([id, title, hint]) =>
    `<label><input type="checkbox" name="format" value="${id}" ${!reparse && id !== "columns" ? "checked" : ""}>
      <span class="mw-layout-sample mw-layout-${id}" aria-hidden="true"><i></i><i></i></span>
      <strong>${title}</strong><small>${hint}</small></label>`).join("");
  return new Promise(resolve => {
    let selection: PaperSelection | null = null;
    let mode: ParseMode | null = null;
    let pending = true, choosing = false, changed = false;
    let parserHint = "正在检测 MinerU…";
    const handle = openDialog({
      title: "保存翻译成果", maxWidth: 584, autoFocus: '[data-action-index="0"]',
      body: `<div class="mw-paper-file">${workspaceIcon("FileText", 22).outerHTML}
        <div><strong title="${escapeHtml(source)}">${escapeHtml(name)}</strong><span>已翻译 ${total} 页</span></div>
        ${review ? '<button class="ty-btn" data-review>查看疑点</button>' : ""}</div>
        <fieldset><legend>保存 PDF <small>可多选</small></legend><div class="mw-paper-layouts">${pdfs}</div></fieldset>
        <div class="mw-output-md"><label><input type="checkbox" name="markdown" checked>
          <strong>生成可编辑的 Markdown</strong></label>
          <div><small role="status">正在检测 MinerU…</small>
          <button class="ty-btn" data-config hidden>解析设置</button>
          <button class="ty-btn" data-detect hidden>重新检测</button></div></div>
        <div class="mw-output-location"><strong>保存位置</strong>
          <div><bdi></bdi><button class="ty-btn" data-folder>更改…</button></div>
          <small>所选文件保存在同一目录，重名时自动编号。稍后也能重新导出。</small>
        </div>`,
      actions: [{ label: "稍后保存" }, { label: "保存", variant: "primary", onClick: () => {
        selection = { output: { directory, formats: selected(), markdown: markdown.checked }, mode: markdown.checked ? mode : null };
      } }],
      onClose: () => resolve(selection),
    });
    handle.overlay.classList.add("mw-paper-confirm", "mw-output");
    const root = handle.overlay;
    const markdown = handle.query<HTMLInputElement>('[name="markdown"]')!;
    const submit = handle.query<HTMLButtonElement>(".ty-modal-footer .ty-btn-primary")!;
    const picker = handle.query<HTMLButtonElement>("[data-folder]")!;
    const path = handle.query("bdi")!;
    const status = handle.query('[role="status"]')!;
    const detect = handle.query("[data-detect]")!;
    const config = handle.query("[data-config]")!;
    const selected = () => Array.from(root.querySelectorAll<HTMLInputElement>('[name="format"]:checked'),
      input => input.value as PaperFormat);
    const update = () => {
      const count = selected().length;
      status.textContent = !markdown.checked && (mode || pending) ? "只保存 PDF，不解析也不上传文件。" : parserHint;
      submit.disabled = choosing || (!count && !markdown.checked) || (markdown.checked && (pending || !mode));
      submit.textContent = markdown.checked ? count ? "保存并解析" : "生成 Markdown" : "保存 PDF";
      picker.disabled = choosing || !api?.chooseDirectory;
      path.textContent = path.title = directory;
    };
    const refresh = async () => {
      pending = true;
      parserHint = "正在检测 MinerU…";
      config.hidden = detect.hidden = true;
      update();
      const preferred = options.preferred();
      const { decision } = await detectParseMode(api ?? {}, preferred);
      if (!root.isConnected) return;
      mode = decision.mode;
      pending = false;
      if (!changed || !mode) markdown.checked = !!mode;
      markdown.disabled = !mode;
      config.hidden = detect.hidden = !!mode;
      parserHint = mode === "cloud"
        ? (preferred === "local" ? "未检测到本地命令，" : "") + "使用 MinerU 云端。仅上传中文 PDF，上传前另行确认。"
        : mode === "local" ? (preferred === "cloud" ? "云端未配置，" : "") + "使用本地 MinerU 解析中文 PDF。"
        : "未检测到本地 MinerU 或云端密钥。可先保存 PDF。";
      update();
    };
    root.addEventListener("change", event => {
      if (event.target === markdown) changed = true;
      update();
    });
    detect.onclick = () => void refresh();
    config.onclick = options.settings;
    if (review) handle.query("[data-review]")!.onclick = review;
    picker.onclick = async () => {
      choosing = true;
      update();
      try { directory = await api?.chooseDirectory?.("paper", directory) || directory; }
      finally { choosing = false; update(); }
    };
    void refresh();
  });
}
