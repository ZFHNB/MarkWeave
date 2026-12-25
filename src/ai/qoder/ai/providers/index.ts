import { modelEndpoint, streamModel, type ChatMessage } from "../../../assistant";
import { restoreModelKey, useSettingsStore } from "../../store/settingsStore";
import type { Citation } from "../../types";
import { providerForEndpoint } from "../model-catalog";
import { reasoningParameters } from "../reasoning";

export type ChatTurn = ChatMessage;
export type ProviderKind = "demo" | "custom";

interface StreamOptions {
  signal: AbortSignal;
  citations?: Citation[];
  requireComplete?: boolean;
  metering?: { maxTokens: number; record: (usage: unknown) => void };
}

interface Provider {
  kind: ProviderKind;
  stream(messages: ChatTurn[], options: StreamOptions): AsyncGenerator<string>;
}

export async function resolveProvider(
  mode: ProviderKind,
  options: { probe?: boolean } = {},
): Promise<{ kind: ProviderKind; label: string; detail: string; provider: Provider | null }> {
  if (mode === "demo") {
    return {
      kind: mode, label: "本地模式", detail: "", provider: {
        kind: mode,
        async *stream(_messages, { signal, citations = [] }) {
          signal.throwIfAborted();
          yield citations.map((item) => `- ${item.text} [${item.index}]`).join("\n");
        },
      },
    };
  }
  await restoreModelKey();
  const { apiBaseUrl, chatModel, apiKey, reasoningEffort } = useSettingsStore.getState();
  const config = { endpoint: apiBaseUrl, model: chatModel, key: apiKey, reasoning: reasoningParameters(apiBaseUrl, chatModel, reasoningEffort) };
  try {
    modelEndpoint(config.endpoint);
    if (!chatModel.trim()) throw new Error("请填写模型名称。");
    const preset = providerForEndpoint(config.endpoint);
    if (preset && preset.id !== "ollama" && !apiKey.trim()) throw new Error("请填写该服务商的 API Key。");
    if (options.probe) await testModel(config);
    return {
      kind: mode, label: chatModel, detail: "",
      provider: { kind: mode, stream: (messages, { signal, requireComplete, metering }) => streamModel(config, messages, signal, requireComplete, metering) },
    };
  } catch (error) {
    return { kind: mode, label: chatModel, detail: error instanceof Error ? error.message : String(error), provider: null };
  }
}

export async function testModel(config: Parameters<typeof streamModel>[0], cancel?: AbortSignal): Promise<void> {
  const timeout = AbortSignal.timeout(20_000);
  const signal = cancel ? AbortSignal.any([cancel, timeout]) : timeout;
  for await (const text of streamModel(config, [{ role: "user", content: "请回复「连接成功」。" }], signal)) {
    if (text.trim()) return;
  }
  throw new Error("模型服务未返回文字。");
}
