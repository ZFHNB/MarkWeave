import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { numberedReferences, suspiciousTableLines, type Lock } from "./document";
import type { Meter } from "./meter";
import { TermCandidates } from "./term-candidates";
import { parseGlossary } from "./terms";
import { articleGuides, maxArticleTypeLength } from "./article";
import { progressLabel, runTranslation, translationDraft, translationReport, type TranslationPlan, type TranslationReport } from "./job";
import { notifyReader } from "./notices";
import { toast } from "../ui/components";
import { translator, type Connection } from "./client";
import { translateSegment } from "./protocol";
import { saveAlignment } from "./edit";
import {
  localRead, localWrite, prepareReview, readDraft, remember, reviewReason, ruleFor,
  type Correction, type Draft, type Entry, type Progress, type Scope,
} from "./review";

interface Props {
  source: string;
  display?: string;
  storageKey: string;
  paperKey: string;
  localHints: string[];
  connection?: Connection;
  modelLabel?: string;
  signal: AbortSignal;
  onBusy: (busy: boolean) => void;
  onCreate: (markdown: string) => string | void;
  selection?: boolean;
  settings?: () => void;
  tools?: ReactNode;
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

// Let the user temporarily clear the field while replacing a sentence.
// A blank field must never erase the last usable checkpoint or block resume.
function EditableText({ value, disabled, save }: { value: string; disabled: boolean; save: (text: string) => void }) {
  const [empty, setEmpty] = useState(false);
  return <textarea placeholder="译文将在这里显示，可直接校订" disabled={disabled} value={empty ? "" : value}
    onBlur={() => setEmpty(false)}
    onChange={e => {
      const text = e.target.value;
      setEmpty(!text.trim());
      if (text.trim()) save(text);
    }} />;
}

function ParagraphReview({ entry, item, accept, retry, allowed }: {
  entry: Entry; item: Progress; accept: (entry: Entry, text: string) => void;
  retry: () => void; allowed: boolean;
}) {
  const [text, setText] = useState(item.failed ? item.suggestion ?? "" : item.text);
  return <>
    <small>{reviewReason(item)}。{item.failed && (item.suggestion ? "候选稿尚未采用。" : "此处已保留原文。")}</small>
    <label>英文原文<textarea lang="en" readOnly value={entry.part.source}/></label>
    {item.rejected && <RejectedReply text={item.rejected}/>}
    <label>中文校订稿<textarea placeholder="填写本段译文" value={text} onChange={e => setText(e.target.value)}/></label>
    <div className="mw-lit-row">
      <button type="button" className="ty-btn" disabled={!text.trim()}
        onClick={() => accept(entry, text.trim())}>确认本段译文</button>
      {item.failed && <button type="button" className="ty-btn" onClick={() => accept(entry, entry.part.source)}>保留原文</button>}
      {!item.manual && <button type="button" className="ty-btn" disabled={!allowed} onClick={retry} title="请先确认送译范围">仅重试本段</button>}
    </div>
  </>;
}

export function TranslationPanel({ source, display, storageKey, paperKey, localHints, connection, modelLabel, signal, onBusy, onCreate, onDownload, onBackground, compact, meter, selection, settings, tools }: Props) {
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
  const priorDisplay = display && Object.keys(progress).length ? display : undefined;
  const review = useMemo(() => prepareReview(source, options, [...domain, ...paper, ...corrections], localHints, priorDisplay),
    [source, options, domain, paper, corrections, localHints, priorDisplay]);
  const { entries } = review;
  const index = Math.min(position, entries.length - 1);
  const current = entries[index];
  const report = useMemo(() => translationReport(review, progress), [review, progress]);
  const { items, retained, fallback, content, notices, pending, recovered } = report;
  const result = items.get(current);
  const started = !!content || entries.some(entry => progress[entry.key] && items.get(entry));
  const partial = entries.filter(e => items.get(e)?.interrupted);
  const needsReview = entries.filter(e => {
    const item = items.get(e);
    return item && !item.interrupted && (item.review || item.failed);
  });
  const [issueKey, setIssueKey] = useState("");
  const issue = needsReview.find(e => e.key === issueKey) ?? needsReview[0];
  const terms = current?.part.locks.filter(l => !l.literal) ?? [];
  const context = options.context?.trim() || "";
  const articleType = options.articleType ?? "";
  const target = connection ? new URL(connection.url).host + " 和其模型服务" : modelLabel;
  const canTranslate = !!target && consent && (!custom || !!articleType.trim());
  const glossary = options.glossary;
  const [showTools, setShowTools] = useState(false);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => { setConsent(false); }, [target, source, selection]);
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
    if (controller.current || !canTranslate || only && items.get(only)?.manual) return;
    const snapshot = { ...draft, progress: { ...progress } };
    if (!only && onBackground) {
      onBackground({ review, draft: snapshot, storageKey, request: translator(connection) });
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
      await runTranslation({ review, draft: snapshot, request, signal: cancel, only, autoRepair: !only && !meter,
        onProgress(i) {
          setPosition(i);
          setMessage(`已处理第 ${i + 1} 段，共 ${entries.length} 段`);
          update({ ...snapshot, progress: { ...snapshot.progress } });
        } });
      cancel.throwIfAborted();
      const next = translationReport(review, snapshot.progress);
      if (!only && !meter && next.content) {
        setMessage("");
        createTranslation(next, snapshot);
      } else {
        setMessage(only ? "本段已处理。" : next.content ? "本次翻译完成。" : "未生成译文，请查看疑点或稍后补译。");
      }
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
        const prior = saved[entry.key]?.manual ? saved[entry.key] : items.get(entry);
        if (!prior?.manual || prior.text.slice(offset, offset + piece.source.length) !== piece.source) continue;
        const next = await translateSegment(piece, request, cancel);
        cancel.throwIfAborted();
        if (next.failed || !next.text.trim() || next.text === piece.source) continue;
        const text = prior.text.slice(0, offset) + next.text + prior.text.slice(offset + piece.source.length);
        const issues = [...new Set([...(prior.issues ?? []), ...(next.issues ?? [])])];
        saved[entry.key] = { ...prior, text, review: prior.review || next.review, ...(issues.length ? { issues } : {}) };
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
    setMessage("");
    update({ ...draft, progress: { ...progress, [entry.key]: result } });
  }
  function createTranslation(output: TranslationReport, snapshot: Draft) {
    if (!output.content) return;
    const id = onCreate(output.content);
    if (id && !saveAlignment(id, { review, draft: snapshot })) toast("无法在本机保存原译段落对照。", "info");
    notifyReader(output, localHints.at(-1));
  }
  function openResult() {
    if (!content || running) return;
    if (onBackground) onBackground({ review, draft, storageKey, request: null });
    else createTranslation(report, draft);
  }

  const consentRow = target ? <label className="mw-lit-check">
    <input type="checkbox" disabled={running} checked={consent} onChange={e => setConsent(e.target.checked)} />
    <span>同意将{selection ? "选区内" : "本篇"}待译内容、匹配术语、文章类型和专业方向发至 {target}。含自动补译，可能产生费用。</span>
  </label> : <div className="mw-lit-row">
    <small>请先设置语言模型，或在更多选项中连接后端。</small>
    {settings && <button className="ty-btn" type="button" onClick={settings}>设置语言模型</button>}
  </div>;

  const action = !pending && fallback.length ? "补译 " + fallback.length + " 段"
    : started ? "继续翻译" : selection ? "翻译选中内容" : "开始全文翻译";
  const send = <button type="button" className="ty-btn ty-btn-primary" disabled={!canTranslate || running}
    onClick={() => void start()}>{action}</button>;
  const status = started ? progressLabel(report) : (selection ? "已选中 " : "可译 ") + entries.length + " 段";
  return <>
    {current ? <>
      <div className="mw-lit-progress">
        <span>{status}</span>
        {started && pending > 0 && <progress max={entries.length} value={entries.length - pending} aria-label="翻译进度"/>}
      </div>
      {running ? <button type="button" className="ty-btn" onClick={() => controller.current?.abort()}>暂停翻译</button>
        : content ? <button type="button" className="ty-btn ty-btn-primary" onClick={openResult}>打开译文</button>
        : <>
          {!pending && !!fallback.length && <small>未生成可用译文。已保留原文，可以补译或手动校订。</small>}
          {partial.length > 0 && <small>有 {partial.length} 段尚未译完。续译会跳过已保存的片段。</small>}
          {consentRow}
          {target && send}
        </>}
      {!started && !running && !meter && target && <small>翻译后自动打开译文，原文保持不变。</small>}
      {content && !running && <small>使用本机进度打开，无需调用模型。</small>}
    </> : <p>没有检测到英文正文。请选取英文段落，或先解析 PDF。</p>}
    {(message || saveError) && <small role="status">{message}{saveError && " 本机存储空间不足，请在关闭前导出结果。"}</small>}
    {!!notices.length && !running && <details className="mw-lit-failed">
      <summary>查看疑点 · {notices.length} 段</summary>
      {!!report.tables && <small>表格跨单元格断词 {report.tables} 段，相关行已保留。</small>}
      {!!content && !!issue && !issue.part.task?.verbatim && consentRow}
      {!!content && !!fallback.length && target && send}
      {issue && <>
        {needsReview.length > 1 && <select aria-label="选择疑点段落" value={needsReview.indexOf(issue)}
          onChange={e => setIssueKey(needsReview[Number(e.target.value)].key)}>
          {needsReview.map((entry, i) => <option key={entry.key} value={i}>第 {entries.indexOf(entry) + 1} 段 · {entry.part.source.slice(0, 40)}</option>)}
        </select>}
        <small>原稿第 {entries.indexOf(issue) + 1} 段（第 {source.slice(0,issue.part.start).split(/\r\n|\r|\n/).length} 行）</small>
        <ParagraphReview key={issue.key + issue.version + JSON.stringify(items.get(issue)?.suggestion ?? items.get(issue)?.text)}
          entry={issue} item={items.get(issue)!} accept={edit} retry={() => void start(issue)} allowed={canTranslate}/>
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
    </details>}
    <details className="mw-lit-options" onToggle={e => { if (e.currentTarget.open) setShowTools(true); }}>
      <summary>更多选项</summary>
      <div className="mw-lit-options-body">
        {showTools && tools}
        <small>{meter ? "本次翻译计入批量预算。" : "结构异常时仅重试相关片段，自动补译每段最多再请求 3 次。"}
          已通过的段落和人工校订会保留。</small>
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
        {showTools && <TermCandidates key={storageKey} source={source} glossary={glossary ?? []} disabled={running}
          onSubject={subject => {
            setConsent(false);
            update({ ...draft, options: { ...options, context: subject } });
          }}
          onAdd={row => {
            setConsent(false);
            update({ ...draft, options: { ...options, glossary: [...(glossary ?? []), row] } });
            setMessage("已添加到本机术语表。续译时保留人工校订。");
          }}/>}
        {!!suspectLines.length && <small className="mw-lit-guide" role="status">
          原文第 {suspectLines.slice(0, 5).join("、")}{suspectLines.length > 5 ? " 等" : ""} 行的表格单元格包含多组相邻数值，可能有行被合并。请对照原文核对。
        </small>}
        {recovered > 0 && <small>本机已恢复 {recovered} 段，无需再次送译。</small>}
        {current && <>
          <details className="mw-lit-options">
            <summary>逐段校订</summary>
            <div className="mw-lit-options-body">
              {content && consentRow}
              <div className="mw-lit-row">
                <button className="ty-btn" disabled={running || !index} onClick={() => setPosition(index - 1)}>上一段</button>
                <span>{index + 1} / {entries.length}</span>
                <button className="ty-btn" disabled={running || index + 1 === entries.length} onClick={() => setPosition(index + 1)}>下一段</button>
                {!!needsReview.length && <button className="ty-btn mw-lit-review" disabled={running}
                  onClick={() => setPosition(entries.indexOf(needsReview.find(e => e.part.start > current.part.start) ?? needsReview[0]))}>
                  待复核 {needsReview.length}
                </button>}
              </div>
              <div className={compact ? "mw-lit-comparison mw-lit-narrow" : "mw-lit-comparison"}>
                <label>英文原文<textarea lang="en" readOnly value={current.part.source}/></label>
                <label>简体中文{result?.manual ? " · 已人工校订" : result?.interrupted ? " · 等待续译" : result?.failed ? " · 保留原文" : result?.review ? " · 建议复核"
                  : result?.recovered ? " · 本机复检通过" : current.part.task?.verbatim && result?.text === current.part.source ? " · 已保留原文" : ""}
                  {(result?.failed || !!result?.issues?.length) && <small className="mw-lit-review">{reviewReason(result)}。{result.failed && result.suggestion ? "以下候选稿尚未采纳。" : ""}</small>}
                  <EditableText key={current.key} disabled={running} value={result?.suggestion ?? (result?.failed ? "" : result?.text ?? "")}
                    save={text => edit(current, text)} />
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
              <div className="mw-lit-row">
                <button className="ty-btn" disabled={!canTranslate || running || result?.manual || current.part.task?.verbatim}
                  onClick={() => void start(current)}>仅译本段</button>
                {result?.failed && result.suggestion && <button className="ty-btn" disabled={running} onClick={() => edit(current, result.suggestion!)}>确认候选译文</button>}
                {result?.review && <button className="ty-btn" disabled={running} onClick={() => edit(current, result.failed ? current.part.source : result.text)}>
                  {result.failed ? "保留原文" : "确认本段"}</button>}
              </div>
            </div>
          </details>
          {started && !running && <div className="mw-lit-row">
            <button className="ty-btn" disabled={!content} onClick={() => content && onDownload(content)}>下载 Markdown</button>
            {(pending > 0 || notices.length > 0) &&
              <button type="button" className="ty-btn" onClick={() => onDownload(translationDraft(review, progress), true)}>导出校订稿</button>}
          </div>}
        </>}
      </div>
    </details>
  </>;
}
