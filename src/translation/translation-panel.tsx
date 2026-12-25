import { useEffect, useMemo, useRef, useState } from "react";
import { numberedReferences, suspiciousTableLines, type Lock } from "./document";
import type { Meter } from "./meter";
import { TermCandidates } from "./term-candidates";
import { parseGlossary } from "./terms";
import { articleGuides, maxArticleTypeLength } from "./article";
import { runTranslation, translated, translationDraft, translationOutput, type TranslationPlan } from "./job";
import { translator, type Connection } from "./client";
import { translateSegment } from "./protocol";
import { saveAlignment } from "./edit";
import {
  localRead, localWrite, prepareReview, readDraft, remember, resultFor, retainedEnglish, reviewReason, ruleFor,
  type Correction, type Draft, type Entry, type Progress, type Scope,
} from "./review";

interface Props {
  source: string;
  storageKey: string;
  paperKey: string;
  localHints: string[];
  connection?: Connection;
  modelLabel?: string;
  signal: AbortSignal;
  onBusy: (busy: boolean) => void;
  onCreate: (markdown: string) => string | void;
  onDownload: (markdown: string, draft?: boolean) => void;
  onBackground?: (plan: TranslationPlan) => void;
  compact?: boolean;
  meter?: Meter;
}

const domainKey = "markweave.translation.domain.v1";

function RejectedReply({ text }: { text: string }) {
  return <details className="mw-lit-rejected">
    <summary>查看模型返回（未采纳）</summary>
    <small>仅供排查。数字、公式和术语仍用标记表示，分段请求中的编号分别计算。请勿直接复制为译文。</small>
    <textarea readOnly aria-label="未采纳的模型返回" value={text}/>
  </details>;
}

function FailedReview({ entry, item, accept, retry, allowed }: {
  entry: Entry; item: Progress; accept: (entry: Entry, text: string) => void;
  retry: () => void; allowed: boolean;
}) {
  const [text, setText] = useState(item.suggestion ?? "");
  return <>
    <small>{reviewReason(item)}。{item.suggestion ? "核实并修订后再确认。" : "可补译或单独重试，无需翻译的名称可保留原文。"}</small>
    <label>英文原文<textarea lang="en" readOnly value={entry.part.source}/></label>
    {item.rejected && <RejectedReply text={item.rejected}/>}
    <label>中文校订稿<textarea placeholder="填写本段译文" value={text} onChange={e => setText(e.target.value)}/></label>
    <div className="mw-lit-row">
      <button type="button" className="ty-btn" disabled={!text.trim()}
        onClick={() => accept(entry, text.trim())}>确认本段译文</button>
      <button type="button" className="ty-btn" onClick={() => accept(entry, entry.part.source)}>保留原文</button>
      <button type="button" className="ty-btn" disabled={!allowed} onClick={retry} title="请先在下方确认送译范围">仅重试本段</button>
    </div>
  </>;
}

export function TranslationPanel({ source, storageKey, paperKey, localHints, connection, modelLabel, signal, onBusy, onCreate, onDownload, onBackground, compact, meter }: Props) {
  const [draft, setDraft] = useState(() => {
    const saved = readDraft(storageKey);
    // Use the same genre for selections and the whole paper. Keep their text and progress separate.
    saved.options.articleType = localRead(paperKey + ".articleType", saved.options.articleType ?? "");
    return saved;
  });
  const [custom, setCustom] = useState(() => !!draft.options.articleType && !articleGuides.has(draft.options.articleType));
  const [paper, setPaper] = useState(() => localRead<Correction[]>(paperKey, []));
  const [domain, setDomain] = useState(() => localRead<Correction[]>(domainKey, []));
  const [position, setPosition] = useState(0);
  const [message, setMessage] = useState("");
  const [saveError, setSaveError] = useState(false);
  const [consent, setConsent] = useState(false);
  const [retainedConsent, setRetainedConsent] = useState(false);
  const [scope, setScope] = useState<Scope>("one");
  const [running, setRunning] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const { options, corrections, progress } = draft;
  const suspectLines = useMemo(() => suspiciousTableLines(source), [source]);
  const review = useMemo(() => prepareReview(source, options, [...domain, ...paper, ...corrections], localHints),
    [source, options, domain, paper, corrections, localHints]);
  const { entries } = review;
  const index = Math.min(position, entries.length - 1);
  const current = entries[index];
  // Rechecking a legacy response can entail splitting a whole paragraph.
  // Resolve each entry just once when the source or progress changes.
  const results = useMemo(() => new Map(entries.map(e => [e,resultFor(e,progress)])), [entries,progress]);
  const retained = useMemo(() => entries.flatMap(e => retainedEnglish(e, results.get(e))), [entries,results]);
  const result = results.get(current);
  const done = entries.filter(e => {
    const item = results.get(e);
    return item && !item.failed && item.text.trim();
  }).length;
  const recovered = entries.filter(e => results.get(e)?.recovered).length;
  const kept = entries.filter(e => {
    const item = results.get(e);
    return item && !item.failed && item.text === e.part.source && (item.manual || e.part.task?.verbatim);
  }).length;
  const needsReview = entries.filter(e => {
    const result = results.get(e);
    return result && (result.review || !result.text.trim());
  });
  const [failedKey, setFailedKey] = useState("");
  const failed = needsReview.filter(e => results.get(e)?.failed || !results.get(e)?.text.trim());
  const notices = needsReview.filter(e => {
    const item = results.get(e);
    return !item?.failed && item?.issues?.length;
  });
  const partial = entries.filter(e => results.get(e)?.interrupted);
  const started = done > kept || failed.length > 0 || partial.length > 0;
  const failedEntry = failed.find(e => e.key === failedKey) ?? failed[0];
  const complete = done > 0 && done === entries.length;
  const terms = current?.part.locks.filter(l => !l.literal) ?? [];
  const context = options.context?.trim() || "";
  const articleType = options.articleType ?? "";
  const target = connection ? new URL(connection.url).host + " 和其模型服务" : modelLabel;
  const saveOnly = complete && !!onBackground;
  const canTranslate = !!target && consent && (!custom || !!articleType.trim());
  const repair = failed.some(e => !results.get(e)?.manual) && !running;
  const showRepairFirst = compact && repair;
  const glossary = options.glossary;
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { setConsent(false); }, [target]);
  useEffect(() => { if (compact) setConsent(false); }, [compact, source]);
  useEffect(() => { setRetainedConsent(false); }, [target, source, options, corrections, domain, paper, progress]);

  function update(next: Draft) {
    setDraft(next);
    setSaveError(!localWrite(storageKey, next));
  }
  function setArticleType(value: string) {
    setConsent(false);
    update({ ...draft, options: { ...options, articleType: value } });
    if (!localWrite(paperKey + ".articleType", value)) setSaveError(true);
    setMessage(Object.keys(progress).length ? "文章类型已更新。继续翻译会重译受影响的段落，人工校订会保留。" : "");
  }
  function correct(lock: Lock, value: string) {
    if (!value.trim() || value.trim() === lock.target) return;
    const range = lock.review || (scope === "domain" && !context) ? "one" : scope;
    setConsent(false);
    const rule = ruleFor(current.part, lock, value, range, context);
    if (range === "domain") {
      const next = [...domain, rule];
      setDomain(next);
      setSaveError(!localWrite(domainKey, next));
    } else if (range === "paper") {
      const next = [...paper, rule];
      setPaper(next);
      setSaveError(!localWrite(paperKey, next));
    } else update({ ...draft, corrections: [...corrections, rule] });
    setMessage("译法已更新。续译时只处理受影响的段落，手工校订会保留。");
  }

  async function loadCSV(file: File) {
    try {
      if (file.size > 1024 * 1024) throw new Error("术语表上限为 1 MiB");
      const glossary = parseGlossary(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()));
      if (signal.aborted) return;
      setConsent(false);
      update({ ...draft, options: { ...options, glossary } });
      setMessage(`已在本机导入 ${glossary.length} 条术语`);
    } catch (e) { setMessage(e instanceof Error ? e.message : "无法读取 CSV"); }
  }

  async function start(only?: Entry) {
    if (controller.current || (!canTranslate && (only || !saveOnly))) return;
    const snapshot = { ...draft, progress: { ...progress } };
    if (!only && onBackground) {
      onBackground({ review, draft: snapshot, storageKey, request: saveOnly ? null : translator(connection) });
      return;
    }
    const stop = new AbortController();
    controller.current = stop;
    const cancel = AbortSignal.any([signal, stop.signal]);
    setRunning(true);
    onBusy(true);
    try {
      setMessage("正在准备翻译…");
      const request = await translator(connection, meter);
      await runTranslation({ review, draft: snapshot, request, signal: cancel, only,
        onProgress(i) {
          setPosition(i);
          setMessage(`已处理第 ${i + 1} 段，共 ${entries.length} 段`);
          update({ ...snapshot, progress: { ...snapshot.progress } });
        } });
      const missing = entries.filter(e => !translated(e, snapshot.progress)).length;
      setMessage(missing ? `还有 ${missing} 段未完成，可一次补译剩余内容。` : "本次翻译完成。请先核对标注的段落，再另存译文。");
    } catch (e) {
      if (!signal.aborted) setMessage(cancel.aborted ? "已暂停。再次开始将从未完成的段落继续。" : e instanceof Error ? e.message : "翻译已暂停");
    } finally {
      controller.current = null;
      if (!signal.aborted) { setRunning(false); onBusy(false); }
    }
  }

  async function repairRetained() {
    if (!retainedConsent || !target || !retained.length || controller.current) return;
    const stop = new AbortController();
    controller.current = stop;
    const cancel = AbortSignal.any([signal, stop.signal]);
    setRunning(true);
    onBusy(true);
    let count = 0;
    const saved = { ...progress };
    try {
      const request = await translator(connection, meter);
      // Right-to-left offsets keep earlier spans valid after each change.
      for (const { entry, piece, offset } of retained) {
        const prior = saved[entry.key];
        if (prior.text.slice(offset, offset + piece.source.length) !== piece.source) continue;
        const next = await translateSegment(piece, request, cancel);
        cancel.throwIfAborted();
        if (next.failed || !next.text.trim() || next.text === piece.source) continue;
        const text = prior.text.slice(0, offset) + next.text + prior.text.slice(offset + piece.source.length);
        saved[entry.key] = { ...prior, text, review: prior.review || next.review };
        update({ ...draft, progress: { ...saved } });
        count++;
      }
      setMessage("已补译 " + count + " 处。未通过校验的原句保持不变。");
    } catch (error) {
      if (!signal.aborted) setMessage(cancel.aborted ? "已暂停补译。" : error instanceof Error ? error.message : "补译已暂停。");
    } finally {
      controller.current = null;
      if (!signal.aborted) { setRunning(false); setRetainedConsent(false); onBusy(false); }
    }
  }
  function edit(entry: Entry, text: string) {
    const result = remember(entry, { text, manual: true, review: false });
    update({ ...draft, progress: { ...progress, [entry.key]: result } });
  }
  function output() {
    return translationOutput(review, progress)!;
  }
  function createTranslation() {
    const id = onCreate(output());
    if (id) saveAlignment(id, { review, draft });
  }
  const consentRow = saveOnly ? <small>所有段落已完成，保存时不会发送模型请求。</small> : target ? <label className="mw-lit-check">
    <input type="checkbox" disabled={running} checked={consent} onChange={e => setConsent(e.target.checked)} />
    同意将待译段落、文章类型、专业方向及匹配术语发送至 {target}。可能产生费用。
  </label> : <small>请点「模型设置」，选择 OpenAI 兼容模型并保存。翻译可直接使用该接口。</small>;
  const mainAction = running ? <button className="ty-btn" onClick={() => controller.current?.abort()}>暂停翻译</button> :
    <button className="ty-btn ty-btn-primary" disabled={complete ? !saveOnly : !canTranslate} onClick={() => void start()}>
      {repair ? "自动补译剩余 " + (entries.length - done) + " 段"
        : onBackground ? (complete ? "保存并打开译文" : started ? "继续全文翻译" : "开始全文翻译")
        : complete ? "已完成" : started ? "继续翻译" : "开始翻译"}</button>;
  return <>
    <fieldset disabled={running} className="mw-lit-row mw-lit-article">
      <label>文章类型
        <select aria-label="文章类型" value={custom ? "custom" : articleType} onChange={e => {
          const choice = e.target.value;
          setCustom(choice === "custom");
          setArticleType(choice === "custom" ? "" : choice);
        }}>
          <option value="">根据原文判断</option>
          {Array.from(articleGuides.keys(), name => <option key={name}>{name}</option>)}
          <option value="custom">自定义…</option>
        </select>
      </label>
      {custom && <label className="mw-lit-grow">自定义文章类型
        <input aria-label="自定义文章类型" placeholder="例如  专利说明书" maxLength={maxArticleTypeLength}
          value={articleType} onChange={e => setArticleType(e.target.value)}/>
      </label>}
      <label className="mw-lit-grow">专业方向（可选）
        <input aria-label="专业方向" placeholder="例如  自然语言处理、材料力学" maxLength={240} value={options.context ?? ""}
          onChange={e => {
            setConsent(false);
            update({ ...draft, options: { ...options, context: e.target.value } });
            setMessage("");
          }}/>
      </label>
      <label className="mw-lit-check"><input type="checkbox" checked={!!options.abbreviations}
        onChange={e => {
          setConsent(false);
          update({ ...draft, options: { ...options, abbreviations: e.target.checked } });
        }}/>锁定英文缩写</label>
      {numberedReferences.test(source) && <label className="mw-lit-check">
        <input type="checkbox" checked={!!options.translateReferences} onChange={e => {
          update({ ...draft, options: { ...options, translateReferences: e.target.checked } });
          setConsent(false);
        }}/>翻译参考文献条目</label>}
      <label className="ty-btn mw-lit-file">导入术语 CSV
        <input aria-label="导入术语表" type="file" accept=".csv" onChange={e => {
          const file = e.target.files?.[0]; e.target.value = ""; if (file) void loadCSV(file);
        }}/>
      </label>
      {glossary && <button className="ty-btn" onClick={() => {
        setConsent(false);
        update({ ...draft, options: { ...options, glossary: undefined } });
      }}>移除 {glossary.length} 条</button>}
    </fieldset>
    <small className="mw-lit-guide">{custom ? "按自定义文体选择术语、缩写和行文风格。" :
      articleGuides.get(articleType)?.summary ?? "文章类型决定行文风格，专业方向和原文语境帮助区分多义词。"}</small>
    <TermCandidates key={storageKey} source={source} glossary={glossary ?? []} disabled={running}
      onSubject={subject => {
        setConsent(false);
        update({ ...draft, options: { ...options, context: subject } });
      }}
      onAdd={row => {
        setConsent(false);
        update({ ...draft, options: { ...options, glossary: [...(glossary ?? []), row] } });
        setMessage("已添加到本机术语表。续译时保留人工校订。");
      }}/>
    {!!suspectLines.length && <small className="mw-lit-guide" role="status">
      原文第 {suspectLines.slice(0, 5).join("、")}{suspectLines.length > 5 ? " 等" : ""} 行的表格单元格包含多组相邻数值，可能有行被合并。请对照原文核对。
    </small>}
    {current ? <>
      {compact ? <small>可译 {entries.length} 段{done > 0 && ` · 已完成 ${done} 段`}{kept > 0 && `（含原样保留 ${kept} 段）`}</small> : <>
      <div className="mw-lit-row">
        <button className="ty-btn" disabled={running || !index} onClick={() => setPosition(index - 1)}>上一段</button>
        <span>{index + 1} / {entries.length}</span>
        <button className="ty-btn" disabled={running || index + 1 === entries.length} onClick={() => setPosition(index + 1)}>下一段</button>
        <progress value={done} max={entries.length} aria-label="翻译进度" className="mw-lit-grow" />
        <span>已完成 {done} 段{kept > 0 && `（含原样保留 ${kept} 段）`}</span>
        {!!needsReview.length && <button className="ty-btn mw-lit-review" disabled={running}
          onClick={() => setPosition(entries.indexOf(needsReview.find(e => e.part.start > current.part.start) ?? needsReview[0]))}>
          待复核 {needsReview.length}
        </button>}
      </div>
      <div className="mw-lit-comparison">
        <label>英文原文<textarea lang="en" readOnly value={current.part.source}/></label>
        <label>简体中文{result?.manual ? " · 已人工校订" : result?.interrupted ? " · 等待续译" : result?.failed ? " · 校验失败，待确认" : result?.review ? " · 待复核"
          : result?.recovered ? " · 本机复检通过" : current.part.task?.verbatim && result?.text === current.part.source ? " · 已保留原文" : ""}
          {(result?.failed || !!result?.issues?.length) && <small className="mw-lit-review">{reviewReason(result)}。{result.failed && result.suggestion ? "以下候选稿尚未采纳。" : ""}</small>}
          <textarea placeholder="译文将在这里显示，可直接校订" disabled={running} value={result?.suggestion ?? (result?.failed ? "" : result?.text ?? "")}
            onChange={e => edit(current, e.target.value)} />
        </label>
      </div>
      {result?.failed && result.rejected && <RejectedReply text={result.rejected}/>}
      {!!terms.length && <fieldset className="mw-lit-terms" disabled={running}>
        <div className="mw-lit-row"><strong>本段术语</strong>
          <select aria-label="修改译法的范围" value={scope} onChange={e => setScope(e.target.value as Scope)}>
            <option value="one">仅此处</option><option value="paper">本篇同义项</option>
            <option value="domain" disabled={!context}>同一学科与义项</option>
          </select>
          <small>词义未定时仅修改此处。CSV 使用 source,target 两列。</small>
        </div>
        <div className="mw-lit-term-list">{terms.map(lock =>
          <label key={current.key + lock.id + lock.target} className={lock.review ? "mw-lit-review" : ""}>
            <span>{lock.source} <small>· {lock.sense} · 第 {lock.start + 1} 字符</small></span>
            <input aria-label={lock.source + " " + lock.sense} defaultValue={lock.target} maxLength={100}
              onBlur={e => { if (e.target.value.trim()) correct(lock, e.target.value); else e.target.value = lock.target; }}
              onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}/>
          </label>)}</div>
      </fieldset>}
      </>}
      {retained.length > 0 && <details className="mw-lit-failed">
        <summary>已确认的段落中保留了 {retained.length} 处英文原句，可选补译</summary>
        {retained.map(({ entry, piece }) => <small key={entry.key + piece.start}>
          第 {entries.indexOf(entry) + 1} 段　{piece.source.slice(0, 90)}{piece.source.length > 90 ? "…" : ""}
        </small>)}
        {target && <label className="mw-lit-check">
          <input type="checkbox" checked={retainedConsent} disabled={running}
            onChange={e => setRetainedConsent(e.target.checked)} />
          同意将上述原句、文章类型、专业方向和匹配术语发送至 {target}。可能产生费用。只替换通过校验的原句，保留其他校订。
        </label>}
        <button type="button" className="ty-btn" disabled={running || !target || !retainedConsent}
          onClick={() => void repairRetained()}>补译保留的英文</button>
      </details>}
      {recovered > 0 && <small>本机复检通过 {recovered} 段，已计入完成进度，无需再次送译。</small>}
      {partial.length > 0 && !running && <small>有 {partial.length} 段尚未译完。续译时会跳过已保存的片段。</small>}
      {compact && notices.map(entry => <small key={entry.key} className="mw-lit-review">
        第 {entries.indexOf(entry)+1} 段　{results.get(entry)?.issues?.join("。")}
      </small>)}
      {showRepairFirst && <>
        <small>一次补译所有未完成的段落，跳过已通过的片段和人工校订。</small>
        {consentRow}
        <div className="mw-lit-row">{mainAction}</div>
      </>}
      {compact && failedEntry && !running && <details className="mw-lit-failed">
        <summary className="mw-lit-review">有 {failed.length} 段未通过校验，查看原因或手动校订</summary>
        {failed.length > 1 && <select aria-label="选择未通过的段落" value={failed.indexOf(failedEntry)}
          onChange={e => setFailedKey(failed[Number(e.target.value)].key)}>
          {failed.map((item, i) => <option key={item.key} value={i}>{i + 1}. {item.part.source.slice(0, 32)}</option>)}
        </select>}
        <small>原稿第 {entries.indexOf(failedEntry)+1} 段（第 {source.slice(0,failedEntry.part.start).split(/\r\n|\r|\n/).length} 行）</small>
        <FailedReview key={failedEntry.key + failedEntry.version}
          entry={failedEntry} item={results.get(failedEntry)!} accept={edit} retry={() => void start(failedEntry)} allowed={!!canTranslate}/>
      </details>}
      {(!complete || notices.length > 0) && started && !running && <div className="mw-lit-row">
        <button type="button" className="ty-btn" onClick={() => onDownload(translationDraft(review,progress), true)}>导出校订稿</button>
        <small>{!complete && "未完成的 " + (entries.length-done) + " 段保留原文。"}文末附校订清单。仅在本机生成。</small>
      </div>}
      {!showRepairFirst && consentRow}
      <div className="mw-lit-row">
        {!showRepairFirst && mainAction}
        {!compact && <>
          <button className="ty-btn" disabled={!canTranslate || running || result?.manual || current.part.task?.verbatim} onClick={() => void start(current)}>仅译本段</button>
          {result?.failed && result.suggestion && <button className="ty-btn" disabled={running} onClick={() => edit(current, result.suggestion!)}>确认候选译文</button>}
          {result?.review && <button className="ty-btn" disabled={running} onClick={() => edit(current, result.text)}>
            {result.failed ? "保留原文" : "确认本段"}</button>}
          <span className="mw-lit-grow"/>
        </>}
        {(!compact || !onBackground) && <>
        <button className="ty-btn" disabled={running || !complete} onClick={() => onDownload(output())}>下载 Markdown</button>
        <button className="ty-btn" disabled={running || !complete} onClick={createTranslation}>新建译文笔记</button>
        </>}
      </div>
    </> : <p>没有检测到可翻译的英文正文。请选取英文段落，或先解析 PDF。</p>}
    <small role="status">{message || (onBackground ? "全文翻译在后台运行。完成后在原稿同目录新建并打开译文，未落盘的原稿可另存译文。" : "原文保持不变。术语和校订进度保存在本机。")}
      {saveError && " 本机存储空间不足，请在关闭前导出结果。"}</small>
  </>;
}
