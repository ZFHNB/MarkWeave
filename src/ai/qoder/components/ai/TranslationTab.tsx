import { useEffect, useMemo, useRef, useState } from "react";
import { FilePlus2, Settings2 } from "lucide-react";
import { useSettingsStore } from "../../store/settingsStore";
import { useUiStore } from "../../store/uiStore";
import { Button } from "../ui/Button";
import { connectedModel, download, literatureId, type LiteratureInput } from "../../../../translation/dialog";
import { TranslationPanel } from "../../../../translation/translation-panel";
import { PaperPanel } from "../../../../translation/pdf2zh";
import { requestEdit, type Connection } from "../../../../translation/client";
import { createEditRequest, hasAlignment, parseEdits, type EditTarget, type Proposal } from "../../../../translation/edit";
import "./translation-tab.css";

export interface TranslationHost {
  current(): LiteratureInput | undefined;
  editTarget(): EditTarget | undefined;
  busy(): boolean;
  importFile(): void;
  tools(tab: "translate" | "service" | "pdf" | "bilingual" | "batch", onClose: () => void): void;
}

export function TranslationTab({ host }: { host: TranslationHost }) {
  const input = host.current();
  const busy = host.busy();
  return <div className="mw-translation-tab">
    <header>
      <strong title={input?.title}>{input?.title || "当前文献"}</strong>
      <Button size="sm" icon={<FilePlus2 size={14}/>} disabled={busy} onClick={host.importFile}>导入文献</Button>
    </header>
    {busy ? <p role="status">正在后台处理。可在窗口右下角查看进度。</p> : input ?
      <PaperPanel key={input.id + "|" + input.sourcePath} input={input}>
        <Paper input={input} host={host} />
      </PaperPanel> : <p>请打开或导入 Markdown 文献或英文 PDF。</p>}
  </div>;
}

function Paper({ input, host }: { input: LiteratureInput; host: TranslationHost }) {
  const [id] = useState(() => literatureId(input));
  const [version, setVersion] = useState(0);
  const [mode, setMode] = useState(() => hasAlignment(input.sourcePath ?? input.id) || /-(?:译文|阅读稿)(?: \(\d+\))?(?:\.md)?$/i.test(input.title) ? "review" : "translate");
  const provider = useSettingsStore(s => s.providerMode);
  const model = useSettingsStore(s => s.chatModel);
  const endpoint = useSettingsStore(s => s.apiBaseUrl);
  const openSettings = useUiStore(s => s.openSettings);
  const configured = provider === "custom" && URL.parse(endpoint)?.host && model.trim();
  const backend = connectedModel();
  const [useBackend, setBackend] = useState(!configured);
  const connection = useBackend ? backend : undefined;
  const modelLabel = configured ? model + "（" + new URL(endpoint).host + "）" : undefined;
  const label = connection ? new URL(connection.url).host : modelLabel;
  const hints = useMemo(() => [input.title], [input.title]);
  const [stop] = useState(() => new AbortController());
  const [localBusy, setLocalBusy] = useState(false);
  useEffect(() => () => stop.abort(), [stop]);
  const name = (input.title || "文献").replace(/\.(md|markdown|mw)$/i, "") + "-译文";

  function tools(tab: "translate" | "service" | "pdf" | "bilingual" | "batch") {
    host.tools(tab, () => {
      if (tab === "service") setBackend(!!connectedModel());
      setVersion(v => v + 1);
    });
  }

  const more = <>
    <div className="mw-translation-model">
      <select aria-label="翻译服务" disabled={localBusy} value={connection ? "server" : "custom"}
        onChange={e => e.target.value === "connect" ? tools("service") : setBackend(e.target.value === "server")}>
        <option value="custom">语言模型 · {configured || "未设置"}</option>
        {backend ? <option value="server">MarkWeave 后端</option> : <option value="connect">连接后端…</option>}
      </select>
      <Button size="sm" variant="ghost" disabled={localBusy} icon={<Settings2 size={14}/>}
        onClick={() => connection ? tools("service") : openSettings("ai")}>{connection ? "服务连接" : "模型设置"}</Button>
    </div>
    <div className="mw-lit-row">
      <Button size="sm" variant="ghost" disabled={localBusy} onClick={() => setMode(mode === "translate" ? "proofread" : "translate")}>
        {mode === "translate" ? "译文校对" : "全文翻译"}
      </Button>
      <Button size="sm" variant="ghost" disabled={localBusy} onClick={() => tools("batch")}>批量翻译与预算</Button>
      <Button size="sm" variant="ghost" disabled={localBusy} onClick={() => tools("bilingual")}>双语 PDF 对照与导出</Button>
    </div>
  </>;
  const options = <details className="mw-lit-options">
    <summary>更多选项</summary>
    <div className="mw-lit-options-body">{more}</div>
  </details>;
  if (mode !== "translate") return <>
    <details className="mw-lit-options" open={mode === "proofread"}>
      <summary>译文校对</summary>
      <div className="mw-lit-options-body">
        <Proofread key={label} host={host} connection={connection} label={label}/>
      </div>
    </details>
    {options}
  </>;
  if (!input.markdown.trim()) return <>
    <p>导入英文 Markdown 或 PDF，或打开一篇已有文献。</p>
    {input.pdf && <Button onClick={() => tools("pdf")}>解析 PDF</Button>}
    {options}
  </>;
  return <div className="mw-lit">
    <TranslationPanel compact key={version + String(!!connection)} source={input.markdown} display={input.display} localHints={hints}
      paperKey={`markweave.translation.v1.${id}.paper`} storageKey={`markweave.translation.v1.${id}.document`}
      connection={connection} modelLabel={modelLabel} signal={stop.signal} onBusy={setLocalBusy}
      onBackground={input.onBackground} settings={() => openSettings("ai")} tools={more}
      onCreate={markdown => input.create(name, markdown, "translation")}
      onDownload={(markdown,draft) => download(draft ? name + "-校订稿" : name, markdown)} />
  </div>;
}

function Proofread({ host, connection, label }: { host: TranslationHost; connection?: Connection; label?: string }) {
  const [instruction, setInstruction] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<{ target: EditTarget; choices: Proposal[] }>();
  const controller = useRef<AbortController | null>(null);
  const firstPreview = useRef<HTMLElement>(null);
  useEffect(() => {
    if (preview) firstPreview.current?.scrollIntoView({ block: "nearest" });
  }, [preview]);
  useEffect(() => () => controller.current?.abort(), []);
  const stale = "文档或版本已变更，请重新生成建议。";

  async function propose() {
    const target = host.editTarget();
    if (!target || controller.current || !label) return;
    const stop = new AbortController();
    controller.current = stop;
    setPending(true);
    setPreview(undefined);
    setMessage("");
    try {
      const plan = createEditRequest(target, instruction);
      const answer = await requestEdit(plan.messages, stop.signal, connection);
      stop.signal.throwIfAborted();
      if (!target.current()) throw new Error(stale);
      setPreview({ target, choices: parseEdits(plan, answer) });
    } catch (e) {
      setMessage(stop.signal.aborted ? "已停止，正文未修改。" : e instanceof Error ? e.message : "校对失败");
    } finally {
      controller.current = null;
      setPending(false);
    }
  }

  function apply(change: Proposal) {
    if (!preview) return;
    setPreview(undefined);
    if (!preview.target.current()) return setMessage(stale);
    if (!preview.target.apply(change)) return setMessage("这处修改跨越了格式或受保护内容。请选中更短的正文重试。");
    setMessage("已修改并选中目标文字。按 Ctrl+Z 可撤销。");
    setInstruction("");
  }

  return <div className="mw-proofread">
    <label>修改建议
      <textarea rows={4} aria-label="修改建议" value={instruction} disabled={pending} maxLength={2000}
        onChange={e => { setInstruction(e.target.value); setPreview(undefined); setMessage(""); }}
        placeholder="把讲模型输出的第二段里的“令牌”改成“词元”，保留身份认证段的译法。" />
    </label>
    <small>{label ? "可先选中文字缩小范围。预览时将指令和相关原译段发送至 " + label + "，可能产生费用。" : "请先设置语言模型或连接后端。"}</small>
    {pending ? <Button onClick={() => controller.current?.abort()}>停止校对</Button> :
      <Button variant="primary" disabled={!instruction.trim() || !label} onClick={() => void propose()}>预览修改</Button>}
    {message && <p role="status">{message}</p>}
    {preview && <>
      <strong>{preview.choices.length > 1 ? "有多个位置，请选择一处应用" : "核对修改"}</strong>
      {preview.choices.map((change, i) => <section key={change.start} ref={i ? undefined : firstPreview}>
        <small>{change.number ? `第 ${change.number} 段` : "标题"}</small>
        {change.original && <p lang="en">{change.original}</p>}
        <p>{change.context.slice(0, change.offset)}<del>{change.before}</del><ins>{change.after}</ins>{change.context.slice(change.offset + change.before.length)}</p>
        <Button variant="primary" size="sm" onClick={() => apply(change)}>应用此处修改</Button>
      </section>)}
      <Button variant="ghost" size="sm" onClick={() => setPreview(undefined)}>放弃建议</Button>
    </>}
  </div>;
}
