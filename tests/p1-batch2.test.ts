// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import fs from "node:fs";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { schema } from "../src/editor/schema";
import {
  decodeRelativeUtf8Uri,
  docToMarkdown,
  markdownToDoc,
} from "../src/editor/serializer/markdown";
import { createSyntaxFoldingPlugin } from "../src/editor/plugins/syntax-folding";
import { MathBlockView } from "../src/editor/nodeviews/math-block";
import { createTableToolbarPlugin } from "../src/editor/table/table-toolbar";

describe("[P1-1] source mode overlay isolation & relative UTF-8 paths", () => {
  it("hides WYSIWYG scroller and floating overlays in is-source-mode CSS", () => {
    const css = fs.readFileSync("src/styles/typora-theme.css", "utf8");
    expect(css).toContain("body.is-source-mode .ty-editor-scroller");
    expect(css).toContain("display: none !important");
  });

  it("keeps relative UTF-8 Chinese paths readable across parse & serialize roundtrips", () => {
    const md =
      "请参考 [接口规范文档](./02-接口规范.md) 以及 [机器学习笔记](./notes/03-机器学习笔记.md) 中的公式。";
    const doc = markdownToDoc(md, schema);
    const out = docToMarkdown(doc);
    expect(out).toBe(md);
    expect(out).not.toContain("%E6%8E%A5");
  });

  it("preserves %20 and external URLs untouched when decoding UTF-8 sequences", () => {
    expect(decodeRelativeUtf8Uri("./%E6%B5%8B%E8%AF%95%20file.md")).toBe("./测试%20file.md");
    expect(decodeRelativeUtf8Uri("https://example.com/%E6%B5%8B%E8%AF%95")).toBe(
      "https://example.com/%E6%B5%8B%E8%AF%95"
    );
  });
});

describe("[P1-2] theme code block contrast & pill-stripe removal", () => {
  it("resets pre code / .md-fences-content code backgrounds across base and light themes", () => {
    const baseCss = fs.readFileSync("src/styles/typora-theme.css", "utf8");
    expect(baseCss).toContain("#write .md-fences-wrapper pre.md-fences-content > code");
    expect(baseCss).toContain("background: transparent !important");

    for (const file of [
      "src/styles/themes/github.css",
      "src/styles/themes/newsprint.css",
      "src/styles/themes/whitey.css",
      "src/styles/themes/pixyll.css",
    ]) {
      const themeCss = fs.readFileSync(file, "utf8");
      expect(themeCss).toContain(".md-fences-content code");
      expect(themeCss).toContain("transparent !important");
    }
  });

  it("defines dark code block and shell tokens for Night theme", () => {
    const nightCss = fs.readFileSync("src/styles/themes/night.css", "utf8");
    expect(nightCss).toContain("--sidebar-bg-color");
    expect(nightCss).toContain("--code-bg-color: #24292e");
    expect(nightCss).toContain(".md-fences-wrapper");
    expect(nightCss).toContain("color: #d8dee9");
  });
});

describe("[P1-3] inline math $...$ KaTeX rendering & error diagnostics", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("renders KaTeX for inline math when caret is away and reveals raw syntax when caret enters", () => {
    const md = "第一段\n\n无空格：$a^2+b^2=c^2$，带空格：$E = mc^2$，金额：$5 and $6。";
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const state = EditorState.create({
      doc: markdownToDoc(md, schema),
      plugins: [createSyntaxFoldingPlugin()],
    });
    const view = new EditorView(mount, { state });

    // 选区在第一段末尾（pos = 2），远离公式段 -> 第二段两个公式均应渲染出 KaTeX widget
    const widgets = mount.querySelectorAll(".md-inline-math-rendered");
    expect(widgets.length).toBe(2);
    expect(mount.querySelectorAll(".md-inline-math-rendered .katex").length).toBe(2);
    // 货币金额不应被误渲染为公式
    expect(mount.textContent).toContain("$5 and $6");

    // 移动光标进第一个公式内部 -> 该公式展开源码，第二个保持 KaTeX 渲染
    let firstMathInside = -1;
    view.state.doc.descendants((node, pos) => {
      if (firstMathInside === -1 && node.isText && node.marks.some((m) => m.type.name === "inline_math")) {
        firstMathInside = pos + 1;
      }
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, firstMathInside)));
    expect(mount.querySelectorAll(".md-inline-math-rendered").length).toBe(1);

    view.destroy();
    mount.remove();
  });

  it("shows diagnostic badge and message on invalid inline and block LaTeX formulas", () => {
    const md = "错误行内：$\\frac{1}{$ 结束。";
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const view = new EditorView(mount, {
      state: EditorState.create({
        doc: markdownToDoc(md, schema),
        plugins: [createSyntaxFoldingPlugin()],
      }),
    });

    // 光标停在末尾之外（将选区放回开头之后? wait 默认选区在开头）
    const endPos = view.state.doc.content.size - 1;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, endPos)));
    const errWidget = mount.querySelector<HTMLElement>(".md-inline-math-rendered.is-error");
    expect(errWidget).toBeTruthy();
    expect(errWidget?.title).toContain("公式语法错误");

    const mathBlockNode = schema.nodes.math_block.create({ formula: "\\frac{1}{" });
    const blockView = new MathBlockView(mathBlockNode, view, () => 0);
    const tip = blockView.dom.querySelector<HTMLElement>(".md-math-error-tip");
    expect(tip).toBeTruthy();
    expect(tip?.textContent).toContain("公式语法错误");

    view.destroy();
    mount.remove();
  });
});

describe("[P1-5] table toolbar smart placement", () => {
  it("docks below the table instead of occluding a preceding text paragraph", () => {
    document.body.innerHTML = "";
    const scroller = document.createElement("div");
    scroller.className = "ty-editor-scroller";
    const mount = document.createElement("div");
    scroller.appendChild(mount);
    document.body.appendChild(scroller);

    const doc = markdownToDoc("紧邻上方的段落文本\n\n| 列A | 列B |\n| :--- | :--- |\n| 1 | 2 |", schema);
    const state = EditorState.create({
      doc,
      plugins: [createTableToolbarPlugin()],
    });
    const view = new EditorView(mount, { state });

    // 给上方段落与表格模拟贴近的几何布局（间距仅 8px，小于工具条高度 34px）
    const prevP = mount.querySelector("p")!;
    const tableEl = mount.querySelector("table")!;
    const host = (tableEl.closest(".tableWrapper") as HTMLElement | null) || tableEl;
    scroller.getBoundingClientRect = () =>
      ({ top: 40, bottom: 800, left: 0, right: 900, width: 900, height: 760, x: 0, y: 40, toJSON() {} }) as DOMRect;
    prevP.getBoundingClientRect = () =>
      ({ top: 100, bottom: 122, left: 60, right: 500, width: 440, height: 22, x: 60, y: 100, toJSON() {} }) as DOMRect;
    tableEl.getBoundingClientRect = () =>
      ({ top: 130, bottom: 230, left: 60, right: 600, width: 540, height: 100, x: 60, y: 130, toJSON() {} }) as DOMRect;
    if (host !== tableEl) {
      host.getBoundingClientRect = tableEl.getBoundingClientRect;
    }

    // 把光标放进表格单元格激活工具条
    let cellPos = 0;
    view.state.doc.descendants((node, pos) => {
      if (cellPos === 0 && node.type.name === "table_header") {
        cellPos = pos + 2;
      }
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cellPos)));

    const toolbar = document.querySelector<HTMLElement>(".md-table-toolbar")!;
    expect(toolbar).toBeTruthy();
    expect(toolbar.style.display).toBe("flex");
    expect(toolbar.dataset.placement).toBe("below");
    expect(parseInt(toolbar.style.top, 10)).toBeGreaterThanOrEqual(230);

    view.destroy();
    scroller.remove();
  });
});
