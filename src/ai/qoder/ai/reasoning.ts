export const reasoningLabels = {
  default: "默认", none: "关闭", on: "开启",
  low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高",
} as const;

export type ReasoningEffort = keyof typeof reasoningLabels;
export type ReasoningParameters = {
  reasoning_effort?: Exclude<ReasoningEffort, "default" | "on">;
  thinking?: { type: "enabled" | "disabled" };
  enable_thinking?: boolean;
  thinking_budget?: number;
};

const levels = ["low", "medium", "high"] as const;
const toggle = ["none", "on"] as const;
const budgets = { low: 1024, medium: 4096, high: 8192 } as const;

export function reasoningProfile(endpoint: string, model: string): {
  options: readonly ReasoningEffort[];
  format: "effort" | "thinking" | "budget";
  custom?: boolean;
} {
  const url = URL.parse(endpoint.trim());
  const id = model.trim().toLowerCase();
  switch (url?.hostname) {
    case "api.deepseek.com":
      if (/^deepseek-(?:v4-)?(?:flash|pro)(?:$|[-.])/.test(id)) {
        return { options: ["none", "low", "high", "max"], format: "effort" };
      }
      break;
    case "api.openai.com":
      if (/^gpt-(?:6\.1-terra|6-luna)(?:$|-\d{4}-)/.test(id)) {
        return { options: ["none", ...levels, "xhigh", "max"], format: "effort" };
      }
      if (/^gpt-(?:6(?:\.2)?-(?:astra|sol)|5\.[56])(?:$|-\d{4}-)/.test(id)) {
        return { options: [...levels, "xhigh", "max"], format: "effort" };
      }
      if (/^gpt-5\.[24](?:$|-\d{4}-)/.test(id)) {
        return { options: ["none", ...levels, "xhigh"], format: "effort" };
      }
      if (/^(?:gpt-5(?:\.1|-mini|-nano)?|gpt-6\.1-sol|o[134](?:-mini)?)(?:$|-\d{4}-)/.test(id)) {
        return { options: levels, format: "effort" };
      }
      break;
    case "open.bigmodel.cn":
      if (/^glm-5\.3(?:-flash)?$/.test(id)) return { options: ["low", "high", "max"], format: "effort" };
      if (id === "glm-5.2") return { options: ["none", "high", "max"], format: "effort" };
      if (/^glm-(?:5(?:\.1)?|4\.[67])(?:-flash)?$/.test(id)) return { options: toggle, format: "thinking" };
      break;
    case "api.moonshot.cn":
    case "api.moonshot.ai":
      if (/^kimi-k2\.[56](?:$|-\d{4})/.test(id)) return { options: toggle, format: "thinking" };
      break;
    case "dashscope.aliyuncs.com":
    case "dashscope-intl.aliyuncs.com":
      if (/^qwen(?:3\.[5-8]-(?:plus|flash|max)|-plus-2025-04-28)(?:$|-\d)/.test(id)) {
        return { options: ["none", ...levels], format: "budget" };
      }
      break;
    case "api.siliconflow.cn":
    case "api.siliconflow.com":
      if (/^(?:qwen\/qwen3-(?:8b|14b|32b|30b-a3b|235b-a22b)|deepseek-ai\/deepseek-v3\.[12](?:-terminus|-exp)?)$/.test(id)) {
        return { options: ["none", ...levels], format: "budget" };
      }
      break;
    default:
      if (!url || !id) break;
      if (url.port === "11434" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) {
        if (/^(?:library\/)?gpt-oss(?:$|:)/.test(id)) return { options: levels, format: "effort" };
        if (/^(?:library\/)?qwen3(?:$|:)/.test(id)) return { options: toggle, format: "effort" };
      }
      return { options: levels, format: "effort", custom: true };
  }
  return { options: [], format: "effort" };
}

export function reasoningParameters(endpoint: string, model: string, effort: ReasoningEffort): ReasoningParameters | undefined {
  if (effort === "default") return;
  const { options, format } = reasoningProfile(endpoint, model);
  if (!options.includes(effort)) return;
  if (format === "thinking") return { thinking: { type: effort === "none" ? "disabled" : "enabled" } };
  if (format === "budget") {
    if (effort === "none") return { enable_thinking: false };
    if (effort === "low" || effort === "medium" || effort === "high") {
      return { enable_thinking: true, thinking_budget: budgets[effort] };
    }
    return;
  }
  return { reasoning_effort: effort === "on" ? "medium" : effort };
}
