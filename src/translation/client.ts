import { resolveProvider, type ChatTurn } from "../ai/qoder/ai/providers";
import { useSettingsStore } from "../ai/qoder/store/settingsStore";
import { maxCompletion, type Meter } from "./meter";
import { translationMessages, type Translate } from "./protocol";

export interface Connection { url: string; token: string; batch?: boolean }
export interface Features { model: boolean; pdf: boolean; clip: boolean; batch?: boolean }
export interface Clipping { title: string; markdown: string; finalUrl: string }

export function serviceUrl(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error("请输入完整的服务地址"); }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== "https:" && !(loopback && url.protocol === "http:"))) {
    throw new Error("服务地址需使用 HTTPS 或本机 HTTP，不能包含凭据、参数或片段");
  }
  return url.href.replace(/\/+$/, "");
}

function pause(delay: number, signal: AbortSignal) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, delay);
    function abort() { clearTimeout(timer); reject(signal.reason); }
    signal.addEventListener("abort", abort, { once: true });
  });
}

async function request<T>(connection: Connection, path: string, signal: AbortSignal, body?: object): Promise<T> {
  if (!connection.token.trim()) throw new Error("请先在「服务连接」填写访问凭据");
  const pdf = body instanceof Blob;
  const headers = new Headers({ authorization: "Bearer " + connection.token.trim() });
  if (body) headers.set("content-type", pdf ? "application/pdf" : "application/json");
  const url = serviceUrl(connection.url) + "/api/" + path;
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: body ? "POST" : "GET", body: pdf ? body : JSON.stringify(body), headers,
        signal: AbortSignal.any([signal, AbortSignal.timeout(125_000)]),
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      });
    } catch {
      signal.throwIfAborted();
      throw new Error("连接失败，请检查服务地址、来源许可与网络");
    }
    if (res.status === 429 && !attempt && res.headers.has("retry-after")) {
      await res.body?.cancel();
      await pause(Math.min(61, Number(res.headers.get("retry-after")) + 1) * 1000, signal);
      continue;
    }
    const data = await res.json().catch(() => null);
    if (!res.ok || !data) throw new Error(typeof data?.error === "string" ? data.error : "服务响应异常，请检查连接");
    signal.throwIfAborted();
    return data as T;
  }
}

export function status(connection: Connection, signal: AbortSignal) {
  return request<Features>(connection, "status", signal);
}

export function clip(connection: Connection, url: string, signal: AbortSignal) {
  return request<Clipping>(connection, "fetch-url", signal, { url });
}

export async function parsePdf(connection: Connection, file: Blob, language: "en" | "ch", signal: AbortSignal) {
  if (file.size > 20 * 1024 * 1024) throw new Error("服务单次支持 20 MiB 以内的 PDF");
  const job = await request<{ id: string }>(connection, "parse-doc?language=" + language, signal, file);
  if (!job.id) throw new Error("未收到 PDF 任务编号");
  const until = Date.now() + 600_000;
  while (Date.now() < until) {
    await pause(3200, signal);
    const result = await request<{ state: string; markdown?: string }>(connection, "parse-doc/" + encodeURIComponent(job.id), signal);
    if (result.state === "done" && result.markdown?.trim()) return result.markdown;
    if (result.state !== "pending") throw new Error("PDF 未返回可用正文");
  }
  throw new Error("PDF 解析超时，请稍后重试");
}

export async function translator(connection?: Connection, meter?: Meter): Promise<Translate> {
  const call: Meter = meter ?? ((_messages, invoke) => invoke(() => {}));
  if (connection) {
    const translate: Translate = (task, retry, signal) => call(translationMessages(task, retry), async record => {
      const result = await request<{ text: string; usage?: unknown }>(connection, "translate", signal, { task, retry });
      record(result.usage);
      if (typeof result.text !== "string") throw new Error("后端未返回有效译文");
      return result.text;
    });
    if (connection.batch) translate.batch = (tasks, signal) => call(translationMessages(tasks[0], false, tasks), async record => {
      const { texts, usage } = await request<{ texts: string[]; usage?: unknown }>(connection, "translate/batch", signal, { tasks });
      record(usage);
      if (!Array.isArray(texts) || texts.length !== tasks.length || texts.some(t => typeof t !== "string")) {
        throw new Error("后端返回的段落数量或格式有误");
      }
      return texts;
    });
    return translate;
  }
  const complete = await configuredModel();
  const translate: Translate = (task, retry, signal) => {
    const messages = translationMessages(task, retry);
    return meter ? meter(messages, record => complete(messages, signal, record)) : complete(messages, signal);
  };
  // Keep local inference serial. Independent remote requests can overlap on long documents.
  const url = new URL(useSettingsStore.getState().apiBaseUrl);
  if (url.protocol === "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) translate.parallelism = 3;
  return translate;
}

export async function requestEdit(messages: ChatTurn[], signal: AbortSignal, connection?: Connection) {
  if (!connection) return (await configuredModel())(messages, signal);
  const data = await request<{ choices?: { message?: { content?: string }; finish_reason?: string }[] }>(
    connection, "chat", signal, { messages, stream: false });
  const choice = data.choices?.[0];
  if (typeof choice?.message?.content !== "string" || (choice.finish_reason && choice.finish_reason !== "stop")) {
    throw new Error("未收到完整的修改建议。");
  }
  return choice.message.content;
}

async function configuredModel() {
  const { providerMode: mode, apiBaseUrl, chatModel } = useSettingsStore.getState();
  if (mode !== "custom") throw new Error("请在「语言模型」中选择 OpenAI 兼容模型并保存。");
  const { provider, detail } = await resolveProvider(mode);
  if (!provider) throw new Error("请检查「语言模型」设置。" + detail);
  const settings = useSettingsStore.getState();
  if (settings.providerMode !== mode || settings.apiBaseUrl !== apiBaseUrl || settings.chatModel !== chatModel) {
    throw new Error("模型配置已更改，请确认后重新开始。");
  }
  return async (messages: ChatTurn[], signal: AbortSignal, record?: (usage: unknown) => void) => {
    let result = "";
    signal.throwIfAborted();
    const current = useSettingsStore.getState();
    if (current.providerMode !== mode || current.apiBaseUrl !== apiBaseUrl || current.chatModel !== chatModel ||
        current.apiKey !== settings.apiKey) throw new Error("模型配置已更改，请结束任务并重新确认后续译。");
    for await (const chunk of provider.stream(messages, { signal, requireComplete: true, ...(record ? { metering: { record, maxTokens: maxCompletion } } : {}) })) {
      signal.throwIfAborted();
      result += chunk;
      if (result.length > 32_000) throw new Error("单段译文过长，已暂停");
    }
    return result;
  };
}
