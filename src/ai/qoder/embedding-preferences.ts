import { getDesktopAPI } from "../../platform/desktop";
import { confirmDialog, toast } from "../../ui/components";
import {
  embeddingEndpoint, getEmbeddingSettings, localModels, requestEmbeddings,
  restoreEmbeddingKey, saveEmbeddingSettings, type EmbeddingSettings,
} from "../../search/embedding-settings";

export async function bindEmbeddingSettings(root: HTMLElement) {
  const before = getEmbeddingSettings();
  const desktop = getDesktopAPI();
  const bundled = localModels[0].id;
  root.innerHTML = `
    <div class="mw-ai-settings">
      <div class="mw-ai-field">
        <div class="ty-settings-info">
          <label class="ty-settings-label" for="mw-embedding-mode">向量来源</label>
          ${desktop?.embeddingModelStatus ? "" : '<span class="ty-settings-desc">内置本地模型可离线运行；其他本地模型可在桌面应用内下载安装。</span>'}
        </div>
        <select class="ty-settings-select" id="mw-embedding-mode" data-embedding-mode>
          <option value="local">本地嵌入模型</option>
          <option value="custom">自定义嵌入接口</option>
        </select>
      </div>
      <fieldset data-embedding-local>
        <div class="mw-embedding-models">${localModels.map((model) => `
          <div class="mw-embedding-model" data-embedding-id="${model.id}">
            <label><input type="radio" name="embedding-model" value="${model.id}"><span><strong>${model.label}</strong><small>${model.size}</small></span></label>
            <div class="mw-embedding-buttons">
              <span data-embedding-progress role="status"></span>
              ${model.bundled ? "" : `<button class="ty-btn" type="button" data-embedding-download>下载</button>
                <button class="ty-btn" type="button" data-embedding-cancel hidden>取消</button>
                <button class="ty-btn" type="button" data-embedding-remove hidden>删除</button>`}
            </div>
          </div>`).join("")}
        </div>
      </fieldset>
      <fieldset data-embedding-custom hidden>
        <div class="mw-ai-field">
          <div class="ty-settings-info">
            <label class="ty-settings-label" for="mw-embedding-endpoint">嵌入接口地址</label>
            <span class="ty-settings-desc">启用自定义接口后，用于检索的笔记片段与查询词会发送到该接口。</span>
          </div>
          <input class="ty-settings-input" id="mw-embedding-endpoint" type="url" data-embedding-endpoint placeholder="https://example.com/v1" spellcheck="false">
        </div>
        <label>嵌入模型名称
          <input class="ty-settings-input" data-embedding-name maxlength="240" spellcheck="false">
        </label>
        <label>嵌入 API Key
          <input class="ty-settings-input" type="password" data-embedding-key autocomplete="new-password" maxlength="8192" spellcheck="false">
        </label>
        ${desktop?.writeModelKey ? '<label class="mw-ai-remember"><input type="checkbox" data-embedding-remember> 在本机加密保存嵌入 API Key</label>' : ""}
        <div class="mw-ai-settings-actions"><button class="ty-btn" type="button" data-embedding-test>测试连接和可用性</button></div>
      </fieldset>
      <p class="ty-modal-desc" data-embedding-status data-model-status role="status"></p>
    </div>`;
  const mode = root.querySelector<HTMLSelectElement>("[data-embedding-mode]")!;
  const local = root.querySelector<HTMLFieldSetElement>("[data-embedding-local]")!;
  const custom = root.querySelector<HTMLFieldSetElement>("[data-embedding-custom]")!;
  const endpoint = root.querySelector<HTMLInputElement>("[data-embedding-endpoint]")!;
  const model = root.querySelector<HTMLInputElement>("[data-embedding-name]")!;
  const key = root.querySelector<HTMLInputElement>("[data-embedding-key]")!;
  const remember = root.querySelector<HTMLInputElement>("[data-embedding-remember]");
  const test = root.querySelector<HTMLButtonElement>("[data-embedding-test]")!;
  const status = root.querySelector<HTMLElement>("[data-embedding-status]")!;
  const rows = [...root.querySelectorAll<HTMLElement>("[data-embedding-id]")];
  const installed = new Set<string>([bundled]);
  let request: AbortController | undefined;
  let disposed = false;
  let polling = false;

  mode.value = before.kind;
  const checked = rows.find((row) => row.dataset.embeddingId === (before.kind === "local" ? before.id : bundled));
  if (checked) checked.querySelector("input")!.checked = true;
  for (const row of rows) row.querySelector("input")!.disabled = row.dataset.embeddingId !== bundled;
  if (before.kind === "custom") {
    endpoint.value = before.endpoint;
    model.value = before.model;
    if (remember) remember.checked = before.remember;
    key.value = await restoreEmbeddingKey();
  }
  let identity = endpoint.value;

  function markChanged() {
    root.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function feedback(message: string, tone = "") {
    status.textContent = message;
    status.dataset.tone = tone;
  }

  function values(): EmbeddingSettings {
    if (mode.value === "local") {
      const selected = local.querySelector<HTMLInputElement>("input:checked")?.value ?? bundled;
      if (!installed.has(selected)) throw new Error("请先下载所选的嵌入模型。");
      return { kind: "local", id: selected };
    }
    if (!model.value.trim()) throw new Error("请填写嵌入模型名称。");
    return {
      kind: "custom", endpoint: embeddingEndpoint(endpoint.value).href, model: model.value.trim(),
      key: key.value.trim(), remember: Boolean(remember?.checked && key.value.trim()),
    };
  }

  async function refreshDownloads() {
    if (disposed || polling) return;
    polling = true;
    try {
      const models = await desktop?.embeddingModelStatus?.() ?? [];
      if (disposed) return;
      installed.clear();
      installed.add(bundled);
      for (const state of models) if (state.installed) installed.add(state.id);
      for (const row of rows) {
        const id = row.dataset.embeddingId!;
        const state = models.find((item) => item.id === id);
        const busy = state?.phase === "downloading";
        const download = row.querySelector<HTMLButtonElement>("[data-embedding-download]");
        const cancel = row.querySelector<HTMLButtonElement>("[data-embedding-cancel]");
        const remove = row.querySelector<HTMLButtonElement>("[data-embedding-remove]");
        row.querySelector("input")!.disabled = !installed.has(id);
        if (download) {
          download.hidden = Boolean(state?.installed || busy);
          download.disabled = !desktop?.downloadEmbeddingModel;
        }
        if (cancel) cancel.hidden = !busy;
        if (remove) remove.hidden = !state?.installed || busy;
        row.querySelector<HTMLElement>("[data-embedding-progress]")!.textContent = busy
          ? state.total ? `下载中 ${Math.min(100, Math.round((state.bytes ?? 0) * 100 / state.total))}%` : "下载中…"
          : state?.installed ? "已下载" : "";
      }
    } catch { /* next refresh can retry */ }
    finally { polling = false; }
  }

  function resetTest() {
    request?.abort();
    request = undefined;
    test.disabled = false;
    feedback("");
  }

  function updateMode() {
    custom.hidden = mode.value !== "custom";
    local.hidden = !custom.hidden;
    resetTest();
  }

  for (const row of rows) {
    const id = row.dataset.embeddingId!;
    row.querySelector("[data-embedding-download]")?.addEventListener("click", async () => {
      const operation = desktop?.downloadEmbeddingModel?.(id);
      void refreshDownloads();
      try { await operation; }
      catch (error) { feedback(error instanceof Error ? error.message : "下载失败。", "error"); }
      finally { void refreshDownloads(); }
    });
    row.querySelector("[data-embedding-cancel]")?.addEventListener("click", () => void desktop?.cancelEmbeddingModel?.(id));
    row.querySelector("[data-embedding-remove]")?.addEventListener("click", async () => {
      if (!await confirmDialog("移除这套本地模型文件？需要时可以重新下载。", { title: "删除嵌入模型", confirmLabel: "删除", danger: true })) return;
      try {
        const current = getEmbeddingSettings();
        if (current.kind === "local" && current.id === id) await saveEmbeddingSettings({ kind: "local", id: bundled });
        await desktop?.removeEmbeddingModel?.(id);
        if (row.querySelector("input")?.checked) {
          local.querySelector<HTMLInputElement>(`input[value="${bundled}"]`)!.checked = true;
          markChanged();
        }
        await refreshDownloads();
        feedback("本地模型已移入回收站。", "success");
      } catch (error) {
        feedback(error instanceof Error ? error.message : "删除失败。", "error");
      }
    });
  }
  mode.addEventListener("change", updateMode);
  endpoint.addEventListener("input", () => {
    let next: string;
    try { next = embeddingEndpoint(endpoint.value).href; } catch { next = endpoint.value.trim(); }
    if (next !== identity) {
      key.value = "";
      if (remember) remember.checked = false;
      identity = next;
    }
    resetTest();
  });
  model.addEventListener("input", resetTest);
  key.addEventListener("input", resetTest);
  test.addEventListener("click", async () => {
    resetTest();
    const controller = new AbortController();
    request = controller;
    test.disabled = true;
    feedback("正在请求测试向量…");
    try {
      const config = values();
      if (config.kind !== "custom") return;
      const vectors = await requestEmbeddings(config, ["嵌入连接测试", "向量可用性验证"], controller.signal);
      if (request === controller) feedback(`连接成功，返回 ${vectors.length} 个 ${vectors[0].length} 维向量。`, "success");
    } catch (error) {
      if (request === controller) feedback(error instanceof Error ? error.message : "测试失败。", "error");
    } finally {
      if (request === controller) {
        request = undefined;
        test.disabled = false;
      }
    }
  });
  updateMode();
  await refreshDownloads();
  const timer = desktop?.embeddingModelStatus ? window.setInterval(() => void refreshDownloads(), 950) : undefined;
  return {
    validate(): boolean {
      try { values(); return true; }
      catch (error) { feedback((error as Error).message, "error"); return false; }
    },
    async save(): Promise<boolean> {
      try {
        const next = values();
        if (JSON.stringify(next) !== JSON.stringify(getEmbeddingSettings())) await saveEmbeddingSettings(next);
        return true;
      } catch (error) {
        if (error instanceof Error && error.name === "QuotaExceededError") {
          toast("本机偏好设置无法写入，嵌入模型已在当前会话应用。", "info");
          return true;
        }
        feedback(error instanceof Error ? error.message : "无法保存嵌入模型。", "error");
        return false;
      }
    },
    destroy() {
      disposed = true;
      clearInterval(timer);
      resetTest();
    },
  };
}
