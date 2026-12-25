import katex from "katex";

// PDF previews and the selectable export layer both use plain text. Read
// the math tree instead of printing TeX commands or dropping exponents.
const scripts = [
  ["0123456789+-=()aehijklmnoprstuvxβγρφχ", "₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓᵦᵧᵨᵩᵪ"],
  ["0123456789+-=()hint", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ʰⁱⁿᵗ"],
];
function script(text: string, upper: boolean) {
  const [normal, small] = scripts[Number(upper)];
  if ([...text].every(c => normal.includes(c))) return [...text].map(c => small[normal.indexOf(c)]).join("");
  return (upper ? "^" : "_") + (/^[a-z0-9α-ω]+$/i.test(text) ? text : "(" + text + ")");
}
function group(s: string) { return /^[\p{L}\d]+$/u.test(s) ? s : "(" + s + ")"; }
function linear(element: Element): string {
  const children = Array.from(element.children, linear);
  const [a,b,c] = children;
  switch (element.localName) {
    case "msub": return a + script(b, false);
    case "msup": return a + script(b, true);
    case "msubsup": return a + script(b, false) + script(c, true);
    case "mfrac": return group(a) + "/" + group(b);
    case "msqrt": return "√" + group(children.join(""));
    case "mroot": return script(b,true) + "√" + group(a);
    case "mover": {
      const marks: Record<string,string> = { "˙":"\u0307", "ˇ":"\u030c", "¯":"\u0305", "ˉ":"\u0305", "‾":"\u0305", "^":"\u0302" };
      return marks[b] ? group(a) + marks[b] : a + script(b,true);
    }
    case "munder": return a + script(b,false);
    case "munderover": return a + script(b,false) + script(c,true);
    case "mtable": case "merror": throw new Error("Keep complex math in its original notation");
    default: return children.length ? children.join("") : element.textContent ?? "";
  }
}
export function readingMath(text: string) {
  return text.replace(/\$([^$\n]+)\$/g, (original, formula) => {
    if (formula.length > 1024) return original;
    try {
      const markup = katex.renderToString(formula, { output: "mathml", trust: false, maxExpand: 200 });
      const math = new DOMParser().parseFromString(markup, "text/html").querySelector("semantics")?.firstElementChild;
      if (!math) return original;
      const value = linear(math).trim();
      if (!value) return original;
      return value.replace(/\s+(?=[,.;])/g, "");
    } catch { return original; }
  });
}
