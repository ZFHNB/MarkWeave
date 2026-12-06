import katexCss from "katex/dist/katex.min.css?inline";

export type ExportTemplateId =
  | "default"
  | "academic-thesis"
  | "tech-rfc"
  | "resume"
  | "wechat";

export interface ExportTemplate {
  id: ExportTemplateId;
  label: string;
  description: string;
}

export const EXPORT_TEMPLATES: ExportTemplate[] = [
  {
    id: "default",
    label: "默认排版",
    description: "保持当前编辑器主题与字号行距设定",
  },
  {
    id: "academic-thesis",
    label: "学术论文",
    description: "宋体与衬线混排、两端对齐、章节层级留白与规范三线表",
  },
  {
    id: "tech-rfc",
    label: "技术规范",
    description: "左侧色带章节标题、紧凑技术表格与高对比代码块",
  },
  {
    id: "resume",
    label: "极简简历",
    description: "单页紧凑版心、双色标题分割线与精炼项目列表间距",
  },
  {
    id: "wechat",
    label: "公众号排版",
    description: "移动端舒适屏宽、圆角引用卡片与主题色重点强调",
  },
];

export function buildTemplateExtraCss(templateId?: ExportTemplateId): string {
  switch (templateId) {
    case "academic-thesis":
      return `
/* MarkWeave Export Template: academic-thesis */
#write {
  max-width: 780px;
  margin: 0 auto;
  padding: 48px 56px;
  font-family: "Times New Roman", "Songti SC", "SimSun", "Noto Serif CJK SC", serif;
  line-height: 1.85;
  text-align: justify;
}
#write h1 {
  text-align: center;
  font-size: 1.9em;
  margin: 0.4em 0 1.2em;
  border-bottom: none;
}
#write h2 {
  font-size: 1.38em;
  margin-top: 1.8em;
  border-bottom: 1px solid rgba(0, 0, 0, 0.15);
  padding-bottom: 0.25em;
}
#write table {
  width: 100%;
  border-top: 2px solid #222;
  border-bottom: 2px solid #222;
}
#write th {
  border-bottom: 1px solid #444;
  background: transparent;
}
`;
    case "tech-rfc":
      return `
/* MarkWeave Export Template: tech-rfc */
#write {
  max-width: 880px;
  margin: 0 auto;
  padding: 40px 48px;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  line-height: 1.7;
}
#write h1 {
  font-size: 1.85em;
  padding-bottom: 0.35em;
  border-bottom: 2px solid #2563eb;
}
#write h2 {
  padding-left: 10px;
  border-left: 4px solid #2563eb;
  font-size: 1.35em;
}
#write pre {
  border-radius: 6px;
  border: 1px solid rgba(37, 99, 235, 0.2);
}
`;
    case "resume":
      return `
/* MarkWeave Export Template: resume */
#write {
  max-width: 760px;
  margin: 0 auto;
  padding: 28px 36px;
  font-size: 13.5px;
  line-height: 1.52;
}
#write h1 {
  font-size: 1.7em;
  margin: 0 0 0.3em;
}
#write h2 {
  font-size: 1.15em;
  color: #1d4ed8;
  border-bottom: 1.5px solid #1d4ed8;
  padding-bottom: 3px;
  margin: 1em 0 0.45em;
}
#write ul, #write ol {
  margin: 0.3em 0 0.6em;
  padding-left: 1.4em;
}
#write li {
  margin: 0.18em 0;
}
`;
    case "wechat":
      return `
/* MarkWeave Export Template: wechat */
#write {
  max-width: 677px;
  margin: 0 auto;
  padding: 32px 24px;
  font-size: 15.5px;
  line-height: 1.85;
  letter-spacing: 0.03em;
}
#write h2 {
  display: inline-block;
  padding: 4px 14px;
  border-radius: 6px;
  background: rgba(37, 99, 235, 0.1);
  color: #1d4ed8;
  font-size: 1.2em;
}
#write blockquote {
  border-left: 4px solid #2563eb;
  background: rgba(37, 99, 235, 0.05);
  padding: 12px 16px;
  border-radius: 0 8px 8px 0;
}
`;
    case "default":
    default:
      return "";
  }
}

export function buildTemplatePandocMetadata(
  templateId?: ExportTemplateId
): Record<string, string> {
  switch (templateId) {
    case "academic-thesis":
      return { fontsize: "12pt", linestretch: "1.5", geometry: "margin=2.5cm" };
    case "tech-rfc":
      return { fontsize: "11pt", linestretch: "1.25", geometry: "margin=2.2cm" };
    case "resume":
      return { fontsize: "10pt", linestretch: "1.15", geometry: "margin=1.5cm" };
    case "wechat":
      return { fontsize: "11pt", linestretch: "1.6" };
    case "default":
    default:
      return {};
  }
}

export interface SlideItem {
  index: number;
  heading: string;
  markdown: string;
}

export interface SlideDeck {
  title: string;
  slides: SlideItem[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function extractFirstHeading(md: string, fallback: string): string {
  for (const raw of md.split(/\r?\n/)) {
    const m = /^#{1,6}\s+(.+?)\s*#*$/.exec(raw.trim());
    if (m && m[1].trim()) return m[1].trim();
  }
  return fallback;
}

/**
 * 将单篇 Markdown 拆分为演示幻灯片序列：
 * 1. 剥离并读取顶部 YAML Front Matter 中的 `title`；
 * 2. 若文档包含代码块外的水平分割线 `---`/`***`，按分割线分页；
 * 3. 若不含分割线，按一级/二级标题（`#` / `##`）自动智能分页。
 */
export function splitMarkdownIntoSlides(
  markdown: string,
  fallbackTitle = "演示文稿"
): SlideDeck {
  let deckTitle = fallbackTitle;
  let body = markdown;

  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (fm) {
    for (const line of fm[1].split(/\r?\n/)) {
      const m = /^title\s*:\s*(.+)\s*$/.exec(line.trim());
      if (m) {
        deckTitle = m[1].trim().replace(/^["']|["']$/g, "") || deckTitle;
      }
    }
    body = markdown.slice(fm[0].length);
  }

  const lines = body.split(/\r?\n/);
  let hasHr = false;
  {
    let inFence = false;
    let fenceChar = "";
    for (const raw of lines) {
      const trimmed = raw.trim();
      const f = /^(```|~~~)/.exec(trimmed);
      if (f) {
        if (!inFence) {
          inFence = true;
          fenceChar = f[1];
        } else if (trimmed.startsWith(fenceChar)) {
          inFence = false;
          fenceChar = "";
        }
        continue;
      }
      if (!inFence && /^(?:---+|\*\*\*+)\s*$/.test(trimmed)) {
        hasHr = true;
        break;
      }
    }
  }

  const chunks: string[] = [];
  let buf: string[] = [];
  let inFence = false;
  let fenceChar = "";

  const pushBuf = () => {
    const text = buf.join("\n").trim();
    if (text) chunks.push(text);
    buf = [];
  };

  for (const raw of lines) {
    const trimmed = raw.trim();
    const f = /^(```|~~~)/.exec(trimmed);
    if (f) {
      if (!inFence) {
        inFence = true;
        fenceChar = f[1];
      } else if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = "";
      }
      buf.push(raw);
      continue;
    }

    if (!inFence) {
      if (hasHr && /^(?:---+|\*\*\*+)\s*$/.test(trimmed)) {
        pushBuf();
        continue;
      }
      if (!hasHr && /^#{1,2}\s+/.test(trimmed) && buf.join("\n").trim().length > 0) {
        pushBuf();
      }
    }
    buf.push(raw);
  }
  pushBuf();

  if (chunks.length === 0) {
    chunks.push(`# ${deckTitle}`);
  }

  if (deckTitle === fallbackTitle) {
    deckTitle = extractFirstHeading(chunks[0], fallbackTitle);
  }

  const slides: SlideItem[] = chunks.map((md, idx) => ({
    index: idx,
    heading: extractFirstHeading(md, `第 ${idx + 1} 页`),
    markdown: md,
  }));

  return { title: deckTitle, slides };
}

/** 生成零外部依赖、可离线双击打开的独立 HTML 幻灯片文件 */
export function buildStandaloneSlideHtml(options: {
  title: string;
  slidesHtml: string[];
  dark?: boolean;
}): string {
  const dark = Boolean(options.dark);
  const bg = dark ? "#0f172a" : "#f8fafc";
  const cardBg = dark ? "#1e293b" : "#ffffff";
  const fg = dark ? "#f1f5f9" : "#0f172a";
  const border = dark ? "rgba(255,255,255,0.12)" : "rgba(15,23,42,0.1)";
  const slidesMarkup = (options.slidesHtml.length ? options.slidesHtml : ["<h1>空白演示稿</h1>"])
    .map(
      (html, idx) =>
        `<section class="mw-slide${idx === 0 ? " is-active" : ""}" data-slide-index="${idx}"><article class="mw-slide-card">${html}</article></section>`
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(options.title)}</title>
<style>
${katexCss}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; background: ${bg}; color: ${fg}; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; overflow: hidden; }
.mw-deck { position: relative; width: 100%; height: 100%; display: flex; flex-direction: column; }
.mw-stage { flex: 1; display: flex; align-items: center; justify-content: center; padding: 36px 5vw 20px; overflow: hidden; }
.mw-slide { display: none; width: min(1100px, 92vw); max-height: 82vh; overflow-y: auto; }
.mw-slide.is-active { display: block; }
.mw-slide-card { background: ${cardBg}; border: 1px solid ${border}; border-radius: 16px; padding: 48px 60px; box-shadow: 0 20px 50px rgba(0,0,0,0.16); font-size: 22px; line-height: 1.65; }
.mw-slide-card h1 { font-size: 2em; margin-top: 0; }
.mw-slide-card h2 { font-size: 1.5em; margin-top: 0; color: #2563eb; }
.mw-slide-card pre { padding: 16px; border-radius: 8px; background: rgba(15,23,42,0.08); overflow-x: auto; font-size: 0.78em; }
.mw-slide-card table { border-collapse: collapse; width: 100%; font-size: 0.85em; }
.mw-slide-card th, .mw-slide-card td { border: 1px solid ${border}; padding: 8px 14px; }
.mw-slide-card svg, .mw-slide-card img { max-width: 100%; height: auto; }
.mw-bar { height: 48px; display: flex; align-items: center; justify-content: space-between; padding: 0 24px; font-size: 14px; opacity: 0.85; }
.mw-controls { display: flex; align-items: center; gap: 10px; }
.mw-btn { border: 1px solid ${border}; background: ${cardBg}; color: ${fg}; border-radius: 6px; padding: 5px 12px; cursor: pointer; font-size: 13px; }
.mw-progress { height: 4px; background: rgba(37,99,235,0.18); width: 100%; }
.mw-progress-fill { height: 100%; background: #2563eb; width: 0%; transition: width 0.2s ease; }
</style>
</head>
<body>
<div class="mw-deck">
  <div class="mw-stage">${slidesMarkup}</div>
  <div class="mw-bar">
    <span>${escapeHtml(options.title)}</span>
    <div class="mw-controls">
      <button type="button" class="mw-btn" id="btn-prev">上一页</button>
      <span id="slide-counter">1 / ${Math.max(1, options.slidesHtml.length)}</span>
      <button type="button" class="mw-btn" id="btn-next">下一页</button>
    </div>
  </div>
  <div class="mw-progress"><div class="mw-progress-fill" id="progress-fill"></div></div>
</div>
<script>
(function(){
  var slides = Array.prototype.slice.call(document.querySelectorAll('.mw-slide'));
  var idx = 0;
  var counter = document.getElementById('slide-counter');
  var fill = document.getElementById('progress-fill');
  function sync() {
    slides.forEach(function(s, i){ s.classList.toggle('is-active', i === idx); });
    if (counter) counter.textContent = (idx + 1) + ' / ' + slides.length;
    if (fill) fill.style.width = (((idx + 1) / slides.length) * 100).toFixed(1) + '%';
  }
  function go(next) { idx = Math.max(0, Math.min(slides.length - 1, next)); sync(); }
  document.getElementById('btn-prev').addEventListener('click', function(){ go(idx - 1); });
  document.getElementById('btn-next').addEventListener('click', function(){ go(idx + 1); });
  document.addEventListener('keydown', function(e){
    if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); go(idx + 1); }
    else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(idx - 1); }
    else if (e.key === 'Home') { e.preventDefault(); go(0); }
    else if (e.key === 'End') { e.preventDefault(); go(slides.length - 1); }
    else if (e.key === 'f' || e.key === 'F') {
      if (!document.fullscreenElement && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
      else if (document.exitFullscreen) document.exitFullscreen();
    }
  });
  sync();
})();
</script>
</body>
</html>`;
}

let activeSlideOverlayClose: (() => void) | null = null;

/** 打开应用内全屏演示文稿覆盖层（支持方向键翻页、进度条与一键导出离线演示稿） */
export function openSlideModeOverlay(options: {
  title: string;
  slidesHtml: string[];
  dark?: boolean;
  onExportSlides?: () => void;
}): { close: () => void } {
  activeSlideOverlayClose?.();

  const slides = options.slidesHtml.length ? options.slidesHtml : ["<h1>空白演示稿</h1>"];
  let index = 0;
  const prevFocus = document.activeElement as HTMLElement | null;

  const overlay = document.createElement("div");
  overlay.className = `ty-slide-overlay${options.dark ? " is-dark" : ""}`;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-label", "演示文稿模式");

  overlay.innerHTML = `
    <div class="ty-slide-stage">
      <article id="slide-write" class="ty-slide-card"></article>
    </div>
    <div class="ty-slide-toolbar">
      <span class="ty-slide-deck-title">${escapeHtml(options.title)}</span>
      <div class="ty-slide-nav">
        <button type="button" class="ty-slide-btn" data-slide-act="prev">◀ 上一页</button>
        <span class="ty-slide-counter">1 / ${slides.length}</span>
        <button type="button" class="ty-slide-btn" data-slide-act="next">下一页 ▶</button>
      </div>
      <div class="ty-slide-right">
        ${options.onExportSlides ? `<button type="button" class="ty-slide-btn" data-slide-act="export">导出离线演示稿</button>` : ""}
        <button type="button" class="ty-slide-btn ty-slide-btn-exit" data-slide-act="close">退出 (Esc)</button>
      </div>
    </div>
    <div class="ty-slide-progress"><div class="ty-slide-progress-fill"></div></div>
  `;

  document.body.appendChild(overlay);

  const cardEl = overlay.querySelector<HTMLElement>(".ty-slide-card")!;
  const counterEl = overlay.querySelector<HTMLElement>(".ty-slide-counter")!;
  const fillEl = overlay.querySelector<HTMLElement>(".ty-slide-progress-fill")!;

  const sync = () => {
    cardEl.innerHTML = slides[index] ?? "";
    cardEl.scrollTop = 0;
    counterEl.textContent = `${index + 1} / ${slides.length}`;
    fillEl.style.width = `${(((index + 1) / slides.length) * 100).toFixed(1)}%`;
  };

  const go = (next: number) => {
    index = Math.max(0, Math.min(slides.length - 1, next));
    sync();
  };

  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (activeSlideOverlayClose === close) activeSlideOverlayClose = null;
    document.removeEventListener("keydown", onKey, true);
    overlay.remove();
    prevFocus?.focus?.();
  };
  activeSlideOverlayClose = close;

  const onKey = (e: KeyboardEvent) => {
    if (closed) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
      e.preventDefault();
      e.stopPropagation();
      go(index + 1);
      return;
    }
    if (e.key === "ArrowLeft" || e.key === "PageUp") {
      e.preventDefault();
      e.stopPropagation();
      go(index - 1);
      return;
    }
    if (e.key === "Home") {
      e.preventDefault();
      e.stopPropagation();
      go(0);
      return;
    }
    if (e.key === "End") {
      e.preventDefault();
      e.stopPropagation();
      go(slides.length - 1);
    }
  };

  overlay.querySelector('[data-slide-act="prev"]')?.addEventListener("click", () => go(index - 1));
  overlay.querySelector('[data-slide-act="next"]')?.addEventListener("click", () => go(index + 1));
  overlay.querySelector('[data-slide-act="export"]')?.addEventListener("click", () => {
    options.onExportSlides?.();
  });
  overlay.querySelector('[data-slide-act="close"]')?.addEventListener("click", () => close());

  document.addEventListener("keydown", onKey, true);
  sync();

  return { close };
}
