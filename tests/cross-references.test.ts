import { describe, expect, it, vi } from "vitest";
import { EditorState, TextSelection } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import { history, undoDepth } from "prosemirror-history";
import { indexCrossReferences } from "../src/editor/cross-references";
import { createCrossReferencePlugin, crossReferenceKey } from "../src/editor/plugins/cross-references";
import { schema } from "../src/editor/schema";
import { docToMarkdown, markdownToDoc } from "../src/editor/serializer/markdown";

function inspect(source: string) {
  const doc = markdownToDoc(source, schema);
  const { targets, links } = indexCrossReferences(doc);
  const hits = links.sort((a, b) => a.from - b.from).map(l => [doc.textBetween(l.from, l.to), l.key]);
  return { doc, targets, hits };
}

describe("academic cross-references", () => {
  it("resolves each visible number in English and Chinese with exact offsets across marks", () => {
    const { hits, targets } = inspect([
      "🚀 **Table** 3, §4.3, Section 4.3. See [5, 7–9] and [13].",
      "第 4.3 节见表3，参考［7，9］、【5】。", "## 4.3 NIC 调度", "本节正文。",
      "| Operation | Time |\n| --- | --- |\n| Copy | [5] |", "表 3　接口开销",
      "## References", "[5] First.\n[7] Other.\n[9] Last.", "## Appendix", "See [5].",
    ].join("\n\n"));
    expect(hits.map(pair => pair.join("/"))).toEqual([
      "3/table:3", "4.3/section:4.3", "4.3/section:4.3", "5/citation:5", "7/citation:7", "9/citation:9",
      "4.3/section:4.3", "3/table:3", "7/citation:7", "9/citation:9", "5/citation:5", "5/citation:5", "5/citation:5",
    ]);
    expect(targets.get("citation:7")?.text).toBe("[7] Other.");
    expect(targets.get("section:4.3")?.excerpt?.[0]).toBe("本节正文。");
  });

  it("links the FuseLink subfigures separately, including adjacent captions in one block", () => {
    const { doc, hits, targets } = inspect([
      "Figure 11a- 11c shows the graph. 图 11（a）、（b）和图12。Fig. 11.",
      "图 11a–11c 给出了单台服务器上的首词元时延分布。",
      "![](a.png)  \n(a) First", "![](b.png)  \n（b）第二张", "![](c.png)  \n(c) Last",
      "Figure 11: Comparison  \n![](d.png)  \n图 12　总耗时",
    ].join("\n\n"));
    expect(hits).toEqual([["11a", "figure:11a"], ["11c", "figure:11c"], ["11（a）", "figure:11a"],
      ["（b）", "figure:11b"], ["12", "figure:12"], ["11", "figure:11"],
      ["11a", "figure:11a"], ["11c", "figure:11c"]]);
    expect(targets.get("figure:11")?.pictures).toHaveLength(3);
    expect(["11a","11b","11c","12"].map(id => doc.nodeAt(targets.get("figure:" + id)!.from)?.attrs.src))
      .toEqual(["a.png","b.png","c.png","d.png"]);
  });

  it("distinguishes prose from captions and accepts table titles above a table or image alt text", () => {
    const { doc, hits, targets } = inspect([
      "Figure 10 shows results. 图10展示了结果。另见图 1b 和表 1。",
      "![图 1 系统架构](a.jpg)", "![](c.jpg)", "Figure 10. Scheduling costs",
      "Table 1: Costs", "| A | B |\n|---|---|\n| a | b |",
    ].join("\n\n"));
    expect(hits).toEqual([["10","figure:10"], ["10","figure:10"], ["1b","figure:1"], ["1","table:1"]]);
    expect(doc.nodeAt(targets.get("table:1")!.from)?.type.name).toBe("table");
  });

  it("supports numbered lists, section labels and tagged display math", () => {
    const { hits, targets } = inspect("见第2章、公式（3）和 [4,5]。\n\n## 第 2 章 方法\n\n$$\na=b \\tag{3}\n$$\n\n## 参考文献\n\n4. Foo\n5. Bar");
    expect(hits).toEqual([["2","section:2"],["3","equation:3"],["4","citation:4"],["5","citation:5"]]);
    expect(targets.get("citation:5")?.text).toBe("Bar");
  });

  it("keeps consecutive leading captions with different media and joins wrapped citations", () => {
    const { doc, hits, targets } = inspect([
      "Figures 1 and 2, 表 1、2 and [17].",
      "### Figure 1: Setup", "![](setup.jpg)", "### Figure 2: Measurements", "![](results.jpg)",
      "表 1：第一组", "| A | B |\n|---|---|\n| x | y |", "表 2：第二组", "| C | D |\n|---|---|\n| x | y |",
      "## Bibliography", "[17] Author.\nTitle on another line.\n[18] Next item.",
    ].join("\n\n"));
    expect(hits.map(h => h[1])).toEqual(["figure:1","figure:2","table:1","table:2","citation:17"]);
    expect(doc.nodeAt(targets.get("figure:2")!.from)?.attrs.src).toBe("results.jpg");
    expect(doc.nodeAt(targets.get("table:2")!.from)?.textContent).toBe("CDxy");
    expect(targets.get("citation:17")?.text).toBe("[17] Author. Title on another line.");
  });

  it("leaves external links, code, math, metadata, unresolved and ambiguous numbers alone", () => {
    const { hits } = inspect([
      "---\ntitle: Figure 1\n---", "~~~\nFigure 1 [1]\n~~~", "`Figure 1 [1]` $[1]$",
      "[Figure 1](https://example.org) [1](https://example.org) [[1]]",
      "图 2。第 1 次。 [99] §8", "Figure 1: One", "Figure 2: A", "Figure 2: B", "## References", "[1] Article.",
    ].join("\n\n"));
    expect(hits).toEqual([]);
  });

  it("never adds Markdown or history, recomputes after edits and clears transient UI on destroy", () => {
    vi.useFakeTimers();
    const parent = document.createElement("div");
    parent.className = "ty-editor-scroller";
    document.body.append(parent);
    const doc = markdownToDoc("See [5].\n\n## References\n\n[5] Original.", schema);
    const state = EditorState.create({ doc, plugins: [history(), createCrossReferencePlugin()] });
    const view = new EditorView(parent, { state });
    try {
      const base = crossReferenceKey.getState(state)!.base;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, 4)));
      expect(crossReferenceKey.getState(view.state)!.base).toBe(base);
      const ref = parent.querySelector<HTMLElement>(".mw-xref")!;
      ref.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      vi.advanceTimersByTime(350);
      expect(parent.querySelector(".mw-xref-preview")?.textContent).toContain("[5] Original.");
      parent.querySelector<HTMLButtonElement>(".mw-xref-preview button")!.click();
      expect(parent.querySelector(".mw-xref-hit")?.textContent).toBe("[5] Original.");
      expect(parent.querySelector(".mw-xref-back")).toBeTruthy();
      expect(undoDepth(view.state)).toBe(0);
      expect(docToMarkdown(view.state.doc)).toBe(docToMarkdown(doc));
      const start = crossReferenceKey.getState(view.state)!.targets.get("citation:5")!.from;
      view.dispatch(view.state.tr.insertText("6", start + 1, start + 2));
      expect(parent.querySelector(".mw-xref, .mw-xref-hit, .mw-xref-back")).toBeNull();
    } finally {
      view.destroy();
      parent.remove();
      vi.useRealTimers();
    }
  });

  it("keeps hover, keyboard navigation and dismissal within the active editor", () => {
    vi.useFakeTimers();
    const create = () => {
      const pane = document.createElement("div");
      pane.className = "ty-editor-scroller";
      document.body.append(pane);
      const doc = markdownToDoc("See [5].\n\n## References\n\n[5] A paper.", schema);
      const state = EditorState.create({ doc, selection: TextSelection.create(doc, 6), plugins: [createCrossReferencePlugin()] });
      return new EditorView(pane, { state });
    };
    const a = create(), b = create();
    const pane = a.dom.parentElement!;
    try {
      const ref = pane.querySelector<HTMLElement>(".mw-xref")!;
      ref.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      vi.advanceTimersByTime(300);
      expect(pane.querySelector(".mw-xref-preview")).toBeTruthy();
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      expect(pane.querySelector(".mw-xref-preview")).toBeNull();
      ref.dispatchEvent(new MouseEvent("click", { ctrlKey: true, bubbles: true }));
      expect(pane.querySelector(".mw-xref-back")).toBeNull();
      const shortcut = (key: string) => a.dom.dispatchEvent(new KeyboardEvent("keydown", { key, altKey: true, bubbles: true }));
      shortcut("Enter");
      expect(pane.querySelector(".mw-xref-back")).toBeTruthy();
      expect(b.dom.querySelector(".mw-xref-hit")).toBeNull();
      shortcut("ArrowLeft");
      expect(pane.querySelector(".mw-xref-back")).toBeNull();
      expect(pane.querySelector(".mw-xref-hit")?.textContent).toBe("5");
      vi.advanceTimersByTime(2500);
      expect(pane.querySelector(".mw-xref-hit")).toBeNull();
      shortcut("Enter");
      a.updateState(EditorState.create({ doc: a.state.doc, plugins: [createCrossReferencePlugin()] }));
      expect(pane.querySelector(".mw-xref-back")).toBeNull();
    } finally {
      for (const view of [a, b]) {
        const parent = view.dom.parentElement!;
        view.destroy();
        parent.remove();
      }
      vi.useRealTimers();
    }
  });
});
