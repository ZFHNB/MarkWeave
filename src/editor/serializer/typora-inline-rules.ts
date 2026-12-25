/**
 * 只依赖 MarkdownIt 的最小结构，避免在 `verbatimModuleSyntax` + `export =`
 * 的 typings 组合下无法以类型方式引用默认导出。
 */
interface MarkdownItLike {
  inline: {
    ruler: {
      before(beforeName: string, ruleName: string, rule: (state: any, silent: boolean) => boolean): void;
    };
  };
  renderer: {
    rules: Record<string, (tokens: any[], idx: number, options: any, env: any, self: any) => string>;
  };
}

/**
 * Typora 扩展行内语法（默认开启）：
 *   ==highlight==  高亮
 *   ^superscript^  上标
 *   ~subscript~    下标
 *   $inline math$  行内公式
 *
 * 这些规则复用 markdown-it 的 tokenizer 机制（而不是对整篇文本做正则替换），
 * 因此不会误伤代码块、行内代码、链接地址与 HTML 属性。
 */

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isEscaped(src: string, pos: number): boolean {
  let backslashes = 0;
  for (let i = pos - 1; i >= 0 && src[i] === "\\"; i--) backslashes++;
  return backslashes % 2 === 1;
}

/**
 * 单字符定界符（如 `~` / `^`）必须排除双写定界符（如 `~~` 删除线），
 * 否则单 `~` 规则会错误吞掉 `~~删除线~~` 的首尾 `~`。
 */
function isDoubledSingleDelimiter(src: string, pos: number, delimiter: string): boolean {
  if (delimiter.length !== 1) return false;
  return src[pos + 1] === delimiter || (pos > 0 && src[pos - 1] === delimiter);
}

function findClosing(
  src: string,
  start: number,
  delimiter: string,
  maxLength: number
): number {
  let index = start;
  while (index < maxLength) {
    const found = src.indexOf(delimiter, index);
    if (found === -1 || found >= maxLength) return -1;
    if (!isEscaped(src, found) && !isDoubledSingleDelimiter(src, found, delimiter)) {
      // 内部不能为空，也不能以空白开头/结尾
      const inner = src.slice(start, found);
      if (inner.length > 0 && !/^\s/.test(inner) && !/\s$/.test(inner)) {
        return found;
      }
    }
    index = found + delimiter.length;
  }
  return -1;
}

function delimitedInlineRule(
  delimiter: string,
  tokenType: string,
  htmlTag: string,
  className: string
) {
  return function rule(state: any, silent: boolean): boolean {
    const start = state.pos;
    const max = state.posMax;
    const src = state.src;

    if (src.slice(start, start + delimiter.length) !== delimiter) return false;
    if (isEscaped(src, start)) return false;
    if (isDoubledSingleDelimiter(src, start, delimiter)) return false;

    const contentStart = start + delimiter.length;
    const end = findClosing(src, contentStart, delimiter, max);
    if (end === -1) return false;

    if (!silent) {
      const content = src.slice(contentStart, end);
      const open = state.push(`${tokenType}_open`, htmlTag, 1);
      open.markup = delimiter;
      open.attrs = [["class", className]];

      const text = state.push("text", "", 0);
      text.content = content;

      const close = state.push(`${tokenType}_close`, htmlTag, -1);
      close.markup = delimiter;
    }

    state.pos = end + delimiter.length;
    return true;
  };
}

function nextDollar(src: string, from: number, max: number) {
  for (let i = from; i < max && src[i] !== "\n"; i++) {
    if (src[i] === "$" && !isEscaped(src, i)) return i;
  }
  return -1;
}

function inlineMathRule(state: any, silent: boolean): boolean {
  const start = state.pos;
  const max = state.posMax;
  const src = state.src;

  if (src[start] !== "$") return false;
  if (isEscaped(src, start)) return false;
  // 排除 $$（块级公式由预处理处理）
  if (src[start + 1] === "$") return false;
  // Pandoc/GFM 规范：开启 `$` 后紧跟空白视为普通字符
  if (/\s/.test(src[start + 1] || "")) return false;

  const end = nextDollar(src, start + 1, max);
  if (end === -1) return false;
  // A translator may remove the space between $a$ and $b$. Never consume
  // the second opener as part of the first TeX expression. A bare $$ or
  // an unfinished second expression is not evidence of adjacent math.
  if (src[end + 1] === "$") {
    const close = nextDollar(src, end + 2, max);
    if (close <= end + 2 || /\s/.test(src[end + 2]) || /\s/.test(src[close - 1]) ||
        /^\d/.test(src[close + 1] ?? "")) return false;
  }

  const formula = src.slice(start + 1, end);
  if (!formula.trim() || /^\s/.test(formula) || /\s$/.test(formula)) return false;
  // 闭合 `$` 紧跟数字视为货币金额区间等，不当作公式
  if (/^\d/.test(src[end + 1] || "")) return false;

  if (!silent) {
    // ProseMirror merges consecutive identical marks into one text node.
    const prev = state.tokens.at(-1);
    if (src[start - 1] === "$" && prev?.type === "inline_math" && prev.content === formula) {
      state.push("text", "", 0).content = " ";
    }
    const token = state.push("inline_math", "span", 0);
    token.markup = "$";
    token.content = formula;
    token.meta = { formula };
  }

  state.pos = end + 1;
  return true;
}

/**
 * 按 MarkdownIt 实例去重（而非模块级 boolean），避免 `parserCache.clear()` 后
 * 新建的解析器实例遗漏高亮/上下标/行内公式等扩展规则。
 */
const appliedInstances = new WeakSet<object>();

export function applyTyporaInlineRules(md: MarkdownItLike): MarkdownItLike {
  if (appliedInstances.has(md)) return md;
  appliedInstances.add(md);

  // 高亮 ==text==
  md.inline.ruler.before(
    "emphasis",
    "typora_highlight",
    delimitedInlineRule("==", "highlight", "mark", "md-highlight")
  );

  // 上标 ^text^
  md.inline.ruler.before(
    "emphasis",
    "typora_superscript",
    delimitedInlineRule("^", "superscript", "sup", "md-superscript")
  );

  // 下标 ~text~（单 `~` 已显式排除 `~~`，因此不会干扰删除线）
  md.inline.ruler.before(
    "strikethrough",
    "typora_subscript",
    delimitedInlineRule("~", "subscript", "sub", "md-subscript")
  );

  // 行内公式 $...$
  md.inline.ruler.before("text", "typora_inline_math", inlineMathRule);

  md.renderer.rules.inline_math = (tokens: any[], idx: number) => {
    const token = tokens[idx];
    return `<span class="md-inline-math" data-formula="${escapeHtml(
      token.meta?.formula || token.content || ""
    )}">${escapeHtml(token.content || "")}</span>`;
  };

  // 软换行保留（当偏好开启 breaks 时按硬换行 <br> 处理，否则打标 data-softbreak 以保真往返）。
  md.renderer.rules.softbreak = (_tokens: any[], _idx: number, options: { breaks?: boolean }) =>
    options?.breaks ? "<br>\n" : '<br data-softbreak="true">';

  // 原始 HTML 原样保留。
  md.renderer.rules.html_block = (tokens: any[], idx: number) => {
    const raw = tokens[idx].content || "";
    if (/^<div[^>]*(data-math-block|md-link-def|data-ref-id)/.test(raw.trim())) {
      return raw;
    }
    if (/^<img\b/i.test(raw.trim())) {
      return raw;
    }
    return `<div class="md-html-block" data-html-block="true" data-raw="${encodeURIComponent(
      raw
    )}"></div>`;
  };
  md.renderer.rules.html_inline = (tokens: any[], idx: number) => {
    const raw = tokens[idx].content || "";
    return `<span class="md-html-inline" data-html-inline="true" data-raw="${encodeURIComponent(
      raw
    )}"></span>`;
  };

  return md;
}
