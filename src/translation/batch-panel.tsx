import { useEffect, useMemo, useRef, useState } from "react";
import { parsePdf, translator, type Connection } from "./client";
import { BudgetError, createMeter, emptyTotals, validRates, type Rates } from "./meter";
import { loadPaper, paperFile, paperProgress, paperStore, runQueue, type PaperFile } from "./queue";
import { localRead, localWrite } from "./review";
import { TranslationPanel } from "./translation-panel";
import { linkDesktopPdf } from "./linked-pdf";
import { originalPathFromMarkdown } from "../workspace/imported-source";

import type { PaperOrigin } from "./paper-output";

interface PendingPaper { file: File; source?: string; note?: string }

interface Props {
  signal: AbortSignal;
  connection?: Connection;
  pdfService?: Connection;
  onPaper?: (paths: PaperOrigin[], action: "start") => void;
  modelLabel?: string;
  onBusy: (value: boolean) => void;
  download: (title: string, markdown: string) => void;
  create: (title: string, markdown: string) => string | void;
}

const titleFor = (name: string) => name.replace(/\.(md|markdown|txt|pdf)$/i, "") + "-译文";
const ratesKey = "markweave.translation.rates.v1";

export function BatchPanel({ signal, connection, pdfService, onPaper, modelLabel, onBusy, download, create }: Props) {
  const [files, setFiles] = useState<PaperFile[]>([]);
  const [pdfs, setPdfs] = useState<PendingPaper[]>([]);
  const [pdfOK, setPdfOK] = useState(false);
  const [allowed, setAllowed] = useState(false);
  const [status, setStatus] = useState("");
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [running, setRunning] = useState(false);
  const [chosen, setChosen] = useState<PaperFile>();
  const cancel = useRef<AbortController | null>(null);
  const [rates, setRates] = useState(() => localRead<Rates>(ratesKey, { input: 0, output: 0, limit: 0 }));
  const [summary, setSummary] = useState(emptyTotals);
  const totals = useRef(summary);
  const target = connection ? new URL(connection.url).host + " 和其模型" : modelLabel;
  const ledger = (rows: PaperFile[]) => "markweave.translation.spend.v1." + rows.map(r => r.id).sort().join(".");
  useEffect(() => { setAllowed(false); }, [target]);
  useEffect(() => () => cancel.current?.abort(), []);
  function replace(rows: PaperFile[]) {
    const unique = [...new Map(rows.map(r => [r.id, r])).values()];
    setFiles(unique);
    totals.current = localRead(ledger(unique), emptyTotals());
    setSummary({ ...totals.current });
    setAllowed(false);
    setLabels({});
    setChosen(undefined);
    if (unique.length < rows.length) setStatus("已合并正文相同的文件。");
  }
  function meter() {
    return createMeter(rates, totals.current, () => {
      if (!localWrite(ledger(files), totals.current)) throw new BudgetError("无法保存本批费用，已停止调用。");
      setSummary({ ...totals.current });
    });
  }
  function busy(value: boolean) { setRunning(value); onBusy(value); }
  async function work(action: (active: AbortSignal) => Promise<void>) {
    if (cancel.current) return;
    const stop = new AbortController();
    cancel.current = stop;
    const active = AbortSignal.any([signal, stop.signal]);
    busy(true); setStatus("");
    try { await action(active); }
    catch (error) {
      if (!signal.aborted) setStatus(active.aborted ? "已暂停，已完成的段落保留在本机。" :
        error instanceof Error ? error.message : "任务未完成。");
    } finally {
      cancel.current = null;
      if (!signal.aborted) busy(false);
    }
  }
  async function select(list: File[]) {
    if (!list.length) return;
    setPdfOK(false);
    await work(async active => {
      const docs: PaperFile[] = [], pending: PendingPaper[] = [];
      const desktop = onPaper && window.markweave;
      const seen = new Set<string>();
      const enqueue = (file: File, source?: string, note?: string) => {
        const key = source?.replace(/\\/g, "/").replace(/^[a-z]:.*/i, value => value.toLowerCase());
        if (key && seen.has(key)) return;
        if (key) seen.add(key);
        pending.push({ file, source, note });
      };
      for (const file of list) {
        active.throwIfAborted();
        if (/\.pdf$/i.test(file.name)) { enqueue(file, desktop?.getPathForFile?.(file) ?? undefined); continue; }
        if (!/\.(md|markdown|txt)$/i.test(file.name)) throw new Error("请选择 Markdown、TXT 或 PDF 文件。");
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        if (desktop && /\.(?:md|markdown)$/i.test(file.name)) {
          const note = desktop.getPathForFile?.(file) ?? undefined;
          if (originalPathFromMarkdown(text, note)?.toLowerCase().endsWith(".pdf")) {
            const source = await linkDesktopPdf(desktop, text, note).locate?.();
            if (source) { enqueue(file, source, note); continue; }
          }
        }
        docs.push(await paperFile(file.name, text));
      }
      active.throwIfAborted();
      setPdfs(pending); replace(docs);
    });
  }
  async function parse() {
    if (!pdfOK || !pdfService) return;
    await work(async active => {
      const ready = [...files];
      for (const [i, { file }] of pdfs.entries()) {
        setStatus("正在解析 " + file.name);
        const content = await parsePdf(pdfService, file, "en", active);
        ready.push(await paperFile(file.name, content));
        active.throwIfAborted();
        replace(ready);
        setPdfs(pdfs.slice(i + 1));
      }
      setPdfOK(false); setStatus("PDF 已解析，请另行确认文字送译。");
    });
  }
  async function start() {
    if (!allowed || !files.length || !target) return;
    await work(async active => {
      localWrite(ratesKey, rates);
      const request = await translator(connection, meter());
      await runQueue(files, request, active, (p, label) => setLabels(rows => ({ ...rows, [p.id]: label })));
      setStatus("本轮已结束。可下载完成的译文，或展开单篇校订。");
    });
  }
  const store = chosen && paperStore(chosen.id);
  const rows = useMemo(() => files.map(p => ({ p, ...paperProgress(loadPaper(p)) })), [files, running, chosen]);
  return <section className="mw-lit-queue">
    <div className="mw-lit-row">
      <label className="ty-btn mw-lit-file">选择文献<input type="file" aria-label="批量选择文献" multiple disabled={running}
        accept=".md,.markdown,.txt,.pdf" onChange={e => { void select(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ""; }}/></label>
      <small>一次选择多篇英文 Markdown、TXT 或 PDF。重新选择相同正文可续译。仅本机记录进度。</small>
    </div>
    {pdfs.length > 0 && <fieldset disabled={running}>
      <p>{onPaper ? "待翻译" : "待解析"} · {pdfs.map(p => p.source?.split(/[\\/]/).pop() || p.file.name).join("、")}</p>
      {onPaper ? <>
        <small>按顺序用本机 PDF2zh 翻译，每篇单独选择保存方式，可选用 MinerU 解析中文 PDF。下方模型预算只用于文本翻译。</small>
        <button className="ty-btn" onClick={() => {
          const paths = pdfs.flatMap(p => p.source ? [{ source: p.source, note: p.note }] : []);
          if (paths.length !== pdfs.length) return setStatus("请重新选择本机的 PDF 文件。");
          onPaper(paths, "start");
        }}>逐篇翻译 PDF</button>
      </> : pdfService ? <>
        <label className="mw-lit-check"><input type="checkbox" checked={pdfOK} onChange={e => setPdfOK(e.target.checked)}/>
          同意将上述 {pdfs.length} 份 PDF 经 {new URL(pdfService.url).host} 上传至 MinerU，解析费另计。已提交的任务无法撤回。</label>
        <button className="ty-btn" disabled={!pdfOK} onClick={() => void parse()}>解析所选 PDF</button>
      </> : <small>请先在「服务连接」配置支持 MinerU 的后端，也可导入本地解析后的 Markdown。</small>}
    </fieldset>}
    <fieldset disabled={running} className="mw-lit-row">
      {([["input","输入单价"],["output","输出单价"],["limit","本批预算"]] as const).map(([key,label]) =>
        <label key={key}>{label}<input aria-label={label} type="number" step="any" min="0" defaultValue={rates[key] || ""}
          placeholder="0" onChange={e => {
            const field = e.currentTarget;
            const value = field.validity.badInput ? NaN : Number(field.value);
            setRates({ ...rates, [key]: value });
            setAllowed(false);
          }}/></label>)}
    </fieldset>
    <small>每百万 token 的单价，单价与预算请使用同一币种。预算为 0 时不设限。每次调用前按输入字节和最多 4096 个输出 token 预留，含重试。未返回用量时显示估算并保留预留额。实际费用以服务商账单为准。</small>
    <div className="mw-lit-spend" role="status">
      已请求 {summary.calls} 次 · 输入 {summary.input} / 输出 {summary.output} token · {summary.estimated} 次估算
      <br/>{rates.input || rates.output ? "参考费用 " + summary.cost.toFixed(6) + " · 预算已占用 " + summary.reserved.toFixed(6) : "填写单价后可计费，未计价的历史请求不追溯。"}
    </div>
    {!validRates(rates) && <small className="mw-lit-review">请检查金额。预算须为非负数，启用预算前请同时填写两项正数单价。</small>}
    {files.length > 0 && <>
      <div className="mw-lit-files">{rows.map(({ p, label, output }) => {
        return <div className="mw-lit-row" key={p.id}>
          <span className="mw-lit-title mw-lit-grow" title={p.name}>{p.name}</span>
          <small>{labels[p.id] || label}</small>
          <button className="ty-btn" disabled={running || (!chosen && !validRates(rates))} onClick={() => {
            setAllowed(false);
            setLabels(rows => ({ ...rows, [p.id]: "" }));
            setChosen(chosen === p ? undefined : p);
          }}>{chosen === p ? "收起" : "单篇校订"}</button>
          {output && <button className="ty-btn" disabled={running} onClick={() => download(titleFor(p.name), output)}>下载译文</button>}
        </div>;
      })}</div>
      {!chosen && (target ? <label className="mw-lit-check">
        <input type="checkbox" disabled={running} checked={allowed} onChange={e => setAllowed(e.target.checked)}/>
        同意将以上 {files.length} 篇文献的待译段落、匹配术语、文体和专业方向发至 {target}，可能产生费用。
      </label> : <small>请先在「专业翻译」设置模型，或连接翻译后端。</small>)}
    </>}
    {status && <small role="status">{status}</small>}
    {chosen && store ? <div className="mw-lit">
      <strong>{chosen.name}</strong>
      {validRates(rates) && <TranslationPanel key={store + target} source={chosen.markdown} localHints={[chosen.name]} paperKey={store + ".paper"}
        storageKey={store + ".document"} connection={connection} modelLabel={modelLabel} signal={signal}
        meter={meter()} onBusy={busy}
        onCreate={md => create(titleFor(chosen.name), md)}
        onDownload={(md,draft) => download(titleFor(chosen.name) + (draft ? "-校订稿" : ""), md)}/>}
    </div> : running ? <button className="ty-btn" onClick={() => cancel.current?.abort()}>暂停任务</button>
      : !!files.length && <button className="ty-btn ty-btn-primary" disabled={!allowed || !target || !validRates(rates)}
        onClick={() => void start()}>开始或继续批量翻译</button>}
  </section>;
}
