import { escapeHtml } from "../ui/components";
import { toLocalAppUrl } from "../platform/local-file-url";

export type ProofingAnchorKind = "formula" | "table" | "heading";

export interface ProofingAnchor {
  id: string;
  kind: ProofingAnchorKind;
  label: string;
  line: number;
  preview: string;
  suspicious?: boolean;
  reason?: string;
}

function unescapedDollarCount(line: string): number {
  let count = 0;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "$" && line[i - 1] !== "\\") {
      count += 1;
    }
  }
  return count;
}

function braceDelta(expr: string): number {
  let open = 0;
  for (let i = 0; i < expr.length; i += 1) {
    if (expr[i] === "{" && expr[i - 1] !== "\\") open += 1;
    else if (expr[i] === "}" && expr[i - 1] !== "\\") open -= 1;
  }
  return open;
}

function isFormulaSuspicious(expr: string): string | undefined {
  const leftCount = (expr.match(/\\left(?![a-zA-Z])/g) ?? []).length;
  const rightCount = (expr.match(/\\right(?![a-zA-Z])/g) ?? []).length;
  if (leftCount !== rightCount) return "\\left / \\right 数量不匹配";
  if (braceDelta(expr) !== 0) return "花括号 `{}` 未闭合";
  if (/\ufffd/.test(expr)) return "包含乱码占位符";
  return undefined;
}

function tableColumnCount(row: string): number {
  const trimmed = row.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").length;
}

function isTableDelimiterLine(line: string): boolean {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cols = trimmed.split("|").map((c) => c.trim());
  return cols.length > 0 && cols.every((c) => /^:?-{3,}:?$/.test(c));
}

/** 提取 PDF 转写稿中的标题、公式与表格校对锚点，并标记疑似 OCR 异常 */
export function extractProofingAnchors(markdown: string): ProofingAnchor[] {
  const lines = markdown.split(/\r?\n/);
  const anchors: ProofingAnchor[] = [];
  let i = 0;

  // 跳过开头的 YAML Front Matter
  if (lines[0]?.trim() === "---") {
    let close = -1;
    for (let j = 1; j < lines.length; j += 1) {
      if (lines[j].trim() === "---") {
        close = j;
        break;
      }
    }
    if (close > 0) i = close + 1;
  }

  let inFence = false;
  let fenceChar = "";
  let anchorSeq = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    const fenceMatch = /^(```|~~~)/.exec(trimmed);
    if (fenceMatch) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1];
      } else if (trimmed.startsWith(fenceChar)) {
        inFence = false;
        fenceChar = "";
      }
      i += 1;
      continue;
    }

    if (inFence) {
      i += 1;
      continue;
    }

    // 1. 块级公式 $$ ... $$
    if (trimmed.startsWith("$$")) {
      const startLine = i + 1;
      let body = trimmed.slice(2);
      if (trimmed.length > 2 && trimmed.endsWith("$$")) {
        body = trimmed.slice(2, -2);
      } else {
        const collected: string[] = [body];
        let closed = false;
        while (i + 1 < lines.length) {
          i += 1;
          const next = lines[i];
          if (next.trim().endsWith("$$")) {
            collected.push(next.trim().slice(0, -2));
            closed = true;
            break;
          }
          collected.push(next);
        }
        body = collected.join("\n").trim();
        if (!closed) {
          anchors.push({
            id: `anchor-${++anchorSeq}`,
            kind: "formula",
            label: `块级公式（第 ${startLine} 行）`,
            line: startLine,
            preview: body.slice(0, 80) || "$$ ... $$",
            suspicious: true,
            reason: "公式块缺少闭合 `$$`",
          });
          i += 1;
          continue;
        }
      }
      const reason = body.trim() ? isFormulaSuspicious(body) : "公式内容为空";
      anchors.push({
        id: `anchor-${++anchorSeq}`,
        kind: "formula",
        label: `块级公式（第 ${startLine} 行）`,
        line: startLine,
        preview: body.replace(/\s+/g, " ").trim().slice(0, 80),
        suspicious: Boolean(reason),
        reason,
      });
      i += 1;
      continue;
    }

    // 2. GFM 表格（含分隔行）
    if (trimmed.includes("|") && i + 1 < lines.length && isTableDelimiterLine(lines[i + 1])) {
      const startLine = i + 1;
      const expectedCols = tableColumnCount(lines[i]);
      const tableLines: string[] = [trimmed, lines[i + 1].trim()];
      let reason: string | undefined;
      if (tableColumnCount(lines[i + 1]) !== expectedCols) {
        reason = "表头与分隔行列数不一致";
      }
      i += 2;
      while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim().length > 0) {
        const row = lines[i].trim();
        tableLines.push(row);
        if (!reason && tableColumnCount(row) !== expectedCols) {
          reason = `第 ${i + 1} 行列数与表头不一致`;
        }
        if (!reason && /\ufffd/.test(row)) {
          reason = "包含识别乱码字符";
        }
        i += 1;
      }
      anchors.push({
        id: `anchor-${++anchorSeq}`,
        kind: "table",
        label: `表格（${tableLines.length - 1} 行，第 ${startLine} 行）`,
        line: startLine,
        preview: tableLines[0].slice(0, 80),
        suspicious: Boolean(reason),
        reason,
      });
      continue;
    }

    // 3. 标题
    const hMatch = /^(#{1,6})\s+(.+?)\s*$/.exec(trimmed);
    if (hMatch) {
      anchors.push({
        id: `anchor-${++anchorSeq}`,
        kind: "heading",
        label: `H${hMatch[1].length} · ${hMatch[2]}`,
        line: i + 1,
        preview: hMatch[2].slice(0, 80),
      });
      i += 1;
      continue;
    }

    // 4. 行内公式 $...$ 及孤立单 $ 异常
    if (trimmed.includes("$")) {
      const noBlock = trimmed.replace(/\$\$[^$]*\$\$/g, "");
      const count = unescapedDollarCount(noBlock);
      const inlineMatches = Array.from(noBlock.matchAll(/(?:^|[^$\\])\$([^$\n]+?)\$/g));
      if (count % 2 === 1 && !/\$\d/.test(noBlock)) {
        anchors.push({
          id: `anchor-${++anchorSeq}`,
          kind: "formula",
          label: `行内公式异常（第 ${i + 1} 行）`,
          line: i + 1,
          preview: trimmed.slice(0, 80),
          suspicious: true,
          reason: "疑似存在未闭合的 `$` 分隔符",
        });
      } else if (inlineMatches.length > 0) {
        let reason: string | undefined;
        for (const m of inlineMatches) {
          reason = isFormulaSuspicious(m[1]);
          if (reason) break;
        }
        if (reason) {
          anchors.push({
            id: `anchor-${++anchorSeq}`,
            kind: "formula",
            label: `行内公式（第 ${i + 1} 行）`,
            line: i + 1,
            preview: inlineMatches[0][1].slice(0, 80),
            suspicious: true,
            reason,
          });
        }
      }
    }

    i += 1;
  }

  return anchors;
}

export function extractSourcePdfFromMarkdown(markdown: string): string | null {
  const fm = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (!fm) return null;
  for (const line of fm[1].split(/\r?\n/)) {
    const m = /^source_pdf\s*:\s*(.+)\s*$/.exec(line.trim());
    if (m) {
      const raw = m[1].trim();
      if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
        return raw.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\");
      }
      if (raw.startsWith("'") && raw.endsWith("'") && raw.length >= 2) {
        return raw.slice(1, -1).replace(/''/g, "'");
      }
      return raw;
    }
  }
  return null;
}

function buildCitationKey(title: string, pdfBase: string): string {
  const raw = (title || pdfBase.replace(/\.pdf$/i, "") || "ref")
    .replace(/[^\p{L}\p{N}_-]+/gu, "_")
    .replace(/^_+|_+$/g, "");
  return raw || "pdf_ref";
}

function formatYamlValue(val: string): string {
  const escaped = val.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `"${escaped}"`;
}

/** 将 PDF 来源、解析时间与引用键注入文档 Front Matter（若已存在则幂等更新对应键） */
export function injectPdfAcademicMetadata(
  markdown: string,
  meta: { sourcePdf: string; title?: string; parsedAt?: string }
): string {
  const pdfBase = meta.sourcePdf.replace(/\\/g, "/").split("/").pop() || meta.sourcePdf;
  const parsedAt = meta.parsedAt ?? new Date().toISOString().slice(0, 10);
  const citKey = buildCitationKey(meta.title ?? "", pdfBase);

  const updates: Array<[string, string]> = [
    ["source_pdf", formatYamlValue(meta.sourcePdf)],
    ["parsed_at", formatYamlValue(parsedAt)],
    ["citation_key", formatYamlValue(citKey)],
  ];

  const fmMatch = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(markdown);
  if (fmMatch) {
    const existingLines = fmMatch[1].split(/\r?\n/);
    const seen = new Set<string>();
    const nextLines = existingLines.map((line) => {
      for (const [k, v] of updates) {
        if (new RegExp(`^${k}\\s*:`).test(line.trim())) {
          seen.add(k);
          return `${k}: ${v}`;
        }
      }
      return line;
    });
    for (const [k, v] of updates) {
      if (!seen.has(k)) nextLines.push(`${k}: ${v}`);
    }
    const rest = markdown.slice(fmMatch[0].length);
    return `---\n${nextLines.join("\n")}\n---\n${rest.replace(/^\r?\n/, "\n")}`;
  }

  const headLines = [
    ...(meta.title ? [`title: ${formatYamlValue(meta.title)}`] : []),
    ...updates.map(([k, v]) => `${k}: ${v}`),
  ];
  return `---\n${headLines.join("\n")}\n---\n\n${markdown}`;
}

/** 构造页码溯源脚注引用 `[^pN]` 与定义行 */
export function buildPdfCitationFootnote(
  pdfPath: string,
  page: number,
  existingMarkdown: string,
  quote?: string
): { label: string; ref: string; def: string } {
  const safePage = Math.max(1, Math.floor(page) || 1);
  const baseName = pdfPath.replace(/\\/g, "/").split("/").pop() || pdfPath || "原文.pdf";
  let label = `p${safePage}`;
  let suffix = 2;
  while (new RegExp(`^\\[\\^${label}\\]:`, "m").test(existingMarkdown)) {
    label = `p${safePage}-${suffix}`;
    suffix += 1;
  }
  const cleanQuote = quote?.replace(/\s+/g, " ").trim();
  const detail = cleanQuote ? `："${cleanQuote}"` : "";
  return {
    label,
    ref: `[^${label}]`,
    def: `[^${label}]: 摘自《${baseName}》第 ${safePage} 页${detail}`,
  };
}

export function buildBibTeXSnippet(
  title: string,
  sourcePdf: string,
  year = new Date().getFullYear()
): string {
  const pdfBase = sourcePdf.replace(/\\/g, "/").split("/").pop() || sourcePdf;
  const cleanTitle = (title || pdfBase.replace(/\.pdf$/i, "") || "Untitled Document").replace(
    /[{}]/g,
    ""
  );
  const key = buildCitationKey(cleanTitle, pdfBase);
  return `@misc{${key},\n  title = {${cleanTitle}},\n  year = {${year}},\n  note = {Parsed from ${pdfBase} via MarkWeave MinerU}\n}`;
}

export { toLocalAppUrl };

export interface PdfProofingStudioOptions {
  container: HTMLElement;
  isDesktop: () => boolean;
  getMarkdown: () => string;
  getDocTitle: () => string;
  onJumpToLine: (line: number) => void;
  onInsertCitationFootnote: (page: number, pdfPath: string) => void;
  onInjectMetadata: (pdfPath: string) => void;
  onCopyBibtex: (bibtex: string) => void;
  onPickPdf: () => Promise<string | null>;
  onClose?: () => void;
}

export class PdfProofingStudio {
  private options: PdfProofingStudioOptions;
  private pdfPath: string | null = null;
  private page = 1;
  private mode: "pdf" | "audit" = "pdf";
  private filter: "all" | "formula" | "table" | "suspicious" = "all";
  private opened = false;

  constructor(options: PdfProofingStudioOptions) {
    this.options = options;
  }

  public isOpen(): boolean {
    return this.opened;
  }

  public getPdfPath(): string | null {
    return this.pdfPath;
  }

  public open(pdfPath?: string | null): void {
    if (pdfPath !== undefined) {
      this.pdfPath = pdfPath;
      this.page = 1;
    }
    this.opened = true;
    this.options.container.hidden = false;
    this.render();
  }

  public close(): void {
    this.opened = false;
    this.options.container.hidden = true;
    this.options.container.innerHTML = "";
    this.options.onClose?.();
  }

  public refresh(): void {
    if (!this.opened) return;
    if (this.mode === "audit") {
      this.renderBodyOnly();
    }
  }

  private render(): void {
    const el = this.options.container;
    const pdfName = this.pdfPath
      ? this.pdfPath.replace(/\\/g, "/").split("/").pop() || this.pdfPath
      : "未关联 PDF";

    el.innerHTML = `
      <div class="ty-pdf-proofing-header">
        <div class="ty-pdf-proofing-title-row">
          <span class="ty-pdf-proofing-badge">原文对照</span>
          <span class="ty-pdf-proofing-name" title="${escapeHtml(this.pdfPath ?? "")}">${escapeHtml(pdfName)}</span>
          <button type="button" class="ty-pdf-btn" id="pdf-btn-pick" title="选择关联本地 PDF">关联…</button>
          <button type="button" class="ty-pdf-btn" id="pdf-btn-close" title="关闭双栏对照">✕</button>
        </div>
        <div class="ty-pdf-proofing-controls">
          <div class="ty-pdf-tabs">
            <button type="button" class="ty-pdf-tab ${this.mode === "pdf" ? "is-active" : ""}" data-pdf-tab="pdf">原文 PDF</button>
            <button type="button" class="ty-pdf-tab ${this.mode === "audit" ? "is-active" : ""}" data-pdf-tab="audit">公式与表格校对</button>
          </div>
          <div class="ty-pdf-pager">
            <button type="button" class="ty-pdf-btn" id="pdf-page-prev" title="上一页">◀</button>
            <span class="ty-pdf-page-label">第</span>
            <input type="number" id="pdf-page-input" class="ty-pdf-page-input" min="1" value="${this.page}" aria-label="PDF 页码" />
            <span class="ty-pdf-page-label">页</span>
            <button type="button" class="ty-pdf-btn" id="pdf-page-next" title="下一页">▶</button>
          </div>
        </div>
        <div class="ty-pdf-proofing-actions">
          <button type="button" class="ty-pdf-action-btn" id="pdf-act-footnote">插入页码脚注</button>
          <button type="button" class="ty-pdf-action-btn" id="pdf-act-meta">写入文献元信息</button>
          <button type="button" class="ty-pdf-action-btn" id="pdf-act-bib">复制 BibTeX</button>
        </div>
      </div>
      <div class="ty-pdf-proofing-body"></div>
    `;

    el.querySelector("#pdf-btn-close")?.addEventListener("click", () => this.close());
    el.querySelector("#pdf-btn-pick")?.addEventListener("click", async () => {
      const picked = await this.options.onPickPdf();
      if (picked) {
        this.pdfPath = picked;
        this.page = 1;
        this.render();
      }
    });

    el.querySelectorAll<HTMLButtonElement>("[data-pdf-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.mode = btn.dataset.pdfTab === "audit" ? "audit" : "pdf";
        this.render();
      });
    });

    const pageInput = el.querySelector<HTMLInputElement>("#pdf-page-input");
    const applyPage = (nextPage: number) => {
      this.page = Math.max(1, Math.floor(nextPage) || 1);
      if (pageInput) pageInput.value = String(this.page);
      if (this.mode === "pdf") this.renderBodyOnly();
    };
    el.querySelector("#pdf-page-prev")?.addEventListener("click", () => applyPage(this.page - 1));
    el.querySelector("#pdf-page-next")?.addEventListener("click", () => applyPage(this.page + 1));
    pageInput?.addEventListener("change", () => applyPage(parseInt(pageInput.value, 10)));

    el.querySelector("#pdf-act-footnote")?.addEventListener("click", () => {
      this.options.onInsertCitationFootnote(this.page, this.pdfPath ?? pdfName);
    });
    el.querySelector("#pdf-act-meta")?.addEventListener("click", () => {
      if (!this.pdfPath) return;
      this.options.onInjectMetadata(this.pdfPath);
    });
    el.querySelector("#pdf-act-bib")?.addEventListener("click", () => {
      const bib = buildBibTeXSnippet(this.options.getDocTitle(), this.pdfPath ?? pdfName);
      this.options.onCopyBibtex(bib);
    });

    this.renderBodyOnly();
  }

  private renderBodyOnly(): void {
    const body = this.options.container.querySelector<HTMLElement>(".ty-pdf-proofing-body");
    if (!body) return;

    if (this.mode === "pdf") {
      if (!this.pdfPath) {
        body.innerHTML = `
          <div class="ty-pdf-empty">
            <p>尚未关联原始 PDF 文件。</p>
            <p class="ty-pdf-empty-sub">点击右上角「关联…」选择本地 PDF，即可实现双栏原件对照与页码脚注溯源。</p>
          </div>
        `;
        return;
      }
      if (!this.options.isDesktop()) {
        body.innerHTML = `
          <div class="ty-pdf-empty">
            <p>本地 PDF 预览需在桌面版环境中加载。</p>
            <p class="ty-pdf-empty-sub">当前仍可切换至「公式与表格校对」或使用学术脚注/BibTeX 工具。</p>
          </div>
        `;
        return;
      }
      const src = `${toLocalAppUrl(this.pdfPath)}#page=${this.page}`;
      body.innerHTML = `<iframe class="ty-pdf-frame" src="${escapeHtml(src)}" title="PDF 原文预览"></iframe>`;
      return;
    }

    const anchors = extractProofingAnchors(this.options.getMarkdown());
    const suspiciousCount = anchors.filter((a) => a.suspicious).length;
    const filtered = anchors.filter((a) => {
      if (this.filter === "suspicious") return Boolean(a.suspicious);
      if (this.filter === "formula") return a.kind === "formula";
      if (this.filter === "table") return a.kind === "table";
      return true;
    });

    body.innerHTML = `
      <div class="ty-pdf-audit-filters">
        <button type="button" class="ty-pdf-chip ${this.filter === "all" ? "is-active" : ""}" data-filter="all">全部 (${anchors.length})</button>
        <button type="button" class="ty-pdf-chip ${this.filter === "suspicious" ? "is-active" : ""}" data-filter="suspicious">疑似异常 (${suspiciousCount})</button>
        <button type="button" class="ty-pdf-chip ${this.filter === "formula" ? "is-active" : ""}" data-filter="formula">公式</button>
        <button type="button" class="ty-pdf-chip ${this.filter === "table" ? "is-active" : ""}" data-filter="table">表格</button>
      </div>
      <div class="ty-pdf-audit-list"></div>
    `;

    body.querySelectorAll<HTMLButtonElement>("[data-filter]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.filter = (btn.dataset.filter as any) || "all";
        this.renderBodyOnly();
      });
    });

    const list = body.querySelector<HTMLElement>(".ty-pdf-audit-list")!;
    if (filtered.length === 0) {
      list.innerHTML = `<div class="ty-pdf-empty"><p>当前筛选下暂无条目</p></div>`;
      return;
    }

    filtered.forEach((anchor) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = `ty-pdf-audit-card${anchor.suspicious ? " is-suspicious" : ""}`;
      card.innerHTML = `
        <div class="ty-pdf-audit-title">${escapeHtml(anchor.label)}</div>
        <div class="ty-pdf-audit-preview">${escapeHtml(anchor.preview)}</div>
        ${anchor.reason ? `<div class="ty-pdf-audit-warn">${escapeHtml(anchor.reason)}</div>` : ""}
      `;
      card.addEventListener("click", () => this.options.onJumpToLine(anchor.line));
      list.appendChild(card);
    });
  }
}
