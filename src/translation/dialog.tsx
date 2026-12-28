import { lazy, Suspense, useMemo, useState } from "react";
import { selectionEvidence } from "./document";
import { createRoot } from "react-dom/client";
import { openDialog } from "../ui/components";
import { useSettingsStore } from "../ai/qoder/store/settingsStore";
import { clip, parsePdf, serviceUrl, status, type Connection, type Features } from "./client";
import { TranslationPanel } from "./translation-panel";
import { PaperPanel } from "./pdf2zh";
import type { TranslationPlan } from "./job";
import type { PaperAction, PaperOrigin } from "./paper-output";
import { localRead, localWrite } from "./review";
import "./dialog.css";

const BatchPanel = lazy(() => import("./batch-panel").then(m => ({ default: m.BatchPanel })));
const Bilingual = lazy(() => import("./bilingual"));
type Tab = "translate" | "clip" | "pdf" | "service" | "bilingual" | "batch";
export interface LiteratureInput {
  id: string;
  sourcePath?: string;
  title: string;
  markdown: string;
  display?: string;
  selection?: { text: string; start: number };
  pdf?: { name: string; file: Blob };
  linkedPdf?: import("./linked-pdf").LinkedPdf;
  tab?: Tab;
  openModelSettings?: () => void;
  onBackground?: (plan: TranslationPlan) => void;
  onPaperReview?: (source: string, mono: string, dual?: string) => Promise<void>;
  onPaper?: (source: PaperOrigin | PaperOrigin[], action: PaperAction) => void;
  onClose?: () => void;
  create: (title: string, markdown: string, source: "translation" | "clip" | "pdf") => string | void;
}

// Deliberately keep the access token in memory only. Changing the server clears it.
let session: (Connection & Features) | undefined;
export function connectedModel() { return session?.model ? session : undefined; }
const tabs: Record<Tab, string> = { translate: "专业翻译", batch: "批量翻译", bilingual: "双语 PDF", clip: "网页剪藏", pdf: "PDF 解析", service: "服务连接" };

export function download(name: string, content: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type: "text/markdown;charset=utf-8" }));
  link.download = name.replace(/[\\/:*?"<>|\r\n]/g, "-") + ".md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function Literature({ input, signal }: { input: LiteratureInput; signal: AbortSignal }) {
  const [tab, setTab] = useState<Tab>(input.tab ?? "translate");
  const [onlySelection, setOnlySelection] = useState(!!input.selection?.text);
  const hints = useMemo(() => {
    const selected = input.selection;
    return onlySelection && selected
      ? [...selectionEvidence(input.markdown, selected.start, selected.text.length), input.title] : [input.title];
  }, [input, onlySelection]);
  const [connection, setConnection] = useState(session);
  const mode = useSettingsStore(s => s.providerMode);
  const endpoint = useSettingsStore(s => s.apiBaseUrl);
  const model = useSettingsStore(s => s.chatModel);
  const host = URL.parse(endpoint)?.host;
  const configured = mode === "custom" && host && model.trim();
  const [backend, setBackend] = useState(!configured && !!session?.model);
  const [url, setUrl] = useState(session?.url ?? "http://127.0.0.1:8787");
  const [token, setToken] = useState(session?.token ?? "");
  const [webpage, setWebpage] = useState("");
  const [pdf, setPdf] = useState(input.pdf);
  const [language, setLanguage] = useState<"ch" | "en">("en");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cancel, setCancel] = useState<AbortController>();
  const [message, setMessage] = useState("");
  const name = (input.title || "文献").replace(/\.(md|markdown|mw)$/i, "") + "-译文";
  const ready = tab === "pdf" ? connection?.pdf : connection?.clip;
  function change(next: Tab) {
    setConsent(false);
    setTab(next);
    setMessage("");
  }
  async function run() {
    const stop = new AbortController();
    const active = AbortSignal.any([stop.signal, signal]);
    setBusy(true);
    setCancel(stop);
    try {
      if (tab === "service") {
        setMessage("正在验证服务…");
        const next = { url: serviceUrl(url), token: token.trim() };
        const features = await status(next, active);
        if (!features.clip) throw new Error("请核对 MarkWeave 服务地址");
        session = { ...next, model: features.model, pdf: features.pdf, clip: true, batch: features.batch === true };
        setConnection(session);
        setBackend(!!features.model && !configured);
        setMessage("连接成功，访问凭据仅在当前窗口内有效。");
      } else if (tab === "clip" && connection) {
        setMessage("正在提取网页正文…");
        const data = await clip(connection, webpage.trim(), active);
        if (!data.markdown?.trim()) throw new Error("未获取到正文");
        input.create(data.title, data.markdown, "clip");
      } else if (tab === "pdf" && connection && pdf && consent) {
        setMessage("正在上传并解析 PDF。停止等待后，已提交的云端任务可能仍会运行。");
        const content = await parsePdf(connection, pdf.file, language, active);
        input.create(pdf.name.replace(/\.pdf$/i, "") + "-解析", content, "pdf");
      }
    } catch (error) {
      if (!signal.aborted) setMessage(active.aborted ? "已停止" : error instanceof Error ? error.message : "请求失败");
    } finally {
      if (!signal.aborted) { setBusy(false); setCancel(undefined); }
    }
  }

  function settings() {
    if (input.openModelSettings) input.openModelSettings();
    else void import("../ai/qoder/model-settings").then(m => m.openModelSettings());
  }
  const service = <>
    <select className="mw-lit-service" aria-label="翻译服务" disabled={busy} value={backend ? "server" : "custom"}
          onChange={e => e.target.value === "connect" ? change("service") : setBackend(e.target.value === "server")}>
          <option value="custom">语言模型 · {configured || "未设置"}</option>
          {connection?.model ? <option value="server">MarkWeave 后端</option> : <option value="connect">连接后端…</option>}
        </select>
    {!backend && <button className="ty-btn" disabled={busy} onClick={settings}>模型设置</button>}
  </>;
  const tools = <>
    <div className="mw-lit-row">{service}</div>
    <div className="mw-lit-row">
      {(Object.keys(tabs) as Tab[]).filter(key => key !== "translate").map(key =>
        <button key={key} className="ty-btn" type="button" disabled={busy} onClick={() => change(key)}>{tabs[key]}</button>)}
    </div>
  </>;

  return <div className="mw-lit">
    {tab !== "translate" && <nav aria-label="文献工具">{(Object.keys(tabs) as Tab[]).map(key =>
      <button type="button" key={key} aria-pressed={tab === key} disabled={busy} onClick={() => change(key)}>
        {tabs[key]}</button>)}</nav>}
    {(tab === "translate" || tab === "batch") && <>
      <div className="mw-lit-row">
        <strong className="mw-lit-grow mw-lit-title" title={input.title}>{input.title || "未命名文献"}</strong>
        {tab === "translate" && !!input.selection?.text && <select aria-label="翻译范围" disabled={busy} value={onlySelection ? "selection" : "document"}
          onChange={e => setOnlySelection(e.target.value === "selection")}>
          {input.selection?.text && <option value="selection">仅选中内容</option>}
          <option value="document">整篇文档</option>
        </select>}
        {tab === "batch" && service}
      </div>
      {tab === "batch" ? <Suspense fallback={<small>正在载入队列…</small>}>
        <BatchPanel signal={signal} onBusy={setBusy} onPaper={input.onPaper} connection={backend ? connection : undefined}
          pdfService={connection?.pdf ? connection : undefined} download={download}
          modelLabel={configured ? model + "（" + host + "）" : undefined}
          create={(title, text) => input.create(title, text, "translation")}/>
      </Suspense> : <PaperPanel input={input} selection={onlySelection}>
        <TranslationPanel key={String(onlySelection) + String(backend)}
        source={onlySelection ? input.selection!.text : input.markdown} localHints={hints}
        paperKey={`markweave.translation.v1.${input.id}.paper`}
        storageKey={`markweave.translation.v1.${input.id}.${onlySelection ? "selection-" + input.selection!.start : "document"}`}
        connection={backend ? connection : undefined} signal={signal} onBusy={setBusy}
        onBackground={onlySelection ? undefined : input.onBackground}
        modelLabel={configured ? model + "（" + host + "）" : undefined}
        selection={onlySelection} display={onlySelection ? undefined : input.display} settings={settings} tools={tools}
        onCreate={text => input.create(name, text, "translation")}
        onDownload={(text, draft) => download(draft ? name + "-校订稿" : name, text)} />
      </PaperPanel>}
    </>}
    {tab === "bilingual" && <Suspense fallback={<small>正在加载本地 PDF 阅读器…</small>}>
      <Bilingual input={input} signal={signal}/>
    </Suspense>}
    {tab === "service" && <>
      <p>使用「语言模型」里的接口翻译时无需连接后端。可选后端提供网页剪藏、PDF 解析和模型代理。</p>
      <label>MarkWeave 服务地址<input type="url" value={url} disabled={busy} onChange={e => {
        setUrl(e.target.value); setToken(""); setMessage("");
      }}/></label>
      <label>服务访问凭据<input type="password" autoComplete="off" placeholder="MW_ACCESS_TOKEN" value={token}
        disabled={busy} onChange={e => setToken(e.target.value)}/></label>
      <small>请使用受信任的服务地址。模型和 MinerU 的平台密钥由服务管理员配置。</small>
      <div className="mw-lit-row">
        <button className="ty-btn ty-btn-primary" disabled={busy || !token.trim()} onClick={() => void run()}>验证并连接</button>
        {connection && <><button className="ty-btn" disabled={busy} onClick={() => {
          session = undefined; setConnection(undefined); setToken(""); setBackend(false); setMessage("已断开");
        }}>断开</button>
        <small>已连接 {new URL(connection.url).host} · 网页剪藏{connection.model && " · AI 翻译"}{connection.pdf && " · PDF"}</small></>}
      </div>
    </>}
    {tab === "clip" && <>
      <label>公开网页地址<input type="url" placeholder="https://…" disabled={busy} value={webpage}
        onChange={e => setWebpage(e.target.value)}/></label>
      <small>网址将发送到已连接的服务。正文和来源会保存到新笔记，不加载网页脚本和远程图片。</small>
      <div><button className="ty-btn ty-btn-primary" disabled={busy || !ready || !webpage.trim()}
        onClick={() => void run()}>剪藏为新笔记</button></div>
    </>}
    {tab === "pdf" && <>
      <div className="mw-lit-row">
        <label className="ty-btn mw-lit-file">选择 PDF<input type="file" aria-label="选择 PDF 文件" disabled={busy}
          accept=".pdf,application/pdf" onChange={e => {
            const file = e.target.files?.[0];
            if (file) { setPdf({ name: file.name, file }); setConsent(false); }
          }}/></label>
        <span className="mw-lit-title mw-lit-grow">{pdf?.name || "最大 20 MiB"}</span>
        <label>识别语言<select value={language} disabled={busy} onChange={e => setLanguage(e.target.value === "ch" ? "ch" : "en")}>
          <option value="en">英文</option><option value="ch">中文</option>
        </select></label>
      </div>
      <label className="mw-lit-check"><input type="checkbox" checked={consent} disabled={busy || !pdf || !ready}
        onChange={e => setConsent(e.target.checked)}/>同意将此 PDF 经所连服务上传至 MinerU 解析，可能产生费用。解析完成后新建笔记，送译需另行确认。</label>
      <div><button className="ty-btn ty-btn-primary" disabled={busy || !consent || !pdf || !ready} onClick={() => void run()}>上传并解析</button></div>
    </>}
    {(tab === "clip" || tab === "pdf") && (!ready ?
      <div><button className="ty-btn" onClick={() => change("service")}>连接支持{tabs[tab]}的服务</button></div>
      : <small>服务地址 {connection?.url}</small>)}
    {cancel && <div><button className="ty-btn" onClick={() => cancel.abort()}>停止等待</button></div>}
    {message && <p role="status">{message}</p>}
  </div>;
}

export function literatureId(input: LiteratureInput) {
  // Reopening a closed file allocates a new tab ID. Keep the original draft key.
  if (input.sourcePath) {
    const key = "markweave.translation.path.v1." + input.sourcePath.replace(/\\/g, "/").toLowerCase();
    const id = localRead(key, input.id);
    localWrite(key, id);
    return id;
  }
  return input.id;
}

export function openLiterature(input: LiteratureInput) {
  if (document.querySelector(".mw-lit-mount")) return;
  input = { ...input, id: literatureId(input) };
  const controller = new AbortController();
  const dialog = openDialog({
    title: "文献工具", body: '<div class="mw-lit-mount"></div>', maxWidth: 920, dismissible: false,
    onClose: () => { controller.abort(); root.unmount(); input.onClose?.(); },
  });
  dialog.overlay.classList.add("mw-lit-overlay");
  const root = createRoot(dialog.query(".mw-lit-mount")!);
  root.render(<Literature signal={controller.signal} input={{ ...input,
    onPaperReview: input.onPaperReview && ((source, mono, dual) => {
      dialog.close();
      return input.onPaperReview!(source, mono, dual);
    }),
    onPaper: input.onPaper && ((file, action) => {
      dialog.close();
      input.onPaper!(file, action);
    }),
    onBackground: input.onBackground && (plan => {
      dialog.close();
      input.onBackground!(plan);
    }), create: (...args) => {
    if (controller.signal.aborted) return;
    dialog.close();
    return input.create(...args);
  } }} />);
}

export function choosePdfLanguage(name: string): Promise<"en" | "ch" | null> {
  return new Promise(resolve => {
    const handle = openDialog({
      title: "选择 PDF 识别语言",
      body: '<p class="mw-pdf-file"></p><p>继续将把此 PDF 上传至 MinerU 云端识别。请选择文献的主要语言。</p>',
      onClose: () => resolve(null),
      actions: [
        { label: "取消" },
        { label: "中文文献", onClick: () => resolve("ch") },
        { label: "英文文献", variant: "primary", onClick: () => resolve("en") },
      ],
    });
    handle.query(".mw-pdf-file")!.textContent = name;
  });
}
