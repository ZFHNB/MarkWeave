import { create } from "zustand";
import { getDesktopAPI } from "../../../platform/desktop";
import { modelEndpoint } from "../../assistant";
import { reasoningLabels, type ReasoningEffort } from "../ai/reasoning";

interface ModelSettings {
  providerMode: "demo" | "custom";
  apiBaseUrl: string;
  chatModel: string;
  apiKey: string;
  rememberKey: boolean;
  reasoningEffort: ReasoningEffort;
}

const CONFIG_KEY = "markweave-ai-config";

function loadSettings(): ModelSettings {
  const initial: ModelSettings = { providerMode: "demo", apiBaseUrl: "", chatModel: "", apiKey: "", rememberKey: false, reasoningEffort: "default" };
  try {
    const value = JSON.parse(localStorage.getItem(CONFIG_KEY) ?? "{}");
    if (typeof value?.endpoint === "string") initial.apiBaseUrl = value.endpoint;
    if (typeof value?.model === "string") initial.chatModel = value.model;
    if (value?.providerMode === "custom") initial.providerMode = "custom";
    if (typeof value?.reasoningEffort === "string" && Object.hasOwn(reasoningLabels, value.reasoningEffort)) {
      initial.reasoningEffort = value.reasoningEffort as ReasoningEffort;
    }
    initial.rememberKey = value?.rememberKey === true && Boolean(getDesktopAPI()?.readModelKey);
  } catch {
    // Users can still configure a model for the current session.
  }
  return initial;
}

export const useSettingsStore = create<ModelSettings>(loadSettings);

let keyLoad: Promise<void> | undefined;
export function restoreModelKey(): Promise<void> {
  return keyLoad ??= (async () => {
    const before = useSettingsStore.getState();
    const desktop = getDesktopAPI();
    if (!before.rememberKey || !desktop?.readModelKey) return;
    try {
      const apiKey = await desktop.readModelKey(modelEndpoint(before.apiBaseUrl).href);
      const current = useSettingsStore.getState();
      if (current.apiBaseUrl === before.apiBaseUrl && current.apiKey === before.apiKey && current.rememberKey) {
        useSettingsStore.setState({ apiKey });
      }
    } catch {
      // The configuration can still be opened and repaired.
    }
  })();
}

export async function saveModelSettings(settings: Omit<ModelSettings, "reasoningEffort">): Promise<boolean> {
  await restoreModelKey();
  const desktop = getDesktopAPI();
  const rememberKey = Boolean(settings.rememberKey && settings.apiKey.trim() && desktop?.writeModelKey);
  if (desktop?.writeModelKey && (rememberKey || useSettingsStore.getState().rememberKey)) {
    await desktop.writeModelKey({
      endpoint: rememberKey ? modelEndpoint(settings.apiBaseUrl).href : "",
      key: rememberKey ? settings.apiKey.trim() : "",
    });
  }
  const previous = useSettingsStore.getState();
  const reasoningEffort = previous.chatModel === settings.chatModel && previous.apiBaseUrl === settings.apiBaseUrl
    ? previous.reasoningEffort : "default";
  useSettingsStore.setState({ ...settings, rememberKey, reasoningEffort });
  return persistModelSettings();
}

export function chooseChatModel(chatModel: string, reasoningEffort: ReasoningEffort = "default"): boolean {
  useSettingsStore.setState({ chatModel, reasoningEffort });
  return persistModelSettings();
}

function persistModelSettings(): boolean {
  const { providerMode, apiBaseUrl, chatModel, rememberKey, reasoningEffort } = useSettingsStore.getState();
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify({
      providerMode, endpoint: apiBaseUrl, model: chatModel, rememberKey, reasoningEffort,
    }));
    return true;
  } catch {
    return false;
  }
}
