// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { EditorState, NodeSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { schema } from "../src/editor/schema";
import { markdownToDoc, docToMarkdown } from "../src/editor/serializer/markdown";
import {
  createTablePastePlugin,
  parseHtmlTableToMarkdown,
  parseTsvTableToMarkdown,
  type SmartTableConversionInfo,
} from "../src/editor/plugins/paste-table";
import { createImagePlugin } from "../src/editor/plugins/images";
import { ImageView } from "../src/editor/nodeviews/image";
import { toastWithAction } from "../src/ui/components";

describe("Stage A-4: Smart Clipboard & Image Assets", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("parses HTML tables from Word/Web into clean GFM markdown", () => {
    const html = `
      <div>
        <table>
          <thead><tr><th>模块</th><th>A|B 状态</th></tr></thead>
          <tbody>
            <tr><td>ProseMirror</td><td>已就绪</td></tr>
            <tr><td>Mermaid</td><td>增强\n模式</td></tr>
          </tbody>
        </table>
      </div>
    `;
    const md = parseHtmlTableToMarkdown(html);
    expect(md).toBe(
      "| 模块 | A\\|B 状态 |\n| --- | --- |\n| ProseMirror | 已就绪 |\n| Mermaid | 增强 模式 |"
    );
    expect(parseHtmlTableToMarkdown("<p>plain text</p>")).toBeNull();
    expect(parseHtmlTableToMarkdown("<table><tr><td>only one col</td></tr><tr><td>two</td></tr></table>")).toBeNull();
  });

  it("parses Excel/Sheets TSV text into clean GFM markdown", () => {
    const tsv = "指标\t数值\t说明\n延迟\t12ms\t稳定\n吞吐\t10k/s\t达标";
    const md = parseTsvTableToMarkdown(tsv);
    expect(md).toBe(
      "| 指标 | 数值 | 说明 |\n| --- | --- | --- |\n| 延迟 | 12ms | 稳定 |\n| 吞吐 | 10k/s | 达标 |"
    );
    expect(parseTsvTableToMarkdown("single\trow only")).toBeNull();
    expect(parseTsvTableToMarkdown("line 1\nline 2")).toBeNull();
  });

  it("converts pasted HTML/TSV table and supports one-click revert to plain text", () => {
    let conversion: SmartTableConversionInfo | null = null;
    const mount = document.createElement("div");
    document.body.appendChild(mount);

    const view = new EditorView(mount, {
      state: EditorState.create({
        doc: markdownToDoc("", schema),
        plugins: [
          createTablePastePlugin({
            onSmartTableConverted: (info) => {
              conversion = info;
            },
          }),
        ],
      }),
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
      },
    });

    const fakeEvent = {
      clipboardData: {
        getData(type: string) {
          if (type === "text/plain") return "Col1\tCol2\nA\t1\nB\t2";
          if (type === "text/html") return "<table><tr><th>Col1</th><th>Col2</th></tr><tr><td>A</td><td>1</td></tr><tr><td>B</td><td>2</td></tr></table>";
          return "";
        },
      },
    } as unknown as ClipboardEvent;

    let handled = false;
    view.someProp("handlePaste", (fn) => {
      if (fn(view, fakeEvent, null as never)) {
        handled = true;
        return true;
      }
      return false;
    });

    expect(handled).toBe(true);
    expect(conversion).not.toBeNull();
    expect(conversion!.source).toBe("html");
    expect(conversion!.rows).toBe(3);
    expect(conversion!.cols).toBe(2);
    expect(docToMarkdown(view.state.doc)).toContain("| Col1 | Col2 |");

    // Revert back to plain text paragraphs
    conversion!.revert();
    const revertedMd = docToMarkdown(view.state.doc);
    expect(revertedMd).not.toContain("| Col1 | Col2 |");
    expect(revertedMd).toContain("Col1\tCol2");
    view.destroy();
  });

  it("renders toastWithAction with clickable undo button", () => {
    const spy = vi.fn();
    toastWithAction("已转换表格", "还原纯文本", spy);
    const btn = document.querySelector<HTMLButtonElement>(".ty-toast-action");
    expect(btn).not.toBeNull();
    expect(btn!.textContent).toBe("还原纯文本");
    btn!.click();
    btn!.click();
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("selects newly pasted image with NodeSelection so ImageView shows zoom/align toolbar", async () => {
    const mount = document.createElement("div");
    document.body.appendChild(mount);

    const view = new EditorView(mount, {
      state: EditorState.create({
        doc: markdownToDoc("", schema),
        plugins: [
          createImagePlugin({
            persistFile: async () => "assets/img-20261203-120000.png",
          }),
        ],
      }),
      nodeViews: {
        image: (node, v, getPos) => new ImageView(node, v, getPos),
      },
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
      },
    });

    const blobFile = new File([new Uint8Array([137, 80, 78, 71])], "image.png", {
      type: "image/png",
    });
    const pasteEvent = new Event("paste", { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(pasteEvent, "clipboardData", {
      value: {
        items: [
          {
            type: "image/png",
            getAsFile: () => blobFile,
          },
        ],
      },
    });

    view.dom.dispatchEvent(pasteEvent);
    await new Promise((r) => setTimeout(r, 30));

    expect(view.state.selection instanceof NodeSelection).toBe(true);
    const imgWrap = view.dom.querySelector<HTMLElement>(".md-image-wrap");
    expect(imgWrap?.classList.contains("is-selected")).toBe(true);
    const toolbar = view.dom.querySelector<HTMLElement>(".md-image-toolbar");
    expect(toolbar?.style.display).not.toBe("none");
    expect(docToMarkdown(view.state.doc)).toContain("assets/img-20261203-120000.png");
    view.destroy();
  });
});
