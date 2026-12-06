import {
  inputRules,
  wrappingInputRule,
  textblockTypeInputRule,
  InputRule,
} from "prosemirror-inputrules";
import { Schema, MarkType } from "prosemirror-model";
import { consumeAutoPairedClose, hasAutoPairedCloseAt } from "./auto-pair";

function createMarkInputRule(regexp: RegExp, markType: MarkType, getAttrs?: any) {
  return new InputRule(regexp, (state, match, start, end) => {
    const attrs = getAttrs instanceof Function ? getAttrs(match) : getAttrs;
    const { tr } = state;
    const m = match.length - 1;
    let markStart = start;
    let markEnd = end;
    const closingChar = match[0].slice(-1);
    const hasAutoClose =
      closingChar &&
      end < state.doc.content.size &&
      state.doc.textBetween(end, end + 1, "", "") === closingChar &&
      hasAutoPairedCloseAt(state, end, closingChar);

    if (match[m]) {
      const matchStart = start + match[0].lastIndexOf(match[m]);
      const matchEnd = matchStart + match[m].length;
      tr.delete(matchEnd, hasAutoClose ? end + 1 : end);
      tr.delete(start, matchStart);
      markStart = start;
      markEnd = markStart + match[m].length;
    } else if (hasAutoClose) {
      tr.delete(end, end + 1);
    }

    if (hasAutoClose) {
      consumeAutoPairedClose(tr, end);
    }
    tr.addMark(markStart, markEnd, markType.create(attrs));
    tr.removeStoredMark(markType);
    return tr;
  });
}

function parseLinkOrImageTarget(raw: string): { href: string; title: string | null } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  let href = trimmed;
  let title: string | null = null;
  const titled = /^(.+?)\s+(?:"([^"]*)"|'([^']*)')$/.exec(trimmed);
  if (titled) {
    href = titled[1].trim();
    title = titled[2] ?? titled[3] ?? null;
  }

  if (href.startsWith("<") && href.endsWith(">")) {
    href = href.slice(1, -1).trim();
  }
  if (!href || /\s/.test(href)) return null;
  return { href, title };
}

export function buildInputRules(schema: Schema) {
  const rules: InputRule[] = [];

  // 0. 首行 YAML Front Matter (`---` + 空格，或在输入规则中触发首行前置元数据)
  if (schema.nodes.yaml_frontmatter) {
    rules.push(
      new InputRule(/^---\s$/, (state, _match, start, end) => {
        if (start !== 1) return null;
        return state.tr.replaceWith(start - 1, end, schema.nodes.yaml_frontmatter.create({ content: "" }));
      })
    );
  }

  // 1. 标题快捷语法 (# 至 ######)
  if (schema.nodes.heading) {
    rules.push(
      textblockTypeInputRule(
        new RegExp("^(#{1,6})\\s$"),
        schema.nodes.heading,
        (match) => ({ level: match[1].length })
      )
    );
  }

  // 2. 块级引用 (> )
  if (schema.nodes.blockquote) {
    rules.push(wrappingInputRule(/^\s*>\s$/, schema.nodes.blockquote));
  }

  // 3. 无序列表 (* 或 - 或 + )
  if (schema.nodes.bullet_list) {
    rules.push(wrappingInputRule(/^\s*([-+*])\s$/, schema.nodes.bullet_list));
  }

  // 4. 有序列表 (1. )
  if (schema.nodes.ordered_list) {
    rules.push(
      wrappingInputRule(
        /^(\d+)\.\s$/,
        schema.nodes.ordered_list,
        (match) => ({ order: +match[1] }),
        (match, node) => node.childCount + node.attrs.order === +match[1]
      )
    );
  }

  // 5. 任务列表 (- [ ] 或 - [x] )
  if (schema.nodes.task_list && schema.nodes.task_item) {
    rules.push(
      wrappingInputRule(
        /^\s*-\s\[([ xX])\]\s$/,
        schema.nodes.task_list,
        (match) => ({ checked: match[1].toLowerCase() === "x" })
      )
    );
  }

  // 6. 代码块 (```[lang] )
  if (schema.nodes.code_block) {
    rules.push(
      textblockTypeInputRule(/^```([a-zA-Z0-9_-]*)\s$/, schema.nodes.code_block, (match) => ({
        params: match[1] || "",
      }))
    );
  }

  // 7. 数学公式块 ($$ )
  if (schema.nodes.math_block) {
    rules.push(
      new InputRule(/^\$\$\s$/, (state, _match, start, end) => {
        const { tr } = state;
        tr.replaceWith(start - 1, end, schema.nodes.math_block.create({ formula: "" }));
        return tr;
      })
    );
  }

  // 8. 分割线 (--- 或 ***)
  if (schema.nodes.horizontal_rule) {
    rules.push(
      new InputRule(/^(?:---|---|\*\*\*)\s$/, (state, _match, start, end) => {
        const { tr } = state;
        tr.replaceWith(start - 1, end, schema.nodes.horizontal_rule.create());
        return tr;
      })
    );
  }

  // 9. 即时图片转换 ![alt](src)
  if (schema.nodes.image) {
    rules.push(
      new InputRule(/!\[([^\]\n]*)\]\(([^)\n]+)\)$/, (state, match, start, end) => {
        const target = parseLinkOrImageTarget(match[2] ?? "");
        if (!target) return null;
        const hasAutoClose =
          end < state.doc.content.size &&
          state.doc.textBetween(end, end + 1, "", "") === ")" &&
          hasAutoPairedCloseAt(state, end, ")");
        const deleteEnd = hasAutoClose ? end + 1 : end;
        const imageNode = schema.nodes.image.create({
          src: target.href,
          alt: match[1] ?? "",
          title: target.title,
        });
        const tr = state.tr.replaceWith(start, deleteEnd, imageNode);
        if (hasAutoClose) consumeAutoPairedClose(tr, end);
        return tr;
      })
    );
  }

  // 9.5 双向链接 [[笔记标题]] / [[标题#章节|别名]] → link mark（href 为 wikilink://）
  if (schema.marks.link) {
    rules.push(
      new InputRule(
        /\[\[([^\[\]|#\n]+)(?:#([^\[\]|\n]+))?(?:\|([^\[\]\n]+))?\]\]$/,
        (state, match, start, end) => {
          const title = (match[1] ?? "").trim();
          if (!title) return null;
          const heading = match[2]?.trim();
          const alias = match[3]?.trim();
          const href = `wikilink://${encodeURIComponent(title)}${
            heading ? `#${encodeURIComponent(heading)}` : ""
          }`;
          const mark = schema.marks.link.create({ href });
          const tr = state.tr.replaceWith(start, end, schema.text(alias || title, [mark]));
          tr.removeStoredMark(schema.marks.link);
          return tr;
        }
      )
    );
  }

  // 10. 即时超链接转换 [text](url)（排除前导 `!`）
  if (schema.marks.link) {
    rules.push(
      new InputRule(/(^|[^!])\[([^\]\n]+)\]\(([^)\n]+)\)$/, (state, match, start, end) => {
        const prefixLen = match[1] ? match[1].length : 0;
        const linkStart = start + prefixLen;
        const label = match[2] ?? "";
        const target = parseLinkOrImageTarget(match[3] ?? "");
        if (!label || !target) return null;

        const hasAutoClose =
          end < state.doc.content.size &&
          state.doc.textBetween(end, end + 1, "", "") === ")" &&
          hasAutoPairedCloseAt(state, end, ")");
        const deleteEnd = hasAutoClose ? end + 1 : end;
        const linkMark = schema.marks.link.create({
          href: target.href,
          title: target.title,
        });
        const tr = state.tr.replaceWith(linkStart, deleteEnd, schema.text(label, [linkMark]));
        tr.removeStoredMark(schema.marks.link);
        if (hasAutoClose) consumeAutoPairedClose(tr, end);
        return tr;
      })
    );
  }

  // 11. 行内公式 $...$（标准格式：首尾不为空白、非纯货币、且后续非数字）
  if (schema.marks.inline_math) {
    rules.push(
      new InputRule(/(?:^|[^$\\])\$([^$\n]+)\$$/, (state, match, start, end) => {
        const formula = match[1] ?? "";
        if (!formula.trim() || /^\s/.test(formula) || /\s$/.test(formula)) return null;
        // 避免匹配如 "$5 and $6"（被中间文本误夹时内部往往含 `$` 或首尾空白已排除），同时避开纯数字货币
        if (/^\d+(?:[.,]\d+)?$/.test(formula.trim())) return null;
        const dollarPos = start + match[0].indexOf("$");
        const mark = schema.marks.inline_math.create({ formula });
        const tr = state.tr.replaceWith(dollarPos, end, schema.text(formula, [mark]));
        tr.removeStoredMark(schema.marks.inline_math);
        return tr;
      })
    );
  }

  // 12. 行内加粗 (**bold**)
  if (schema.marks.strong) {
    rules.push(createMarkInputRule(/(?:\*\*|__)([^*_]+)(?:\*\*|__)$/, schema.marks.strong));
  }

  // 13. 行内斜体 (*italic*)
  if (schema.marks.em) {
    rules.push(createMarkInputRule(/(?<!\*)\*([^*]+)\*$/, schema.marks.em));
  }

  // 14. 行内删除线 (~~strike~~)
  if (schema.marks.strike) {
    rules.push(createMarkInputRule(/~~([^~]+)~~$/, schema.marks.strike));
  }

  // 15. 行内代码 (`code`)
  if (schema.marks.code) {
    rules.push(createMarkInputRule(/(?<!`)`([^`]+)`$/, schema.marks.code));
  }

  // 16. 高亮 (==highlight==)
  if (schema.marks.highlight) {
    rules.push(createMarkInputRule(/==([^=\n]+)==$/, schema.marks.highlight));
  }

  // 17. 上标 (^text^)
  if (schema.marks.superscript) {
    rules.push(createMarkInputRule(/(?<!\^)\^([^\^\s][^\^]*[^\^\s]|[^\^\s])\^$/, schema.marks.superscript));
  }

  // 18. 下标 (~text~)，排除 ~~strike~~
  if (schema.marks.subscript) {
    rules.push(
      createMarkInputRule(/(?<!~)~([^~\s][^~]*[^~\s]|[^~\s])~$/, schema.marks.subscript)
    );
  }

  return inputRules({ rules });
}
