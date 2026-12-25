import { describe, expect, it } from "vitest";
import { MarkWeaveEditor } from "../src/editor";
import { chunkDocument } from "../src/search/passages";
import {
  locateQueryRangeInSlice,
  locateSearchPassage,
  pickBestNestedBlockIndex,
  resolveQueryJumpRange,
  stripMarkdownInlineSyntax,
} from "../src/search/highlight-target";

describe("search jump paragraph highlight target resolution", () => {
  it("recovers the matching line when opening a file rewrites its list markers", () => {
    const content = "## 这是一个足够长的标题\r\n\r\n* 普通项目\r\n* 在此查看 __画布设置__ 详情";
    const [passage] = chunkDocument({ id: "list", title: "list", content });
    const current = "## 这是一个足够长的标题\n\n- 普通项目\n- 在此查看 **画布设置** 详情";
    const located = locateSearchPassage(current, passage, "画布设置")!;
    expect(current.slice(located.offset, located.end)).toBe("- 在此查看 **画布设置** 详情");
    expect(locateSearchPassage("完全无关的文档", passage, "画布设置")).toBeNull();
  });

  it("does not promote an unrelated occurrence when the result line was deleted", () => {
    const content = "## 这是一个足够长的标题\n\n* 在此查看画布设置详情";
    const [passage] = chunkDocument({ id: "list", title: "list", content });
    const current = "## 这是一个足够长的标题\n\n另一处提到画布设置";
    const located = locateSearchPassage(current, passage, "画布设置")!;
    expect(located.end).toBeLessThan(current.indexOf("另一处"));
  });

  it.each([
    ["ＡＰＩ\t  设计", "api 设计"],
    ["Cafe\u0301", "café"],
    ["oﬃce", "office"],
    ["后文", "后文"],
  ])("selects the original source for a normalized match in %s", (original, query) => {
    const prefix = "开头\n- İ 🚀   ";
    const markdown = prefix + original + " 示例\n结尾";
    const range = locateQueryRangeInSlice(markdown, 0, markdown.length, query);
    expect(markdown.slice(range.from, range.to)).toBe(original);
    const jump = resolveQueryJumpRange(markdown, 0, markdown.length, query);
    expect(markdown.slice(jump.targetOffset, jump.highlightEnd)).toBe("- İ 🚀   " + original + " 示例");
  });

  it("prefers the full normalized phrase over an earlier partial match in a list", () => {
    expect(pickBestNestedBlockIndex(["API 入门", "ＡＰＩ　设计"], "- ＡＰＩ　设计", "api 设计")).toBe(1);
  });

  it("keeps an empty source selection within the document", () => {
    expect(locateQueryRangeInSlice("abc", 3, 100, "abc")).toEqual({ from: 3, to: 3 });
  });

  it("strips Markdown list/heading/blockquote prefixes and inline syntax cleanly", () => {
    expect(stripMarkdownInlineSyntax("- 独立缩放交给**后续**`自由画布`功能")).toBe(
      "独立缩放交给后续自由画布功能"
    );
    expect(stripMarkdownInlineSyntax("2. [[设计规范|自由画布交互]] 与 ==重点== 标注")).toBe(
      "自由画布交互 与 重点 标注"
    );
    expect(stripMarkdownInlineSyntax("- [x] 完成 P2 `自由画布` 基础验收")).toBe(
      "完成 P2 自由画布 基础验收"
    );
  });

  it("advances passage offset from heading onto the bullet line containing the query", () => {
    const markdown = [
      "## 6. 输入分工和临时工具",
      "",
      "- 正常编辑时，文本区维持 Markdown 操作。",
      "- 打开“手指绘图”后，单指可落墨。独立的指下捏合缩放交给后续自由画布。",
      "- 将覆盖层与 scroller 的关系纳入方案。",
    ].join("\n");

    const range = resolveQueryJumpRange(markdown, 0, markdown.length, "自由画布");
    const targetedLine = markdown.slice(range.targetOffset, range.highlightEnd);
    expect(targetedLine).toContain("自由画布");
    expect(targetedLine).not.toContain("## 6.");
  });

  it("picks the exact matching list item inside a multi-bullet container DOM list", () => {
    const bullets = [
      "正常编辑时，文本区维持 Markdown 操作。",
      "打开“手指绘图”后，单指可落墨。独立的指下捏合缩放交给后续自由画布。",
      "将覆盖层与 scroller 的关系纳入方案。",
    ];
    const passageSlice = "- 打开“手指绘图”后，单指可落墨。独立的指下捏合缩放交给后续`自由画布`。";

    expect(pickBestNestedBlockIndex(bullets, passageSlice, "自由画布", 0.45)).toBe(1);
    expect(pickBestNestedBlockIndex(bullets, "- 将覆盖层与 scroller 的关系纳入方案。", "scroller", 0.9)).toBe(2);
    expect(pickBestNestedBlockIndex([], passageSlice, "自由画布")).toBe(-1);
  });

  it("narrows source-mode selection range to the exact matched query inside the passage slice", () => {
    const markdown = "第一段无关说明\n\n- 正常交互说明\n- 这里讨论自由画布与局部橡皮\n";
    const sliceStart = markdown.indexOf("- 正常交互说明");
    const range = locateQueryRangeInSlice(markdown, sliceStart, markdown.length, "自由画布");
    expect(markdown.slice(range.from, range.to)).toBe("自由画布");
  });

  it("applies persistent ProseMirror Decoration highlight onto the matched list item across focus changes", async () => {
    const mount = document.createElement("div");
    document.body.appendChild(mount);
    const markdown = [
      "## 核心特性",
      "",
      "- 第一条普通的列表项说明。",
      "- 第二条重点目标列表项：这里测试 **自由画布** 与手绘批注。",
      "- 第三条结尾列表项。",
    ].join("\n");

    const editor = new MarkWeaveEditor({
      mountEl: mount,
      initialMarkdown: markdown,
    });

    try {
      const actualMd = editor.getMarkdown();
      const { targetOffset, highlightEnd } = resolveQueryJumpRange(actualMd, 0, actualMd.length, "自由画布");
      editor.scrollToMarkdownOffset(targetOffset, highlightEnd, "自由画布");
      editor.focus();
      await Promise.resolve();

      const highlighted = mount.querySelectorAll<HTMLElement>(
        '.ProseMirror .mw-search-hit-block[data-search-highlighted="true"]'
      );
      expect(highlighted.length).toBe(1);
      expect(highlighted[0].tagName).toBe("LI");
      expect(highlighted[0].textContent).toContain("自由画布");
      expect(highlighted[0].textContent).not.toContain("第一条普通的列表项说明");
    } finally {
      editor.destroy();
      mount.remove();
    }
  });
});
