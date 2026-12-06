// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { schema } from "../src/editor/schema";
import { markdownToDoc, docToMarkdown } from "../src/editor/serializer/markdown";
import { buildInputRules } from "../src/editor/plugins/input-rules";
import {
  buildRelativeMarkdownHref,
  computeBacklinks,
  extractExplicitNoteLinks,
  resolveNoteLinkTarget,
  type NoteLinkCandidate,
} from "../src/workspace/backlinks";
import {
  createWikilinkPlugin,
  detectWikilinkQuery,
  filterLinkableNotes,
  isInternalNoteHref,
} from "../src/editor/plugins/wikilinks";
import { buildKnowledgeGraph } from "../src/ai/qoder/ai/knowledgeGraph";
import type { Note } from "../src/ai/qoder/types";

describe("Stage A-3: Wikilinks, Hover Preview, Backlinks & Knowledge Graph", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  const sampleNotes: NoteLinkCandidate[] = [
    {
      id: "doc-arch",
      title: "系统架构设计规范",
      path: "D:\\notes\\arch\\系统架构设计规范.md",
      relativePath: "arch/系统架构设计规范.md",
      content: "# 系统架构设计规范\n\n详细说明插件体系与双画布引擎。\n\n## 缓存策略\n\n分层缓存。",
    },
    {
      id: "doc-plan",
      title: "迭代计划",
      path: "D:\\notes\\迭代计划.md",
      relativePath: "迭代计划.md",
      content:
        "# 迭代计划\n\n重点参考 [[系统架构设计规范#缓存策略|架构缓存方案]] 与 [手记](./rea-notes.md)。\n\n```md\n[[不应被识别的代码块]]\n```\n\n![UML图](diagrams/flow.uml.json)\n",
    },
    {
      id: "doc-rea",
      title: "rea-notes",
      path: "D:\\notes\\rea-notes.md",
      relativePath: "rea-notes.md",
      content: "# REA Notes\n\n参见 [系统架构](./arch/系统架构设计规范.md#缓存策略)。",
    },
  ];

  it("extracts explicit wikilinks and relative markdown links while skipping code fences & UML refs", () => {
    const links = extractExplicitNoteLinks(sampleNotes[1].content);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      target: "系统架构设计规范",
      heading: "缓存策略",
      alias: "架构缓存方案",
      kind: "wikilink",
    });
    expect(links[1]).toMatchObject({
      target: "./rea-notes.md",
      kind: "mdlink",
    });
  });

  it("resolves note targets, builds relative hrefs, and computes backlinks accurately", () => {
    const fromPlan = resolveNoteLinkTarget("./arch/系统架构设计规范.md", sampleNotes[1].path, sampleNotes);
    expect(fromPlan?.id).toBe("doc-arch");

    const byWiki = resolveNoteLinkTarget("wikilink://系统架构设计规范#缓存策略", null, sampleNotes);
    expect(byWiki?.id).toBe("doc-arch");

    expect(buildRelativeMarkdownHref(sampleNotes[1].path, sampleNotes[0])).toBe(
      "./arch/系统架构设计规范.md"
    );
    expect(buildRelativeMarkdownHref(null, sampleNotes[0], "缓存策略")).toBe(
      `wikilink://${encodeURIComponent("系统架构设计规范")}#${encodeURIComponent("缓存策略")}`
    );

    const backlinks = computeBacklinks(
      { id: sampleNotes[0].id, title: sampleNotes[0].title, path: sampleNotes[0].path },
      sampleNotes
    );
    expect(backlinks.map((b) => b.sourceId)).toEqual(["doc-plan", "doc-rea"]);
    expect(backlinks[0].snippet).toContain("架构缓存方案");
  });

  it("detects [[ queries, filters candidates, completes on Enter, and converts [[target]] via InputRule", () => {
    const baseState = EditorState.create({ doc: markdownToDoc("参考 [[架构", schema) });
    const focused = baseState.apply(
      baseState.tr.setSelection(TextSelection.create(baseState.doc, 8))
    );
    expect(detectWikilinkQuery(focused)).toMatchObject({ query: "架构", from: 4, to: 8 });
    expect(filterLinkableNotes(sampleNotes, "架构")[0]?.id).toBe("doc-arch");
    expect(isInternalNoteHref("wikilink://系统架构设计规范")).toBe(true);
    expect(isInternalNoteHref("./arch/系统架构设计规范.md#缓存策略")).toBe(true);
    expect(isInternalNoteHref("https://example.com/a.md")).toBe(false);

    // InputRule conversion [[系统架构设计规范#缓存策略|别名]]
    const opened: string[] = [];
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const view = new EditorView(mount, {
      state: EditorState.create({
        doc: markdownToDoc("", schema),
        plugins: [
          createWikilinkPlugin({
            getNotes: () => sampleNotes,
            getCurrentDocPath: () => sampleNotes[1].path,
            onOpenNoteLink: (href) => opened.push(href),
          }),
          buildInputRules(schema),
        ],
      }),
      dispatchTransaction(tr) {
        view.updateState(view.state.apply(tr));
      },
    });

    const text = "查看 [[系统架构设计规范#缓存策略|别名]]";
    const { from, to } = view.state.selection;
    let handled = false;
    // Simulate typing char-by-char so InputRule triggers at trailing `]`
    for (const ch of text) {
      const sel = view.state.selection;
      handled = false;
      view.someProp("handleTextInput", (fn) => {
        if (fn(view, sel.from, sel.to, ch, () => view.state.tr)) {
          handled = true;
          return true;
        }
        return false;
      });
      if (!handled) {
        view.dispatch(view.state.tr.insertText(ch, sel.from, sel.to));
      }
    }
    void from;
    void to;
    const serialized = docToMarkdown(view.state.doc);
    expect(serialized).toContain("[别名](wikilink://系统架构设计规范#缓存策略)");

    // Autocomplete popup on `[[架构` + Enter completion + click open callback
    view.dispatch(view.state.tr.insertText("\n[[架构", view.state.doc.content.size - 1));
    const popup = document.querySelector<HTMLElement>(".md-wikilink-popup");
    expect(popup).not.toBeNull();
    expect(popup!.style.display).not.toBe("none");

    view.someProp("handleKeyDown", (fn) =>
      fn(view, new KeyboardEvent("keydown", { key: "Enter", cancelable: true }))
    );
    expect(docToMarkdown(view.state.doc)).toContain(
      "[系统架构设计规范](./arch/系统架构设计规范.md)"
    );

    const linkEl = view.dom.querySelector<HTMLAnchorElement>("a.md-link[href*='系统架构设计规范.md']");
    expect(linkEl).not.toBeNull();
    linkEl!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    const previewCard = document.querySelector<HTMLElement>(".md-link-preview-card");
    expect(previewCard?.textContent).toContain("系统架构设计规范");
    linkEl!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    expect(opened.some((href) => href.includes("系统架构设计规范.md"))).toBe(true);
    view.destroy();
  });

  it("links explicitly referenced notes in Knowledge Graph with reference edges", () => {
    const notes: Note[] = [
      {
        id: "n-source",
        title: "设计综述",
        path: "D:\\kb\\summary.md",
        content: "此处显式双链引用了 [[独立主题笔记]] 以验证图谱连线。",
        tags: [],
        updatedAt: 2000,
        createdAt: 1000,
        revision: 1,
        archived: false,
      },
      {
        id: "n-target",
        title: "独立主题笔记",
        path: "D:\\kb\\topic.md",
        content: "完全独立的正文词汇 alpha beta gamma delta。",
        tags: [],
        updatedAt: 2000,
        createdAt: 1000,
        revision: 1,
        archived: false,
      },
    ];
    const graph = buildKnowledgeGraph(notes);
    expect(graph.counts.reference).toBeGreaterThanOrEqual(1);
    const refEdge = graph.edges.find((e) => e.kind === "reference");
    expect(refEdge).toBeDefined();
    expect(refEdge!.detail).toContain("双链引用");
    expect(refEdge!.weight).toBeGreaterThanOrEqual(2.4);
  });
});
