"""Local-only recovery for the Hy-MT adapter in zotero-pdf2zh 4.3.6."""
import logging
import re

_MARKER = re.compile(r"(\{v\d+\}|</?style\b[^>]*>)")


def translate_checked(translate, text, language, glossary):
    try:
        return translate(text, language, glossary)
    except ValueError as exc:
        if str(exc) != "Hy-MT3 changed formula or style placeholders" or not _MARKER.search(text):
            raise

    # Never infer a missing formula or use a malformed translation. Preserve
    # every source marker literally, including paired styles and whitespace.
    parts = _MARKER.split(text)
    for i in range(0, len(parts), 2):
        fragment = parts[i]
        if not re.search(r"[a-zA-Z]{2}", fragment):
            continue
        body = fragment.strip()
        value = translate(body, language, glossary)
        if not value.strip() or _MARKER.search(value):
            raise ValueError("Invalid Hy-MT fragment")
        parts[i] = fragment.replace(body, value, 1)
    result = "".join(parts)
    if _MARKER.findall(result) != _MARKER.findall(text):
        raise ValueError("Hy-MT3 changed formula or style placeholders")
    logging.getLogger(__name__).info("Hy-MT3 recovered paragraph with protected formula/style markers")
    return result


_ENTRY = re.compile(r"^\s*\[(\d{1,4})\]\s*")
_YEAR = re.compile(r"\b(?:19|20)\d\d\b")
_PUBLICATION = re.compile(r"\b(?:doi|ISSN|ISBN|arXiv|IEEE|ACM|publisher|proceedings|volumes?|pages)\b", re.I)


def citation_continuations(pages):
    """Recognize dense runs of bibliographic records even if the header was in an earlier job."""
    result = set()
    for records in pages:
        starts = [(i, int(match[1])) for i, record in enumerate(records)
                  if (match := _ENTRY.match(record.unicode))]
        if len(starts) < 5 or any(b != a + 1 for (_, a), (_, b) in zip(starts, starts[1:])):
            continue
        entries = []
        for pos, (i, _) in enumerate(starts):
            end = starts[pos + 1][0] if pos + 1 < len(starts) else len(records)
            group = []
            for record in records[i:end]:
                line = record.unicode.strip()
                if record.layout_label in ("title", "heading") or line.isdecimal():
                    break
                if group and _YEAR.search(group[-1].unicode) and group[-1].unicode.endswith(".") and not _PUBLICATION.search(line):
                    break
                group.append(record)
            text = " ".join(record.unicode for record in group)
            if len(text) <= 1100 and _YEAR.search(text):
                entries.append((group, bool(_PUBLICATION.search(text))))
        if len(entries) >= 5 and sum(signal for _, signal in entries) >= 3:
            for group, _ in entries:
                result.update(id(record) for record in group)
    return result
