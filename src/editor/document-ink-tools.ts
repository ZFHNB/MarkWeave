import type { InkShapeKind } from "../drawing/document-ink-geometry";
import type { MwInkStyle } from "../drawing/document-ink";

type ToolId = "pen-1" | "pen-2" | "eraser" | "select" | "shape";

const labels: Record<ToolId, string> = {
  "pen-1": "画笔 1", "pen-2": "画笔 2", eraser: "橡皮", select: "框选", shape: "图形",
};

const pen = '<path d="m4 20 4-1 11-11-3-3L5 16l-1 4Zm10-13 3 3"/>';
const shapes: Record<InkShapeKind, string> = {
  line: '<path d="M4 19 20 5"/>',
  rectangle: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="8" ry="6"/>',
  arrow: '<path d="M4 19 20 5m-7 0h7v7"/>',
};

function glyph(path: string): string {
  return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + path + "</svg>";
}

function style(color: string, width: number): MwInkStyle {
  return { color, width, opacity: 1, cap: "round" };
}

export class DocumentInkTools {
  readonly dom = document.createElement("div");
  private readonly buttons = new Map<ToolId, HTMLButtonElement>();
  private readonly panel = document.createElement("div");
  private readonly removeSelection = document.createElement("button");
  private readonly presets: Record<ToolId, MwInkStyle> = {
    "pen-1": style("#e84d59", 3), "pen-2": style("#2599ed", 4),
    eraser: style("#a0a4ad", 18), select: style("#7661db", 2), shape: style("#28af64", 3),
  };
  private tool: ToolId = "pen-1";
  private shape: InkShapeKind = "rectangle";
  private selected = 0;

  constructor(host: HTMLElement, onSelect: () => void, onSettings: () => void, onDelete: () => void) {
    this.dom.className = "mw-ink-tools";
    this.dom.hidden = true;
    this.dom.setAttribute("role", "group");
    this.dom.setAttribute("aria-label", "正文绘图工具");
    this.panel.className = "mw-ink-tool-panel";
    this.panel.id = "mw-ink-tool-panel";
    this.panel.hidden = true;
    this.panel.setAttribute("role", "group");
    this.removeSelection.type = "button";
    this.removeSelection.addEventListener("click", onDelete);

    for (const id of Object.keys(labels) as ToolId[]) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.inkTool = id;
      button.title = labels[id];
      button.setAttribute("aria-label", labels[id]);
      button.setAttribute("aria-controls", this.panel.id);
      button.addEventListener("click", () => {
        const close = id === this.tool && !this.panel.hidden;
        if (id !== this.tool) {
          this.tool = id;
          onSelect();
        }
        if (close) this.closePanel();
        else this.openPanel(id, onSettings);
      });
      this.buttons.set(id, button);
      this.updateIcon(id);
      this.dom.append(button);
    }
    this.dom.append(this.panel);
    host.append(this.dom);
    this.updateButtons();
    document.addEventListener("pointerdown", (event) => {
      if (event.target instanceof Node && !this.dom.contains(event.target)) this.closePanel();
    });
  }

  settings(): { tool: ToolId; style: MwInkStyle; shape: InkShapeKind } {
    return { tool: this.tool, style: { ...this.presets[this.tool] }, shape: this.shape };
  }

  setVisible(visible: boolean): void {
    this.dom.hidden = !visible;
    if (!visible) this.closePanel();
  }

  setSelection(count: number): void {
    this.selected = count;
    this.removeSelection.textContent = count ? "删除选中笔迹（" + count + "）" : "删除选中笔迹";
    this.removeSelection.disabled = count === 0;
  }

  closePanel(): boolean {
    if (this.panel.hidden) return false;
    this.panel.hidden = true;
    this.updateButtons();
    return true;
  }

  private updateButtons(): void {
    for (const [id, button] of this.buttons) {
      button.setAttribute("aria-pressed", String(id === this.tool));
      button.setAttribute("aria-expanded", String(id === this.tool && !this.panel.hidden));
    }
  }

  private updateIcon(id: ToolId): void {
    const button = this.buttons.get(id)!;
    button.style.setProperty("--ink-tool-color", this.presets[id].color);
    const path = id === "eraser" ? '<path d="m4 14 8-8a2 2 0 0 1 3 0l5 5a2 2 0 0 1 0 3l-5 5H9l-5-5Zm4-4 8 8"/>'
      : id === "select" ? '<rect x="4" y="5" width="16" height="14" rx="2" stroke-dasharray="2 3"/>'
      : id === "shape" ? shapes[this.shape]
      : pen;
    button.innerHTML = glyph(path);
  }

  private row(label: string, control: HTMLElement): void {
    const row = document.createElement("label");
    const name = document.createElement("span");
    name.textContent = label;
    row.append(name, control);
    this.panel.append(row);
  }

  private range(label: string, min: number, max: number, value: number, onChange: (value: number) => void): void {
    const input = document.createElement("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.value = String(value);
    const controls = document.createElement("span");
    const output = document.createElement("output");
    output.value = input.value;
    input.addEventListener("input", () => {
      output.value = input.value;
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

  private openPanel(id: ToolId, onSettings: () => void): void {
    const preset = this.presets[id];
    this.panel.replaceChildren();
    this.panel.setAttribute("aria-label", labels[id] + "选项");
    const color = document.createElement("input");
    color.type = "color";
    color.value = preset.color;
    color.addEventListener("input", () => {
      preset.color = color.value;
      this.updateIcon(id);
      onSettings();
    });
    this.row(id === "select" ? "选框颜色" : id === "eraser" ? "光标颜色" : "颜色", color);
    if (id === "select") {
      this.setSelection(this.selected);
      this.panel.append(this.removeSelection);
    } else {
      this.range(id === "eraser" ? "橡皮大小" : "粗细", 1, 32, preset.width, (value) => { preset.width = value; });
      if (id !== "eraser") {
        this.range("不透明度", 0, 100, Math.round(preset.opacity * 100), (value) => { preset.opacity = value / 100; });
        if (id === "shape") {
          this.choices("图形", [["line", "直线"], ["rectangle", "矩形"], ["ellipse", "椭圆"], ["arrow", "箭头"]], this.shape, (value) => {
            this.shape = value;
            this.updateIcon(id);
          });
        } else {
          this.choices("笔形", [["round", "圆头"], ["square", "方头"]], preset.cap, (value) => { preset.cap = value; });
        }
      }
    }
    this.panel.style.left = this.buttons.get(id)!.offsetLeft + "px";
    this.panel.hidden = false;
    this.updateButtons();
  }
}
