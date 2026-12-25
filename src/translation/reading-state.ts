import type { PageLine, ReadingPair } from "./page-layout";
import type { ReadingOptions } from "./reading-render";

interface Bookmark extends ReadingOptions { page: number; zoom: number; top: number; left: number }
export const modes = { columns: "单栏对照", spread: "原页对照", vertical: "上下对照", translation: "仅看译页" };
export const zooms = [75, 90, 100, 110, 125, 150, 175, 200, 250, 300];
export function bookmark(value: Partial<Bookmark> | null, pages: PageLine[][]): Bookmark {
  const translatedOnly = value?.translatedOnly === true && pages.some(p => p.length > 0);
  // Start with the first pair rather than an untranslated conference cover.
  // A saved position always wins, including a deliberate return to the cover.
  const page = value?.page ?? Math.max(0, pages.findIndex(p => p.length));
  const clamp = (n: number | undefined) => Number.isFinite(n) ? Math.max(0, Math.min(1, n!)) : 0;
  return {
    mode: value?.mode && Object.hasOwn(modes, value.mode) ? value.mode : "columns",
    reverse: value?.reverse === true, trim: value?.trim !== false, cut: value?.cut !== false,
    page: Number.isInteger(page) && pages[page] && (!translatedOnly || pages[page].length) ? page :
      translatedOnly ? pages.findIndex(p => p.length) : 0,
    zoom: zooms.includes(value?.zoom ?? 0) ? value!.zoom! : 100, translatedOnly,
    top: clamp(value?.top), left: clamp(value?.left),
  };
}

export function searchPairs(pages: PageLine[][], pairs: ReadingPair[], query: string) {
  const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, "");
  const target = normalize(query);
  if (!target) return [];
  const matches = new Set<number>();
  pairs.forEach(({ original, text }, i) => {
    if (normalize(original).includes(target) || normalize(text).includes(target)) matches.add(i);
  });
  return pages.flatMap((page, index) => {
    // Translation records can have masked quantities. Include the actual
    // PDF text too, so values such as "212GBps" remain searchable.
    const originals = new Map<number, string>();
    for (const line of page) {
      originals.set(line.pair, (originals.get(line.pair) ?? "") + line.text);
    }
    const ids = [...originals.keys()].filter(i => matches.has(i) || normalize(originals.get(i)!).includes(target));
    return ids.map(pair => ({ index, pair }));
  });
}

export function readPairs(data: string): ReadingPair[] {
  const { format, pairs } = JSON.parse(data);
  if (format !== "markweave-reading-v1" || !Array.isArray(pairs) || !pairs.length || pairs.length > 10000) {
    throw new Error("无效的原译段落文件");
  }
  return pairs.map(pair => {
    if (!pair || [pair.original, pair.text].some(v => typeof v !== "string" || !v.trim() || v.length > 32000)) {
      throw new Error("段落内容无效");
    }
    return { original: pair.original, text: pair.text };
  });
}
