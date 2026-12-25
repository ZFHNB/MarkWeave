import { openDialog, toast } from "../../ui/components";
import { getDesktopAPI } from "../../platform/desktop";
import { modelEndpoint } from "../assistant";
import { endpointIdentity, fetchProviderModels, providerForEndpoint, providerPresets } from "./ai/model-catalog";
import { renderProviderIconHtml } from "./ai/provider-icons";
import { testModel } from "./ai/providers";
import { restoreModelKey, saveModelSettings, useSettingsStore } from "./store/settingsStore";
import { useUiStore } from "./store/uiStore";
import "../panel.css";

export function modelSettingsMarkup(): string {
  const hasVault = Boolean(getDesktopAPI()?.writeModelKey);
  const presets = [{ id: "", label: "自定义接口" }, ...providerPresets];
  const keyDesc = hasVault
    ? "提问时会向当前配置的接口发送问题、引用片段与近期对话；摘要会发送当前文档部分内容。"
    : "API Key 仅用于当前会话。提问时会向当前配置的接口发送问题、引用片段与近期对话；摘要会发送当前文档部分内容。";
  return `
      <form class="mw-ai-settings" autocomplete="off">
        <label>使用模式
          <select class="ty-settings-select" name="mode">
            <option value="demo">本地检索与摘要</option>
            <option value="custom">OpenAI 兼容模型</option>
          </select>
        </label>
        <fieldset>
          <div>服务商
            <div class="mw-provider-list" role="group" aria-label="模型服务商">
              ${presets.map((preset) => `<button class="ty-btn" type="button" data-model-provider="${preset.id}" aria-pressed="false"><span class="mw-provider-symbol" aria-hidden="true">${renderProviderIconHtml(preset.id, 15)}</span>${preset.label}</button>`).join("")}
            </div>
          </div>
          <label>接口地址
            <input class="ty-settings-input" type="url" name="endpoint" placeholder="https://api.openai.com/v1" autocomplete="off" spellcheck="false">
          </label>
          <div class="mw-ai-setting-row">
            <label>模型名称
              <input class="ty-settings-input" name="model" maxlength="240" spellcheck="false">
            </label>
            <button class="ty-btn" type="button" data-model-detect>检测模型</button>
          </div>
          <select class="ty-settings-select" aria-label="检测到的模型" data-model-list hidden></select>
          <div class="mw-ai-setting-row">
            <div class="mw-ai-field">
              <div class="ty-settings-info">
                <label class="ty-settings-label" for="mw-model-api-key">API Key</label>
                <span class="ty-settings-desc">${keyDesc}</span>
              </div>
              <input class="ty-settings-input" id="mw-model-api-key" name="key" type="password" autocomplete="new-password" maxlength="8192" spellcheck="false">
            </div>
            <button class="ty-btn" type="button" data-model-reveal aria-pressed="false">显示</button>
            <button class="ty-btn" type="button" data-model-clear>清除</button>
          </div>
          ${hasVault ? '<label class="mw-ai-remember"><input type="checkbox" name="remember"> 在本机加密保存 API Key</label>' : ""}
          <div class="mw-ai-settings-actions">
            <button class="ty-btn" type="button" data-model-test>测试连接</button>
          </div>
        </fieldset>
        <p role="status" class="ty-modal-desc" data-model-status></p>
      </form>
`;
}

export async function bindModelSettings(root: HTMLElement) {
  let request: AbortController | undefined;
  await restoreModelKey();
  const before = useSettingsStore.getState();
  const mode = root.querySelector<HTMLSelectElement>("[name=mode]")!;
  const providers = [...root.querySelectorAll<HTMLButtonElement>("[data-model-provider]")];
  const endpoint = root.querySelector<HTMLInputElement>("[name=endpoint]")!;
  const model = root.querySelector<HTMLInputElement>("[name=model]")!;
  const key = root.querySelector<HTMLInputElement>("[name=key]")!;
  const remember = root.querySelector<HTMLInputElement>("[name=remember]");
  const fields = root.querySelector<HTMLFieldSetElement>("fieldset")!;
  const test = root.querySelector<HTMLButtonElement>("[data-model-test]")!;
  const detect = root.querySelector<HTMLButtonElement>("[data-model-detect]")!;
  const list = root.querySelector<HTMLSelectElement>("[data-model-list]")!;
  const reveal = root.querySelector<HTMLButtonElement>("[data-model-reveal]")!;
  const clear = root.querySelector<HTMLButtonElement>("[data-model-clear]")!;
  const status = root.querySelector<HTMLElement>("[data-model-status]")!;

  mode.value = before.providerMode;
  endpoint.value = before.apiBaseUrl;
  model.value = before.chatModel;
  key.value = before.apiKey;
  if (remember) remember.checked = before.rememberKey;
  let activeEndpoint = endpointIdentity(endpoint.value);

  function setStatus(text: string, tone = ""): void {
    status.textContent = text;
    status.dataset.tone = tone;
  }

  function resetProbe(dropModels = false): void {
    request?.abort();
    request = undefined;
    test.disabled = false;
    detect.disabled = false;
    if (dropModels) {
      list.hidden = true;
      list.replaceChildren();
    }
    setStatus("");
  }

  function updateMode(): void {
    fields.hidden = mode.value !== "custom";
    fields.disabled = fields.hidden;
    resetProbe();
  }

  function keyVisibility(visible: boolean): void {
    key.type = visible ? "text" : "password";
    reveal.textContent = visible ? "隐藏" : "显示";
    reveal.setAttribute("aria-pressed", String(visible));
    reveal.setAttribute("aria-label", visible ? "隐藏 API Key" : "显示 API Key");
  }

  function syncKeyControls(): void {
    clear.disabled = !key.value;
    if (remember) remember.disabled = !key.value.trim();
  }

  function resetKey(): void {
    key.value = "";
    if (remember) remember.checked = false;
    keyVisibility(false);
    syncKeyControls();
  }

  function endpointChanged(): void {
    const identity = endpointIdentity(endpoint.value);
    const changed = identity !== activeEndpoint;
    if (changed) resetKey();
    activeEndpoint = identity;
    updateProvider();
    resetProbe(changed);
  }

  function getConfig() {
    return { endpoint: endpoint.value.trim(), model: model.value.trim(), key: key.value.trim() };
  }

  async function probe(action: "detect" | "test"): Promise<void> {
    resetProbe(action === "detect");
    const controller = new AbortController();
    request = controller;
    test.disabled = true;
    detect.disabled = true;
    const config = getConfig();
    setStatus(action === "detect" ? "正在检测模型…" : "正在测试连接…");
    try {
      if (action === "detect") {
        const models = await fetchProviderModels(config.endpoint, config.key, controller.signal);
        if (request !== controller) return;
        if (!models.length) {
          setStatus("服务未返回可选的对话模型，可以直接填写模型名称。");
          return;
        }
        list.replaceChildren(new Option("选择检测到的模型", ""), ...models.map((id) => new Option(id, id)));
        if (!model.value.trim()) {
          model.value = models[0];
          root.dispatchEvent(new Event("change", { bubbles: true }));
        }
        list.value = models.includes(model.value) ? model.value : "";
        list.hidden = false;
        setStatus(`已检测到 ${models.length} 个模型`, "success");
      } else {
        await testModel(config, controller.signal);
        if (request === controller) setStatus("连接成功，模型已返回内容。", "success");
      }
    } catch (error) {
      if (request !== controller || controller.signal.aborted) return;
      setStatus(error instanceof Error && error.name === "TimeoutError"
        ? "请求超时，请检查服务是否可用。"
        : error instanceof Error ? error.message : "连接失败。", "error");
    } finally {
      if (request === controller) {
        request = undefined;
        test.disabled = false;
        detect.disabled = false;
      }
    }
  }

  function updateProvider(): void {
    const id = providerForEndpoint(endpoint.value)?.id ?? "";
    providers.forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.modelProvider === id)));
  }

  function validate(): boolean {
    const config = getConfig();
    try {
      if (mode.value === "custom") {
        modelEndpoint(config.endpoint);
        if (!config.model) throw new Error("请填写模型名称，或先检测模型。");
      }
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "配置不正确。", "error");
      return false;
    }
  }

  async function save(): Promise<boolean> {
    const config = getConfig();
    const providerMode = mode.value === "custom" ? "custom" : "demo";
    const rememberKey = Boolean(remember?.checked);
    if (providerMode === before.providerMode && config.endpoint === before.apiBaseUrl &&
        config.model === before.chatModel && config.key === before.apiKey && rememberKey === before.rememberKey) return true;
    resetProbe();
    try {
      if (!await saveModelSettings({
        providerMode, apiBaseUrl: config.endpoint, chatModel: config.model,
        apiKey: config.key, rememberKey,
      })) toast("本机偏好设置无法写入，配置已在当前会话应用。", "info");
      return true;
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "无法保存配置。", "error");
      return false;
    }
  }

  mode.addEventListener("change", updateMode);
  providers.forEach((button) => button.addEventListener("click", () => {
    const preset = providerPresets.find((item) => item.id === button.dataset.modelProvider);
    if (!preset) {
      endpoint.focus();
      endpoint.select();
      return;
    }
    if (endpointIdentity(preset.endpoint) !== activeEndpoint) {
      endpoint.value = preset.endpoint;
      model.value = "model" in preset ? preset.model : "";
      endpointChanged();
      root.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }));
  endpoint.addEventListener("input", endpointChanged);
  key.addEventListener("input", () => {
    if (remember && !key.value.trim()) remember.checked = false;
    syncKeyControls();
    resetProbe(true);
  });
  model.addEventListener("input", () => resetProbe());
  list.addEventListener("change", () => {
    if (list.value) model.value = list.value;
    resetProbe();
  });
  reveal.addEventListener("click", () => keyVisibility(key.type === "password"));
  clear.addEventListener("click", () => {
    resetKey(); resetProbe(true); key.focus();
    root.dispatchEvent(new Event("change", { bubbles: true }));
  });
  detect.addEventListener("click", () => void probe("detect"));
  test.addEventListener("click", () => void probe("test"));
  root.querySelector("form")?.addEventListener("submit", (event) => event.preventDefault());
  updateMode();
  keyVisibility(false);
  syncKeyControls();
  updateProvider();
  return { validate, save, destroy: () => resetProbe() };
}

export async function openModelSettings(): Promise<void> {
  if (document.querySelector(".mw-ai-settings")) return;
  let binding: Awaited<ReturnType<typeof bindModelSettings>> | undefined;
  let saving = false;
  const dialog = openDialog({
    title: "AI 模型设置",
    body: modelSettingsMarkup(),
    actions: [
      { label: "取消" },
      { label: "保存", variant: "primary", close: false, onClick: async () => {
        if (!binding || saving || !binding.validate()) return;
        saving = true;
        try { if (await binding.save()) dialog.close(); }
        finally { saving = false; }
      } },
    ],
    onClose: () => {
      binding?.destroy();
      useUiStore.setState({ settingsOpen: false });
    },
  });
  binding = await bindModelSettings(dialog.overlay);
  if (!dialog.overlay.isConnected) {
    binding.destroy();
  } else {
    dialog.refreshTooltips();
  }
}
