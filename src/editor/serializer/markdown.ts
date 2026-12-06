import { Node as PMNode, Schema, DOMParser } from "prosemirror-model";
import MarkdownIt from "markdown-it";
import { applyTyporaInlineRules } from "./typora-inline-rules";
import { applyTyporaBlockRules } from "./typora-block-rules";
import { applyTaskListToDom } from "./task-list-rules";
import { applyEmojiToDom } from "./emoji";
import { MW_CANVAS_LANGUAGE, parseMwCanvas, serializeMwCanvas, type MwCanvas } from "../../drawing/mw-canvas";
import {
  MW_INK_LANGUAGE,
  getDocumentInk,
  parseMwDocumentInk,
  reanchorDocumentInk,
  serializeMwDocumentInk,
  type MwDocumentInk,
} from "../../drawing/document-ink";
import {
  annotateReferenceLinks,
  extractLinkReferences,
  insertDefinitionPlaceholders,
  slugifyHeading,
} from "./link-references";

/**
 * 解析器的可配置语法项（对应偏好设置里的「Markdown 语法」分组）。
 */
export interface MarkdownSyntaxOptions {
  /** 单个换行是否渲染为 <br>（Typora 默认关闭） */
  softBreaksAsHardBreaks: boolean;
  /** 是否自动把裸网址识别为链接 */
  autoLink: boolean;
}

export const DEFAULT_SYNTAX_OPTIONS: MarkdownSyntaxOptions = {
  softBreaksAsHardBreaks: false,
  autoLink: true,
};

/** 当前生效的语法配置；由 UI 在设置变更时写入 */
let activeSyntax: MarkdownSyntaxOptions = { ...DEFAULT_SYNTAX_OPTIONS };

export function setMarkdownSyntaxOptions(options: Partial<MarkdownSyntaxOptions>): void {
  activeSyntax = { ...activeSyntax, ...options };
  parserCache.clear();
}

export function getMarkdownSyntaxOptions(): MarkdownSyntaxOptions {
  return { ...activeSyntax };
}

/**
 * 解析器实例按配置缓存。
 * markdown-it 的 breaks / linkify 在构造时固定，无法运行时切换，
 * 因此每种配置组合各保留一个实例。
 */
type MarkdownItInstance = InstanceType<typeof MarkdownIt>;
const parserCache = new Map<string, MarkdownItInstance>();

function buildParser(options: MarkdownSyntaxOptions): MarkdownItInstance {
  const key = `${options.softBreaksAsHardBreaks ? 1 : 0}${options.autoLink ? 1 : 0}`;
  const cached = parserCache.get(key);
  if (cached) return cached;

  const instance = new MarkdownIt({
    html: true,
    breaks: options.softBreaksAsHardBreaks,
    linkify: options.autoLink,
  });

  applyTyporaInlineRules(instance);
  applyTyporaBlockRules(instance);
  parserCache.set(key, instance);
  return instance;
}

/** 取当前配置对应的解析器 */
function currentParser(): MarkdownItInstance {
  return buildParser(activeSyntax);
}

/**
 * 对非外部 URL 的相对路径（如 `./02-接口规范.md`）按 UTF-8 解码高字节百分号序列，
 * 避免 `markdown-it` normalizeLink 将中文文件名编码成 `./02-%E6%8E%A5...`，
 * 同时保留 `%20` / `%23` / `%3F` 等合法分隔/空格转义。
 */
export function decodeRelativeUtf8Uri(uri: string): string {
  if (!uri || typeof uri !== "string") return uri;
  const trimmed = uri.trim();
  if (/^(?:https?:|data:|blob:|mailto:|javascript:|#)/i.test(trimmed)) {
    return uri;
  }
  if (!/%[89A-Fa-f][0-9A-Fa-f]/.test(uri)) {
    return uri;
  }
  return uri.replace(/(?:%[89A-Fa-f][0-9A-Fa-f])+/g, (seq) => {
    try {
      return decodeURIComponent(seq);
    } catch {
      return seq;
    }
  });
}

/**
 * 将 Markdown 纯文本解析为 ProseMirror 文档对象模型 (AST)
 */
export function markdownToDoc(
  markdownText: string,
  schema: Schema,
  options?: { allowMwCanvas?: boolean },
): PMNode {
  // 处理空字符串或纯空白文档，确保返回纯净空段落
  if (!markdownText || !markdownText.trim()) {
    return schema.nodes.doc.createAndFill() || schema.node("doc", null, [schema.node("paragraph")]);
  }

  // 0. 保护表格单元格里的转义管道符。
  //
  // GFM 表格里写 `\|` 表示"单元格内的字面竖线"。markdown-it 的表格插件
  // 会先按未转义的 | 切分列，`\|` 若原样传入，会把一个单元格拆成两个，
  // 导致列数错乱、序列化时多余列被丢弃（数据丢失）。
  // 这里换成占位符，解析完成后再还原。
  const PIPE_PLACEHOLDER = "MWPIPEESCAPEDPLACEHOLDER";
  // 注意正则要匹配「反斜杠 + 竖线」两个字符：\\\| → \|
  const parser = currentParser();
  const { markdown, payloads } = protectDrawingFences(markdownText, parser, (source) => {
    return source.replace(/\\\|/g, PIPE_PLACEHOLDER).replace(/\$\$([\s\S]*?)\$\$/g, (_match, formula) => {
      return `<div data-math-block="true" data-formula="${encodeURIComponent(formula.trim())}"></div>`;
    });
  });
  let processed = markdown;

  // 1.1 引用式链接：提取定义，并插入占位块以保留定义节点
  const { references, definitions } = extractLinkReferences(processed);
  if (definitions.length > 0) {
    processed = insertDefinitionPlaceholders(processed, definitions);
  }

  // 2. 将 Markdown 转为标准 HTML DOM
  const renderedHTML = parser.render(processed);
  const tempDiv = document.createElement("div");
  tempDiv.innerHTML = renderedHTML;

  // 2.0 还原被保护的转义管道符（见上方 PIPE_PLACEHOLDER 的说明）。
  // 解析阶段它们用占位符躲过了列切分，这里再变回普通竖线；
  // 序列化时 serializeInlines 会自动补回转义。
  if (renderedHTML.includes(PIPE_PLACEHOLDER)) {
    tempDiv.querySelectorAll("*").forEach((el) => {
      el.childNodes.forEach((node) => {
        if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.includes(PIPE_PLACEHOLDER)) {
          node.nodeValue = node.nodeValue.split(PIPE_PLACEHOLDER).join("|");
        }
      });
    });
  }

  // 2.1 标记引用式链接，便于序列化时写回 [text][id]
  annotateReferenceLinks(tempDiv, references, processed);

  // 2.2 内部锚点链接：为标题生成 id，并给 #heading 链接打标
  const headingSlugs = new Map<string, string>();
  tempDiv.querySelectorAll("h1, h2, h3, h4, h5, h6").forEach((heading) => {
    const slug = slugifyHeading(heading.textContent || "");
    heading.setAttribute("data-anchor", slug);
    headingSlugs.set(slug, heading.textContent || "");
  });
  tempDiv.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    const href = anchor.getAttribute("href") || "";
    const slug = href.slice(1);
    if (headingSlugs.has(slug)) {
      anchor.setAttribute("data-anchor", slug);
    }
  });
  tempDiv.querySelectorAll("a[href]").forEach((anchor) => {
    const href = anchor.getAttribute("href");
    if (href) anchor.setAttribute("href", decodeRelativeUtf8Uri(href));
  });
  tempDiv.querySelectorAll("img[src]").forEach((img) => {
    const src = img.getAttribute("src");
    if (src) img.setAttribute("src", decodeRelativeUtf8Uri(src));
  });

  // 将数学公式占位节点还原
  tempDiv.querySelectorAll("div[data-math-block]").forEach((el) => {
    const raw = el.getAttribute("data-formula") || "";
    el.setAttribute("data-formula", decodeURIComponent(raw));
  });

  // 2.25 代码块尾部换行：markdown-it 会为最后一行补一个换行符，
  //      若原样进入 AST，序列化时会再补一次，产生多余空行。
  tempDiv.querySelectorAll("pre > code").forEach((code) => {
    const last = code.lastChild;
    if (last && last.nodeType === Node.TEXT_NODE) {
      last.nodeValue = (last.nodeValue || "").replace(/\n$/, "");
    }
  });

  // 2.3 GFM 任务列表（在 DOM 上转换 `- [ ]` 列表项）
  applyTaskListToDom(tempDiv);

  // 3. Typora 风格 Emoji 短代码（跳过 code/pre）
  applyEmojiToDom(tempDiv);

  // 4. 使用 ProseMirror DOMParser 生成强类型 Document AST
  const scenes = new Map<HTMLElement, MwCanvas>();
  let activeInk: { pre: HTMLElement; ink: MwDocumentInk } | undefined;
  for (const code of tempDiv.querySelectorAll<HTMLElement>("pre > code")) {
    const payload = payloads.get(code.className);
    if (!payload) continue;
    const pre = code.parentElement!;
    if (options?.allowMwCanvas && schema.topNodeType.spec.attrs?.mwInk && payload.topLevel &&
      pre.parentElement === tempDiv && payload.info === MW_INK_LANGUAGE) {
      const ink = parseMwDocumentInk(payload.content);
      if (ink) activeInk = { pre, ink };
    }
    const scene = options?.allowMwCanvas && schema.nodes.mw_canvas && payload.info === MW_CANVAS_LANGUAGE
      ? parseMwCanvas(payload.content)
      : null;
    if (scene) {
      const marker = document.createElement("div");
      scenes.set(marker, scene);
      pre.replaceWith(marker);
    } else {
      pre.setAttribute("data-params", payload.info);
      code.textContent = payload.content.replace(/\n$/, "");
    }
  }
  // Save emits active metadata last. Keep earlier valid fences as user-visible examples.
  activeInk?.pre.remove();
  const defaultParser = DOMParser.fromSchema(schema);
  const pmParser = scenes.size === 0 ? defaultParser : new DOMParser(schema, [
    { tag: "div", node: "mw_canvas", getAttrs: (element) => {
      const scene = scenes.get(element as HTMLElement);
      return scene ? { scene } : false;
    } },
    ...defaultParser.rules,
  ]);
  const parsed = pmParser.parse(tempDiv);
  return activeInk ? parsed.type.create({ ...parsed.attrs, mwInk: reanchorDocumentInk(activeInk.ink, parsed) }, parsed.content) : parsed;
}

/** Keep fence bodies opaque to Markdown extensions that preprocess the raw source. */
function protectDrawingFences(
  source: string,
  parser: MarkdownItInstance,
  processPlainSource: (source: string) => string,
) {
  const payloads = new Map<string, { info: string; content: string; topLevel: boolean }>();
  if (!source.includes(MW_CANVAS_LANGUAGE) && !source.includes(MW_INK_LANGUAGE)) {
    return { markdown: processPlainSource(source), payloads };
  }
  const lines = source.split(/\r\n|\r|\n/);
  const pieces: string[] = [];
  let plainStart = 0;
  let marker = "mw-drawing-fence-";
  while (source.includes(marker)) marker += "-";
  for (const token of parser.parse(source, {})) {
    const info = token.info.trim();
    if (token.type !== "fence" || !token.map || !isDrawingFence(info)) continue;
    const [start, end] = token.map;
    if (start > plainStart) pieces.push(processPlainSource(lines.slice(plainStart, start).join("\n")));
    const language = `${marker}${payloads.size}`;
    const opening = lines[start];
    lines[start] = opening.slice(0, opening.indexOf(token.markup) + token.markup.length) + language;
    for (let i = start + 1; i < end; i++) {
      // Prevent reference-definition extraction. Fence boundaries and list/quote prefixes stay intact.
      lines[i] = lines[i].replace(/\[/g, "x");
    }
    pieces.push(lines.slice(start, end).join("\n"));
    plainStart = end;
    payloads.set(`language-${language}`, { info, content: token.content, topLevel: token.level === 0 });
  }
  if (!payloads.size) return { markdown: processPlainSource(source), payloads };
  if (plainStart < lines.length) pieces.push(processPlainSource(lines.slice(plainStart).join("\n")));
  return { markdown: pieces.join("\n"), payloads };
}

function isDrawingFence(info: string): boolean {
  const [language] = info.split(/\s/, 1);
  return language === MW_CANVAS_LANGUAGE || language === MW_INK_LANGUAGE;
}

/** Split the active metadata while retaining the rest of the editable source verbatim. */
export function splitDocumentInk(source: string): { markdown: string; ink: MwDocumentInk | null } {
  if (!source.includes(MW_INK_LANGUAGE)) return { markdown: source, ink: null };
  let active: { range: [number, number]; ink: MwDocumentInk } | undefined;
  for (const token of currentParser().parse(source, {})) {
    if (token.type !== "fence" || token.level !== 0 || !token.map || token.info.trim() !== MW_INK_LANGUAGE) continue;
    const ink = parseMwDocumentInk(token.content);
    if (ink) active = { range: token.map, ink };
  }
  if (!active) return { markdown: source, ink: null };

  const lineOffsets = [0];
  for (const match of source.matchAll(/\r\n|\n|\r/g)) lineOffsets.push(match.index + match[0].length);
  const [first, end] = active.range;
  // The token range includes the closing line's own terminator.
  const startOffset = lineOffsets[first];
  const endOffset = lineOffsets[end] ?? source.length;
  const markdown = source.slice(0, startOffset) + source.slice(endOffset);
  return { markdown, ink: active.ink };
}

export function withDocumentInk(markdown: string, ink: MwDocumentInk): string {
  const body = markdown.replace(/(?:\r\n|\n|\r)+$/, "");
  const fence = "```";
  const metadata = fence + MW_INK_LANGUAGE + "\n" + serializeMwDocumentInk(ink) + "\n" + fence;
  return body.trim() ? body + "\n\n" + metadata : metadata;
}

/**
 * 将 ProseMirror Document AST 序列化回标准 Markdown (复刻 Typora toMark())
 */
export function docToMarkdown(doc: PMNode, options?: { includeDocumentInk?: boolean; keepEmptyDocumentInk?: boolean }): string {
  const result: string[] = [];

  function serializeNode(node: PMNode, depth = 0): string {
    switch (node.type.name) {
      case "paragraph": {
        return serializeInlines(node);
      }

      case "heading": {
        const hashes = "#".repeat(node.attrs.level || 1);
        return `${hashes} ${serializeInlines(node)}`;
      }

      case "blockquote": {
        const inner = node.content.content.map((child) => serializeNode(child, depth)).join("\n\n");
        return inner
          .split("\n")
          .map((line) => `> ${line}`)
          .join("\n");
      }

      case "horizontal_rule": {
        return "---";
      }

      case "html_block": {
        // 原样写回，不做任何改写（注释、details、iframe 等都要保真）
        return node.attrs.raw || "";
      }

      case "code_block": {
        const lang = node.attrs.params || "";
        if (isDrawingFence(lang)) {
          const body = node.textContent;
          const delimiter = lang.includes("`") ? "~" : "`";
          const closing = delimiter === "~" ? /^ {0,3}(~{3,})[ \t]*$/gm : /^ {0,3}(`{3,})[ \t]*$/gm;
          let fenceLength = 3;
          for (const [, run] of body.matchAll(closing)) {
            fenceLength = Math.max(fenceLength, run.length + 1);
          }
          const fence = delimiter.repeat(fenceLength);
          return `${fence}${lang}\n${body}\n${fence}`;
        }
        // 去掉编辑器可能残留的单个尾部换行，避免往返后多出空行
        const body = node.textContent.replace(/\n$/, "");
        return `\`\`\`${lang}\n${body}\n\`\`\``;
      }

      case "mw_canvas":
        return `\`\`\`${MW_CANVAS_LANGUAGE}\n${serializeMwCanvas(node.attrs.scene)}\n\`\`\``;

      case "math_block": {
        return `$$\n${node.attrs.formula || ""}\n$$`;
      }

      case "yaml_frontmatter": {
        return `---\n${node.attrs.content || ""}\n---`;
      }

      case "toc_block": {
        return "[toc]";
      }

      case "footnote_definition": {
        const id = node.attrs.id || "";
        const content = (node.attrs.content || "").split("\n").join("\n  ");
        return `[^${id}]: ${content}`;
      }

      case "link_reference_definition": {
        const title = node.attrs.title ? ` "${node.attrs.title}"` : "";
        return `[${node.attrs.id}]: ${node.attrs.href}${title}`;
      }

      case "bullet_list": {
        const indent = "  ".repeat(depth);
        return node.content.content
          .map((item) => `${indent}- ${serializeListItem(item, depth)}`)
          .join("\n");
      }

      case "ordered_list": {
        const start = node.attrs.order || 1;
        const indent = "  ".repeat(depth);
        return node.content.content
          .map((item, idx) => `${indent}${start + idx}. ${serializeListItem(item, depth)}`)
          .join("\n");
      }

      case "task_list": {
        const indent = "  ".repeat(depth);
        return node.content.content
          .map((item) => {
            const checked = item.attrs.checked ? "[x]" : "[ ]";
            return `${indent}- ${checked} ${serializeListItem(item, depth)}`;
          })
          .join("\n");
      }

      case "table": {
        const rows: PMNode[] = [];
        node.forEach((child) => {
          if (child.type.name === "table_row") {
            rows.push(child);
          }
        });

        if (rows.length === 0) {
          return "";
        }

        const rawRows: PMNode[][] = [];
        for (const row of rows) {
          const cells: PMNode[] = [];
          row.forEach((cell) => {
            if (cell.type.name === "table_cell" || cell.type.name === "table_header") {
              cells.push(cell);
            }
          });
          rawRows.push(cells);
        }

        let maxCols = 0;
        for (const cells of rawRows) {
          if (cells.length > maxCols) {
            maxCols = cells.length;
          }
        }

        if (maxCols === 0) {
          return "";
        }

        // 确定每一列的对齐方式，优先取包含该列的第一行的对齐属性，缺省为 left
        const alignments: string[] = [];
        for (let c = 0; c < maxCols; c++) {
          let align = "left";
          for (const cells of rawRows) {
            if (cells[c] && cells[c].attrs && cells[c].attrs.alignment) {
              align = cells[c].attrs.alignment;
              break;
            }
          }
          alignments.push(align);
        }

        const delimiterCells = alignments.map((align) => {
          switch (align?.toLowerCase()) {
            case "center":
              return ":---:";
            case "right":
              return "---:";
            case "left":
            default:
              return ":---";
          }
        });
        const delimiterRow = `| ${delimiterCells.join(" | ")} |`;

        const serializedRows: string[] = [];
        for (const rawCells of rawRows) {
          let cells = rawCells;
          if (cells.length > maxCols) {
            console.warn(
              `Table row has ${cells.length} cells, exceeding column count ${maxCols}. Truncating.`
            );
            cells = cells.slice(0, maxCols);
          }
          const cellTexts = cells.map((cell) => serializeTableCell(cell));
          while (cellTexts.length < maxCols) {
            cellTexts.push("");
          }
          serializedRows.push(`| ${cellTexts.join(" | ")} |`);
        }

        const tableLines = [serializedRows[0], delimiterRow, ...serializedRows.slice(1)];
        return tableLines.join("\n");
      }

      default:
        return serializeInlines(node);
    }
  }

  function serializeListItem(item: PMNode, depth: number): string {
    // 列表项里的后续块必须缩进到内容列，否则会脱离列表项，
    // 被当成独立段落/代码块/表格（列表内的代码块、表格、续段都会跑掉）。
    const indent = "  ".repeat(depth);
    const continuation = " ".repeat(indent.length + 2);
    const blocks = item.content.content;
    if (blocks.length === 0) return "";

    let out = "";
    blocks.forEach((block, index) => {
      const isNestedList =
        block.type.name === "bullet_list" ||
        block.type.name === "ordered_list" ||
        block.type.name === "task_list";

      if (isNestedList) {
        // 子列表紧贴父项，不加空行（否则会断开列表）
        const text = serializeNode(block, depth + 1);
        out += index === 0 ? text : `\n${text}`;
        return;
      }

      const text = serializeNode(block, depth);
      if (index === 0) {
        out += text;
        return;
      }
      // 后续块之间用空行分隔，并逐行缩进到内容列
      const indented = text
        .split("\n")
        .map((line) => (line ? continuation + line : line))
        .join("\n");
      out += `\n\n${indented}`;
    });
    return out;
  }

  function serializeTableCell(cell: PMNode): string {
    if (cell.inlineContent) {
      return serializeInlines(cell, true).trim();
    }
    const blocks: string[] = [];
    cell.forEach((child) => {
      if (child.type.name === "paragraph") {
        blocks.push(serializeInlines(child, true));
      }
    });
    return blocks.join("<br>").trim();
  }

  /** 按 mark 种类定义包裹方式 */
  function wrapWithMark(piece: string, mark: any, inTable: boolean): string {
    switch (mark.type.name) {
      case "strong":
        return `**${piece}**`;
      case "em":
        return `*${piece}*`;
      case "strike":
        return `~~${piece}~~`;
      case "highlight":
        return `==${piece}==`;
      case "superscript":
        return `^${piece}^`;
      case "subscript":
        return `~${piece}~`;
      case "code":
        return `\`${piece}\``;
      case "link": {
        if (mark.attrs.reference) {
          return mark.attrs.referenceCollapsed
            ? `[${piece}][]`
            : `[${piece}][${mark.attrs.reference}]`;
        }
        const title = mark.attrs.title ? ` "${mark.attrs.title}"` : "";
        const href = decodeRelativeUtf8Uri(String(mark.attrs.href || ""));
        return `[${piece}](${href}${title})`;
      }
      case "inline_math": {
        const formula = piece || mark.attrs.formula || "";
        return `$${inTable ? formula.replace(/\|/g, "\\|") : formula}$`;
      }
      default:
        return piece;
    }
  }

  /** 包裹顺序：code 最内层，其次数学，再由内向外 */
  function markRank(mark: any): number {
    if (mark.type.name === "code") return 0;
    if (mark.type.name === "inline_math") return 1;
    return 2;
  }

  /**
   * 把一组文本片段按「mark 组合」重新分段并序列化。
   *
   * 难点：加粗若跨越「普通文字 + 行内代码」，逐段包裹会得到
   *   **a**`b`**c**
   * 相邻的 ** 会被 Markdown 解析器合并，导致强调边界错位。
   *
   * 解决：以外层 mark 为界递归。同一外层 mark 覆盖的连续片段先合到一起，
   * 只包裹一次，内部再分别处理各自的内层 mark。
   */
  function serializePieces(
    pieces: { text: string; marks: any[] }[],
    inTable: boolean
  ): string {
    if (pieces.length === 0) return "";

    // 找出所有片段共有的最外层 mark 候选：取第一个片段的 marks 中
    // 能覆盖全部片段的那个（其余片段都含有等价的 mark）
    const first = pieces[0];
    const common = first.marks.filter((candidate) =>
      pieces.every((p) => p.marks.some((m) => m.eq(candidate)))
    );

    if (common.length === 0) {
      // 没有共同 mark：逐个片段独立处理
      return pieces
        .map((p) => {
          if (p.marks.length === 0) return p.text;
          const inner = serializePieces(
            [{ text: p.text, marks: [] }],
            inTable
          );
          const ordered = [...p.marks].sort((a, b) => markRank(a) - markRank(b));
          return ordered.reduce((out, mark) => wrapWithMark(out, mark, inTable), inner);
        })
        .join("");
    }

    // 取优先级最低（最外层）的共同 mark 作为外层包裹
    const outer = common.sort((a, b) => markRank(a) - markRank(b)).pop();

    const inner = serializePieces(
      pieces.map((p) => ({
        text: p.text,
        marks: p.marks.filter((m) => !m.eq(outer!)),
      })),
      inTable
    );

    return wrapWithMark(inner, outer, inTable);
  }

  function serializeInlines(node: PMNode, inTable = false): string {
    const pieces: { text: string; marks: any[] }[] = [];

    node.forEach((child) => {
      if (child.isText) {
        let piece = child.text || "";
        if (inTable) piece = piece.replace(/\|/g, "\\|");
        if (piece) pieces.push({ text: piece, marks: child.marks as any[] });
        return;
      }

      if (child.type.name === "image") {
        const width = child.attrs.width;
        const align = child.attrs.align;
        const src = decodeRelativeUtf8Uri(String(child.attrs.src || ""));
        if (width || align) {
          // 带尺寸的图片只能用 HTML 语法表达（Typora 同样如此）
          const alt = String(child.attrs.alt || "");
          const titleAttr = child.attrs.title
            ? ` title="${String(child.attrs.title).replace(/"/g, "&quot;")}"`
            : "";
          const widthAttr = width ? ` width="${width}"` : "";
          const alignAttr = align ? ` data-align="${align}"` : "";
          pieces.push({
            text: `<img src="${src}" alt="${alt}"${titleAttr}${widthAttr}${alignAttr} />`,
            marks: [],
          });
        } else {
          const title = child.attrs.title ? ` "${child.attrs.title}"` : "";
          pieces.push({
            text: `![${child.attrs.alt || ""}](${src}${title})`,
            marks: [],
          });
        }
      } else if (child.type.name === "html_inline") {
        pieces.push({ text: String(child.attrs.raw || ""), marks: [] });
      } else if (child.type.name === "hard_break") {
        // 软换行还原成普通换行，硬换行保留行尾两空格
        const soft = child.attrs?.soft === true;
        pieces.push({
          text: inTable ? "<br>" : soft ? "\n" : "  \n",
          marks: [],
        });
      } else if (child.type.name === "footnote_ref") {
        pieces.push({ text: `[^${child.attrs.id || ""}]`, marks: [] });
      }
    });

    return serializePieces(pieces, inTable);
  }

  doc.forEach((child) => {
    result.push(serializeNode(child));
  });

  const ink = getDocumentInk(doc) ?? (options?.keepEmptyDocumentInk ? { version: 1 as const, strokes: [] } : null);
  if (ink && options?.includeDocumentInk !== false) {
    const bodyEnd = result.findLastIndex((block) => block !== "") + 1;
    return withDocumentInk(result.slice(0, bodyEnd).join("\n\n"), ink);
  }
  const joined = result.join("\n\n");
  return joined.trim() === "" ? "" : joined;
}

/**
 * 每个顶层块序列化文本的起始偏移 + 文本长度。
 *
 * 与 docToMarkdown 用同一套序列化与「\n\n」拼接规则，所以偏移是精确的，
 * 不依赖按空行猜测段落分界（那样在代码块、表格、紧凑列表上都会错位）。
 * 视图切换时靠它把「渲染文档里的块」和「源码里的行」可靠地对应起来。
 */
export interface BlockSpan {
  start: number;
  end: number;
}

export function blockSpans(doc: PMNode): BlockSpan[] {
  // 偏移必须落在「整篇序列化结果」上，不能逐块单独序列化再累加：
  // 表格行、列表项在单块与整篇输出中的换行方式不同，累加会越偏越多。
  // 这里用单块长度做预估，再在实际文本上校正到最近的块边界。
  const full = docToMarkdown(doc, { includeDocumentInk: false });
  const spans: BlockSpan[] = [];
  let cursor = 0;

  doc.forEach((child) => {
    const estimated = docToMarkdown(child.type.schema.node("doc", null, [child])).length;
    let end = Math.min(cursor + estimated, full.length);
    // 切分点若没落在块分隔处，往后找最近的 "\n\n"（块边界）
    if (end < full.length) {
      const nextBlank = full.indexOf("\n\n", cursor);
      if (nextBlank !== -1 && Math.abs(nextBlank - end) <= Math.max(8, estimated * 0.5)) {
        end = nextBlank;
      }
    }
    spans.push({ start: cursor, end });
    cursor = Math.min(end + 2, full.length);
  });

  return spans;
}
/** 取某块在整篇序列化结果中的文本（供调用方显示/校验） */
export function blockSpanText(doc: PMNode, index: number): string {
  const spans = blockSpans(doc);
  const full = docToMarkdown(doc, { includeDocumentInk: false });
  const span = spans[index];
  return span ? full.slice(span.start, span.end) : "";
}
