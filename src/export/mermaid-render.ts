import { renderMermaidSvg } from "../editor/diagram/mermaid-preview";
import type { Node as PMNode } from "prosemirror-model";

/** 收集文档中的 Mermaid 代码块（按文档顺序） */
export function collectMermaidBlocks(doc: PMNode): string[] {
  const blocks: string[] = [];
  doc.descendants((node) => {
    if (node.type.name !== "code_block") return;
    const lang = (node.attrs.params || "").trim().toLowerCase();
    if (lang === "mermaid" || lang === "graph" || lang === "flowchart") {
      const code = node.textContent.trim();
      if (code) blocks.push(code);
    }
  });
  return blocks;
}

/**
 * 预渲染全部 Mermaid 图为 SVG 字符串，供静态 HTML 导出使用。
 * 渲染失败时以 null 占位，导出端会退回源码块。
 */
export async function renderMermaidForExport(
  doc: PMNode,
  options: { dark?: boolean } = {}
): Promise<string[]> {
  const blocks = collectMermaidBlocks(doc);
  if (!blocks.length) return [];

  const out: string[] = [];
  for (const code of blocks) {
    try {
      out.push(await renderMermaidSvg(code, { mode: "standard", dark: Boolean(options.dark) }));
    } catch {
      out.push("");
    }
  }
  return out;
}
