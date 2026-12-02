import { memo } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import type { Citation } from "../../types";
interface MarkdownViewProps {
  content: string;
  citations?: Citation[];
  onCitation?: (citation: Citation) => void;
}

function citationPlugin() {
  return (tree: unknown) => {
    visit(tree as MarkdownNode);
  };
}

interface MarkdownNode {
  type?: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
  data?: Record<string, unknown>;
}

function visit(node: MarkdownNode) {
  if (!node.children) return;
  const next: MarkdownNode[] = [];
  for (const child of node.children) {
    if (child.type === "text" && typeof child.value === "string") {
      const parts = child.value.split(/(\[\d{1,2}\])/g);
      for (const part of parts) {
        const match = /^\[(\d{1,2})\]$/.exec(part);
        if (match) {
          next.push({
            type: "link",
            url: `#citation-${match[1]}`,
            children: [{ type: "text", value: part }],
          });
        } else if (part) {
          next.push({ type: "text", value: part });
        }
      }
    } else {
      if (child.type !== "link" && child.type !== "linkReference") visit(child);
      next.push(child);
    }
  }
  node.children = next;
}

export const MarkdownView = memo(function MarkdownView({
  content,
  citations,
  onCitation,
}: MarkdownViewProps) {
  return (
    <div className="ai-md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath, citationPlugin]}
        rehypePlugins={[rehypeKatex]}
        skipHtml
        components={{
          img: ({ alt }) => <span>{alt ?? "图片"}</span>,
          a({ href, children }) {
            const match = /^#citation-(\d+)$/.exec(href ?? "");
            if (match) {
              const index = Number(match[1]);
              const citation = citations?.find((item) => item.index === index);
              if (!citation || !onCitation) {
                return <span className="citation-sup">{index}</span>;
              }
              return (
                <button
                  type="button"
                  className="citation-sup"
                  title={`${citation.noteTitle}：${citation.text}`}
                  aria-label={`打开引用 ${index}：${citation.noteTitle}`}
                  onClick={() => onCitation(citation)}
                >
                  {index}
                </button>
              );
            }
            return (
              <a href={href} target="_blank" rel="noreferrer noopener">
                {children}
              </a>
            );
          },
          table({ children }) {
            return (
              <div className="overflow-x-auto">
                <table>{children}</table>
              </div>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
