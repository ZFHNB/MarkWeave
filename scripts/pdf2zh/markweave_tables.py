"""Recover untranslated captions on pages occupied by one 90-degree data table."""
from collections import Counter
from html import escape
from pathlib import Path
import re

import pymupdf as pdf

CAPTION = re.compile(r"^Table\s+(\d+[A-Za-z]?)\s*[.:]\s*(.+)", re.I)
LABELS = {"exact": "精确法", "heuristic": "启发式", "heuristics": "启发式", "metaheuristics": "元启发式",
          "sequential": "顺序", "simultaneous": "同步", "scale": "规模", "data type": "数据类型",
          "small": "小型", "medium": "中型", "large": "大型", "xlarge": "超大型", "extra large": "超大型",
          "reward ↑": "奖励 ↑", "feasible (%) ↑": "可行 (%) ↑", "optimality": "最优性", "rate (%) ↑": "比率 (%) ↑",
          "computation": "计算", "time (s) ↓": "时间 (s) ↓"}
NUMBER = re.compile(r"(?<!\w)[-+]?\d+\.\d+(?!\w)")


def table(page):
    """Be conservative. Mixed pages and multi-table layouts keep the PDF2zh result."""
    if page.rotation or page.first_annot or page.get_images() or page.get_links():
        return
    lines = []
    for block in page.get_text("dict", flags=0)["blocks"]:
        for line in block.get("lines", []):
            text = "".join(s["text"] for s in line["spans"]).strip()
            if not text:
                continue
            if line["dir"][1] < -0.99:
                lines.append((text, pdf.Rect(line["bbox"])))
            elif len(text) > 44 or len(text.split()) > 5:
                return
    starts = [i for i, (text, _) in enumerate(lines) if CAPTION.match(text)]
    if len(starts) != 1 or len(NUMBER.findall(page.get_text())) < 40:
        return
    cells, caption = lines[:starts[0]], lines[starts[0]:]
    if len(caption) > 10 or any(len(t) > 55 and re.search(r"[a-z]{3,}", t) for t, _ in cells):
        return
    first = caption[0][1]
    box = pdf.Rect(first)
    for text, rect in caption[1:]:
        if abs(rect.y1 - first.y1) > 8 or abs(rect.x0 - box.x1) > first.width * 0.7:
            return
        box |= rect
    if any(rect.intersects(box) for _, rect in cells):
        return
    return cells, box, " ".join(t for t, _ in caption)


def typeset(source, index, spec, translate):
    cells, box, text = spec
    match = CAPTION.match(text)
    body = translate(match[2])
    if not body or not re.search("[一-鿿]", body) or re.search(r"(?:[a-zA-Z]{2,}\s+){12}", body):
        raise ValueError("Untranslated rotated table caption")
    replacements = [(box, f"表 {match[1]}　{body.strip()}", 9)]
    for key, rect in cells:
        value = LABELS.get(key.casefold())
        if value:
            replacements.append((rect, value, min(8, rect.width * 0.82)))
    doc = pdf.open()
    doc.insert_pdf(source, from_page=index, to_page=index)
    page = doc[0]
    before = Counter(NUMBER.findall(page.get_text()))
    for rect, _, _ in replacements:
        # Inset a little so adjacent rows and cells never touch the redaction.
        page.add_redact_annot(rect + (0.6, 0.4, -0.6, -0.4), fill=False, cross_out=False)
    page.apply_redactions(images=0, graphics=0, text=0)
    for rect, value, size in replacements:
        css = f"* {{font-family: sans-serif; font-size: {size}pt; margin: 0; padding: 0; line-height: 1.12}}"
        free, _ = page.insert_htmlbox(rect, escape(value), css=css, rotate=90, scale_low=0.55)
        if free < 0:
            raise ValueError("No room for a rotated caption or label")
    if Counter(NUMBER.findall(page.get_text())) != before:
        raise ValueError("Numeric values changed on rotated table")
    return doc


def recover(source_file, result, translator):
    if not result.mono_pdf_path or not result.dual_pdf_path:
        return
    with pdf.open(source_file) as original, pdf.open(result.mono_pdf_path) as mono, pdf.open(result.dual_pdf_path) as dual:
        if not len(original) == len(mono) == len(dual):
            return
        changed = False
        for i, source in enumerate(original):
            spec = table(source)
            if not spec or spec[2] not in " ".join(mono[i].get_text().splitlines()):
                continue
            rect = source.rect
            if mono[i].rect != rect or dual[i].rect != pdf.Rect(0, 0, rect.width * 2, rect.height):
                continue
            with typeset(original, i, spec, translator) as fixed:
                for doc in (mono, dual):
                    width = doc[i].rect.width
                    doc.delete_page(i)
                    new = doc.new_page(i, width=width, height=rect.height)
                    if doc is dual:
                        new.show_pdf_page(rect, original, i)
                    new.show_pdf_page(rect + (width - rect.width, 0, width - rect.width, 0), fixed, 0)
            changed = True
        if not changed:
            return
        staged = []
        for doc in (mono, dual):
            target = Path(doc.name)
            temporary = target.with_suffix(".review.tmp")
            # insert_htmlbox can embed the same CJK font once per label.
            doc.save(temporary, garbage=4, deflate=True)
            staged.append((temporary, target))
    for temporary, target in staged:
        temporary.replace(target)
