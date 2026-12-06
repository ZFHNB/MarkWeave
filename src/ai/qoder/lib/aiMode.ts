import { providerForEndpoint } from "../ai/model-catalog";
import { useAiStore } from "../store/aiStore";
import { useSettingsStore } from "../store/settingsStore";

export interface AiModeInfo {
  mode: "local-demo" | "custom" | "unavailable";
  badge: string;
  compact: string;
  hover: string;
  tone: "neutral" | "success" | "warning";
  providerId?: string;
}

export function useAiMode(): AiModeInfo {
  const providerMode = useSettingsStore((state) => state.providerMode);
  const model = useSettingsStore((state) => state.chatModel);
  const endpoint = useSettingsStore((state) => state.apiBaseUrl);
  const ready = useAiStore((state) => state.providerReady);
  if (providerMode === "demo") {
    return { mode: "local-demo", badge: "本地模式", compact: "本地", hover: "原文检索与抽取式摘要在本机运行", tone: "neutral" };
  }
  const provider = providerForEndpoint(endpoint);
  return ready
    ? {
        mode: "custom",
        badge: model,
        compact: model,
        hover: `${provider?.label ?? "自定义接口"} · ${model}`,
        tone: "success",
        providerId: provider?.id ?? "",
      }
    : { mode: "unavailable", badge: "待配置", compact: "待配置", hover: "检查模型接口和名称", tone: "warning" };
}

export function modeToneClass(tone: AiModeInfo["tone"]): string {
  switch (tone) {
    case "success": return "border-[var(--border-default)] bg-[var(--accent-subtle)] text-[var(--accent)]";
    case "warning": return "border-[var(--border-default)] bg-[var(--warning-subtle)] text-[var(--warning)]";
    default: return "border-[var(--border-default)] bg-[var(--bg-subtle)] text-[var(--text-secondary)]";
  }
}
