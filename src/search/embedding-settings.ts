import catalog from "../../electron/embedding-catalog.json";
import { modelEndpoint } from "../ai/assistant";
import { requestModel } from "../ai/model-request";
import { getDesktopAPI } from "../platform/desktop";
import { LocalEmbedding } from "./local-embedding";
import { semanticIndex } from "./semantic-index";

export const localModels = catalog;
const DEFAULT = localModels[0].id;
const SETTINGS_KEY = "markweave-embedding-v1";
const CHINESE_PREFIX = "为这个句子生成表示以用于检索相关文章：";
const ENGLISH_PREFIX = "Represent this sentence for searching relevant passages: ";

export type EmbeddingSettings =
  | { kind: "local"; id: string }
  | { kind: "custom"; endpoint: string; model: string; key: string; remember: boolean };

function load(): EmbeddingSettings {
  try {
    const value = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
    if (value.kind === "local" && localModels.some(({ id }) => id === value.id) &&
        (value.id === DEFAULT || getDesktopAPI()?.embeddingModelStatus)) return { kind: "local", id: value.id };
    if (value.kind === "custom" && typeof value.endpoint === "string" &&
        typeof value.model === "string" && value.model.trim()) {
      return { kind: "custom", endpoint: embeddingEndpoint(value.endpoint).href, model: value.model, key: "",
        remember: value.remember === true && Boolean(getDesktopAPI()?.readModelKey) };
    }
  } catch { /* keep offline default */ }
  return { kind: "local", id: DEFAULT };
}

let settings = load();
export const getEmbeddingSettings = () => settings;
let keyRequest: Promise<string> | undefined;

export function embeddingEndpoint(value: string): URL {
  const url = modelEndpoint(value);
  url.pathname = url.pathname.replace(/(?:\/embeddings)?\/chat\/completions$/, "/embeddings");
  return url;
}

export async function restoreEmbeddingKey(): Promise<string> {
  if (settings.kind !== "custom") return "";
  const saved = settings;
  const desktop = getDesktopAPI();
  if (!saved.remember || saved.key || !desktop?.readModelKey) return saved.key;
  const key = await (keyRequest ??= desktop.readModelKey(saved.endpoint, "embedding").catch(() => ""));
  if (settings === saved) saved.key = key;
  return key;
}

export function readEmbeddingVectors(payload: unknown, count: number): Float32Array[] {
  const list = (payload as { data?: unknown[] } | null)?.data;
  if (!Array.isArray(list) || list.length !== count) throw new Error("服务返回的向量数量不正确。");
  const vectors: Float32Array[] = [];
  let dimension = 0;
  list.forEach((item, position) => {
    const { index = position, embedding } = (item ?? {}) as { index?: number; embedding?: number[] };
    if (!Number.isInteger(index) || index < 0 || index >= count || vectors[index] ||
        !Array.isArray(embedding) || embedding.length < 1 || embedding.length > 8192 ||
        !embedding.every(Number.isFinite) || (dimension && dimension !== embedding.length)) {
      throw new Error("服务返回的向量格式不正确。");
    }
    dimension = embedding.length;
    const norm = Math.hypot(...embedding);
    if (!norm || !Number.isFinite(norm)) throw new Error("服务返回了无效的向量。");
    vectors[index] = Float32Array.from(embedding, (value) => value / norm);
  });
  return vectors;
}

export async function requestEmbeddings(config: Extract<EmbeddingSettings, { kind: "custom" }>, texts: string[], signal: AbortSignal) {
  if (!config.model.trim()) throw new Error("请填写嵌入模型名称。");
  const response = await requestModel(embeddingEndpoint(config.endpoint), {
    key: config.key,
    signal: AbortSignal.any([signal, AbortSignal.timeout(45_000)]),
    body: JSON.stringify({ model: config.model.trim(), input: texts }),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401 || response.status === 403) throw new Error("接口拒绝访问，请检查 API Key 和模型权限。");
    throw new Error(`嵌入接口请求失败（HTTP ${response.status}）。`);
  }
  return readEmbeddingVectors(await response.json(), texts.length);
}

class RemoteEmbedding {
  private controller = new AbortController();
  private dimension = 0;
  private readonly config: Extract<EmbeddingSettings, { kind: "custom" }>;

  constructor(config: Extract<EmbeddingSettings, { kind: "custom" }>) {
    this.config = config;
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    const combined = AbortSignal.any([this.controller.signal, ...(signal ? [signal] : [])]);
    const key = this.config.key || (this.config === settings ? await restoreEmbeddingKey() : "");
    combined.throwIfAborted();
    const vectors = await requestEmbeddings({ ...this.config, key }, texts, combined);
    combined.throwIfAborted();
    if (this.dimension && this.dimension !== vectors[0].length) throw new Error("嵌入模型的向量维度发生变化。");
    this.dimension = vectors[0].length;
    return vectors;
  }

  reset() {
    this.controller.abort();
    this.controller = new AbortController();
  }
}

export function initializeEmbedding(): void {
  if (settings.kind === "custom") {
    semanticIndex.configure(new RemoteEmbedding(settings), "");
    return;
  }
  const model = localModels.find(({ id }) => settings.kind === "local" && id === settings.id) ?? localModels[0];
  const prefix = model.id.includes("-en-") ? ENGLISH_PREFIX : CHINESE_PREFIX;
  semanticIndex.configure(new LocalEmbedding(`Xenova/${model.id}`, model.dimension, !model.bundled), prefix);
}

export async function saveEmbeddingSettings(next: EmbeddingSettings): Promise<void> {
  const desktop = getDesktopAPI();
  const beforeRemembered = settings.kind === "custom" && settings.remember;
  if (next.kind === "custom") next = { ...next, endpoint: embeddingEndpoint(next.endpoint).href, remember: Boolean(next.remember && next.key && desktop?.writeModelKey) };
  const persistKey = next.kind === "custom" && next.remember;
  if (desktop?.writeModelKey && (persistKey || beforeRemembered)) {
    await desktop.writeModelKey(next.kind === "custom" && persistKey
      ? { kind: "embedding", endpoint: next.endpoint, key: next.key }
      : { kind: "embedding", endpoint: "", key: "" });
  }
  settings = next;
  keyRequest = undefined;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next.kind === "local" ? next : { ...next, key: undefined }));
  } finally {
    initializeEmbedding();
  }
}
