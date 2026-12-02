import { modelEndpoint } from "../../assistant";
import { requestModel } from "../../model-request";

export const providerPresets = [
  { id: "deepseek", label: "DeepSeek", endpoint: "https://api.deepseek.com", model: "deepseek-flash" },
  { id: "glm", label: "智谱 GLM", endpoint: "https://open.bigmodel.cn/api/paas/v4" },
  { id: "kimi", label: "Kimi", endpoint: "https://api.moonshot.cn/v1" },
  { id: "openai", label: "OpenAI", endpoint: "https://api.openai.com/v1" },
  { id: "qwen", label: "通义千问", endpoint: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen-plus" },
  { id: "siliconflow", label: "硅基流动", endpoint: "https://api.siliconflow.cn/v1" },
  { id: "ollama", label: "Ollama（本机）", endpoint: "http://127.0.0.1:11434/v1" },
] as const;

export function endpointIdentity(value: string): string {
  try {
    return modelEndpoint(value).href;
  } catch {
    return value.trim();
  }
}

export function providerForEndpoint(value: string): (typeof providerPresets)[number] | undefined {
  const id = endpointIdentity(value);
  return providerPresets.find((preset) => endpointIdentity(preset.endpoint) === id);
}

export function modelsEndpoint(endpoint: string): URL {
  const url = modelEndpoint(endpoint);
  url.pathname = url.pathname.replace(/\/chat\/completions$/, "/models");
  return url;
}

export async function fetchProviderModels(endpoint: string, key: string, signal: AbortSignal): Promise<string[]> {
  const url = modelsEndpoint(endpoint);
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(15_000)]);
  let response: Response;
  try {
    response = await requestModel(url, { key, signal: requestSignal });
  } catch {
    requestSignal.throwIfAborted();
    throw new Error("无法检测模型列表，请检查服务地址，也可以直接填写模型名称。");
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 401 || response.status === 403) throw new Error("服务拒绝访问，请检查 API Key 和权限。");
    if (response.status === 404 || response.status === 405) throw new Error("此接口未提供模型列表，请直接填写模型名称。");
    if (response.status === 429) throw new Error("请求过于频繁或额度不足，请稍后重试。");
    throw new Error(`模型列表请求失败（HTTP ${response.status}）。`);
  }
  const payload = await response.json().catch(() => null) as { data?: Array<{ id?: unknown }> } | null;
  requestSignal.throwIfAborted();
  if (!Array.isArray(payload?.data)) throw new Error("服务返回的模型列表格式无法识别，请直接填写模型名称。");
  const models = new Set<string>();
  for (const item of payload.data) {
    const id = typeof item?.id === "string" ? item.id.trim() : "";
    if (!id || id.length > 240 || /embed|rerank|whisper|(?:^|[-_/])tts|dall-?e|moderation|transcribe/i.test(id)) continue;
    models.add(id);
    if (models.size === 200) break;
  }
  return [...models];
}
