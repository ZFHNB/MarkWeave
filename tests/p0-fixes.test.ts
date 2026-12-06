// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { schema } from "../src/editor/schema";
import {
  docToMarkdown,
  markdownToDoc,
  setMarkdownSyntaxOptions,
} from "../src/editor/serializer/markdown";
import { createAutoPairPlugin } from "../src/editor/plugins/auto-pair";
import { buildInputRules } from "../src/editor/plugins/input-rules";
import { FootnoteDefView, FootnoteRefView, computeFootnoteNumbers } from "../src/editor/nodeviews/footnote";
import { createBlockDragPlugin } from "../src/editor/plugins/block-drag";
import { ContextMenu } from "../src/editor/context-menu";
import { INSERT_CATALOG } from "../src/editor/insert-catalog";
import { readWebUmlDiagram, writeWebUmlDiagram, hasWebUmlDiagram } from "../src/diagram/uml/web-storage";
import { handleTripleDashEnter } from "../src/editor/commands/editing";

const require = createRequire(import.meta.url);
const { saveDocumentFile } = require("../electron/document-save.cjs");

function createLiveTestEditor(initialMarkdown = "") {
  const mount = document.createElement("div");
  document.body.appendChild(mount);
  const state = EditorState.create({
    doc: markdownToDoc(initialMarkdown, schema),
    plugins: [
      buildInputRules(schema),
      createAutoPairPlugin({
        isEnabled: () => true,
        smartPunctuation: () => true,
      }),
    ],
  });
  const view = new EditorView(mount, {
    state,
    nodeViews: {
      footnote_ref: (node, v, getPos) => new FootnoteRefView(node, v, getPos),
      footnote_definition: (node, v, getPos) => new FootnoteDefView(node, v, getPos),
    },
  });
  return {
    view,
    mount,
    typeText(text: string) {
      for (const ch of text) {
        const { from, to } = view.state.selection;
        let handled = false;
        view.someProp("handleTextInput", (f) => {
          if (f(view, from, to, ch, () => view.state.tr)) {
            handled = true;
            return true;
          }
          return false;
        });
        if (!handled) {
          view.dispatch(view.state.tr.insertText(ch, from, to));
        }
      }
    },
    destroy() {
      view.destroy();
      mount.remove();
    },
  };
}

describe("[P0-1] auto-pair overtype & link/image InputRules", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("overtypes ], ), \", and ` without accumulating trailing closing delimiters", () => {
    const ed = createLiveTestEditor("");
    ed.typeText("测试[链接](https://example.com)边界后");
    const md = docToMarkdown(ed.view.state.doc);
    expect(md).toBe("测试[链接](https://example.com)边界后");
    expect(md).not.toContain(")]");
    ed.destroy();
  });

  it("preserves outer closing parenthesis when typing a link inside parens", () => {
    const ed = createLiveTestEditor("");
    ed.typeText("(参考[规范](doc.md))");
    const md = docToMarkdown(ed.view.state.doc);
    expect(md).toBe("(参考[规范](doc.md))");
    ed.destroy();
  });

  it("immediately converts ![alt](src) into an image node on closing paren", () => {
    const ed = createLiveTestEditor("");
    ed.typeText("![示意图](diagrams/arch.png)");
    let hasImage = false;
    ed.view.state.doc.descendants((node) => {
      if (node.type.name === "image" && node.attrs.src === "diagrams/arch.png" && node.attrs.alt === "示意图") {
        hasImage = true;
      }
    });
    expect(hasImage).toBe(true);
    expect(docToMarkdown(ed.view.state.doc)).toBe("![示意图](diagrams/arch.png)");
    ed.destroy();
  });

  it("overtypes quotes & backticks and preserves adjacent characters for ^sup^ / ~sub~ / *em*", () => {
    const ed = createLiveTestEditor("");
    ed.typeText('"hello" `code` x^2^ H~2~O');
    expect(docToMarkdown(ed.view.state.doc)).toBe('"hello" `code` x^2^ H~2~O');
    ed.destroy();
  });
});

describe("[P0-2] WYSIWYG <-> source roundtrip symmetry & footnote visibility", () => {
  it("preserves typora inline rules after parserCache resets via setMarkdownSyntaxOptions", () => {
    // Replicating startup where settings reload clears parserCache
    setMarkdownSyntaxOptions({ softBreaksAsHardBreaks: true });
    setMarkdownSyntaxOptions({ softBreaksAsHardBreaks: false });

    const sample =
      "独立行内标记：**加粗**、*斜体*、~~删除线~~、==高亮==、x^2^、H~2~O、`code()`。";
    const doc = markdownToDoc(sample, schema);
    const marksFound = new Set<string>();
    doc.descendants((node) => {
      node.marks.forEach((m) => marksFound.add(m.type.name));
    });
    expect(marksFound.has("strong")).toBe(true);
    expect(marksFound.has("em")).toBe(true);
    expect(marksFound.has("strike")).toBe(true);
    expect(marksFound.has("highlight")).toBe(true);
    expect(marksFound.has("superscript")).toBe(true);
    expect(marksFound.has("subscript")).toBe(true);
    expect(marksFound.has("code")).toBe(true);
    expect(docToMarkdown(doc)).toBe(sample);
  });

  it("separates ~~strikethrough~~ from ~subscript~ cleanly on the same line", () => {
    const line = "- 支持*斜体*、~~删除线~~、==高亮==、^上标^、~下标~与`const answer = 42;` 行内代码。";
    const doc = markdownToDoc(line, schema);
    let strikeText = "";
    let subText = "";
    doc.descendants((node) => {
      if (node.isText) {
        if (node.marks.some((m) => m.type.name === "strike")) strikeText += node.text;
        if (node.marks.some((m) => m.type.name === "subscript")) subText += node.text;
      }
    });
    expect(strikeText).toBe("删除线");
    expect(subText).toBe("下标");
    expect(docToMarkdown(doc)).toBe(line);
  });

  it("renders numbered footnote badges and editable footnote body text directly in WYSIWYG", () => {
    const md = "正文引用[^note1]和[^second]。\n\n[^note1]: 第一条脚注内容。\n\n[^second]: 第二条解释。";
    const ed = createLiveTestEditor(md);
    const refs = ed.mount.querySelectorAll<HTMLElement>(".md-footnote-ref");
    expect(refs.length).toBe(2);
    expect(refs[0].textContent).toBe("[1]");
    expect(refs[1].textContent).toBe("[2]");

    const inputs = ed.mount.querySelectorAll<HTMLTextAreaElement>(".md-footnote-input");
    expect(inputs.length).toBe(2);
    expect(inputs[0].value).toBe("第一条脚注内容。");
    expect(inputs[1].value).toBe("第二条解释。");

    const { numbers } = computeFootnoteNumbers(ed.view.state.doc);
    expect(numbers.get("note1")).toBe(1);
    expect(numbers.get("second")).toBe(2);
    ed.destroy();
  });
});

describe("[P0-3] UML directory creation & Web temporary storage", () => {
  it("recursively creates missing diagrams/ directory in saveDocumentFile", async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mw-uml-dir-"));
    const target = path.join(tmpRoot, "diagrams", "arch.uml.json");
    const result = await saveDocumentFile(
      { path: target, content: '{"version":1,"nodes":[],"edges":[]}' },
      async () => ({ canceled: true }),
      tmpRoot
    );
    expect(result?.path).toBe(target);
    expect(fs.existsSync(target)).toBe(true);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("persists and loads Web temporary UML diagrams", () => {
    const key = "diagrams/web-demo.uml.json";
    writeWebUmlDiagram(key, '{"version":1,"nodes":[{"id":"n1"}]}');
    expect(hasWebUmlDiagram(key)).toBe(true);
    expect(readWebUmlDiagram("./" + key)).toContain("n1");
  });
});

describe("[P0-5] visual insert entrypoints (+ handle & ContextMenu)", () => {
  it("exposes insert catalog actions and renders block + button next to drag handle", () => {
    expect(INSERT_CATALOG.some((e) => e.id === "mermaid")).toBe(true);
    expect(INSERT_CATALOG.some((e) => e.id === "table")).toBe(true);
    expect(INSERT_CATALOG.some((e) => e.id === "uml")).toBe(true);

    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const onRequestInsertMenu = vi.fn();
    const state = EditorState.create({
      doc: markdownToDoc("Hello", schema),
      plugins: [createBlockDragPlugin({ onRequestInsertMenu })],
    });
    const view = new EditorView(mount, { state });
    const addBtn = document.querySelector(".md-block-add");
    expect(addBtn).toBeTruthy();

    const menu = new ContextMenu(
      {
        executeInsertAction: vi.fn(),
        openSearch: vi.fn(),
      } as never,
      view
    );
    view.dom.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 10, clientY: 10 }));
    const insertRow = document.querySelector('.md-context-item[data-action="insert"]');
    expect(insertRow).toBeTruthy();

    menu.destroy();
    view.destroy();
    mount.remove();
  });
});

describe("[P1-4] first-line --- creates YAML front matter on Enter", () => {
  it("converts first-line --- into yaml_frontmatter and mid-doc --- into hr", () => {
    const firstDoc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("---")]),
    ]);
    const firstState = EditorState.create({
      doc: firstDoc,
      selection: TextSelection.create(firstDoc, 4),
    });
    let nextState = firstState;
    const handled = handleTripleDashEnter(firstState, (tr) => {
      nextState = firstState.apply(tr);
    });
    expect(handled).toBe(true);
    expect(nextState.doc.firstChild?.type.name).toBe("yaml_frontmatter");

    const midDoc = schema.node("doc", null, [
      schema.node("paragraph", null, [schema.text("正文")]),
      schema.node("paragraph", null, [schema.text("---")]),
    ]);
    const midEnd = midDoc.content.size - 1;
    const midState = EditorState.create({
      doc: midDoc,
      selection: TextSelection.create(midDoc, midEnd),
    });
    let midNext = midState;
    const midHandled = handleTripleDashEnter(midState, (tr) => {
      midNext = midState.apply(tr);
    });
    expect(midHandled).toBe(true);
    expect(midNext.doc.child(1).type.name).toBe("horizontal_rule");
  });
});
