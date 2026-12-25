import type { Node as PMNode } from "prosemirror-model";

export type ReferenceKind = "citation" | "figure" | "table" | "section" | "equation";
export interface ReferenceRange {
  from: number;
  /** An absent end denotes a whole node (image, table or display equation). */
  to?: number;
}

interface Picture { pos: number; label: string; letter?: string }
export interface ReferenceTarget extends ReferenceRange {
  kind: ReferenceKind;
  number: string;
  text: string;
  pictures?: Picture[];
  excerpt?: string[];
}
export interface CrossReference { from: number; to: number; key: string }
export interface ReferenceIndex {
  targets: Map<string, ReferenceTarget>;
  links: CrossReference[];
}

interface Line extends ReferenceRange {
  type: "text" | "heading" | "image" | "table" | "equation" | "break";
  text: string;
  scan: string;
  order?: number;
}

// Keep ProseMirror's UTF-16 positions even across marks. PDF extraction often
// puts several pictures and captions in a single paragraph separated by breaks.
function linesOf(doc: PMNode) {
  const lines: Line[] = [], cells: Line[] = [];
  const orders = new Map<number, number>();
  function read(block: PMNode, pos: number, out: Line[]) {
    let text = "", scan = "", from = pos + 1;
    const flush = () => {
      const left = text.length - text.trimStart().length;
      const end = text.trimEnd().length;
      if (end > left) out.push({
        type: block.type.name === "heading" ? "heading" : "text",
        from: from + left, to: from + end, text: text.slice(left, end), scan: scan.slice(left, end),
        order: from === pos + 1 ? orders.get(pos) : undefined,
      });
      text = scan = "";
    };
    block.forEach((node, offset) => {
      if (node.isText) {
        text += node.text!;
        scan += node.marks.some(m => ["link", "code", "inline_math"].includes(m.type.name))
          ? "\ufffc".repeat(node.nodeSize) : node.text!;
      } else {
        flush();
        const at = pos + 1 + offset;
        if (node.type.name === "image") {
          const alt = String(node.attrs.alt || node.attrs.title || "").trim();
          out.push({ type: "image", from: at, text: alt, scan: alt });
        }
        from = at + node.nodeSize;
      }
    });
    flush();
  }
  doc.descendants((node, pos) => {
    switch (node.type.name) {
      case "paragraph": case "heading":
        read(node, pos, lines);
        break;
      case "ordered_list":
        node.forEach((_item, offset, i) => orders.set(pos + offset + 2, node.attrs.order + i));
        return true;
      case "table":
        lines.push({ type: "table", from: pos, text: "", scan: "" });
        node.descendants((child, offset) => {
          if (child.type.name === "paragraph") { read(child, pos + 1 + offset, cells); return false; }
          return true;
        });
        break;
      case "math_block":
        lines.push({ type: "equation", from: pos, text: node.attrs.formula, scan: "" });
        break;
      default:
        if (!node.isLeaf && !node.isTextblock) return true;
        lines.push({ type: "break", from: pos, text: "", scan: "" });
    }
    return false;
  });
  return { lines, cells };
}

const bibliography = /^(?:\d+(?:\.\d+)*[.、]?\s*)?(?:references|bibliography|works cited|参考文献|引用文献)\s*[:：]?$/i;
const entryLabel = /^(?:[\[［【](\d{1,5})[\]］】]|(\d{1,5})[.)、]\s+)\s*(?=\S)/;
const section = /^(?:第\s*(\d+(?:\.\d+)*)\s*[章节]|§?\s*(\d+(?:\.\d+)*)(?=[.、:：\s]|\p{Script=Han}|$))/u;
const caption = /^(fig(?:ure)?\.?|tab(?:le)?\.?|图|表)\s*(\d+(?:\.\d+)*(?:[a-z]|[（(][a-z][）)])?)(?![\da-z])/i;
const subLabel = /^[（(]([a-z])[）)]/i;
const normalize = (s: string) => s.replace(/[()（）\s]/g, "").toLowerCase();

function pictureGroup(lines: Line[], at: number, used: Set<number>): Picture[] {
  const pictures: Picture[] = [];
  let i = at - 1;
  // Figure 11 follows three separate image / (a), (b), (c) pairs.
  while (lines[i]?.type === "text" && subLabel.test(lines[i].scan) && lines[i - 1]?.type === "image") {
    pictures.push({ pos: lines[i - 1].from, label: lines[i].text, letter: lines[i].scan[1].toLowerCase() });
    i -= 2;
  }
  if (pictures.length) return pictures.reverse();
  const image = [lines[at - 1], lines[at + 1]].find(l => l?.type === "image" && !used.has(l.from));
  return image ? [{ pos: image.from, label: "" }] : [];
}

function excerpt(lines: Line[], at: number) {
  const body: string[] = [];
  for (let i = at + 1; i < lines.length && body.length < 5; i++) {
    if (lines[i].type === "heading") break;
    if (lines[i].type === "text") body.push(lines[i].text.slice(0, 1600));
  }
  return body;
}

function collectTargets(lines: Line[], targets: ReferenceIndex["targets"]) {
  const skip = new Map<Line, number>();
  const ambiguous = new Set<string>();
  const used = new Set<number>();
  function add(t: ReferenceTarget) {
    const key = t.kind + ":" + t.number;
    const old = targets.get(key);
    if (old && old.from !== t.from) {
      // Never silently send a reader to the wrong duplicate label.
      ambiguous.add(key);
      targets.delete(key);
    } else if (!ambiguous.has(key)) targets.set(key, t);
  }
  let inReferences = false;
  const unheaded = !lines.some(l => (l.type === "text" || l.type === "heading") && bibliography.test(l.scan));
  for (const [i, line] of lines.entries()) {
    const { type, from, to, text, scan } = line;
    if (type === "heading" || (type === "text" && bibliography.test(scan))) {
      inReferences = bibliography.test(scan);
      if (type === "heading") {
        const m = section.exec(scan);
        if (m) add({ kind: "section", number: m[1] || m[2], from, to, text, excerpt: excerpt(lines, i) });
      }
      skip.set(line, Infinity);
      if (type !== "heading" || !caption.test(scan)) continue;
    }
    if (type === "equation") {
      const tag = /\\tag\*?\{\s*(\d+(?:\.\d+)*)\s*\}/.exec(text);
      if (tag) add({ kind: "equation", number: tag[1], from, text });
    }
    if (type !== "text" && type !== "heading") continue;
    const ref = entryLabel.exec(scan);
    if (inReferences || (unheaded && ref?.[1] && (i === lines.length - 1 || entryLabel.test(lines[i + 1]?.scan ?? "")))) {
      const number = ref?.[1] || ref?.[2] || line.order;
      if (number != null) {
        const entry = { kind: "citation" as const, number: String(number), from, to, text };
        // Keep wrapped bibliography entries together. A line break occupies
        // one position, a new paragraph or list item has its own boundaries.
        for (let j = i + 1; j < lines.length; j++) {
          const next = lines[j];
          if (next.type !== "text" || next.from !== entry.to! + 1 || entryLabel.test(next.scan)) break;
          entry.text += " " + next.text;
          entry.to = next.to;
        }
        add(entry);
      }
      skip.set(line, Infinity);
      continue;
    }
    const m = caption.exec(scan);
    if (!m) continue;
    const kind = /^(?:图|fig)/i.test(m[1]) ? "figure" : "table";
    const number = normalize(m[2]);
    const rest = scan.slice(m[0].length);
    // A dash in a range ("图 11a–11c") is not a caption separator.
    if (/^\s*(?:[-–—~、，,]|和|及|与|至)\s*(?:\d|[（(]?[a-z](?![a-z]))/i.test(rest)) continue;
    const pictures = kind === "figure" ? pictureGroup(lines, i, used) : [];
    const table = kind === "table" ? [lines[i - 1], lines[i + 1]].find(l => l?.type === "table" && !used.has(l.from)) : undefined;
    // Distinguish "Figure 10 shows ..." in prose from "Figure 10: ..." or
    // a caption beside its illustration with a normal or ideographic space.
    if (rest && !/^(?:\u3000|\s*[:：.．、—–])/.test(rest)) {
      if (!pictures.length && !table) continue;
      if (/^\s*(?:shows?\b|depicts?\b|illustrates?\b|presents?\b|lists?\b|summari[sz]es?\b|is\b|and\b|[,，、\-]|所示|显示|展示|示意|给出|列出|说明|中|和|与|为)/i.test(rest)) continue;
    }
    const media = pictures[0]?.pos ?? table?.from;
    if (table) used.add(table.from);
    for (const pic of pictures) used.add(pic.pos);
    const range = media == null ? { from, to } : { from: media };
    add({ kind, number, text, ...range, pictures });
    for (const pic of pictures) {
      if (pic.letter) add({ kind, number: number + pic.letter, text, from: pic.pos, pictures: [pic] });
    }
    skip.set(line, m[0].length);
  }
  // Figure labels in Markdown alt text are a fallback for absent captions.
  for (const line of lines) {
    if (line.type !== "image") continue;
    const m = caption.exec(line.text);
    if (!m || !/^(?:图|fig)/i.test(m[1])) continue;
    const number = normalize(m[2]);
    if (!used.has(line.from)) add({ kind: "figure", number, from: line.from, text: line.text,
      pictures: [{ pos: line.from, label: "" }] });
  }
  return skip;
}

const citations = /(?<!\[)[\[［【]\s*\d{1,5}(?:\s*[,，、;；–—-]\s*\d{1,5})*\s*[\]］】](?![\](])/g;
const mention = /(\b(?:fig(?:ure)?s?|tab(?:le)?s?|sec(?:tion)?s?|chapters?|eq(?:uation)?s?)\.?|图|表|§§?|第|公式|式)\s*[(（]?(\d+(?:\.\d+)*(?:[a-z]|\s*[（(][a-z][）)])?)(?![a-z0-9]|\.\d)/gi;
const continuation = /\s*(?:[-–—~、，,]|and\b|和|及|与|至)\s*(\d+(?:\.\d+)*(?:[a-z]|\s*[（(][a-z][）)])?|[（(][a-z][）)]|[a-z])(?![a-z0-9]|\.\d)/iy;

/** Only decorate numbers which resolve in this document. No Markdown mutation. */
export function indexCrossReferences(doc: PMNode): ReferenceIndex {
  const { lines, cells } = linesOf(doc);
  const targets = new Map<string, ReferenceTarget>();
  const links: CrossReference[] = [];
  const skip = collectTargets(lines, targets);
  if (!targets.size) return { targets, links };
  for (const line of [...lines, ...cells]) {
    if (line.type !== "text" || skip.get(line) === Infinity) continue;
    const scan = line.scan;
    function link(kind: ReferenceKind, number: string, start: number, end: number) {
      let key = kind + ":" + number;
      if (kind === "figure" && !targets.has(key) && /[a-z]$/.test(number)) {
        const parent = key.slice(0, -1);
        if (!targets.get(parent)?.pictures?.some(p => p.letter)) key = parent;
      }
      if (targets.has(key)) links.push({ key, from: line.from + start, to: line.from + end });
    }
    for (const group of scan.matchAll(citations)) {
      for (const n of group[0].matchAll(/\d+/g)) {
        const start = group.index + n.index;
        link("citation", n[0], start, start + n[0].length);
      }
    }
    for (const m of scan.matchAll(mention)) {
      if (m.index < (skip.get(line) ?? 0)) continue;
      let end = m.index + m[0].length;
      if (m[1] === "第" && !/^\s*[章节]/.test(scan.slice(end))) continue;
      const kind = /^(?:图|fig)/i.test(m[1]) ? "figure" : /^(?:表|tab)/i.test(m[1]) ? "table"
        : /^(?:公式|式|eq)/i.test(m[1]) ? "equation" : "section";
      const first = normalize(m[2]);
      link(kind, first, end - m[2].length, end);
      // Each endpoint in "Figure 11a–11c" or "图 2（a）、（b）" is independent.
      continuation.lastIndex = end;
      for (let next = continuation.exec(scan); next; next = continuation.exec(scan)) {
        end = continuation.lastIndex;
        let number = normalize(next[1]);
        if (/^[a-z]$/.test(number)) {
          if (kind !== "figure" || !/[a-z]$/.test(first)) break;
          number = first.slice(0, -1) + number;
        }
        link(kind, number, end - next[1].length, end);
      }
    }
  }
  return { targets, links };
}
