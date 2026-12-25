import type { InkShapeKind } from "../drawing/document-ink-geometry";
import type { MwInkStyle } from "../drawing/document-ink";
import {
  INK_PEN_STORAGE_KEY,
  INK_TOOL_STORAGE_KEY,
  addCustomInkTool,
  applyBuiltinOverrides,
  moveInkTool,
  parseInkPenBindings,
  parseInkToolConfig,
  removeCustomInkTool,
  resolvePenButtonTool,
  updateInkToolStyle,
  type InkPenBindings,
  type InkToolConfig,
  type InkToolDefinition,
  type InkToolKind,
  type PenButtonAction,
  type PenButtonBinding,
  type PenButtonMode,
} from "../drawing/ink-tool-config";
import { confirmDialog, openDialog, openMenuAt, promptDialog, toast, type MenuItem } from "../ui/components";

/**
 * 正文绘图工具栏（对标 drawboard / rnote）。
 *
 * 交互约定（与用户反馈一致）：
 * - 左键点工具 = 选中并展开该工具的参数菜单；
 * - 再点一次已选中的工具 = 收起参数菜单；
 * - 右键工具 = 弹出二级自定义菜单（上移/下移/重命名/删除/设置笔侧键）；
 * - 末尾「+」= 新增自定义画笔。
 *
 * 顺序、自定义工具与笔按键绑定都会持久化到 localStorage。
 */

export type ToolId = string;

function glyph(path: string, size = 18): string {
  return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + "</svg>";
}

const PEN_GLYPH = '<path d="m4 20 4-1 11-11-3-3L5 16l-1 4Zm10-13 3 3"/>';
const ERASER_GLYPH = '<path d="m4 14 8-8a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-5 5H9l-5-5Zm4-4 8 8"/>';
const SELECT_GLYPH = '<rect x="4" y="5" width="16" height="14" rx="2" stroke-dasharray="2 3"/>';

const LASSO_GLYPH = '<path d="M12 4c4.4 0 8 2.7 8 6s-3.6 6-8 6c-1.3 0-2.6-.2-3.7-.7-.9.7-1.6 1.7-1.9 2.8-.9-.2-1.7-.6-2.3-1.2 1.8-.6 2.4-2 2.5-2.8C5 13.3 4 11.8 4 10c0-3.3 3.6-6 8-6Z"/>';

const HAND_GLYPH = '<path d="M8 13V5.5a1.5 1.5 0 0 1 3 0V12m0-6.5a1.5 1.5 0 0 1 3 0V12m0-5.5a1.5 1.5 0 0 1 3 0V13m0-4.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-2a6 6 0 0 1-6-6v-2.5a1.5 1.5 0 0 1 3 0"/>';

const SHAPE_GLYPHS: Record<InkShapeKind, string> = {
  line: '<path d="M4 19 20 5"/>',
  rectangle: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="6"/>',
  arrow: '<path d="M4 19 20 5m-7 0h7v7"/>',
};

function toolGlyph(tool: InkToolDefinition): string {
  if (tool.kind === "eraser") return ERASER_GLYPH;
  if (tool.kind === "select") return SELECT_GLYPH;
  if (tool.kind === "lasso") return LASSO_GLYPH;
  if (tool.kind === "hand") return HAND_GLYPH;
  if (tool.kind === "shape") return SHAPE_GLYPHS[tool.shape ?? "rectangle"];
  return PEN_GLYPH;
}

function iconForAction(action: PenButtonAction): string {
  if (action === "eraser") return ERASER_GLYPH;
  if (action === "select") return SELECT_GLYPH;
  if (action === "shape") return SHAPE_GLYPHS.rectangle;
  return PEN_GLYPH;
}

function loadStoredConfig(): InkToolConfig {
  try {
    const raw = localStorage.getItem(INK_TOOL_STORAGE_KEY);
    return parseInkToolConfig(raw ? JSON.parse(raw) : null);
  } catch {
    return parseInkToolConfig(null);
  }
}

function loadStoredBindings(): InkPenBindings {
  try {
    const raw = localStorage.getItem(INK_PEN_STORAGE_KEY);
    return parseInkPenBindings(raw ? JSON.parse(raw) : null);
  } catch {
    return parseInkPenBindings(null);
  }
}

export interface DocumentInkToolsOptions {
  /** 工具切换后刷新预览 */
  onToolChange: () => void;
  /** 参数（颜色 / 粗细等）变化后刷新预览 */
  onStyleChange: () => void;
  /** 删除框选笔迹 */
  onDeleteSelected: () => void;
  /** 选中工具面板：把选中笔迹整体还原变换 */
  onTransformSelected?: (patch: { scale?: number; rotationDelta?: number; reset?: boolean }) => void;
  /** 当前选中笔迹的数量 */
  getSelectionCount?: () => number;
  /** 触发撤销 / 重做（批注模式下直达工具栏快捷按钮） */
  onHistory?: (redo: boolean) => void;
  /** 退出正文手绘批注模式 */
  onExit?: () => void;
}

interface ToolRow {
  element: HTMLButtonElement;
  tool: InkToolDefinition;
}

export class DocumentInkTools {
  readonly dom = document.createElement("div");
  private readonly options: DocumentInkToolsOptions;
  private readonly buttons = new Map<ToolId, ToolRow>();
  private readonly panel = document.createElement("div");
  private readonly addButton = document.createElement("button");
  private readonly actionDivider = document.createElement("span");
  private readonly undoButton = document.createElement("button");
  private readonly redoButton = document.createElement("button");
  private readonly exitButton = document.createElement("button");
  private readonly removeSelection = document.createElement("button");
  private config: InkToolConfig = loadStoredConfig();
  private bindings: InkPenBindings = loadStoredBindings();
  private tool: ToolId = "pen-1";
  private shape: InkShapeKind = "rectangle";
  private selectionCount = 0;
  /** 工具拖动排序的待定手势（超过阈值才进入拖动，避免误触单击） */
  private pendingReorder: { id: string; pointerId: number; startX: number; startY: number; active: boolean } | null = null;
  private reorderTargetId: string | null = null;
  private reorderAfter = false;
  /** 临时切换（笔侧键）时保存原工具，抬起后恢复 */
  private pressedRestore: { tool: ToolId; mode: PenButtonMode } | null = null;
  constructor(host: HTMLElement, options: DocumentInkToolsOptions) {
    this.options = options;
    this.dom.className = "mw-ink-tools";
    this.dom.hidden = true;
    this.dom.setAttribute("role", "toolbar");
    this.dom.setAttribute("aria-label", "正文手绘批注工具栏");
    this.panel.className = "mw-ink-tool-panel";
    this.panel.id = "mw-ink-tool-panel";
    this.panel.hidden = true;
    this.panel.setAttribute("role", "group");
    this.removeSelection.type = "button";
    this.removeSelection.className = "mw-ink-remove-selection is-danger";
    this.removeSelection.addEventListener("click", () => this.options.onDeleteSelected());

    this.addButton.type = "button";
    this.addButton.className = "mw-ink-add-tool";
    this.addButton.title = "添加自定义画笔 / 图形工具";
    this.addButton.setAttribute("aria-label", "添加自定义画笔或图形工具");
    this.addButton.innerHTML = glyph('<path d="M12 5v14M5 12h14"/>', 16);
    this.addButton.addEventListener("click", () => this.openAddDialog());

    this.actionDivider.className = "mw-ink-toolbar-divider";
    this.undoButton.type = "button";
    this.undoButton.className = "mw-ink-history-btn";
    this.undoButton.dataset.inkAction = "undo";
    this.undoButton.title = "撤销笔迹（Ctrl+Z）";
    this.undoButton.setAttribute("aria-label", "撤销笔迹");
    this.undoButton.innerHTML = glyph('<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>', 15);
    this.undoButton.addEventListener("click", () => this.options.onHistory?.(false));

    this.redoButton.type = "button";
    this.redoButton.className = "mw-ink-history-btn";
    this.redoButton.dataset.inkAction = "redo";
    this.redoButton.title = "重做笔迹（Ctrl+Shift+Z）";
    this.redoButton.setAttribute("aria-label", "重做笔迹");
    this.redoButton.innerHTML = glyph('<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>', 15);
    this.redoButton.addEventListener("click", () => this.options.onHistory?.(true));

    this.exitButton.type = "button";
    this.exitButton.className = "mw-ink-exit-btn";
    this.exitButton.dataset.inkAction = "exit";
    this.exitButton.title = "完成批注并返回正文编辑（Esc）";
    this.exitButton.setAttribute("aria-label", "退出批注模式");
    this.exitButton.innerHTML = glyph('<path d="m5 12 5 5L20 7"/>', 14) + "<span>完成</span>";
    this.exitButton.addEventListener("click", () => this.options.onExit?.());

    this.renderToolbar();
    this.dom.append(this.panel);
    host.append(this.dom);

    document.addEventListener("pointerdown", (event) => {
      if (event.target instanceof Node && !this.dom.contains(event.target)) this.closePanel();
    });
    // 工具拖动排序：全局跟踪指针，手写笔/触控同样适用
    window.addEventListener("pointermove", this.onReorderMove, { passive: false });
    window.addEventListener("pointerup", this.onReorderEnd);
    window.addEventListener("pointercancel", this.onReorderEnd);
    // 右键工具时的菜单在 document 级关闭，避免点到别处残留
    document.addEventListener("mousedown", (event) => {
      if (event.target instanceof Node && !this.dom.contains(event.target)) this.closePanel();
    });
  }

  /* ---------- 对外接口 ---------- */

  settings(): { tool: InkToolKind; style: MwInkStyle; shape: InkShapeKind } {
    const tool = this.activeTool();
    return { tool: tool.kind, style: { ...tool.style }, shape: tool.kind === "shape" ? (tool.shape ?? this.shape) : this.shape };
  }

  /** 当前工具 id，供笔按键切换后回退 */
  get activeId(): string {
    return this.tool;
  }

  /** 程序化切换到指定工具（框选完成后自动进入手形等） */
  setActiveTool(id: string, options: { silent?: boolean } = {}): boolean {
    if (!this.buttons.has(id) || id === this.tool) return false;
    this.tool = id;
    this.pressedRestore = null;
    this.closePanel();
    this.updateButtons();
    if (!options.silent) this.options.onToolChange();
    return true;
  }

  setVisible(visible: boolean): void {
    this.dom.hidden = !visible;
    if (!visible) {
      this.closePanel();
      this.pressedRestore = null;
    }
  }

  setSelection(count: number): void {
    this.selectionCount = count;
    this.removeSelection.textContent = count ? "删除选中笔迹（" + count + "）" : "删除选中笔迹";
    this.removeSelection.disabled = count === 0;
  }

  closePanel(): boolean {
    if (this.panel.hidden) return false;
    this.panel.hidden = true;
    this.updateButtons();
    return true;
  }

  /**
   * 根据笔按键 / 鼠标右键决定这次指针按下用哪个工具。
   * 返回 null 表示「沿用当前工具」。
   */
  resolvePointerTool(pointerType: string, button: number): PenButtonBinding | null {
    const binding = resolvePenButtonTool({ pointerType, button }, this.bindings, this.allTools());
    if (!binding) return null;
    const target = this.findToolForAction(binding.action);
    if (!target) return null;
    if (binding.mode === "temporary") {
      // 记住原工具，本次按下期间使用绑定工具，抬起后恢复
      this.pressedRestore = { tool: this.tool, mode: "temporary" };
      this.tool = target.id;
    } else if (binding.mode === "toggle") {
      this.tool = this.tool === target.id ? (this.pressedRestore?.tool ?? "pen-1") : target.id;
      this.pressedRestore = null;
    } else {
      this.tool = target.id;
      this.pressedRestore = null;
    }
    this.updateButtons();
    this.options.onToolChange();
    return binding;
  }

  /** 指针抬起后恢复临时切换的工具 */
  releasePointerTool(): void {
    if (this.pressedRestore?.mode !== "temporary") return;
    const restore = this.pressedRestore.tool;
    this.pressedRestore = null;
    if (this.buttons.has(restore)) {
      this.tool = restore;
      this.updateButtons();
      this.options.onToolChange();
    }
  }

  /** 键盘快捷键（Ctrl+Space）切换橡皮；返回是否消费了该按键 */
  toggleEraser(): boolean {
    if (!this.bindings.keyboardToggleEnabled) return false;
    const eraser = this.findToolForAction("eraser");
    if (!eraser) return false;
    if (this.tool === eraser.id) {
      this.tool = this.pressedRestore?.tool ?? "pen-1";
    } else {
      this.pressedRestore = { tool: this.tool, mode: "toggle" };
      this.tool = eraser.id;
    }
    this.updateButtons();
    this.options.onToolChange();
    return true;
  }

  getBindings(): InkPenBindings {
    return {
      barrel: { ...this.bindings.barrel },
      eraserTip: { ...this.bindings.eraserTip },
      mouseSecondary: { ...this.bindings.mouseSecondary },
      keyboardToggleEnabled: this.bindings.keyboardToggleEnabled,
    };
  }

  setBinding(key: "barrel" | "eraserTip" | "mouseSecondary" | "keyboardToggleEnabled", value: PenButtonBinding | boolean): void {
    if (key === "keyboardToggleEnabled") {
      this.bindings = { ...this.bindings, keyboardToggleEnabled: Boolean(value) };
    } else {
      this.bindings = { ...this.bindings, [key]: { ...(value as PenButtonBinding) } };
    }
    this.persistBindings();
  }

  /* ---------- 渲染 ---------- */

  private allTools(): InkToolDefinition[] {
    // 内置工具每次重建，必须合并用户改过的样式与图形种类，
    // 否则「改色无效 / 选椭圆却画矩形」（审查 P0）。
    const builtins = applyBuiltinOverrides(this.config.builtinOverrides).map((tool) =>
      tool.id === "shape" ? { ...tool, shape: this.shape } : tool
    );
    return [...builtins, ...this.config.custom.map((tool) => ({ ...tool, style: { ...tool.style } }))];
  }

  private activeTool(): InkToolDefinition {
    return this.allTools().find((tool) => tool.id === this.tool) ?? defaultToolMap()[0];
  }

  private findToolForAction(action: PenButtonAction): InkToolDefinition | null {
    if (action === "none") return this.tool ? this.activeTool() : null;
    const tools = this.allTools();
    if (action === "pen") return tools.find((tool) => tool.kind === "pen") ?? null;
    return tools.find((tool) => tool.kind === action) ?? null;
  }

  private toolById(id: string): InkToolDefinition | undefined {
    return this.allTools().find((tool) => tool.id === id);
  }

  private orderedTools(): InkToolDefinition[] {
    const map = new Map(this.allTools().map((tool) => [tool.id, tool]));
    return this.config.order.map((id) => map.get(id)).filter((tool): tool is InkToolDefinition => Boolean(tool));
  }

  private toolTooltip(tool: InkToolDefinition): string {
    switch (tool.kind) {
      case "eraser":
        return `${tool.label} · 划过笔迹即可整笔擦除（再次点击可调大小）`;
      case "select":
        return `${tool.label} · 单击/框选笔迹，拖手柄可移动缩放旋转（Shift 多选 · Delete 删除 · Ctrl+C/V 粘贴）`;
      case "lasso":
        return `${tool.label} · 自由圈选多条笔迹后可整体变换或复制删除`;
      case "hand":
        return `${tool.label} · 拖动浏览页面或划选正文（不落墨）`;
      case "shape":
        return `${tool.label} · 拖动绘制标准图形（再次点击可切换形状、颜色与粗细）`;
      default:
        return `${tool.label} · 自由书写批注（再次点击可调颜色与粗细，右键可自定义或重命名）`;
    }
  }

  private renderToolbar(): void {
    for (const row of this.buttons.values()) row.element.remove();
    this.buttons.clear();
    this.addButton.remove();
    this.actionDivider.remove();
    this.undoButton.remove();
    this.redoButton.remove();
    this.exitButton.remove();

    for (const tool of this.orderedTools()) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.inkTool = tool.id;
      button.dataset.toolKind = tool.kind;
      button.className = "mw-ink-tool-btn";
      // 不要开启原生 HTML5 拖拽：它会抢走鼠标手势，导致 pointermove 序列
      // 被打断、pointerup 被吞，拖动排序失效。排序统一走下面的 Pointer Events
      // （鼠标 / 手写笔 / 触控同一套）。
      button.draggable = false;
      button.title = this.toolTooltip(tool);
      button.setAttribute("aria-label", tool.label);
      button.setAttribute("aria-controls", this.panel.id);
      button.style.setProperty("--ink-tool-color", tool.style.color);
      button.innerHTML = glyph(toolGlyph(tool));
      button.addEventListener("click", () => this.onToolClick(tool));
      button.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.openToolMenu(tool, event.clientX, event.clientY);
      });
      // 拖动调整工具顺序（对标 drawboard / rnote 的工具栏自定义）
      // 拖动排序：用 Pointer Events 而不是 HTML5 drag，
      // 因为手写笔 / 触控在 HTML5 drag 下几乎无法触发（用户反馈）。
      button.addEventListener("pointerdown", (event) => {
        if (event.button !== 0) return;
        this.pendingReorder = {
          id: tool.id,
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          active: false,
        };
        // 不 preventDefault：否则会吞掉 click，正常单击仍要能选工具。
      });
      this.buttons.set(tool.id, { element: button, tool });
      this.dom.append(button);
    }
    this.dom.append(this.addButton);
    if (this.options.onHistory) {
      this.dom.append(this.actionDivider, this.undoButton, this.redoButton);
    }
    if (this.options.onExit) {
      if (!this.options.onHistory) this.dom.append(this.actionDivider);
      this.dom.append(this.exitButton);
    }
    if (this.panel.parentElement === this.dom) this.dom.append(this.panel);
    this.updateButtons();
  }

  private updateButtons(): void {
    for (const [id, row] of this.buttons) {
      row.element.setAttribute("aria-pressed", String(id === this.tool));
      row.element.setAttribute("aria-expanded", String(id === this.tool && !this.panel.hidden));
      row.element.style.setProperty("--ink-tool-color", row.tool.style.color);
    }
  }

  /** 指针移动：超过 6px 才判定为拖动，避免单击被误判 */
  private readonly onReorderMove = (event: PointerEvent): void => {
    const pending = this.pendingReorder;
    if (!pending || event.pointerId !== pending.pointerId) return;
    if (!pending.active) {
      if (Math.hypot(event.clientX - pending.startX, event.clientY - pending.startY) < 6) return;
      pending.active = true;
      this.dom.classList.add("is-reordering");
      this.buttons.get(pending.id)?.element.classList.add("is-dragging");
    }
    event.preventDefault();
    // 找出指针下的工具按钮，作为插入位置
    const target = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-ink-tool]");
    if (this.reorderTargetId) {
      this.buttons.get(this.reorderTargetId)?.element.classList.remove("is-drop-before", "is-drop-after");
      this.reorderTargetId = null;
    }
    if (!target || target.dataset.inkTool === pending.id) return;
    const rect = target.getBoundingClientRect();
    const after = event.clientX > rect.left + rect.width / 2;
    target.classList.toggle("is-drop-after", after);
    target.classList.toggle("is-drop-before", !after);
    this.reorderTargetId = target.dataset.inkTool ?? null;
    this.reorderAfter = after;
  };

  private readonly onReorderEnd = (event: PointerEvent): void => {
    const pending = this.pendingReorder;
    if (!pending || event.pointerId !== pending.pointerId) return;
    this.pendingReorder = null;
    this.dom.classList.remove("is-reordering");
    this.buttons.get(pending.id)?.element.classList.remove("is-dragging");
    const targetId = this.reorderTargetId;
    const after = this.reorderAfter;
    this.reorderTargetId = null;
    this.reorderAfter = false;
    for (const row of this.buttons.values()) row.element.classList.remove("is-drop-before", "is-drop-after");
    if (!pending.active || !targetId) return;

    const order = this.config.order.slice();
    const sourceIndex = order.indexOf(pending.id);
    const targetIndex = order.indexOf(targetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    let insertIndex = targetIndex + (after ? 1 : 0);
    if (sourceIndex < insertIndex) insertIndex -= 1;
    if (insertIndex === sourceIndex) return;
    order.splice(sourceIndex, 1);
    order.splice(insertIndex, 0, pending.id);
    this.applyOrder(order);
    this.notify("已调整工具顺序");
  };

  /**
   * 左键单击：只切换工具，不弹二级菜单。
   *
   * 参数面板（颜色/粗细…）按用户要求改为：
   *   - 单击「已选中的」工具（等价双击同一工具）时展开；
   *   - 或右键工具从二级菜单里打开。
   * 这样频繁切工具时不会被弹出的面板挡住画布。
   */
  private onToolClick(tool: InkToolDefinition): void {
    if (tool.id !== this.tool) {
      this.tool = tool.id;
      this.closePanel();
      this.updateButtons();
      this.options.onToolChange();
      return;
    }
    // 手形工具：已选中笔迹时直接用手柄操作，不弹面板（少一步点击）
    if (tool.kind === "hand" && (this.options.getSelectionCount?.() ?? this.selectionCount) > 0) {
      this.closePanel();
      this.options.onToolChange();
      return;
    }
    // 再次单击当前工具：展开 / 收起参数面板（双击语义）
    if (this.panel.hidden) this.openPanel(tool);
    else this.closePanel();
  }

  /* ---------- 参数面板 ---------- */

  private row(label: string, control: HTMLElement): void {
    const row = document.createElement("label");
    const name = document.createElement("span");
    name.textContent = label;
    row.append(name, control);
    this.panel.append(row);
  }

  private range(label: string, min: number, max: number, value: number, onChange: (value: number) => void, unit = ""): void {
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    const controls = document.createElement("span");
    const output = document.createElement("output");
    output.textContent = input.value + unit;
    input.addEventListener("input", () => {
      output.textContent = input.value + unit;
      onChange(input.valueAsNumber);
    });
    controls.append(input, output);
    this.row(label, controls);
  }

  private choices<T extends string>(label: string, options: readonly (readonly [T, string])[], value: T, onChange: (value: T) => void): void {
    const input = document.createElement("select");
    for (const [key, name] of options) input.add(new Option(name, key));
    input.value = value;
    input.addEventListener("change", () => onChange(input.value as T));
    this.row(label, input);
  }

  /**
   * 图形选择用「图标图例」而不是下拉框：四个图标的形状本身就能说明是哪个，
   * 下拉框需要展开再读文字，慢且不直观（用户反馈）。
   */
  private shapeLegend(value: InkShapeKind, onChange: (value: InkShapeKind) => void): void {
    const options: { key: InkShapeKind; label: string }[] = [
      { key: "line", label: "直线" },
      { key: "rectangle", label: "矩形" },
      { key: "ellipse", label: "椭圆" },
      { key: "arrow", label: "箭头" },
    ];
    const wrap = document.createElement("div");
    wrap.className = "mw-ink-shape-legend";
    wrap.setAttribute("role", "radiogroup");
    wrap.setAttribute("aria-label", "图形");
    const buttons = new Map<InkShapeKind, HTMLButtonElement>();
    const sync = (current: InkShapeKind) => {
      for (const [key, btn] of buttons) {
        const active = key === current;
        btn.setAttribute("aria-checked", String(active));
        btn.classList.toggle("is-active", active);
      }
    };
    for (const option of options) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mw-ink-shape-option";
      btn.setAttribute("role", "radio");
      btn.title = option.label;
      btn.setAttribute("aria-label", option.label);
      btn.innerHTML = glyph(SHAPE_GLYPHS[option.key], 20);
      btn.addEventListener("click", () => {
        if (option.key === this.shape) return;
        this.shape = option.key;
        sync(option.key);
        onChange(option.key);
      });
      buttons.set(option.key, btn);
      wrap.append(btn);
    }
    sync(value);
    this.row("图形", wrap);
  }

  private openPanel(tool: InkToolDefinition): void {
    this.panel.replaceChildren();
    this.panel.setAttribute("aria-label", tool.label + "选项");
    const applyStyle = (patch: Partial<MwInkStyle>): void => {
      if (tool.builtin) {
        // 内置工具：把改动静默写进 overrides 并持久化，
        // 保证图标、面板、下一笔与重启后的值完全一致。
        const base = this.toolById(tool.id)?.style ?? tool.style;
        const nextStyle: MwInkStyle = {
          color: patch.color && /^#[0-9a-f]{6}$/i.test(patch.color) ? patch.color : base.color,
          width: typeof patch.width === "number" && Number.isFinite(patch.width)
            ? Math.min(32, Math.max(1, patch.width)) : base.width,
          opacity: typeof patch.opacity === "number" && Number.isFinite(patch.opacity)
            ? Math.min(1, Math.max(0, patch.opacity)) : base.opacity,
          cap: patch.cap === "square" || patch.cap === "round" ? patch.cap : base.cap,
        };
        const overrides = { ...(this.config.builtinOverrides ?? {}) };
        overrides[tool.id] = { ...(overrides[tool.id] ?? {}), style: nextStyle };
        this.config = { ...this.config, builtinOverrides: overrides };
        this.persistConfig();
        const row = this.buttons.get(tool.id);
        if (row) {
          row.tool.style = { ...nextStyle };
          row.element.style.setProperty("--ink-tool-color", nextStyle.color);
        }
      } else {
        this.config = updateInkToolStyle(this.config, tool.id, patch, tool);
        this.persistConfig();
        this.renderToolbar();
      }
      this.options.onStyleChange();
    };

    const header = document.createElement("div");
    header.className = "mw-ink-panel-header";
    const headerTitle = document.createElement("span");
    headerTitle.textContent = tool.label;
    const headerSub = document.createElement("small");
    headerSub.textContent = tool.kind === "hand" ? "浏览模式" : tool.kind === "select" || tool.kind === "lasso" ? "选区操作" : "右键可管理";
    header.append(headerTitle, headerSub);
    this.panel.append(header);

    if (tool.kind === "select" || tool.kind === "lasso") {
      const count = this.options.getSelectionCount?.() ?? this.selectionCount;
      const hint = document.createElement("p");
      hint.className = "mw-ink-hand-hint";
      hint.textContent = count > 0
        ? `已选中 ${count} 笔。拖动选框移动，拖四角缩放，拖顶部胶囊平移，拖底部圆钮旋转（Delete 删除，Ctrl+C/V 粘贴）。`
        : tool.kind === "lasso"
          ? "按住拖动自由圈选多条笔迹；点击单笔可选中；按住 Shift 可追加多选。"
          : "点击笔迹选中，或拖出矩形框圈选多笔；按住 Shift 点击切换多选状态。";
      this.panel.append(hint);
      this.removeSelection.textContent = count ? "删除选中笔迹（" + count + "）" : "删除选中笔迹";
      this.removeSelection.disabled = count === 0;
      this.panel.append(this.removeSelection);
      if (count > 0) {
        const actions = document.createElement("div");
        actions.className = "mw-ink-hand-actions";
        const reset = document.createElement("button");
        reset.type = "button";
        reset.textContent = "还原变换";
        reset.addEventListener("click", () => this.options.onTransformSelected?.({ reset: true }));
        actions.append(reset);
        this.panel.append(actions);
      }
    } else if (tool.kind === "hand") {
      const hint = document.createElement("p");
      hint.className = "mw-ink-hand-hint";
      hint.textContent = "在批注模式下拖动平滑滚动页面，或直接划选下方正文文字（不会落墨）。按 Esc 可退出批注模式。";
      this.panel.append(hint);
    } else {
      const color = document.createElement("input");
      color.type = "color";
      color.value = tool.style.color;
      const swatchEls: HTMLButtonElement[] = [];
      const syncSwatches = (hex: string) => {
        const norm = hex.toLowerCase();
        for (const sw of swatchEls) {
          sw.classList.toggle("is-active", (sw.dataset.hex ?? "").toLowerCase() === norm);
        }
      };
      color.addEventListener("input", () => {
        syncSwatches(color.value);
        applyStyle({ color: color.value });
      });

      if (tool.kind === "eraser") {
        this.row("光标颜色", color);
      } else {
        const colorControls = document.createElement("div");
        colorControls.className = "mw-ink-color-controls";
        const swatches = document.createElement("div");
        swatches.className = "mw-ink-color-swatches";
        for (const [hex, title] of [
          ["#111827", "深炭黑"],
          ["#dc2626", "朱红"],
          ["#2563eb", "钴蓝"],
          ["#16a34a", "森绿"],
          ["#d97706", "琥珀橙"],
          ["#7c3aed", "罗兰紫"],
        ] as const) {
          const sw = document.createElement("button");
          sw.type = "button";
          sw.className = "mw-ink-swatch";
          sw.dataset.hex = hex;
          sw.title = title;
          sw.setAttribute("aria-label", title);
          sw.style.background = hex;
          sw.addEventListener("click", () => {
            color.value = hex;
            syncSwatches(hex);
            applyStyle({ color: hex });
          });
          swatchEls.push(sw);
          swatches.append(sw);
        }
        syncSwatches(tool.style.color);
        colorControls.append(swatches, color);
        this.row("颜色", colorControls);
      }

      this.range(tool.kind === "eraser" ? "橡皮半径" : "粗细", 1, 32, tool.style.width, (value) => applyStyle({ width: value }), " px");
      if (tool.kind !== "eraser") {
        this.range("不透明度", 0, 100, Math.round(tool.style.opacity * 100), (value) => applyStyle({ opacity: value / 100 }), "%");
        if (tool.kind === "shape") {
          this.shapeLegend(this.shape, (value) => {
            if (tool.builtin) {
              // 内置图形的图标跟随当前形状；写入 overrides 以便重启后保留
              const overrides = { ...(this.config.builtinOverrides ?? {}) };
              overrides[tool.id] = { ...(overrides[tool.id] ?? {}), shape: value };
              this.config = { ...this.config, builtinOverrides: overrides };
              this.persistConfig();
              const row = this.buttons.get(tool.id);
              if (row) row.element.innerHTML = glyph(SHAPE_GLYPHS[value]);
            } else {
              this.config = {
                ...this.config,
                custom: this.config.custom.map((entry) => entry.id === tool.id ? { ...entry, shape: value } : entry),
              };
              this.persistConfig();
              this.renderToolbar();
            }
            this.options.onStyleChange();
          });
        } else {
          this.choices("笔头", [["round", "圆头"], ["square", "方头"]], tool.style.cap, (value) => applyStyle({ cap: value as "round" | "square" }));
        }
      } else {
        const hint = document.createElement("p");
        hint.className = "mw-ink-hand-hint";
        hint.textContent = "支持快速扫掠判定，划过笔迹即可整笔擦除。";
        this.panel.append(hint);
      }
    }
    const row = this.buttons.get(tool.id);
    if (row) {
      this.panel.style.left = Math.max(0, Math.min(row.element.offsetLeft, Math.max(0, this.dom.clientWidth - 248))) + "px";
    }
    this.panel.hidden = false;
    this.updateButtons();
  }

  /* ---------- 右键二级菜单 ---------- */

  private openToolMenu(tool: InkToolDefinition, x: number, y: number): void {
    const items: MenuItem[] = [
      { label: tool.label, kind: "heading" },
      {
        label: "工具设置…",
        onClick: () => {
          this.tool = tool.id;
          this.updateButtons();
          this.options.onToolChange();
          this.openPanel(this.toolById(tool.id) ?? tool);
        },
      },
      { kind: "separator" },
      {
        label: "上移",
        disabled: this.config.order.indexOf(tool.id) <= 0,
        onClick: () => this.applyOrder(moveInkTool(this.config.order, tool.id, -1)),
      },
      {
        label: "下移",
        disabled: this.config.order.indexOf(tool.id) >= this.config.order.length - 1,
        onClick: () => this.applyOrder(moveInkTool(this.config.order, tool.id, 1)),
      },
      { kind: "separator" },
      {
        label: "重命名…",
        onClick: () => this.promptRename(tool),
      },
      {
        label: "删除工具",
        disabled: Boolean(tool.builtin),
        onClick: () => this.confirmRemove(tool),
      },
      { kind: "separator" },
      {
        label: "笔侧键 → 此工具",
        onClick: () => {
          this.setBinding("barrel", { action: tool.kind === "pen" ? "pen" : tool.kind, mode: "temporary" });
          this.notify("笔侧键将临时切换到「" + tool.label + "」");
        },
      },
      {
        label: "笔尾橡皮 → 此工具",
        onClick: () => {
          this.setBinding("eraserTip", { action: tool.kind === "pen" ? "pen" : tool.kind, mode: "temporary" });
          this.notify("笔尾橡皮将临时切换到「" + tool.label + "」");
        },
      },
    ];
    openMenuAt({ left: x, right: x, top: y, bottom: y, width: 0, height: 0 }, items);
  }

  private applyOrder(order: string[]): void {
    this.config = { ...this.config, order };
    this.persistConfig();
    this.renderToolbar();
    if (!this.panel.hidden) this.openPanel(this.activeTool());
  }

  private async promptRename(tool: InkToolDefinition): Promise<void> {
    if (tool.builtin) {
      this.notify("内置工具不可重命名");
      return;
    }
    const name = await promptDialog("工具名称", tool.label, { title: "重命名工具" });
    if (name === null) return;
    const label = name.trim().slice(0, 24);
    if (!label) return;
    this.config = {
      ...this.config,
      custom: this.config.custom.map((entry) => entry.id === tool.id ? { ...entry, label } : entry),
    };
    this.persistConfig();
    this.renderToolbar();
  }

  private async confirmRemove(tool: InkToolDefinition): Promise<void> {
    if (tool.builtin) {
      this.notify("内置工具不可删除");
      return;
    }
    const ok = await confirmDialog(`确定删除自定义工具「${tool.label}」吗？`, {
      title: "删除工具",
      confirmLabel: "删除",
      danger: true,
    });
    if (!ok) return;
    const previous = this.tool;
    this.config = removeCustomInkTool(this.config, tool.id);
    this.persistConfig();
    if (previous === tool.id) this.tool = this.config.order[0] ?? "pen-1";
    this.renderToolbar();
    if (!this.panel.hidden) this.openPanel(this.activeTool());
    this.options.onToolChange();
  }

  /* ---------- 新增自定义工具 ---------- */

  private async openAddDialog(): Promise<void> {
    let colors = ["#e84d59", "#2599ed", "#28af64", "#f0a020", "#8b5cf6"];
    let currentColor = colors[0];

    const dialog = openDialog({
      title: "新增绘图工具",
      maxWidth: 440,
      body: `
        <div class="mw-ink-add-dialog">
          <label class="mw-ink-add-row"><span>名称</span>
            <input id="mw-ink-add-label" type="text" maxlength="24" placeholder="例如：红色批注笔" value="自定义画笔" />
          </label>
          <label class="mw-ink-add-row"><span>类型</span>
            <select id="mw-ink-add-kind"><option value="pen">画笔</option><option value="shape">图形</option></select>
          </label>
          <label class="mw-ink-add-row"><span>颜色</span>
            <input id="mw-ink-add-color" type="color" value="${colors[0]}" />
          </label>
          <label class="mw-ink-add-row"><span>粗细</span>
            <input id="mw-ink-add-width" type="range" min="1" max="32" value="3" />
            <output id="mw-ink-add-width-out">3</output>
          </label>
          <label class="mw-ink-add-row"><span>不透明度</span>
            <input id="mw-ink-add-opacity" type="range" min="0" max="100" value="100" />
            <output id="mw-ink-add-opacity-out">100</output>
          </label>
          <label class="mw-ink-add-row"><span>笔头</span>
            <select id="mw-ink-add-cap"><option value="round">圆头</option><option value="square">方头</option></select>
          </label>
          <label class="mw-ink-add-row" id="mw-ink-add-shape-row" hidden><span>图形</span>
            <select id="mw-ink-add-shape">
              <option value="line">直线</option><option value="rectangle" selected>矩形</option>
              <option value="ellipse">椭圆</option><option value="arrow">箭头</option>
            </select>
          </label>
          <p class="mw-ink-add-error" id="mw-ink-add-error" role="alert" hidden></p>
        </div>
      `,
      actions: [
        { label: "取消" },
        {
          label: "添加",
          variant: "primary",
          close: false,
          onClick: () => {
            const input = dialog.query<HTMLInputElement>("#mw-ink-add-label");
            const kind = dialog.query<HTMLSelectElement>("#mw-ink-add-kind")?.value === "shape" ? "shape" : "pen";
            const color = dialog.query<HTMLInputElement>("#mw-ink-add-color")?.value ?? currentColor;
            const width = Number(dialog.query<HTMLInputElement>("#mw-ink-add-width")?.value ?? 3);
            const opacity = Number(dialog.query<HTMLInputElement>("#mw-ink-add-opacity")?.value ?? 100) / 100;
            const cap = (dialog.query<HTMLSelectElement>("#mw-ink-add-cap")?.value === "square" ? "square" : "round") as "round" | "square";
            const shape = (dialog.query<HTMLSelectElement>("#mw-ink-add-shape")?.value ?? "rectangle") as InkShapeKind;
            const id = "ink-custom-" + Math.random().toString(36).slice(2, 9);
            const result = addCustomInkTool(this.config, {
              label: input?.value ?? "自定义画笔",
              color,
              width,
              opacity,
              cap,
              kind,
              shape,
            }, id);
            if (!result.ok) {
              const error = dialog.query<HTMLElement>("#mw-ink-add-error");
              if (error) {
                error.textContent = result.error ?? "无法添加";
                error.hidden = false;
              }
              return;
            }
            this.config = {
              order: result.order ?? this.config.order,
              custom: result.custom ?? this.config.custom,
            };
            this.persistConfig();
            this.renderToolbar();
            this.tool = id;
            this.updateButtons();
            this.options.onToolChange();
            dialog.close();
            toast("已添加工具「" + input?.value.trim() + "」", "success");
          },
        },
      ],
    });

    const kindSelect = dialog.query<HTMLSelectElement>("#mw-ink-add-kind");
    const shapeRow = dialog.query<HTMLElement>("#mw-ink-add-shape-row");
    const widthInput = dialog.query<HTMLInputElement>("#mw-ink-add-width");
    const widthOut = dialog.query<HTMLOutputElement>("#mw-ink-add-width-out");
    const opacityInput = dialog.query<HTMLInputElement>("#mw-ink-add-opacity");
    const opacityOut = dialog.query<HTMLOutputElement>("#mw-ink-add-opacity-out");
    const colorInput = dialog.query<HTMLInputElement>("#mw-ink-add-color");
    const labelInput = dialog.query<HTMLInputElement>("#mw-ink-add-label");
    kindSelect?.addEventListener("change", () => {
      if (shapeRow) shapeRow.hidden = kindSelect.value !== "shape";
    });
    widthInput?.addEventListener("input", () => {
      if (widthOut) widthOut.value = widthInput.value;
    });
    opacityInput?.addEventListener("input", () => {
      if (opacityOut) opacityOut.value = opacityInput.value;
    });
    colorInput?.addEventListener("input", () => {
      currentColor = colorInput.value;
    });
    labelInput?.focus();
    labelInput?.select();
    colors = colors.slice();
  }

  /* ---------- 持久化 ---------- */

  private persistConfig(): void {
    try {
      localStorage.setItem(INK_TOOL_STORAGE_KEY, JSON.stringify(this.config));
    } catch {
      /* localStorage 不可用时不影响本次会话 */
    }
  }

  private persistBindings(): void {
    try {
      localStorage.setItem(INK_PEN_STORAGE_KEY, JSON.stringify(this.bindings));
    } catch {
      /* ignore */
    }
  }

  private notify(message: string): void {
    toast(message, "info");
  }
}

/** 内置工具的独立副本，避免调用方修改到模块级常量 */
function defaultToolMap(): InkToolDefinition[] {
  return [
    { id: "pen-1", kind: "pen" as const, label: "画笔 1", style: { color: "#e84d59", width: 3, opacity: 1, cap: "round" as const }, builtin: true },
    { id: "pen-2", kind: "pen" as const, label: "画笔 2", style: { color: "#2599ed", width: 4, opacity: 1, cap: "round" as const }, builtin: true },
    { id: "eraser", kind: "eraser" as const, label: "橡皮", style: { color: "#a0a4ad", width: 18, opacity: 1, cap: "round" as const }, builtin: true },
    { id: "select", kind: "select" as const, label: "矩形框选", style: { color: "#7661db", width: 2, opacity: 1, cap: "round" as const }, builtin: true },
    { id: "lasso", kind: "lasso" as const, label: "套索框选", style: { color: "#0d9488", width: 2, opacity: 1, cap: "round" as const }, builtin: true },
    { id: "hand", kind: "hand" as const, label: "手形", style: { color: "#0ea5e9", width: 2, opacity: 1, cap: "round" as const }, builtin: true },
    { id: "shape", kind: "shape" as const, label: "图形", style: { color: "#28af64", width: 3, opacity: 1, cap: "round" as const }, shape: "rectangle" as const, builtin: true },
  ];
}

export { iconForAction };
