import { renderUMLToSVG } from "../diagram/uml/render";
import { looksLikeUMLDocument, parseUMLDocument } from "../diagram/uml/serializer";
import { MermaidInteractor } from "../editor/diagram/mermaid-interactor";
import { getDefaultMermaidPreviewMode, renderMermaidSvg, type MermaidCurve, type MermaidPreviewMode } from "../editor/diagram/mermaid-preview";
import { openDialog } from "../ui/components";
import { DIAGRAM_KINDS, DIAGRAM_TEMPLATES, generateDiagramFromDescription, inferDiagramKind,
  type AiDiagramKind, type DiagramDirection, type DiagramEngine, type DiagramSpacing } from "./diagram-generator";
import "./diagram-dialog.css";

export interface AiDiagramDialogOptions {
  initialText?: string;
  existingCode?: string;
  defaultKind?: AiDiagramKind;
  previewMode?: MermaidPreviewMode;
  onApply: (source: string, kind: AiDiagramKind) => void | string | Promise<void | string>;
}

interface DiagramPreview {
  source: string;
  kind: AiDiagramKind;
  svg: string;
}

const ZOOM_STEP = 1.2;
const MIN_ZOOM = 0.3;
const MAX_ZOOM = 3;

export function showAiDiagramDialog(options: AiDiagramDialogOptions) {
  const original = options.existingCode;
  const refactoring = original !== undefined;
  const mode = options.previewMode ?? getDefaultMermaidPreviewMode();
  const originalKind = original ? inferDiagramKind(original) : "flowchart";
  let validated: DiagramPreview | null = null;
  let originalPreview: DiagramPreview | null = null;
  let originalError = "";
  let generation: AbortController | null = null;
  let validation: AbortController | null = null;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let applying = false;
  const originalRender = new AbortController();
  const previewInteractor = new MermaidInteractor();

  const handle = openDialog({
    title: refactoring ? "AI 图表重构" : "AI 生成图表",
    maxWidth: 1100,
    autoFocus: "#ai-diagram-prompt",
    body: `
      <div class="ai-diagram-controls">
        <label>图表类型<select id="ai-diagram-kind" class="ty-settings-select">
          ${refactoring ? '<option value="same">保留原图类型</option>' : ""}
          ${Object.entries(DIAGRAM_KINDS).filter(([kind]) => !refactoring || kind !== "uml")
            .map(([kind, label]) => `<option value="${kind}">${label}</option>`).join("")}
        </select></label>
        <label>生成方式<select id="ai-diagram-engine" class="ty-settings-select">
          <option value="auto">跟随 AI 设置</option><option value="local">本地规则</option><option value="external">外部模型</option>
        </select></label>
        ${refactoring ? `<label>优化模板<select id="ai-diagram-template" class="ty-settings-select">
          <option value="">自定义要求</option>
          ${Object.entries(DIAGRAM_TEMPLATES).map(([id, item]) => `<option value="${id}">${item.label}</option>`).join("")}
        </select></label>` : ""}
        <label>布局方向<select id="ai-diagram-direction" class="ty-settings-select">
          <option value="keep">${refactoring ? "跟随原图" : "自动"}</option><option value="TD">自上而下</option><option value="LR">从左到右</option><option value="BT">自下而上</option><option value="RL">从右到左</option>
        </select></label>
        <label>节点间距<select id="ai-diagram-spacing" class="ty-settings-select">
          <option value="balanced">均衡</option><option value="compact">紧凑</option><option value="spacious">宽松</option>
        </select></label>
        <label>连线样式<select id="ai-diagram-curve" class="ty-settings-select">
          <option value="">${refactoring ? "跟随原图" : "默认"}</option><option value="basis">圆角</option><option value="stepBefore">直角</option><option value="linear">直线</option>
        </select></label>
      </div>
      <div>
        <label class="ai-diagram-field" for="ai-diagram-prompt">${refactoring ? "修改要求" : "图表描述"}</label>
        <textarea id="ai-diagram-prompt" rows="4" placeholder="描述关键步骤、组件与它们之间的关系"></textarea>
      </div>
      <div class="ai-diagram-panes">
        <section class="ai-diagram-source-pane">
          <div class="ai-diagram-pane-header">
            <label for="ai-diagram-code">图表源码</label>
            <button type="button" class="ty-btn" id="ai-diagram-regen">生成预览</button>
          </div>
          <textarea id="ai-diagram-code" rows="12" spellcheck="false"></textarea>
        </section>
        <section class="ai-diagram-preview-pane" aria-label="可视化预览">
          <div class="ai-diagram-pane-header">
            <span>可视化预览</span>
            <div class="ai-diagram-preview-tools">
              ${refactoring ? `<button type="button" class="ty-btn" id="ai-diagram-before" aria-pressed="true">重构前</button>
              <button type="button" class="ty-btn" id="ai-diagram-after" aria-pressed="false">重构后</button>` : ""}
              <div class="ai-diagram-zoom-tools" role="group" aria-label="预览缩放">
                <button type="button" class="ty-btn" id="ai-diagram-zoom-out" aria-label="缩小预览" title="缩小预览">−</button>
                <button type="button" class="ty-btn" id="ai-diagram-zoom" aria-label="放大预览" title="放大预览">+</button>
                <button type="button" class="ty-btn" id="ai-diagram-fit" aria-label="适应图表宽度">适应</button>
              </div>
            </div>
          </div>
          <div class="md-diagram-preview ai-diagram-preview" id="ai-diagram-preview" tabindex="0" role="region"
               aria-label="图表预览画布" title="Ctrl+滚轮缩放，聚焦后可用 + / −"></div>
        </section>
      </div>
      <div class="ai-diagram-status" id="ai-diagram-status" role="status" aria-live="polite"></div>
    `,
    actions: [
      { label: "取消" },
      { label: refactoring ? "替换原图表" : "插入图表", variant: "primary", close: false, onClick: () => { void apply(); } },
    ],
    onClose: () => {
      generation?.abort();
      validation?.abort();
      originalRender.abort();
      clearTimeout(debounce);
      previewInteractor.destroy();
    },
  });
  handle.overlay.classList.add("ai-diagram-overlay");

  const prompt = handle.query<HTMLTextAreaElement>("#ai-diagram-prompt")!;
  const code = handle.query<HTMLTextAreaElement>("#ai-diagram-code")!;
  const type = handle.query<HTMLSelectElement>("#ai-diagram-kind")!;
  const engine = handle.query<HTMLSelectElement>("#ai-diagram-engine")!;
  const template = handle.query<HTMLSelectElement>("#ai-diagram-template");
  const direction = handle.query<HTMLSelectElement>("#ai-diagram-direction")!;
  const spacing = handle.query<HTMLSelectElement>("#ai-diagram-spacing")!;
  const curve = handle.query<HTMLSelectElement>("#ai-diagram-curve")!;
  const preview = handle.query("#ai-diagram-preview")!;
  const status = handle.query("#ai-diagram-status")!;
  const generateBtn = handle.query<HTMLButtonElement>("#ai-diagram-regen")!;
  const applyBtn = handle.query<HTMLButtonElement>("[data-action-index='1']")!;
  const beforeBtn = handle.query<HTMLButtonElement>("#ai-diagram-before");
  const afterBtn = handle.query<HTMLButtonElement>("#ai-diagram-after");
  const zoomInBtn = handle.query<HTMLButtonElement>("#ai-diagram-zoom")!;
  const zoomOutBtn = handle.query<HTMLButtonElement>("#ai-diagram-zoom-out")!;
  const fitBtn = handle.query<HTMLButtonElement>("#ai-diagram-fit")!;
  let showOriginal = refactoring;
  let previewSvg: SVGSVGElement | null = null;
  let zoomBaseWidth: number | undefined;
  let previewZoom = 1;

  type.value = refactoring ? "same" : options.defaultKind ?? "flowchart";
  const initialTemplate = options.initialText === undefined && refactoring;
  if (template && initialTemplate) template.value = "readability";
  prompt.value = options.initialText ?? (initialTemplate ? DIAGRAM_TEMPLATES.readability.prompt : "");

  const kind = (): AiDiagramKind => type.value === "same" ? originalKind : type.value as AiDiagramKind;
  const setStatus = (message: string, error = false) => {
    status.textContent = message;
    status.classList.toggle("is-error", error);
  };

  function updateControls() {
    const flowchart = kind() === "flowchart" || kind() === "architecture";
    for (const control of [direction, spacing, curve]) control.disabled = !flowchart;
    engine.disabled = kind() === "uml";
    applyBtn.disabled = applying || !validated || validated.source !== code.value || validated.kind !== kind();
  }

  function updateZoomControls() {
    zoomInBtn.disabled = !previewSvg || previewZoom === MAX_ZOOM;
    zoomOutBtn.disabled = !previewSvg || previewZoom === MIN_ZOOM;
    fitBtn.disabled = !previewSvg;
  }

  function resetPreviewViewport() {
    zoomBaseWidth = undefined;
    previewZoom = 1;
    preview.scrollLeft = 0;
    preview.scrollTop = 0;
    updateZoomControls();
  }

  function zoomPreview(factor: number, anchor?: { x: number; y: number }) {
    if (!previewSvg) return;
    const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, previewZoom * factor));
    if (zoom === previewZoom) return;
    const before = previewSvg.getBoundingClientRect();
    if (before.width <= 0 || before.height <= 0) return;
    const viewport = preview.getBoundingClientRect();
    const x = anchor?.x ?? viewport.left + preview.clientLeft + preview.clientWidth / 2;
    const y = anchor?.y ?? viewport.top + preview.clientTop + preview.clientHeight / 2;
    const relativeX = Math.max(0, Math.min(1, (x - before.left) / before.width));
    const relativeY = Math.max(0, Math.min(1, (y - before.top) / before.height));

    zoomBaseWidth ??= before.width;
    previewZoom = zoom;
    previewSvg.style.width = `${zoomBaseWidth * zoom}px`;
    previewSvg.style.maxWidth = "none";

    // 根据图形内的相对位置补偿滚动，让光标下的图形尽量保持原位。
    const after = previewSvg.getBoundingClientRect();
    preview.scrollLeft += after.left - before.left + (after.width - before.width) * relativeX;
    preview.scrollTop += after.top - before.top + (after.height - before.height) * relativeY;
    updateZoomControls();
  }

  function drawPreview() {
    previewInteractor.destroy();
    beforeBtn?.setAttribute("aria-pressed", String(showOriginal));
    afterBtn?.setAttribute("aria-pressed", String(!showOriginal));
    const showing = showOriginal ? originalPreview : validated;
    preview.classList.remove("is-custom-mode", "is-standard-mode");
    previewSvg = null;
    if (showing) {
      preview.innerHTML = showing.svg;
      previewSvg = preview.querySelector("svg");
      if (previewSvg && showing.kind !== "uml") {
        previewInteractor.attach(previewSvg, preview, () => showing.source, () => {}, () => {}, mode, true);
      }
    } else {
      preview.textContent = showOriginal ? originalError || "正在渲染原图…"
        : code.value ? "正在等待可用的图表源码" : "生成或输入源码后将在这里预览。";
    }
    resetPreviewViewport();
  }

  async function render(source: string, diagramKind: AiDiagramKind, signal: AbortSignal): Promise<DiagramPreview> {
    if (diagramKind === "uml") {
      if (!looksLikeUMLDocument(source)) throw new Error("请输入包含图形的 UML JSON。");
      const result = parseUMLDocument(source);
      if (result.warnings.length) throw new Error(result.warnings.join("；"));
      const svg = renderUMLToSVG(result.document, { dark: document.body.classList.contains("theme-night"), cropToContent: true });
      return { source, kind: diagramKind, svg };
    }
    const svg = await renderMermaidSvg(source.trim(), { mode, signal });
    if (!/<svg\b/i.test(svg)) throw new Error("无法生成 Mermaid 预览。");
    return { source, kind: diagramKind, svg };
  }

  function invalidateCandidate() {
    validation?.abort();
    clearTimeout(debounce);
    validated = null;
    updateControls();
    if (!showOriginal) drawPreview();
  }

  async function validate(source: string, diagramKind: AiDiagramKind, message: string) {
    const request = new AbortController();
    validation = request;
    try {
      const result = await render(source, diagramKind, request.signal);
      if (request.signal.aborted || source !== code.value || diagramKind !== kind() || !handle.overlay.isConnected) return;
      validated = result;
      setStatus(message);
    } catch (error) {
      if (request.signal.aborted) return;
      setStatus(error instanceof Error ? error.message : "图表验证失败。", true);
    } finally {
      if (validation === request && !request.signal.aborted) {
        updateControls();
        if (!showOriginal) drawPreview();
      }
    }
  }

  async function runGenerate() {
    generation?.abort();
    const request = new AbortController();
    generation = request;
    invalidateCandidate();
    const diagramKind = kind();
    setStatus("正在生成图表…");
    generateBtn.disabled = true;
    try {
      const result = await generateDiagramFromDescription(prompt.value, diagramKind, original, {
        engine: engine.value as DiagramEngine,
        direction: direction.disabled ? undefined : direction.value as DiagramDirection,
        spacing: spacing.disabled ? undefined : spacing.value as DiagramSpacing,
        curve: curve.disabled ? undefined : (curve.value || undefined) as MermaidCurve | undefined,
        preserveKind: type.value === "same",
        signal: request.signal,
      });
      if (request.signal.aborted || !handle.overlay.isConnected) return;
      code.value = result.umlJson ?? result.mermaidCode ?? "";
      showOriginal = false;
      drawPreview();
      let message = result.usedLlm ? "外部模型生成，预览已更新。" : "本地规则生成，预览已更新。";
      if (refactoring && !result.usedLlm) {
        message = result.mermaidCode === original ? "已载入原图，可编辑源码。" : "本地规则已更新布局。可在源码中编辑结构。";
      }
      await validate(code.value, diagramKind, message);
    } catch (error) {
      if (request.signal.aborted) return;
      setStatus(error instanceof Error ? error.message : "生成图表失败。", true);
    } finally {
      if (generation === request) {
        generation = null;
        generateBtn.disabled = false;
      }
    }
  }

  async function apply() {
    if (applying || !validated || validated.source !== code.value || validated.kind !== kind()) return;
    applying = true;
    updateControls();
    try {
      const error = await options.onApply(validated.source, validated.kind);
      if (error) setStatus(error, true);
      else handle.close();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "无法写入图表。", true);
    } finally {
      applying = false;
      updateControls();
    }
  }

  function cancelGeneration() {
    generation?.abort();
    generation = null;
    generateBtn.disabled = false;
  }

  generateBtn.addEventListener("click", () => { void runGenerate(); });
  code.addEventListener("input", () => {
    cancelGeneration();
    showOriginal = false;
    invalidateCandidate();
    if (!code.value.trim()) {
      setStatus("请输入图表源码。");
      return;
    }
    setStatus("正在验证源码…");
    debounce = setTimeout(() => { void validate(code.value, kind(), "源码有效，预览已更新。"); }, 220);
  });
  handle.overlay.querySelectorAll("select").forEach((control) => control.addEventListener("change", () => {
    cancelGeneration();
    if (control === template && template.value) {
      const preset = DIAGRAM_TEMPLATES[template.value as keyof typeof DIAGRAM_TEMPLATES];
      prompt.value = preset.prompt;
      direction.value = preset.direction;
      spacing.value = preset.spacing;
      curve.value = preset.curve;
    }
    invalidateCandidate();
    setStatus("点击生成预览以应用绘图选项。");
  }));
  prompt.addEventListener("input", () => {
    if (template) template.value = "";
    if (generation) {
      cancelGeneration();
      invalidateCandidate();
    }
  });
  beforeBtn?.addEventListener("click", () => { showOriginal = true; drawPreview(); });
  afterBtn?.addEventListener("click", () => { showOriginal = false; drawPreview(); });
  zoomInBtn.addEventListener("click", () => zoomPreview(ZOOM_STEP));
  zoomOutBtn.addEventListener("click", () => zoomPreview(1 / ZOOM_STEP));
  fitBtn.addEventListener("click", () => {
    if (!previewSvg) return;
    const naturalWidth = previewSvg.viewBox?.baseVal.width;
    previewSvg.style.width = naturalWidth > 0 ? `min(100%, ${Math.ceil(naturalWidth)}px)` : "100%";
    previewSvg.style.maxWidth = "100%";
    resetPreviewViewport();
  });
  preview.addEventListener("wheel", (event) => {
    if (!event.ctrlKey || event.deltaY === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL
      ? ZOOM_STEP ** (Math.min(100, Math.abs(event.deltaY)) / 100)
      : ZOOM_STEP;
    zoomPreview(event.deltaY < 0 ? step : 1 / step, { x: event.clientX, y: event.clientY });
  }, { passive: false });
  preview.addEventListener("keydown", (event) => {
    if (!previewSvg || event.target !== preview || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    const factor = event.key === "+" ? ZOOM_STEP : event.key === "-" || event.key === "−" ? 1 / ZOOM_STEP : 0;
    if (!factor) return;
    event.preventDefault();
    event.stopPropagation();
    zoomPreview(factor);
  });
  updateControls();
  drawPreview();
  if (original !== undefined) {
    void render(original, originalKind, originalRender.signal).then((result) => {
      if (originalRender.signal.aborted) return;
      originalPreview = result;
      if (showOriginal) drawPreview();
    }).catch(() => {
      if (originalRender.signal.aborted) return;
      originalError = "原图源码无法渲染。";
      if (showOriginal) drawPreview();
    });
  }
  return handle;
}
