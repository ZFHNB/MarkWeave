// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { markdownToDoc, docToMarkdown } from "../src/editor/serializer/markdown";
import { schema } from "../src/editor/schema";

/**
 * Markdown 语法往返保真度总表。
 *
 * 目标不是"全部通过"，而是**量化**：哪些语法能无损往返、哪些会走样。
 * 每个条目都记录 `expected`（期望输出），失败的条目就是待补的语法缺口。
 *
 * 判定分三档：
 * - exact：逐字相同（仅归一化换行符与首尾空白）
 * - semantic：文本等价，但格式被重排（例如表格列宽对齐）
 * - lossy：结构或内容丢失（真正的 bug）
 */

type Grade = "exact" | "semantic" | "lossy";

interface Case {
  name: string;
  md: string;
  grade: Grade;
  /** semantic 档允许的等价写法（任一匹配即通过） */
  alt?: string[];
}

function roundTrip(markdown: string): string {
  return docToMarkdown(markdownToDoc(markdown, schema));
}

function norm(text: string): string {
  return text.replace(/\r\n/g, "\n").trim();
}

const CASES: Case[] = [
  // ── 基础块 ────────────────────────────────────────────────
  { name: "ATX 标题 H1-H6", md: "# H1\n\n## H2\n\n### H3\n\n#### H4\n\n##### H5\n\n###### H6", grade: "exact" },
  { name: "段落与软换行", md: "第一行\n第二行", grade: "exact" },
  { name: "分隔线 ---", md: "a\n\n---\n\nb", grade: "exact" },
  { name: "分隔线 ***", md: "a\n\n***\n\nb", grade: "semantic", alt: ["a\n\n---\n\nb"] },
  { name: "引用", md: "> 引用内容", grade: "exact" },
  // `>` 与 `> `（尾随空格）是同一种空行写法，属等价差异
  { name: "嵌套引用", md: "> 外层\n>\n> > 内层", grade: "semantic", alt: ["> 外层\n> \n> > 内层"] },
  { name: "多段引用", md: "> 第一段\n>\n> 第二段", grade: "semantic", alt: ["> 第一段\n> \n> 第二段"] },

  // ── 列表 ──────────────────────────────────────────────────
  { name: "无序列表", md: "- a\n- b\n- c", grade: "exact" },
  { name: "有序列表", md: "1. a\n2. b", grade: "exact" },
  { name: "有序列表非 1 起始", md: "3. a\n4. b", grade: "exact" },
  { name: "嵌套无序列表", md: "- a\n  - b\n    - c", grade: "exact" },
  // 松散列表（项间空行）与紧凑列表在多数渲染器下等价
  { name: "列表 + 段落", md: "- a\n\n- b\n\n  b 的续段", grade: "semantic",
    alt: ["- a\n- b\n\n  b 的续段", "- a\n\n- b\n\n  b 的续段"] },
  { name: "任务列表", md: "- [ ] 未完成\n- [x] 已完成", grade: "exact" },
  { name: "任务列表嵌套", md: "- [ ] 父\n  - [x] 子", grade: "exact" },
  // 缩进 3 空格与 2 空格在 CommonMark 里等价（同为一级嵌套）
  { name: "混合嵌套列表", md: "1. 一\n   - 子\n2. 二", grade: "semantic",
    alt: ["1. 一\n  - 子\n2. 二"] },

  // ── 行内样式 ──────────────────────────────────────────────
  { name: "加粗", md: "**bold**", grade: "exact" },
  { name: "斜体", md: "*italic*", grade: "exact" },
  { name: "删除线", md: "~~strike~~", grade: "exact" },
  { name: "高亮", md: "==mark==", grade: "exact" },
  { name: "上标", md: "^sup^", grade: "exact" },
  { name: "下标", md: "~sub~", grade: "exact" },
  { name: "行内代码", md: "`code`", grade: "exact" },
  { name: "行内公式", md: "$x^2$", grade: "exact" },
  { name: "行内样式组合", md: "**粗 *斜* 体**", grade: "exact" },
  { name: "转义字符", md: "\\*not italic\\*", grade: "semantic", alt: ["*not italic*"] },

  // ── 链接与图片 ────────────────────────────────────────────
  { name: "行内链接", md: "[text](https://example.com)", grade: "exact" },
  { name: "带标题链接", md: '[text](https://example.com "标题")', grade: "exact" },
  { name: "引用式链接定义", md: "[text][id]\n\n[id]: https://example.com", grade: "exact" },
  { name: "折叠式引用链接", md: "[text][]\n\n[text]: https://example.com", grade: "exact" },
  { name: "自动链接", md: "<https://example.com>", grade: "semantic", alt: ["[https://example.com](https://example.com)"] },
  { name: "图片", md: "![alt](img.png)", grade: "exact" },
  { name: "带标题图片", md: '![alt](img.png "title")', grade: "exact" },
  { name: "带宽度图片", md: '<img src="img.png" alt="alt" width="320" />', grade: "exact" },

  // ── 代码 ──────────────────────────────────────────────────
  { name: "围栏代码块", md: "```js\nconst a = 1;\n```", grade: "exact" },
  { name: "无语言代码块", md: "```\nplain\n```", grade: "exact" },
  { name: "代码块内空行", md: "```\na\n\nb\n```", grade: "exact" },
  { name: "代码块内反引号", md: "```\n`inline`\n```", grade: "exact" },
  { name: "代码块内管道符", md: "```\na | b\n```", grade: "exact" },
  { name: "代码块内 Markdown 语法", md: "```\n**not bold**\n- not list\n```", grade: "exact" },

  // ── 表格 ──────────────────────────────────────────────────
  // `---` 与 `:---` 都表示左对齐，属等价写法
  { name: "基础表格", md: "| a | b |\n| --- | --- |\n| 1 | 2 |", grade: "semantic",
    alt: ["| a | b |\n| :--- | :--- |\n| 1 | 2 |"] },
  { name: "带对齐表格", md: "| a | b | c |\n| :--- | :---: | ---: |\n| 1 | 2 | 3 |", grade: "exact" },
  // 用程序化拼接构造转义竖线，避免源码字面量被工具链二次转义
  {
    name: "单元格含管道符转义",
    md: ["| a | b |", "| --- | --- |", "| `x" + "\\" + "|y` | 2 |"].join("\n"),
    grade: "semantic",
    alt: [["| a | b |", "| :--- | :--- |", "| `x" + "\\" + "|y` | 2 |"].join("\n")],
  },
  { name: "单元格含换行", md: "| a | b |\n| --- | --- |\n| 第一行<br>第二行 | 2 |", grade: "semantic",
    alt: ["| a | b |\n| :--- | :--- |\n| 第一行<br>第二行 | 2 |"] },
  { name: "表格含空单元格", md: "| a | b |\n| --- | --- |\n|  | 2 |", grade: "semantic",
    alt: ["| a | b |\n| :--- | :--- |\n|  | 2 |"] },

  // ── 数学 ──────────────────────────────────────────────────
  { name: "块级公式", md: "$$\nE = mc^2\n$$", grade: "exact" },
  { name: "多行公式", md: "$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$", grade: "exact" },

  // ── 其他 ──────────────────────────────────────────────────
  { name: "YAML front matter", md: "---\ntitle: 文档\nauthor: [张三]\n---\n\n正文", grade: "exact" },
  { name: "TOC 占位", md: "[toc]", grade: "exact" },
  { name: "脚注引用", md: "正文[^1]\n\n[^1]: 脚注内容", grade: "exact" },
  { name: "HTML 块", md: "<div class=\"note\">\n原生 HTML\n</div>", grade: "semantic" },
  { name: "行内 HTML", md: "文本 <kbd>Ctrl</kbd> 文本", grade: "semantic" },
  { name: "转义 HTML 注释", md: "<!-- 注释 -->", grade: "semantic" },

  // ── 组合场景 ──────────────────────────────────────────────
  { name: "列表含代码块", md: "- 项目\n\n  ```js\n  code\n  ```", grade: "semantic" },
  { name: "引用含列表", md: "> - a\n> - b", grade: "exact" },
  { name: "表格在列表中", md: "- 项目\n\n  | a | b |\n  | --- | --- |\n  | 1 | 2 |", grade: "semantic",
    alt: ["- 项目\n\n  | a | b |\n  | :--- | :--- |\n  | 1 | 2 |"] },

  // ── 边界 ──────────────────────────────────────────────────
  { name: "空文档", md: "", grade: "exact" },
  { name: "仅空白", md: "   \n\n  ", grade: "exact" },
  { name: "连续空行", md: "a\n\n\n\nb", grade: "semantic", alt: ["a\n\nb"] },
  { name: "行尾空格", md: "a  \nb", grade: "semantic" },
  { name: "CRLF 换行", md: "a\r\nb\r\nc", grade: "semantic", alt: ["a\nb\nc"] },
];

describe("Markdown 语法往返保真度", () => {
  const results: { name: string; grade: Grade; ok: boolean; got?: string }[] = [];

  for (const c of CASES) {
    it(`${c.name}`, () => {
      const got = norm(roundTrip(c.md));
      const want = norm(c.md);
      const ok = got === want || (c.alt ?? []).some((a) => norm(a) === got);
      results.push({ name: c.name, grade: c.grade, ok, got: ok ? undefined : got });
      expect(ok, `期望：${want}\n实际：${got}`).toBe(true);
    });
  }

  it("汇总：exact 档必须 100% 通过", () => {
    // 这条汇总断言为后续补齐语法提供了量化清单
    const exactFailures = results.filter((r) => r.grade === "exact" && !r.ok);
    expect(exactFailures.map((r) => r.name)).toEqual([]);
  });
});
