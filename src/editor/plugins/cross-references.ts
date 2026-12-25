import { ArrowLeft, ArrowUpRight, createElement, X, type IconNode } from "lucide";
import type { Node as PMNode } from "prosemirror-model";
import { Plugin, PluginKey, type EditorState } from "prosemirror-state";
import { Decoration, DecorationSet, type EditorView } from "prosemirror-view";
import {
  indexCrossReferences, type CrossReference, type ReferenceIndex, type ReferenceRange, type ReferenceTarget,
} from "../cross-references";
import "./cross-references.css";

const names = { citation: "参考文献", section: "章节", figure: "图", table: "表", equation: "公式" };
const label = (t: ReferenceTarget) => names[t.kind] + " " + t.number;
interface State extends ReferenceIndex { base: DecorationSet; visible: DecorationSet }
export const crossReferenceKey = new PluginKey<State>("crossReferences");

function build(doc: PMNode): State {
  const index = indexCrossReferences(doc);
  const base = DecorationSet.create(doc, index.links.map(({ from, to, key }, i) => {
    const target = index.targets.get(key)!;
    return Decoration.inline(from, to, {
      class: "mw-xref", role: "link", "aria-label": "定位到" + label(target),
      "aria-keyshortcuts": "Alt+Enter",
      "data-xref": key, "data-xref-index": String(i),
    });
  }));
  return { ...index, base, visible: base };
}

function action(icon: IconNode, text: string, run: () => void, iconOnly = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.setAttribute("aria-label", text);
  button.append(createElement(icon, { width: 15, height: 15, "aria-hidden": "true" }));
  if (!iconOnly) button.append(text);
  button.addEventListener("mousedown", event => event.preventDefault());
  button.onclick = run;
  return button;
}

// Never copy editable DOM, image toolbars, link handlers or raw HTML into a preview.
function renderPreview(view: EditorView, target: ReferenceTarget, body: HTMLElement) {
  function paragraph(text: string, className = "") {
    const el = document.createElement("p");
    el.textContent = text;
    el.className = className;
    body.append(el);
  }
  if (target.kind === "table" && target.to == null) {
    const node = view.state.doc.nodeAt(target.from)!;
    const table = document.createElement("table");
    for (let i = 0; i < Math.min(node.childCount, 60); i++) {
      const row = table.insertRow();
      node.child(i).forEach(cell => {
        const el = document.createElement(cell.type.name === "table_header" ? "th" : "td");
        el.textContent = cell.textContent;
        el.colSpan = cell.attrs.colspan;
        el.rowSpan = cell.attrs.rowspan;
        row.append(el);
      });
    }
    body.append(table);
    if (node.childCount > 60) paragraph("仅预览前 60 行，点击「定位」查看完整表格。");
  }
  for (const pic of target.pictures ?? []) {
    const node = view.nodeDOM(pic.pos);
    const image = node instanceof HTMLImageElement ? node : node instanceof Element ? node.querySelector("img.md-image") : null;
    if (image instanceof HTMLImageElement && image.naturalWidth) {
      const copy = document.createElement("img");
      copy.alt = image.alt;
      copy.src = image.currentSrc || image.src;
      body.append(copy);
    }
    if (pic.label) paragraph(pic.label, "mw-xref-subcaption");
  }
  if (target.kind === "equation") {
    const node = view.nodeDOM(target.from);
    const formula = node instanceof Element ? node.querySelector(".md-math-preview .katex") : null;
    if (formula) { body.append(formula.cloneNode(true)); return; }
  }
  paragraph(target.text, target.kind === "section" ? "mw-xref-heading" : "");
  for (const text of target.excerpt ?? []) paragraph(text);
}

function attach(view: EditorView) {
  const root = view.dom;
  const scroller = root.closest<HTMLElement>(".ty-editor-scroller") ?? root.parentElement!;
  const state = () => crossReferenceKey.getState(view.state)!;
  const origins: { link: CrossReference; top: number; left: number }[] = [];
  let preview: HTMLElement | undefined, anchor: HTMLElement | undefined;
  let back: HTMLButtonElement | undefined;
  let openTimer = 0, closeTimer = 0, flashTimer = 0;

  function close() {
    window.clearTimeout(openTimer);
    window.clearTimeout(closeTimer);
    preview?.remove();
    preview = anchor = undefined;
  }
  function fade() {
    window.clearTimeout(openTimer);
    window.clearTimeout(closeTimer);
    closeTimer = window.setTimeout(close, 190);
  }
  function mark(range: ReferenceRange | null) {
    view.dispatch(view.state.tr.setMeta(crossReferenceKey, range).setMeta("addToHistory", false)
      .setMeta("replaceMarkdown", "preserve"));
  }
  function flash(range: ReferenceRange) {
    window.clearTimeout(flashTimer);
    mark(range);
    flashTimer = window.setTimeout(() => mark(null), 2400);
  }
  function goBack() {
    close();
    const origin = origins.pop();
    if (!origin) return;
    if (!origins.length) { back?.remove(); back = undefined; }
    flash(origin.link);
    scroller.scrollTop = origin.top;
    scroller.scrollLeft = origin.left;
  }
  function jump(link: CrossReference) {
    const target = state().targets.get(link.key);
    if (!target) return;
    close();
    const origin = { link, top: scroller.scrollTop, left: scroller.scrollLeft };
    flash(target);
    const hit = root.querySelector<HTMLElement>(".mw-xref-hit");
    if (!hit) return;
    origins.push(origin);
    if (origins.length > 16) origins.shift();
    if (!back) {
      back = action(ArrowLeft, "返回引用处", goBack);
      back.className = "mw-xref-back";
      back.title = "返回引用处 (Alt+←)";
      scroller.append(back);
    }
    const rect = hit.getBoundingClientRect();
    const offset = Math.max(16, Math.min(scroller.clientHeight * .23, (scroller.clientHeight - rect.height) / 2));
    scroller.scrollTop += rect.top - scroller.getBoundingClientRect().top - offset;
  }

  function open(el: HTMLElement, link: CrossReference) {
    if (!el.isConnected || el !== anchor || view.composing) return;
    const target = state().targets.get(link.key);
    if (!target) return;
    const card = preview = document.createElement("aside");
    card.className = "mw-xref-preview";
    card.setAttribute("aria-label", label(target) + "预览");
    card.dataset.xrefKind = target.kind;
    const head = document.createElement("header");
    const title = document.createElement("strong");
    title.textContent = label(target);
    head.append(title, action(ArrowUpRight, "定位", () => jump(link)), action(X, "关闭预览", close, true));
    const body = document.createElement("div");
    body.className = "mw-xref-body";
    renderPreview(view, target, body);
    card.append(head, body);
    card.onmouseenter = () => window.clearTimeout(closeTimer);
    card.onmouseleave = fade;
    scroller.append(card);
    const rect = el.getBoundingClientRect();
    const above = rect.top - 16, below = window.innerHeight - rect.bottom - 16;
    const onTop = below < 320 && above > below;
    card.style.setProperty("--xref-height", Math.min(460, onTop ? above : below) + "px");
    card.style.left = Math.max(10, Math.min(rect.left - 32, window.innerWidth - card.offsetWidth - 10)) + "px";
    if (onTop) card.style.bottom = (window.innerHeight - rect.top + 6) + "px";
    else card.style.top = (rect.bottom + 6) + "px";
  }
  function reference(event: MouseEvent) {
    if (view.composing || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey ||
        document.body.classList.contains("is-drawing-mode")) return;
    return (event.target as Element | null)?.closest<HTMLElement>(".mw-xref");
  }
  function over(event: MouseEvent) {
    const el = reference(event);
    if (!el || event.buttons) return;
    window.clearTimeout(closeTimer);
    if (el === anchor && preview) return;
    close();
    const link = state().links[Number(el.dataset.xrefIndex)];
    if (!link) return;
    anchor = el;
    openTimer = window.setTimeout(() => open(el, link), 260);
  }
  function out(event: MouseEvent) {
    if (anchor && anchor.contains(event.target as Node)) fade();
  }
  function click(event: MouseEvent) {
    const el = reference(event);
    if (!el || event.button !== 0 || event.defaultPrevented || !window.getSelection()?.isCollapsed) return;
    const link = state().links[Number(el.dataset.xrefIndex)];
    if (link) { event.preventDefault(); jump(link); }
  }
  function keydown(event: KeyboardEvent) {
    if (event.isComposing || event.defaultPrevented) return;
    if (event.key === "Escape" && anchor) close();
    else if (!scroller.contains(event.target as Node)) return;
    else if (event.altKey && event.key === "ArrowLeft" && origins.length) goBack();
    else if (event.altKey && event.key === "Enter" && view.state.selection.empty) {
      const pos = view.state.selection.from;
      const link = state().links.find(l => l.from <= pos && l.to >= pos);
      if (!link) return;
      jump(link);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }
  function reset() {
    close();
    window.clearTimeout(flashTimer);
    origins.length = 0;
    back?.remove();
    back = undefined;
  }
  const abort = new AbortController();
  const opts = { signal: abort.signal };
  root.addEventListener("mouseover", over, opts);
  root.addEventListener("mouseout", out, opts);
  root.addEventListener("mousedown", close, opts);
  root.addEventListener("click", click, opts);
  // Hovering a link does not move focus. Escape must also work before the
  // first click, while navigation shortcuts stay local to this editor pane.
  root.ownerDocument.addEventListener("keydown", keydown, { ...opts, capture: true });
  scroller.addEventListener("scroll", close, opts);
  window.addEventListener("resize", close, opts);
  window.addEventListener("blur", close, opts);
  return {
    update(_view: EditorView, previous: EditorState) {
      if (crossReferenceKey.getState(previous)?.base !== state().base) reset();
    },
    destroy() { abort.abort(); reset(); },
  };
}

export function createCrossReferencePlugin() {
  return new Plugin<State>({
    key: crossReferenceKey,
    state: {
      init: (_, state) => build(state.doc),
      apply(tr, previous, old) {
        if (tr.docChanged && !tr.doc.content.eq(old.doc.content)) return build(tr.doc);
        const hit: ReferenceRange | null | undefined = tr.getMeta(crossReferenceKey);
        if (hit === undefined) return previous;
        if (!hit) return { ...previous, visible: previous.base };
        const attrs = { class: "mw-xref-hit" };
        const decoration = hit.to == null
          ? Decoration.node(hit.from, hit.from + tr.doc.nodeAt(hit.from)!.nodeSize, attrs)
          : Decoration.inline(hit.from, hit.to, attrs);
        return { ...previous, visible: previous.base.add(tr.doc, [decoration]) };
      },
    },
    props: { decorations: state => crossReferenceKey.getState(state)?.visible },
    view: attach,
  });
}
