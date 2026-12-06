import type { Node as PMNode } from "prosemirror-model";
import { Plugin, TextSelection, type EditorState } from "prosemirror-state";
import { isInTable } from "prosemirror-tables";
import { schema } from "../schema";
import { markdownToDoc } from "../serializer/markdown";

export interface SmartTableConversionInfo {
  source: "html" | "tsv";
  rows: number;
  cols: number;
  revert: () => void;
}

export interface TablePasteOptions {
  onSmartTableConverted?: (info: SmartTableConversionInfo) => void;
}

function isDelimiterRow(line: string): boolean {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
  const cells = trimmed.split("|").map((c) => c.trim());
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function isInCodeBlock(state: EditorState): boolean {
  const { $from, $to } = state.selection;
  for (const pos of [$from, $to]) {
    if (pos.parent.type.spec.code || pos.parent.type.name === "code_block") {
      return true;
    }
    for (let d = pos.depth; d > 0; d--) {
      const node = pos.node(d);
      if (node.type.spec.code || node.type.name === "code_block") {
        return true;
      }
    }
  }
  return false;
}

function isInsideTable(state: EditorState): boolean {
  if (isInTable(state)) {
    return true;
  }
  const { $from, $to } = state.selection;
  for (const pos of [$from, $to]) {
    const parentRole = pos.parent.type.spec.tableRole;
    if (
      parentRole === "table" ||
      parentRole === "cell" ||
      parentRole === "header_cell" ||
      parentRole === "row"
    ) {
      return true;
    }
    for (let d = pos.depth; d > 0; d--) {
      const role = pos.node(d).type.spec.tableRole;
      if (
        role === "table" ||
        role === "cell" ||
        role === "header_cell" ||
        role === "row"
      ) {
        return true;
      }
    }
  }
  return false;
}

export function parseMarkdownTableBlock(text: string): PMNode | null {
  if (!text || typeof text !== "string") {
    return null;
  }

  const lines = text
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 3) {
    return null;
  }

  // 第一行包含 |
  if (!lines[0].includes("|")) {
    return null;
  }

  // 第二行是 GFM 分隔行（匹配 :?-{3,}:? 的列，允许首尾管道）
  if (!isDelimiterRow(lines[1])) {
    return null;
  }

  // 其余行包含 |
  for (let i = 2; i < lines.length; i++) {
    if (!lines[i].includes("|")) {
      return null;
    }
  }

  const doc = markdownToDoc(lines.join("\n"), schema);
  let table: PMNode | null = null;
  doc.descendants((node) => {
    if (!table && node.type.name === "table") {
      table = node;
      return false;
    }
    return !table;
  });

  return table;
}

function escapeCell(raw: string): string {
  return raw
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
}

function rowsToGfmMarkdown(rows: string[][]): string | null {
  if (rows.length < 2) return null;
  const cols = Math.max(...rows.map((r) => r.length));
  if (cols < 2) return null;
  const pad = (row: string[]) =>
    Array.from({ length: cols }, (_, i) => escapeCell(row[i] ?? "") || " ");
  const header = `| ${pad(rows[0]).join(" | ")} |`;
  const sep = `| ${Array.from({ length: cols }, () => "---").join(" | ")} |`;
  const body = rows.slice(1).map((r) => `| ${pad(r).join(" | ")} |`);
  return [header, sep, ...body].join("\n");
}

/** 把 Excel / 网页复制来的 HTML `<table>` 转为 GFM 表格文本 */
export function parseHtmlTableToMarkdown(html: string): string | null {
  if (!html || !/<table[\s>]/i.test(html) || typeof DOMParser === "undefined") {
    return null;
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  const tableEl = doc.querySelector("table");
  if (!tableEl) return null;

  const trs = Array.from(tableEl.querySelectorAll("tr"));
  const rows: string[][] = [];
  for (const tr of trs) {
    const cells = Array.from(tr.querySelectorAll("th, td"));
    if (cells.length === 0) continue;
    rows.push(cells.map((c) => c.textContent ?? ""));
  }
  return rowsToGfmMarkdown(rows);
}

/** 把制表符分隔的电子表格（Excel / Google Sheets）文本转为 GFM 表格文本 */
export function parseTsvTableToMarkdown(text: string): string | null {
  if (!text || !text.includes("\t")) return null;
  const lines = text
    .trim()
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return null;
  const rows = lines.map((l) => l.split("\t"));
  if (!rows.every((r) => r.length >= 2)) return null;
  return rowsToGfmMarkdown(rows);
}

function tableDimensions(table: PMNode): { rows: number; cols: number } {
  const rows = table.childCount;
  const cols = rows > 0 ? table.child(0).childCount : 0;
  return { rows, cols };
}

export function createTablePastePlugin(options: TablePasteOptions = {}): Plugin {
  return new Plugin({
    props: {
      handlePaste(view, event) {
        if (isInCodeBlock(view.state)) {
          return false;
        }
        if (isInsideTable(view.state)) {
          return false;
        }
        const text = event.clipboardData?.getData("text/plain") ?? "";
        const html = event.clipboardData?.getData("text/html") ?? "";

        // 1. 原生 Markdown GFM 表格（保持原有无缝行为，不打扰弹 Undo 条）
        if (text) {
          const directTable = parseMarkdownTableBlock(text);
          if (directTable) {
            view.dispatch(view.state.tr.replaceSelectionWith(directTable).scrollIntoView());
            return true;
          }
        }

        // 2. HTML 表格 或 TSV 电子表格 -> 智能转为 GFM 表格并支持一键还原纯文本
        let source: "html" | "tsv" | null = null;
        let gfm: string | null = null;
        if (html) {
          gfm = parseHtmlTableToMarkdown(html);
          if (gfm) source = "html";
        }
        if (!gfm && text) {
          gfm = parseTsvTableToMarkdown(text);
          if (gfm) source = "tsv";
        }
        if (!gfm || !source) {
          return false;
        }

        const table = parseMarkdownTableBlock(gfm);
        if (!table) {
          return false;
        }

        const fallbackPlain =
          text.trim() ||
          gfm
            .replace(/^\|\s*---[\s|-]*\|\r?\n/m, "")
            .replace(/^\|\s*|\s*\|$/gm, "")
            .replace(/\s*\|\s*/g, "\t");

        const hintPos = view.state.selection.from;
        view.dispatch(view.state.tr.replaceSelectionWith(table).scrollIntoView());

        let trackedPos = hintPos;
        view.state.doc.descendants((node, pos) => {
          if (node.type.name === "table" && Math.abs(pos - hintPos) <= 4) {
            trackedPos = pos;
            return false;
          }
          return true;
        });

        const dims = tableDimensions(table);
        options.onSmartTableConverted?.({
          source,
          rows: dims.rows,
          cols: dims.cols,
          revert: () => {
            const { state } = view;
            let livePos: number | null = null;
            const atHint = state.doc.nodeAt(trackedPos);
            if (atHint?.type.name === "table") {
              livePos = trackedPos;
            } else {
              state.doc.descendants((n, p) => {
                if (livePos === null && n.type.name === "table" && Math.abs(p - trackedPos) <= 16) {
                  livePos = p;
                  return false;
                }
                return livePos === null;
              });
            }
            if (livePos === null) return;
            const target = state.doc.nodeAt(livePos);
            if (!target) return;
            const lines = fallbackPlain.split(/\r?\n/);
            const paragraphs = lines.map((line) =>
              schema.nodes.paragraph.create(null, line ? schema.text(line) : [])
            );
            let tr = state.tr.replaceWith(livePos, livePos + target.nodeSize, paragraphs);
            tr = tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(livePos + 1, tr.doc.content.size))));
            view.dispatch(tr.scrollIntoView());
            view.focus();
          },
        });
        return true;
      },
    },
  });
}
