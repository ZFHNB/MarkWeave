import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { Check, ChevronDown, ChevronLeft, RotateCcw } from "lucide-react";
import { fetchProviderModels, providerForEndpoint } from "../../ai/model-catalog";
import { reasoningLabels, reasoningProfile, type ReasoningEffort } from "../../ai/reasoning";
import { chooseChatModel, restoreModelKey, useSettingsStore } from "../../store/settingsStore";
import { useUiStore } from "../../store/uiStore";
import { AiModeBadge } from "./AiModeBadge";
import { ProviderIcon } from "./ProviderIcon";

interface CatalogResult {
  endpoint: string;
  key: string;
  models: string[];
  error?: string;
}

function ModelList({ models, selected, onSelect }: {
  models: readonly string[];
  selected: string;
  onSelect: (model: string) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [activeModel, setActiveModel] = useState(selected);
  const activeIndex = Math.max(0, models.indexOf(activeModel));
  const activeId = models.length ? `${id}-${activeIndex}` : undefined;

  useEffect(() => {
    list.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId, models.length]);

  return (
    <div
      ref={list}
      id="ai-chat-model-list"
      className="ai-model-list"
      role="listbox"
      aria-label="可用模型"
      aria-activedescendant={activeId}
      tabIndex={0}
      onKeyDown={(event) => {
        if (!models.length) return;
        const last = models.length - 1;
        const next = { ArrowDown: Math.min(last, activeIndex + 1), ArrowUp: Math.max(0, activeIndex - 1), Home: 0, End: last };
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect(models[activeIndex]);
        } else if (Object.hasOwn(next, event.key)) {
          event.preventDefault();
          setActiveModel(models[next[event.key as keyof typeof next]]);
        }
      }}
    >
      {models.map((model, index) => (
        <button
          id={`${id}-${index}`}
          className="ai-model-option"
          data-active={index === activeIndex ? "" : undefined}
          key={model}
          type="button"
          role="option"
          tabIndex={-1}
          title={model}
          aria-selected={model === selected}
          onClick={() => onSelect(model)}
        >
          <span className="truncate">{model}</span>
          {model === selected ? <Check size={13} className="shrink-0 text-[var(--accent)]" aria-hidden="true" /> : null}
        </button>
      ))}
    </div>
  );
}

export function ChatModelPicker({ disabled, onOpen }: { disabled: boolean; onOpen: () => void }) {
  const { providerMode, apiBaseUrl, apiKey, chatModel, reasoningEffort } = useSettingsStore();
  const openSettings = useUiStore((state) => state.openSettings);
  const pushToast = useUiStore((state) => state.pushToast);
  const [open, setOpen] = useState(false);
  const [showModels, setShowModels] = useState(false);
  const [result, setResult] = useState<CatalogResult>();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const modelSelect = useRef<HTMLButtonElement>(null);
  const closePicker = useCallback(() => {
    setOpen(false);
    setShowModels(false);
  }, []);

  const remote = providerMode === "custom";
  const canList = remote && apiBaseUrl.length > 0;
  const catalog = result?.endpoint === apiBaseUrl && result.key === apiKey ? result : undefined;
  const models = [...new Set([chatModel, ...(catalog?.models ?? [])].filter(Boolean))];
  const profile = reasoningProfile(apiBaseUrl, chatModel);
  const efforts = ["default", ...profile.options] as const;
  const effortIndex = Math.max(0, efforts.indexOf(reasoningEffort));
  const effort = efforts[effortIndex];
  const status = canList
    ? catalog?.error ?? (catalog ? (catalog.models.length ? "" : "服务未返回可选的对话模型") : "正在读取可用模型…")
    : "请在模型设置中填写接口地址";

  useEffect(() => {
    if (!open || !canList) return;
    const controller = new AbortController();
    void (async () => {
      try {
        await restoreModelKey();
        if (controller.signal.aborted || useSettingsStore.getState().apiKey !== apiKey) return;
        const models = await fetchProviderModels(apiBaseUrl, apiKey, controller.signal);
        if (!controller.signal.aborted) setResult({ endpoint: apiBaseUrl, key: apiKey, models });
      } catch (error) {
        if (controller.signal.aborted) return;
        setResult({
          endpoint: apiBaseUrl, key: apiKey, models: [],
          error: error instanceof Error && error.name !== "TimeoutError"
            ? error.message : "获取模型列表超时，可以从设置填写模型名称。",
        });
      }
    })();
    return () => controller.abort();
  }, [open, canList, apiBaseUrl, apiKey]);

  useEffect(() => {
    if (!open) return;
    modelSelect.current?.focus();
    const closeOnPointer = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) closePicker();
    };
    document.addEventListener("pointerdown", closeOnPointer, true);
    return () => document.removeEventListener("pointerdown", closeOnPointer, true);
  }, [open, closePicker]);

  useEffect(() => {
    if (disabled) closePicker();
  }, [disabled, closePicker]);

  const select = (model: string, nextEffort: ReasoningEffort = "default") => {
    if (!chooseChatModel(model, nextEffort)) pushToast("模型选择已在当前会话应用，但无法保存到本机。", "info");
  };

  const closeModelList = () => {
    setShowModels(false);
    requestAnimationFrame(() => modelSelect.current?.focus({ preventScroll: true }));
  };

  const goToSettings = () => {
    closePicker();
    openSettings("ai");
  };

  return (
    <div ref={root} className="flex min-w-0 items-center" onKeyDown={(event) => {
      if (!open || event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      if (showModels) return closeModelList();
      closePicker();
      trigger.current?.focus();
    }}>
      <button
        ref={trigger}
        type="button"
        className="ai-model-trigger ui-focus inline-flex max-w-full min-w-0 items-center gap-1 rounded-md px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-muted)] disabled:opacity-60"
        aria-label="选择模型和推理强度"
        aria-expanded={remote ? open : undefined}
        aria-controls={open ? "ai-chat-model-picker" : undefined}
        disabled={disabled}
        onClick={() => {
          if (!remote) return goToSettings();
          if (open) return closePicker();
          onOpen();
          setOpen(true);
        }}
      >
        <AiModeBadge className="min-w-0" />
        {remote && effort !== "default" ? (
          <span className="shrink-0 text-[10.5px] text-[var(--accent)]">{reasoningLabels[effort]}</span>
        ) : null}
        <ChevronDown size={12} className="shrink-0" aria-hidden="true" />
      </button>
      {open ? (
        <div id="ai-chat-model-picker" className={`ai-model-popover${showModels ? " is-list-open" : ""}`} role="group" aria-label="模型和推理强度">
          <div className="flex items-center justify-between gap-2">
            {showModels ? (
              <button className="ai-model-action ui-focus flex items-center gap-1" type="button" aria-label="返回模型和推理强度" onClick={closeModelList}>
                <ChevronLeft size={13} aria-hidden="true" /> 选择模型
              </button>
            ) : <label htmlFor="ai-chat-model" className="font-semibold text-[var(--text-primary)]">模型</label>}
            <button type="button" className="ai-model-action ui-focus" onClick={goToSettings}>模型设置</button>
          </div>
          {showModels ? (
            <ModelList models={models} selected={chatModel} onSelect={(model) => {
              if (model !== chatModel) select(model);
              closeModelList();
            }} />
          ) : (
            <button ref={modelSelect} id="ai-chat-model" type="button" className="ai-model-select ui-focus"
              title={chatModel || undefined} aria-haspopup="listbox" aria-expanded={false} onClick={() => setShowModels(true)}>
              <span className="flex min-w-0 items-center gap-1.5">
                <ProviderIcon id={providerForEndpoint(apiBaseUrl)?.id ?? ""} size={13} className="shrink-0 text-[var(--text-secondary)]" />
                <span className="truncate">{chatModel || "选择模型"}</span>
              </span>
              <ChevronDown size={13} className="shrink-0" aria-hidden="true" />
            </button>
          )}
          {status ? <span role="status">{status}</span> : null}
          {!showModels ? <div className="ai-reasoning-row">
            <div className="flex items-center justify-between gap-2">
              {profile.options.length ? (
                <>
                  <label htmlFor="ai-reasoning-effort" className="font-semibold text-[var(--text-primary)]">推理强度</label>
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-[var(--accent)]" aria-hidden="true">{reasoningLabels[effort]}</span>
                    <button type="button" className="ai-model-action ui-focus" title="恢复默认推理强度" aria-label="恢复默认推理强度"
                      disabled={effortIndex === 0} onClick={() => select(chatModel)}>
                      <RotateCcw size={12} />
                    </button>
                  </div>
                </>
              ) : (
                <span className="font-semibold text-[var(--text-primary)]">推理强度</span>
              )}
            </div>
            {profile.options.length ? (
              <div className="ai-reasoning-slider" style={{
                "--effort-progress": `${(effortIndex / profile.options.length) * 100}%`,
              } as CSSProperties}>
                <div className="ai-reasoning-track" aria-hidden="true">
                  {efforts.map((option) => <span key={option} />)}
                </div>
                <input
                  id="ai-reasoning-effort"
                  type="range"
                  min={0}
                  max={profile.options.length}
                  step={1}
                  value={effortIndex}
                  aria-valuetext={reasoningLabels[effort]}
                  onChange={(event) => select(chatModel, efforts[event.currentTarget.valueAsNumber])}
                />
              </div>
            ) : (
              <span>此模型使用服务商默认设置</span>
            )}
            {profile.custom ? <span>接口需支持 reasoning_effort</span> : null}
          </div> : null}
        </div>
      ) : null}
    </div>
  );
}
