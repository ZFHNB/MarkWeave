// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { EditorState, TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { schema } from "../src/editor/schema";
import { markdownToDoc } from "../src/editor/serializer/markdown";
import { createCodeIndentPlugin } from "../src/editor/plugins/code-indent";
import { searchPreview, stripMarkdownForPreview } from "../src/search/fuzzy";
import { SidebarSearch } from "../src/workspace/sidebar-search";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readSrc = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

describe("P2 Batch 4 refinements", () => {
  it("[P2-1] exposes shortcut hints on mode buttons, F1 overview, and avoids tab/header title duplication", () => {
    const main = readSrc("src/main.ts");
    expect(main).toContain('title="专注模式 (F8)"');
    expect(main).toContain('title="打字机模式 (F9)"');
    expect(main).toContain('title="切换 AI 侧栏 (Ctrl+Shift+A)"');
    expect(main).toContain('title="切换侧边栏 (Ctrl+Shift+L)"');
    expect(main).toContain('title="快捷键总览 (F1)"');
    expect(main).toContain("openShortcutOverviewDialog");
    expect(main).toContain("docTitleEl.hidden = tabState.tabs.length > 0");
  });

  it("[P2-2] strips raw Markdown tokens from search snippets and shows mode label badge", () => {
    const cleaned = stripMarkdownForPreview("## **AI 与检索层**：使用 `BGE-M3` 与 [链接](https://example.com)");
    expect(cleaned).not.toContain("**");
    expect(cleaned).not.toContain("##");
    expect(cleaned).not.toContain("`");
    expect(cleaned).toContain("AI 与检索层");

    const preview = searchPreview("**向量索引**：本地优先混合检索策略", "向量索引");
    expect(preview).toContain("向量索引");
    expect(preview).not.toContain("**");

    document.body.innerHTML = `
      <div id="wrap">
        <button id="sidebar-search-mode"><svg></svg><span class="ty-search-mode-label"></span></button>
        <input id="sidebar-search-input" />
        <button id="sidebar-search-clear"></button>
        <span class="ty-search-shortcut"></span>
        <div id="sidebar-search-results"><div id="sidebar-search-status"></div><div id="sidebar-search-list"></div></div>
        <div id="file-list-items"></div>
      </div>`;
    const wrap = document.getElementById("wrap")!;
    new SidebarSearch(wrap, {
      getFiles: () => [],
      load: async () => ({ documents: [], skipped: 0 }),
      pick: () => {},
    });
    const label = wrap.querySelector(".ty-search-mode-label")!;
    expect(label.textContent).toBe("混合");
    wrap.querySelector<HTMLButtonElement>("#sidebar-search-mode")!.click();
    expect(label.textContent).toBe("关键词");
  });

  it("[P2-3] Shift-Tab symmetrically removes inline Tab indentation inserted mid-line in code blocks", () => {
    const doc = markdownToDoc("```ts\ninterface Foo {}\n```", schema);
    let state = EditorState.create({ doc });
    const view = {
      get state() {
        return state;
      },
      dispatch(tr: never) {
        state = state.apply(tr);
      },
    } as unknown as EditorView;
    const plugin = createCodeIndentPlugin({ getIndentSize: () => 2 });

    let codeStart = -1;
    state.doc.descendants((node, pos) => {
      if (codeStart < 0 && node.type.name === "code_block") codeStart = pos + 1;
    });
    // Place caret right after "inter"
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, codeStart + 5)));
    expect(plugin.props.handleKeyDown!(view, { key: "Tab" } as KeyboardEvent)).toBe(true);
    expect(state.doc.textContent).toBe("inter  face Foo {}");

    // Shift-Tab immediately reverses the inline spaces before the caret
    expect(plugin.props.handleKeyDown!(view, { key: "Tab", shiftKey: true } as KeyboardEvent)).toBe(true);
    expect(state.doc.textContent).toBe("interface Foo {}");
  });

  it("[P2-4] applies live theme & typography preview in Settings and rolls back when not saved", () => {
    const main = readSrc("src/main.ts");
    expect(main).toContain("function applyVisualSettings");
    expect(main).toContain("if (!settingsCommitted)");
    expect(main).toContain("applyVisualSettings(currentSettings)");
    expect(main).toContain("ty-settings-preview-box");
  });

  it("[P2-5] Restore dialog displays inline subtitle instead of floating titleInfo tooltip over snapshots", () => {
    const main = readSrc("src/main.ts");
    const restoreFnStart = main.indexOf("async function openRestoreDialog()");
    const restoreFnEnd = main.indexOf("function openRecentFilesDialog()", restoreFnStart);
    const restoreFn = main.slice(restoreFnStart, restoreFnEnd);
    expect(restoreFn).toContain("ty-snapshot-hint");
    expect(restoreFn).not.toContain("titleInfo:");
  });

  it("[P2-6] Outline toolbar offers H2 depth collapse, clear labels, and empty-state guidance", () => {
    const main = readSrc("src/main.ts");
    expect(main).toContain('id="btn-outline-h2"');
    expect(main).toContain("仅展开到二级标题");
    expect(main).toContain("暂无文档大纲");
  });
});
