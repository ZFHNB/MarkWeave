import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeftRight, ArrowUpDown, ChevronLeft, ChevronRight, Expand, Minimize, Search, X } from "lucide-react";
import license from "@expo-google-fonts/noto-sans-sc/LICENSE_FONT?url";
import { readingPairs } from "./edit";
import { localRead, localWrite } from "./review";
import { drawPage, matchBook, openPDF, pageLayer, type Book, type ReadingOptions } from "./reading-render";
import { bookmark, modes, readPairs, searchPairs, zooms } from "./reading-state";
import type { LiteratureInput } from "./dialog";
import type { ReadingPair } from "./page-layout";
import "./bilingual.css";

const defaults = bookmark(null, []);
function download(name: string, content: Blob) {
  const el = document.createElement("a");
  el.download = name;
  el.href = URL.createObjectURL(content);
  el.click();
  setTimeout(() => URL.revokeObjectURL(el.href), 60000);
}
const keyFor = (book: Book) => "markweave.reading.v1." + book.fingerprint;
function mark(root: HTMLElement, pair: number) {
  if (root.dataset.mark === String(pair)) return;
  root.dataset.mark = String(pair);
  root.querySelectorAll(".mw-pair-active").forEach(n => n.classList.remove("mw-pair-active"));
  if (pair >= 0) root.querySelectorAll('[data-pair="' + pair + '"]').forEach(n => n.classList.add("mw-pair-active"));
}

export default function Bilingual({ input, signal }: { input: LiteratureInput; signal: AbortSignal }) {
  const [loaded, setLoaded] = useState<ReadingPair[]>();
  const pairs = useMemo(() => {
    const entries = (loaded ?? readingPairs(input.markdown, input.id, input.sourcePath))
      .filter(row => /\p{Script=Han}/u.test(row.text) && row.original !== row.text);
    return [...new Map(entries.map(p => [JSON.stringify(p), p])).values()];
  }, [loaded, input]);
  const [file, setFile] = useState(input.pdf);
  const [finding, setFinding] = useState(!!input.linkedPdf && !input.pdf);
  useEffect(() => {
    if (!input.linkedPdf || file) { setFinding(false); return; }
    const stop = new AbortController();
    const running = AbortSignal.any([stop.signal, signal]);
    void input.linkedPdf.load(running).then(found => {
      if (found && !running.aborted) setFile(previous => previous ?? found);
    }).catch(() => { /* The explicit file chooser remains available. */ })
      .finally(() => { if (!running.aborted) setFinding(false); });
    return () => stop.abort();
  }, [file, input.linkedPdf, signal]);
  const [book, setBook] = useState<Book>();
  const [options, setOptions] = useState<ReadingOptions>(defaults);
  const [page, setPage] = useState(0);
  const [zoom, setZoom] = useState(100);
  const [status, setStatus] = useState("");
  const [focus, setFocus] = useState(false);
  const [pending, setPending] = useState(false);
  const [split, setSplit] = useState(false);
  const [saving, setSaving] = useState(0);
  const [query, setQuery] = useState("");
  const [find, setFind] = useState(false);
  const [active, setActive] = useState(-1);
  const [pin, setPin] = useState(-1);
  const [revision, refresh] = useState(0);
  const cancel = useRef<AbortController | null>(null);
  const pages = useRef<HTMLDivElement>(null);
  const en = useRef<HTMLDivElement>(null), zh = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const cursor = useRef({ left: 0, top: 0 });
  const jump = useRef(false);
  const { mode, reverse, trim, translatedOnly, cut } = options;
  const mono = mode === "translation", vertical = mode === "vertical";
  const indices = useMemo(() => book?.pages.flatMap((lines, i) => translatedOnly && !lines.length ? [] : [i]) ?? [],
    [book, translatedOnly]);
  const where = indices.indexOf(page);
  const hits = useMemo(() => book ? searchPairs(book.pages, pairs, query) : [], [book, query, pairs]);
  const missed = book ? pairs.filter((_, i) => !book.mapped.has(i)) : [];

  useEffect(() => {
    setBook(undefined);
    setStatus("");
    setActive(-1); setPin(-1); setQuery(""); setFind(false);
    if (!file || !pairs.length) return;
    const stop = new AbortController(), running = AbortSignal.any([stop.signal, signal]);
    let task: ReturnType<typeof openPDF> | undefined;
    setStatus("正在本机读取 PDF…");
    void (async () => {
      const data = new Uint8Array(await file.file.arrayBuffer());
      running.throwIfAborted();
      task = openPDF(data);
      const result = await matchBook(await task.promise, pairs, running, setStatus);
      running.throwIfAborted();
      if (result.mapped.size && !loaded && file !== input.pdf && file.file instanceof File) {
        input.linkedPdf?.remember(file.file);
      }
      const previous = localRead<Partial<ReturnType<typeof bookmark>> | null>(keyFor(result), null);
      const saved = bookmark(previous, result.pages);
      if (!previous && window.matchMedia("(max-width: 680px)").matches) saved.mode = "vertical";
      setOptions(saved); setZoom(saved.zoom); setPage(saved.page);
      cursor.current = { top: saved.top, left: saved.left };
      setBook(result);
      setStatus(result.mapped.size ? "" : "未找到对应段落。请核对 PDF 版本，扫描件需先取得文字层。");
    })().catch(() => { if (!running.aborted) setStatus("无法读取 PDF，请检查文件和密码保护。"); });
    return () => { stop.abort(); cancel.current?.abort(); void task?.destroy(); };
  }, [file, pairs, signal, input, loaded]);

  // The bookmark only contains geometry and reading position. Desktop
  // keeps a manually corrected file path separately, scoped to the note.
  useEffect(() => {
    if (!book) return;
    const root = pages.current;
    let timer = 0;
    const save = () => localWrite(keyFor(book), { ...options, zoom, page, ...cursor.current });
    const schedule = () => { clearTimeout(timer); timer = window.setTimeout(save, 200); };
    root?.addEventListener("scroll", schedule, true);
    return () => { clearTimeout(timer); root?.removeEventListener("scroll", schedule, true); save(); };
  }, [book, options, zoom, page]);

  useEffect(() => {
    if (!book) return;
    const stop = new AbortController();
    setPending(true);
    void drawPage(book, page, { mode, trim, cut, reverse: false, translatedOnly: false }, stop.signal).then(spread => {
      if (stop.signal.aborted) return;
      const { original, translated, view, english, chinese } = spread;
      en.current?.replaceChildren(pageLayer(original, english, view, page));
      zh.current?.replaceChildren(pageLayer(translated, chinese, view, page));
      if (pages.current) delete pages.current.dataset.mark;
      setSplit(view.divided);
      refresh(n => n + 1);
      setPending(false);
    }).catch(() => {
      if (!stop.signal.aborted) {
        en.current?.replaceChildren(); zh.current?.replaceChildren();
        setStatus("本页渲染失败，可切换至其他页面。"); setPending(false);
      }
    });
    return () => stop.abort();
  }, [book, page, mode, trim, cut]);

  function position() {
    for (const node of [en.current, zh.current]) if (node) {
      node.scrollTo(cursor.current.left * node.scrollWidth, cursor.current.top * node.scrollHeight);
    }
  }
  useLayoutEffect(() => {
    if (pending || !pages.current) return;
    mark(pages.current, pin);
    if (pin >= 0 && jump.current) {
      const row = zh.current?.querySelector('[data-pair="' + pin + '"]');
      if (row && zh.current) {
        const pane = zh.current, line = row.getBoundingClientRect(), rect = pane.getBoundingClientRect();
        cursor.current = {
          top: Math.max(0, (line.top - rect.top + pane.scrollTop - pane.clientHeight * 0.28) / pane.scrollHeight),
          left: Math.max(0, (line.left - rect.left + pane.scrollLeft - pane.clientWidth * 0.12) / pane.scrollWidth),
        };
        jump.current = false;
      }
    }
    position();
  }, [revision, zoom, focus, pin, pending, reverse, active, find]);

  useEffect(() => {
    const node = pages.current;
    if (!book || !node) return;
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      const pane = (e.target as Element).closest<HTMLDivElement>(".mw-bilingual-pages > div");
      const next = zooms[zooms.indexOf(zoom) + (e.deltaY < 0 ? 1 : -1)];
      if (!next || !pane || pending) return;
      const y = e.clientY - pane.getBoundingClientRect().top;
      const x = e.clientX - pane.getBoundingClientRect().left;
      const ratio = next / zoom;
      cursor.current = {
        top: Math.max(0, (pane.scrollTop + y - y / ratio) / pane.scrollHeight),
        left: Math.max(0, (pane.scrollLeft + x - x / ratio) / pane.scrollWidth),
      };
      setZoom(next);
    }
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [book, zoom, pending]);

  function sync(from: HTMLDivElement, to: HTMLDivElement | null) {
    if (pending || !from.scrollWidth || !from.scrollHeight) return;
    cursor.current = { left: from.scrollLeft / from.scrollWidth, top: from.scrollTop / from.scrollHeight };
    if (!mono && to && (Math.abs(to.scrollLeft - from.scrollLeft) > 0.5 || Math.abs(to.scrollTop - from.scrollTop) > 0.5)) {
      to.scrollTo(from.scrollLeft, from.scrollTop);
    }
  }
  function go(n: number, pair = -1) {
    if (!book || !indices.includes(n)) return;
    if (page !== n) { setPending(true); cursor.current = { left: 0, top: 0 }; }
    jump.current = pair >= 0;
    setPin(pair); setPage(n);
    if (pair === -1) setActive(-1);
    if (page === n && pair >= 0) refresh(r => r + 1);
  }
  function findNext(step: number) {
    if (!hits.length) return;
    const index = active < 0 ? (step > 0 ? 0 : hits.length - 1) : (active + step + hits.length) % hits.length;
    setActive(index);
    go(hits[index].index, hits[index].pair);
  }
  function showSearch() {
    setFind(true);
    requestAnimationFrame(() => { search.current?.focus(); search.current?.select(); });
  }
  function closeSearch() {
    setFind(false); setQuery(""); setActive(-1); setPin(-1);
  }
  useEffect(() => {
    if (!book) return;
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") showSearch();
      else if (event.key === "Escape" && (find || focus || pin >= 0)) {
        if (find) closeSearch(); else if (pin >= 0) setPin(-1); else setFocus(false);
      } else {
        if (event.ctrlKey || event.metaKey || event.altKey || (event.target as Element)?.closest?.("input,select,textarea")) return;
        if (event.key === "ArrowLeft") go(indices[where - 1]);
        else if (event.key === "ArrowRight") go(indices[where + 1]);
        else return;
      }
      event.preventDefault(); event.stopImmediatePropagation();
    }
    window.addEventListener("keydown", shortcut, true);
    return () => window.removeEventListener("keydown", shortcut, true);
  });

  async function save() {
    if (!file || !book || !indices.length || cancel.current) return;
    const task = new AbortController();
    cancel.current = task;
    const running = AbortSignal.any([task.signal, signal]);
    setStatus(""); setSaving(1);
    try {
      const { exportBook } = await import("./reading-export");
      running.throwIfAborted();
      const result = await exportBook(book, file.file, options, indices, running, setSaving);
      running.throwIfAborted();
      const suffix = mono ? (cut ? "单栏译页" : "中文译页") : mode === "columns" ? "单栏对照" : vertical ? "双语交替" : "双语对照";
      download(file.name.replace(/\.pdf$/i, "") + "-" + suffix + ".pdf", result);
    } catch (error) {
      if (!running.aborted) {
        console.error("PDF export", error);
        setStatus("导出未完成，请检查本机字体资源、可用内存及原文件。");
      }
    } finally { cancel.current = null; if (!signal.aborted) setSaving(0); }
  }
  async function loadFiles(files: File[]) {
    if (!files.length) return;
    const pdf = files.find(f => /\.pdf$/i.test(f.name));
    const rows = files.find(f => /\.json$/i.test(f.name));
    if (files.length !== Number(!!pdf) + Number(!!rows)) {
      setStatus("请选择一份 PDF、一份原译段落 JSON，或同时选择两份文件。");
      return;
    }
    try {
      if (rows) {
        if (rows.size > 16 * 1024 * 1024) throw Error();
        const records = readPairs(await rows.text());
        if (!records.some(r => /\p{Script=Han}/u.test(r.text))) throw Error();
        if (signal.aborted) return;
        setLoaded(records);
      }
      if (pdf) setFile({ name: pdf.name, file: pdf });
    } catch { setStatus("请选择由双语阅读器导出的原译段落 JSON，最大 16 MiB。"); }
  }
  function choose(e: React.ChangeEvent<HTMLInputElement>) {
    void loadFiles(Array.from(e.target.files ?? []));
    e.target.value = "";
  }
  const getPair = (target: EventTarget) => Number((target as Element).closest?.("[data-pair]")?.getAttribute("data-pair") ?? -1);
  return <section className={"mw-bilingual" + (focus ? " is-focus" : "") + (book ? " has-book" : "")}>
    <div className="mw-lit-row mw-pdf-files">
      <label className="ty-btn mw-lit-file" title="可同时选择 PDF 和原译段落 JSON">{file ? "更换 PDF" : "选择原始 PDF"}
        <input type="file" multiple disabled={!!saving} accept=".pdf,application/pdf,.json" aria-label="选择对照 PDF" onChange={choose}/></label>
      <label className="ty-btn mw-lit-file">{loaded ? "更换译段" : "载入译段"}<input type="file" disabled={!!saving} accept=".json"
        aria-label="载入原译段落" onChange={choose}/></label>
      <span className="mw-lit-title mw-lit-grow" title={file?.name}>{file?.name || (finding ? "正在查找关联的 PDF…" : "选择对应的英文 PDF")}</span>
      <small>{book ? "已匹配 " + book.mapped.size + " / " + pairs.length + " 段" : pairs.length ? "可用译段 " + pairs.length : "等待译段"} · 仅在本机处理</small>
      {!!pairs.length && <button className="ty-btn" title="保存原文片段和译文。包含论文文字，请妥善保管。" onClick={() =>
        download((file?.name || input.title).replace(/\.[^.]+$/, "") + "-原译段落.json",
          new Blob([JSON.stringify({ format: "markweave-reading-v1", pairs })], { type: "application/json" }))}>保存译段</button>}
    </div>
    {!book && !status && !finding && <div className="mw-pdf-hint">
      <strong>{file ? "已载入原始 PDF" : pairs.length ? "已找到本地译文" : "准备原文和译文"}</strong>
      <p>{file ? "这篇笔记暂无可用译段。请打开已有翻译记录的笔记，或直接载入原译段落 JSON。" :
        pairs.length ? "请选择对应的英文 PDF，自动匹配原文位置。未匹配区域保留原貌。" :
          "打开有本机译段的英文笔记或已关联的译文，也可直接载入原译段落 JSON 和对应的英文 PDF。"}</p>
      {!file && !loaded && input.linkedPdf && input.sourcePath &&
        <p>未找到关联的 PDF。选定原文并成功匹配后，会在本机记住此笔记的 PDF 路径。</p>}
      <small>{!file && "点「选择原始 PDF」可同时选中带文字层的 PDF 和原译段落 JSON。"}译段文件包含论文文字，仅供本次阅读。</small>
    </div>}
    {status && <small role="status">{status}</small>}
    {book && <>
      <div className="mw-lit-row mw-reader-tools">
        <div className="mw-reader-group">
          <button className="ty-btn" aria-label="上一页" title="上一页（←）" disabled={where <= 0} onClick={() => go(indices[where - 1])}><ChevronLeft/>上一页</button>
          <select aria-label="对照页码" value={page} onChange={e => go(Number(e.target.value))}>
            {indices.map(i => <option key={i} value={i}>{i + 1} / {book.pages.length}</option>)}
          </select>
          <button className="ty-btn" aria-label="下一页" title="下一页（→）" disabled={where >= indices.length - 1} onClick={() => go(indices[where + 1])}>下一页<ChevronRight/></button>
        </div>
        <div className="mw-reader-group">
          <select aria-label="对照布局" value={mode} disabled={!!saving} onChange={e => {
            setOptions({ ...options, mode: e.target.value as ReadingOptions["mode"] });
            jump.current = pin >= 0;
          }}>
            {Object.entries(modes).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
          {!mono && <button aria-label="原译互换" aria-pressed={reverse} title="原译互换" className="ty-btn" disabled={!!saving}
            onClick={() => setOptions({ ...options, reverse: !reverse })}>{vertical ? <ArrowUpDown/> : <ArrowLeftRight/>}</button>}
          <select aria-label="双栏缩放" value={zoom} onChange={e => setZoom(Number(e.target.value))}>
            {zooms.map(z => <option key={z} value={z}>{z === 100 ? "适合宽度" : z + "%"}</option>)}
          </select>
        </div>
        {(mono || vertical) && <label className="mw-lit-check"><input type="checkbox" checked={cut} disabled={!!saving}
          onChange={e => { setOptions({ ...options, cut: e.target.checked }); jump.current = pin >= 0; }}/>按栏展开</label>}
        <label className="mw-lit-check"><input type="checkbox" checked={trim} disabled={!!saving}
          onChange={e => { setOptions({ ...options, trim: e.target.checked }); jump.current = pin >= 0; }}/>裁白边</label>
        <label className="mw-lit-check"><input type="checkbox" checked={translatedOnly} disabled={!book.mapped.size || !!saving}
          onChange={e => {
            const enabled = e.target.checked;
            setOptions({ ...options, translatedOnly: enabled });
            if (enabled && !book.pages[page].length) go(book.pages.findIndex(p => p.length > 0));
          }}/>跳过无译文页</label>
        <span className="mw-lit-grow"/>
        <button className="ty-btn" title="查找原译段落（Ctrl+F）" aria-label="查找原译段落" onClick={() => find ? closeSearch() : showSearch()}><Search/></button>
        <button className="ty-btn" title={focus ? "退出专注" : "专注阅读"} aria-label={focus ? "退出专注" : "专注阅读"} onClick={() => setFocus(!focus)}>
          {focus ? <Minimize/> : <Expand/>}</button>
        {saving ? <button className="ty-btn" onClick={() => cancel.current?.abort()}>取消导出 · {saving}/{indices.length}</button>
          : <button className="ty-btn ty-btn-primary" disabled={!book.mapped.size || pending}
            title={"导出 " + indices.length + " 个源页" + (vertical ? "，原译交替分页" : "，沿用当前版式与顺序")}
            onClick={() => void save()}>{mono ? "导出译文 PDF" : "导出双语 PDF"}</button>}
      </div>
      {find && <div className="mw-lit-row mw-reader-search">
        <input ref={search} type="search" aria-label="在原文或译文中查找" placeholder="查找已匹配的原文或译文" value={query}
          onChange={e => { setQuery(e.target.value); setActive(-1); setPin(-1); }}
          onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); findNext(e.shiftKey ? -1 : 1); } }}/>
        <small>{active + 1} / {hits.length}</small>
        <button className="ty-btn" disabled={!hits.length} onClick={() => findNext(-1)}>上一处</button>
        <button className="ty-btn" disabled={!hits.length} onClick={() => findNext(1)}>下一处</button>
        <button className="ty-btn" aria-label="关闭查找" onClick={closeSearch}><X/></button>
      </div>}
      <div ref={pages} className="mw-bilingual-pages" data-mode={mode} data-reverse={reverse} aria-busy={pending}
        style={{ "--mw-pdf-zoom": zoom + "%" } as React.CSSProperties}
        onPointerOver={e => { const id = getPair(e.target); mark(e.currentTarget, id < 0 ? pin : id); }}
        onPointerLeave={e => mark(e.currentTarget, pin)}
        onClick={e => {
          if (window.getSelection()?.isCollapsed === false) return;
          const id = getPair(e.target);
          setPin(id === pin ? -1 : id);
        }}>
        <div ref={en} tabIndex={0} aria-label="英文原页" onScroll={e => sync(e.currentTarget, zh.current)}/>
        <div ref={zh} tabIndex={0} aria-label="中文对照页" onScroll={e => sync(e.currentTarget, en.current)}/>
      </div>
      <div className="mw-lit-row mw-reader-foot">
        <small>{pending ? "正在排版…" : split ? "按栏阅读 · 先左栏后右栏" : mode === "columns" ? "本页保留通栏" : modes[mode]}
          {" · "}{!book.pages[page].length ? "本页无匹配译段，保留原文" : mono ? "中文译页" :
            (reverse ? "译文" : "原文") + (vertical ? " 在上" : " 在左")}</small>
        <span className="mw-lit-grow"/>
        <small>{pin >= 0 ? "已定位同一段 · 按 Esc 取消" : "悬停对照，单击固定，拖选复制"}</small>
        <a href={license} download="NotoSansSC-OFL.txt" title="Noto Sans SC 字体授权">字体许可</a>
      </div>
      {missed.length > 0 && !focus && <details><summary>未对齐的译文 · {missed.length} 段</summary>
        {missed.map((p,i) => <p key={i}><small lang="en">{p.original}</small><br/>{p.text}</p>)}
      </details>}
    </>}
  </section>;
}
