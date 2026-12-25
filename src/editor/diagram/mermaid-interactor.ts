/**
 * MermaidInteractor - 可交互式 Mermaid 图表排版与可视化编辑引擎
 * 核心功能：
 * 1. 自由拖拽与格点吸附 (Snap to Grid, 20px 网格对齐，保持图形规整)
 * 2. 连线画线风格自定义 (主流风格：⌒ 圆角平滑 / ⌐ 直角折线 / ╱ 直线)
 * 3. 改变箭头指向 (➔ 正向 / ⬅ 反向 / ⮂ 双向 / — 无向)
 * 4. 修改箭头横线上的文字 (点击 edgeLabel 原地行内编辑并双向同步源码)
 * 5. 一键横纵排布切换 (TD ↕ ↔ LR) 与画布平移缩放 (Pan & Zoom)
 * 6. 纯文本坐标元数据持久化 (%% {markweave_positions: ...} %%) 与一键还原原生排版
 */
import { parseMermaidNodeLinks, writeMermaidNodeLinks } from "../../diagram/diagram-index";
import { getDefaultMermaidPreviewMode, MERMAID_POSITION_COMMENT, readDefaultCurveStyle, readSourceMermaidCurve, type MermaidPreviewMode } from "./mermaid-preview";

interface Point {
  x: number;
  y: number;
}

interface NodeTopology {
  key: string;
  el: SVGGElement;
  initialTransform: string;
  baseX: number;
  baseY: number;
  currentX: number;
  currentY: number;
  dx: number;
  dy: number;
  bbox: { x: number; y: number; width: number; height: number };
  shape: SVGGeometryElement | null;
  labelText?: string;
  labelEl?: Element;
}

interface EdgeTopology {
  id: string;
  el: SVGPathElement;
  sourceKey: string;
  targetKey: string;
  initialD: string;
  labelText?: string;
  labelEl?: SVGGElement;
  initialLabelTransform: string | null;
}

const GRID_SIZE = 20;

/** 设置项「节点拖拽吸附网格」对应的像素步长；关闭时返回 0（自由拖拽） */
export function readGridSnapSize(): number {
  try {
    return localStorage.getItem("markweave_grid_snap") === "false" ? 0 : GRID_SIZE;
  } catch {
    return GRID_SIZE;
  }
}

export function resolvePreviewModeOnAttach(
  currentMode: MermaidPreviewMode,
  modeInitialized: boolean,
  defaultMode: MermaidPreviewMode
): MermaidPreviewMode {
  return modeInitialized ? currentMode : defaultMode;
}

/** 将连线文字放到节点上方，尺寸与形状由 Mermaid 排版时测量。 */
export function enhanceMermaidSvgReadability(svg: SVGSVGElement): void {
  svg.querySelectorAll("g.edgeLabels").forEach((labels) => {
    if (labels.parentElement?.querySelector(":scope > g.nodes")) {
      labels.parentElement.appendChild(labels);
    }
  });
}

/**
 * 图表坐标元数据的注释格式。
 *
 * 早期版本写入的是 `typemark_positions`，现已更名为 `markweave_positions`。
 * 读取与清除同时兼容两种前缀，保证旧文档的拖拽布局不丢失；
 * 新写入一律使用新名称。
 */
const POSITION_ANNOTATION_NAME = "markweave_positions";
const POSITION_ANNOTATION_PATTERN = /%%\s*\{(?:typemark|markweave)_positions:\s*(\{.*?\})\}\s*%%/;

export class MermaidInteractor {
  private svg!: SVGSVGElement;
  private container!: HTMLElement;
  private onSourceChange!: (newCode: string) => boolean | void;
  private onModeChange!: () => void;
  private getCurrentCode!: () => string;

  private nodesMap: Map<string, NodeTopology> = new Map();
  private edgesList: EdgeTopology[] = [];
  public isEditMode: boolean = false; // 原 isDragMode 更名为 isEditMode
  public activeCurveStyle: "basis" | "stepBefore" | "linear" | null = null;
  public previewMode: MermaidPreviewMode = "custom";
  private modeInitialized = false;
  private btnModeCustom: HTMLButtonElement | null = null;
  private btnModeStandard: HTMLButtonElement | null = null;
  private curveGroupEl: HTMLElement | null = null;
  private resetBtnEl: HTMLElement | null = null;
  private onDefaultModeChange: ((e: any) => void) | null = null;

  private isDraggingNode: boolean = false;
  private activeNodeKey: string | null = null;
  private dragStartPointer: Point = { x: 0, y: 0 };
  private nodeOriginBeforeDrag: Point = { x: 0, y: 0 };

  // 画布平移与缩放 (Pan & Zoom)
  private currentZoom = 1;
  private zoomBase: number | null = null;
  private fitToWidth = false;
  private nativeViewBox = { x: 0, y: 0, w: 0, h: 0 };
  private nativeSvgWidth = "";
  private nativeSvgMaxWidth = "";
  private isPanning: boolean = false;
  private panStartPointer: Point = { x: 0, y: 0 };
  private viewBoxOrigin: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: 0, h: 0 };
  private initialViewBox: { x: number; y: number; w: number; h: number } = { x: 0, y: 0, w: 0, h: 0 };

  // 浮动控制栏 DOM 与浮层
  private toolbarWrapEl: HTMLElement | null = null;
  private toolbarEl: HTMLElement | null = null;
  private hideToolbarTimer: any = null;
  private editModeBtn!: HTMLButtonElement;
  private zoomDisplay: HTMLSpanElement | null = null;
  private popoverEl: HTMLElement | null = null;
  private activeInlineInput: HTMLElement | null = null;
  private nodeLinks: Record<string, string> = {};

  private cleanupFns: Array<() => void> = [];

  constructor() {}

  public getPreviewMode(): MermaidPreviewMode {
    return resolvePreviewModeOnAttach(this.previewMode, this.modeInitialized, getDefaultMermaidPreviewMode());
  }

  /**
   * 挂载至已渲染的 Mermaid SVG
   */
  public attach(
    svg: SVGSVGElement,
    container: HTMLElement,
    getCurrentCode: () => string,
    onSourceChange: (newCode: string) => boolean | void,
    onModeChange: () => void,
    mode: MermaidPreviewMode,
    readOnly = false
  ) {
    const prevEditMode = this.isEditMode;

    this.cleanupListeners(); // 只清理事件与旧 DOM，保留用户的模式意图

    this.svg = svg;
    this.container = container;
    this.getCurrentCode = getCurrentCode;
    this.onSourceChange = onSourceChange;
    this.onModeChange = onModeChange;
    this.previewMode = mode;
    this.modeInitialized = true;
    this.nativeSvgWidth = this.svg.style.width;
    this.nativeSvgMaxWidth = this.svg.style.maxWidth;

    this.initViewBox();
    this.buildTopology();
    if (!readOnly) {
      this.createToolbar();
      this.bindEvents();
    }
    this.updateModeControls();

    if (mode === "custom") {
      this.activeCurveStyle = this.detectCurveStyle(this.getCurrentCode());
      this.syncSavedLayout();
      if (prevEditMode) this.toggleEditMode(true);
    } else {
      this.refreshCanvasBounds();
    }
  }

  /**
   * 初始化并记忆 SVG 原始 viewBox
   */
  private initViewBox() {
    const rawVb = this.svg.getAttribute("viewBox");
    if (rawVb) {
      const parts = rawVb.split(/[\s,]+/).map(Number);
      if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
        this.initialViewBox = { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
        this.nativeViewBox = { ...this.initialViewBox };
        this.viewBoxOrigin = { ...this.initialViewBox };
        return;
      }
    }
    const b = this.svg.getBBox();
    this.initialViewBox = { x: b.x, y: b.y, w: b.width || 600, h: b.height || 400 };
    this.nativeViewBox = { ...this.initialViewBox };
    this.viewBoxOrigin = { ...this.initialViewBox };
    this.svg.setAttribute(
      "viewBox",
      `${this.initialViewBox.x} ${this.initialViewBox.y} ${this.initialViewBox.w} ${this.initialViewBox.h}`
    );
  }

  /**
   * 解析节点与连线拓扑关系 (含 edgeLabel)
   */
  private buildTopology() {
    if (this.previewMode === "custom") enhanceMermaidSvgReadability(this.svg);
    this.nodesMap.clear();
    this.edgesList = [];

    // 1. 扫描所有 .node 元素
    const nodeEls = this.svg.querySelectorAll<SVGGElement>("g.node[id]");
    nodeEls.forEach((el) => {
      const key = /(?:^|-)flowchart-(.+)-\d+$/.exec(el.id)?.[1] ?? el.id;

      const transform = el.getAttribute("transform") || "";
      const translateMatch = /translate\(\s*([-\d.]+)[\s,]+([-\d.]+)\s*\)/.exec(transform);
      const baseX = translateMatch ? parseFloat(translateMatch[1]) : 0;
      const baseY = translateMatch ? parseFloat(translateMatch[2]) : 0;

      let bbox = { x: -40, y: -20, width: 80, height: 40 };
      try {
        const b = el.getBBox();
        if (b && (b.width > 0 || b.height > 0)) {
          bbox = { x: b.x, y: b.y, width: b.width, height: b.height };
        }
      } catch (_) {}

      // 提取节点文本与对应的标签容器元素
      const labelEl =
        el.querySelector(".label") ||
        el.querySelector(".nodeLabel") ||
        el.querySelector("text") ||
        el;
      const labelText = labelEl ? (labelEl.textContent || "").trim() : "";

      this.nodesMap.set(key, {
        key,
        el,
        initialTransform: transform,
        baseX,
        baseY,
        currentX: baseX,
        currentY: baseY,
        dx: 0,
        dy: 0,
        bbox,
        shape: el.querySelector(":scope > :is(rect, polygon, ellipse, circle, path).label-container, :scope > :is(rect, polygon, ellipse, circle, path).basic"),
        labelText,
        labelEl,
      });
    });

    // 2. 扫描所有连线 path 与其精确对应的 edgeLabel (彻底修复标签错绑与漂移)
    const linkPaths = Array.from(
      this.svg.querySelectorAll<SVGPathElement>(".flowchart-link, .edgePaths path, path[id*='-L_']")
    );
    const labelsById = new Map<string, SVGGElement>();
    this.svg.querySelectorAll<SVGGElement>(".edgeLabels > g.edgeLabel").forEach((group) => {
      const id = group.querySelector("[data-id]")?.getAttribute("data-id") ?? group.getAttribute("data-id");
      if (id) labelsById.set(id, group);
    });

    linkPaths.forEach((pathEl) => {
      const id = pathEl.id || pathEl.parentElement?.id || "";
      const edgeId = pathEl.getAttribute("data-id") ?? id.replace(`${this.svg.id}-`, "");
      const pair = /^L_(.+)_\d+$/.exec(edgeId)?.[1];
      if (!pair) return;
      const endpoints: [string, string][] = [];
      for (let split = pair.indexOf("_"); split > 0; split = pair.indexOf("_", split + 1)) {
        const source = pair.slice(0, split);
        const target = pair.slice(split + 1);
        if (this.nodesMap.has(source) && this.nodesMap.has(target)) endpoints.push([source, target]);
      }
      if (endpoints.length !== 1) return;
      const [sourceKey, targetKey] = endpoints[0];
      const labelEl = labelsById.get(edgeId);
      this.edgesList.push({
        id,
        el: pathEl,
        sourceKey,
        targetKey,
        initialD: pathEl.getAttribute("d") ?? "",
        labelEl,
        labelText: labelEl?.textContent?.trim() ?? "",
        initialLabelTransform: labelEl?.getAttribute("transform") ?? null,
      });
    });
  }

  /**
   * 创建并挂载顶部精致交互工具条
   */
  private createToolbar() {
    this.toolbarWrapEl?.remove();
    this.toolbarEl?.remove();

    const wrap = document.createElement("div");
    wrap.className = "md-diagram-toolbar-wrap";
    wrap.setAttribute("contenteditable", "false");

    const bar = document.createElement("div");
    bar.className = "md-diagram-toolbar";
    bar.setAttribute("contenteditable", "false");

    // 0. 模式切换按钮组 (增强模式 vs 兼容模式)
    const modeGroup = document.createElement("div");
    modeGroup.className = "md-diagram-btn-group md-diagram-mode-group";

    this.btnModeCustom = document.createElement("button");
    this.btnModeCustom.className = `md-diagram-btn md-mode-btn-custom ${this.previewMode === "custom" ? "active" : ""}`;
    this.btnModeCustom.innerHTML = `✨ 增强`;
    this.btnModeCustom.title = "增强模式支持拖拽排版、折线、箭头与文字编辑";
    this.btnModeCustom.addEventListener("click", (e) => {
      e.stopPropagation();
      this.switchPreviewMode("custom");
    });

    this.btnModeStandard = document.createElement("button");
    this.btnModeStandard.className = `md-diagram-btn md-mode-btn-standard ${this.previewMode === "standard" ? "active" : ""}`;
    this.btnModeStandard.innerHTML = `🌐 兼容`;
    this.btnModeStandard.title = "兼容模式为主流标准 Mermaid 样式，仅保留纵横向切换";
    this.btnModeStandard.addEventListener("click", (e) => {
      e.stopPropagation();
      this.switchPreviewMode("standard");
    });

    modeGroup.appendChild(this.btnModeCustom);
    modeGroup.appendChild(this.btnModeStandard);

    // 1. 方向切换按钮组 (TD, LR)
    const dirGroup = document.createElement("div");
    dirGroup.className = "md-diagram-btn-group";
    dirGroup.hidden = !/^\s*(?:graph|flowchart)\b/im.test(this.getCurrentCode());

    const currentDir = this.detectDirection();

    const btnTD = document.createElement("button");
    btnTD.className = `md-diagram-btn ${currentDir === "TD" ? "active" : ""}`;
    btnTD.innerHTML = `↕ 纵向`;
    btnTD.title = "切换为纵向排布";
    btnTD.addEventListener("click", (e) => {
      e.stopPropagation();
      this.switchDirection("TD");
    });

    const btnLR = document.createElement("button");
    btnLR.className = `md-diagram-btn ${currentDir === "LR" ? "active" : ""}`;
    btnLR.innerHTML = `↔ 横向`;
    btnLR.title = "切换为横向排布";
    btnLR.addEventListener("click", (e) => {
      e.stopPropagation();
      this.switchDirection("LR");
    });

    dirGroup.appendChild(btnTD);
    dirGroup.appendChild(btnLR);

    // 2. 线型风格切换按钮组 (圆角弧线 / 直角折线 / 直线)
    const curveGroup = document.createElement("div");
    curveGroup.className = "md-diagram-btn-group";
    this.curveGroupEl = curveGroup;

    const currentCurve = this.detectCurveStyle();

    const btnBasis = document.createElement("button");
    btnBasis.className = `md-diagram-btn ${currentCurve === "basis" ? "active" : ""}`;
    btnBasis.innerHTML = `⌒ 圆角`;
    btnBasis.title = "连线风格：圆角折线";
    btnBasis.addEventListener("click", (e) => {
      e.stopPropagation();
      this.switchCurveStyle("basis");
    });

    const btnStep = document.createElement("button");
    btnStep.className = `md-diagram-btn ${currentCurve === "stepBefore" ? "active" : ""}`;
    btnStep.innerHTML = `⌐ 直角`;
    btnStep.title = "连线风格：直角折线";
    btnStep.addEventListener("click", (e) => {
      e.stopPropagation();
      this.switchCurveStyle("stepBefore");
    });

    const btnLinear = document.createElement("button");
    btnLinear.className = `md-diagram-btn ${currentCurve === "linear" ? "active" : ""}`;
    btnLinear.innerHTML = `╱ 直线`;
    btnLinear.title = "连线风格：直线";
    btnLinear.addEventListener("click", (e) => {
      e.stopPropagation();
      this.switchCurveStyle("linear");
    });

    curveGroup.appendChild(btnBasis);
    curveGroup.appendChild(btnStep);
    curveGroup.appendChild(btnLinear);

    // 3. 图表编辑切换按钮 (原“自由拖拽”)
    this.editModeBtn = document.createElement("button");
    this.editModeBtn.className = "md-diagram-btn md-diagram-drag-btn";
    this.editModeBtn.innerHTML = `🎨 图表编辑`;
    this.editModeBtn.title = "开启/退出可视化编辑模式（拖拽排版、修改连线文字、反转箭头、格点吸附）";
    this.editModeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.toggleEditMode();
    });

    // 4. 还原原生排版按钮
    const resetBtn = document.createElement("button");
    resetBtn.className = "md-diagram-btn";
    resetBtn.innerHTML = `↺ 还原`;
    resetBtn.title = "清除自定义位置微调，还原原生算法排布";
    resetBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.resetLayout();
    });
    this.resetBtnEl = resetBtn;

    // 4.5 AI 一键重构/优化图表
    const aiRefactorBtn = document.createElement("button");
    aiRefactorBtn.className = "md-diagram-btn";
    aiRefactorBtn.innerHTML = `✨ AI 重构`;
    aiRefactorBtn.title = "使用 AI 助手优化结构或扩展节点，再进入可视化拖拽微调";
    aiRefactorBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const code = this.getCurrentCode();
      window.dispatchEvent(
        new CustomEvent("markweave-ai-refactor-mermaid", {
          detail: {
            code,
            mode: this.getPreviewMode(),
            apply: (nextCode: string) => this.getCurrentCode() === code && this.onSourceChange(nextCode) !== false,
          },
        })
      );
    });

    // 4.6 图表即知识索引（节点绑定笔记锚点 & 漂移检查）
    const indexBtn = document.createElement("button");
    indexBtn.className = "md-diagram-btn";
    indexBtn.innerHTML = `🧭 索引`;
    indexBtn.title = "管理节点与笔记/章节锚点绑定，并检查引用是否失效或漂移";
    indexBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const latestLinks = parseMermaidNodeLinks(this.getCurrentCode());
      this.nodeLinks = latestLinks;
      const entries = Array.from(this.nodesMap.values())
        .filter((n) => Boolean(latestLinks[n.key]))
        .map((n) => ({
          nodeId: n.key,
          label: n.labelText || n.key,
          linkTarget: latestLinks[n.key],
        }));
      const allNodes = Array.from(this.nodesMap.values()).map((n) => ({
        nodeKey: n.key,
        label: n.labelText || n.key,
        currentTarget: latestLinks[n.key] || "",
      }));
      window.dispatchEvent(
        new CustomEvent("markweave:diagram-drift-check", {
          detail: {
            entries,
            allNodes,
            onBindNode: (nodeKey: string, nextTarget: string) => {
              this.applyNodeLink(nodeKey, nextTarget);
            },
          },
        })
      );
    });

    // 5. 缩放控制组
    const zoomGroup = document.createElement("div");
    zoomGroup.className = "md-diagram-btn-group";

    const zoomOutBtn = document.createElement("button");
    zoomOutBtn.className = "md-diagram-btn";
    zoomOutBtn.textContent = "-";
    zoomOutBtn.title = "缩小画布";
    zoomOutBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.zoom(0.85);
    });

    this.zoomDisplay = document.createElement("span");
    this.zoomDisplay.className = "md-diagram-zoom-label";
    this.zoomDisplay.textContent = "100%";
    this.zoomDisplay.title = "双击重置缩放";
    this.zoomDisplay.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      this.resetZoom();
    });

    const zoomInBtn = document.createElement("button");
    zoomInBtn.className = "md-diagram-btn";
    zoomInBtn.textContent = "+";
    zoomInBtn.title = "放大画布";
    zoomInBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.zoom(1.15);
    });

    const fitBtn = document.createElement("button");
    fitBtn.className = "md-diagram-btn";
    fitBtn.innerHTML = `⊡ 适应`;
    fitBtn.title = "适应容器宽度";
    fitBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      this.resetZoom(true);
    });

    zoomGroup.appendChild(zoomOutBtn);
    zoomGroup.appendChild(this.zoomDisplay);
    zoomGroup.appendChild(zoomInBtn);
    zoomGroup.appendChild(fitBtn);

    bar.appendChild(modeGroup);
    if (!dirGroup.hidden) bar.appendChild(dirGroup);
    bar.appendChild(curveGroup);
    bar.appendChild(this.editModeBtn);
    bar.appendChild(resetBtn);
    bar.appendChild(aiRefactorBtn);
    bar.appendChild(indexBtn);
    bar.appendChild(zoomGroup);

    // 根据初始模式配置元素显隐
    if (this.previewMode === "standard") {
      curveGroup.style.display = "none";
      this.editModeBtn.style.display = "none";
      resetBtn.style.display = "none";
    }

    // 彻底杜绝所有工具栏按钮出现光标、文字被选或文字被误修改的可能
    bar.querySelectorAll("button, span, div").forEach((el) => {
      el.setAttribute("contenteditable", "false");
      el.addEventListener("mousedown", (e) => e.preventDefault());
    });

    wrap.appendChild(bar);
    this.container.appendChild(wrap);
    this.toolbarWrapEl = wrap;
    this.toolbarEl = bar;
  }

  /**
   * 切换图表预览模式：
   * - "custom": MarkWeave 增强模式，展示拖拽排版、正交圆角/直角折线等全部特性
   * - "standard": 兼容模式，展示 100% 官方主流标准排版，仅保留纵向与横向排布转换
   */
  public switchPreviewMode(mode: MermaidPreviewMode) {
    if (this.modeInitialized && mode === this.previewMode) return;
    this.previewMode = mode;
    this.modeInitialized = true;
    this.resetZoom();
    this.updateModeControls();
    this.onModeChange();
  }

  private updateModeControls() {
    const custom = this.previewMode === "custom";
    this.btnModeCustom?.classList.toggle("active", custom);
    this.btnModeCustom?.setAttribute("aria-pressed", String(custom));
    this.btnModeStandard?.classList.toggle("active", !custom);
    this.btnModeStandard?.setAttribute("aria-pressed", String(!custom));
    const display = custom ? "inline-flex" : "none";
    if (this.curveGroupEl) this.curveGroupEl.style.display = display;
    if (this.editModeBtn) this.editModeBtn.style.display = display;
    if (this.resetBtnEl) this.resetBtnEl.style.display = display;
    if (!custom && this.isEditMode) this.toggleEditMode(false);
    this.container.classList.toggle("is-custom-mode", custom);
    this.container.classList.toggle("is-standard-mode", !custom);
  }

  /**
   * 侦测当前代码中的方向
   */
  private detectDirection(explicitCode?: string): "TD" | "LR" | "RL" | "BT" {
    const code = explicitCode || (typeof this.getCurrentCode === "function" ? this.getCurrentCode() : "");
    if (!code) return "TD";
    const match = /(?:graph|flowchart)\s+(TD|TB|LR|RL|BT)/i.exec(code);
    if (match) {
      const d = match[1].toUpperCase();
      return d === "TB" ? "TD" : (d as any);
    }
    return "TD";
  }

  /**
   * 侦测当前代码中的画线风格
   */
  public detectCurveStyle(explicitCode?: string): "basis" | "stepBefore" | "linear" {
    if (explicitCode !== undefined) return readSourceMermaidCurve(explicitCode) ?? readDefaultCurveStyle();
    return this.activeCurveStyle ?? readSourceMermaidCurve(this.getCurrentCode?.() ?? "") ?? readDefaultCurveStyle();
  }

  /**
   * 切换排布方向并写入代码 (自动清除旧方向下的绝对坐标，使新方向整齐排布)
   */
  public switchDirection(newDir: "TD" | "LR" | "RL" | "BT") {
    let code = this.getCurrentCode();

    // 关键优化：切换方向时清除旧方向下的自定义坐标，避免旧坐标与新排布方向产生冲突与连线畸变
    if (this.detectDirection(code) === newDir) return;
    code = code.replace(MERMAID_POSITION_COMMENT, "");

    const dirRegex = /^(\s*(?:flowchart|graph))\s+(TD|TB|LR|RL|BT)(.*)$/im;

    let updatedCode = "";
    if (dirRegex.test(code)) {
      updatedCode = code.replace(dirRegex, `$1 ${newDir}$3`);
    } else {
      const headerRegex = /^(\s*(?:flowchart|graph))(.*)$/im;
      if (headerRegex.test(code)) {
        updatedCode = code.replace(headerRegex, `$1 ${newDir}$2`);
      } else {
        return;
      }
    }

    if (updatedCode !== this.getCurrentCode()) {
      this.onSourceChange(updatedCode);
    }
  }

  /**
   * 切换连线画线风格 (直角 / 圆角 / 直线) - 0ms 实时响应
   */
  public switchCurveStyle(curve: "basis" | "stepBefore" | "linear") {
    this.activeCurveStyle = curve;

    // 1. 立即更新浮动控制栏按钮状态
    const curveBtns = this.curveGroupEl?.querySelectorAll(".md-diagram-btn");
    curveBtns?.forEach((btn) => {
      const text = btn.textContent || "";
      if (
        (curve === "basis" && text.includes("圆角")) ||
        (curve === "stepBefore" && text.includes("直角")) ||
        (curve === "linear" && text.includes("直线"))
      ) {
        btn.classList.add("active");
      } else {
        btn.classList.remove("active");
      }
    });

    // 2. 立即实时重绘当前图表为对应线形（解决点击后无法实时体现的问题）
    this.rerouteAllEdges(true);

    // 3. 将画线风格持久化到 Markdown 源码中
    const code = this.getCurrentCode();
    if (!/^\s*(?:graph|flowchart)\b/im.test(code)) return;

    const match = [...code.matchAll(/%%\{init:\s*(\{.*?\})\}\s*%%/gs)].at(-1);

    let updatedCode = "";
    if (match) {
      try {
        const config = JSON.parse(match[1]);
        if (!config.flowchart) config.flowchart = {};
        config.flowchart.curve = curve;
        const newInit = `%%{init: ${JSON.stringify(config)}}%%`;
        updatedCode = code.slice(0, match.index) + newInit + code.slice(match.index + match[0].length);
      } catch {
        const simpleInit = `%%{init: {"flowchart": {"curve": "${curve}"}}}%%`;
        const end = match.index + match[0].length;
        updatedCode = `${code.slice(0, end)}\n${simpleInit}${code.slice(end)}`;
      }
    } else {
      const newInit = `%%{init: {"flowchart": {"curve": "${curve}"}}}%%\n`;
      updatedCode = code.replace(/^[ \t]*(?:flowchart|graph)\b/im, (header) => newInit + header);
    }

    if (updatedCode !== this.getCurrentCode()) {
      this.onSourceChange(updatedCode);
    }
  }

  /**
   * 开关可视化编辑模式
   */
  public toggleEditMode(forceState?: boolean) {
    if (this.previewMode === "standard" && forceState !== false) {
      return; // 普通模式下不支持拖拽与连线编辑
    }
    this.isEditMode = typeof forceState === "boolean" ? forceState : !this.isEditMode;

    if (this.isEditMode) {
      this.container.classList.add("is-drag-mode");
      this.container.classList.add("is-edit-mode");
      this.editModeBtn.classList.add("active");
      this.editModeBtn.innerHTML = `🎨 退出编辑`;
      this.editModeBtn.title = "可视化编辑中（可连续拖动节点、点击文字改写、点击连线改方向）。点击退出并锁定";
    } else {
      this.container.classList.remove("is-drag-mode");
      this.container.classList.remove("is-edit-mode");
      this.editModeBtn.classList.remove("active");
      this.editModeBtn.innerHTML = `🎨 图表编辑`;
      this.editModeBtn.title = "开启可视化编辑模式（拖拽排版、修改连线文字、反转箭头、格点吸附）";
      this.closePopover();
      this.closeInlineInput();
    }
  }

  /**
   * 重置画布缩放与位置微调
   */
  public resetLayout() {
    const code = this.getCurrentCode();
    const cleanCode = code.replace(MERMAID_POSITION_COMMENT, "");
    if (cleanCode !== code) {
      this.onSourceChange(cleanCode);
    }
    this.resetZoom();
  }

  public zoom(scaleFactor: number) {
    this.zoomBase ??= this.svg.getBoundingClientRect().width || this.initialViewBox.w;
    this.currentZoom = Math.min(Math.max(this.currentZoom * scaleFactor, 0.3), 3);
    this.updateSvgViewBox();
  }

  public resetZoom(fit = false) {
    this.currentZoom = 1;
    this.zoomBase = null;
    this.fitToWidth = fit;
    this.viewBoxOrigin = { ...this.initialViewBox };
    this.container.scrollLeft = 0;
    this.container.scrollTop = 0;
    this.updateSvgViewBox();
  }

  private updateSvgViewBox() {
    const { x, y, w, h } = this.viewBoxOrigin;
    this.svg.setAttribute("viewBox", `${x} ${y} ${w} ${h}`);
    this.container.classList.toggle("is-zoomed", this.zoomBase !== null);
    if (this.zoomBase !== null) {
      this.svg.style.width = `${Math.round(this.zoomBase * this.currentZoom)}px`;
      this.svg.style.maxWidth = "none";
    } else if (this.previewMode === "custom") {
      const nativeWidth = Math.ceil(this.initialViewBox.w);
      this.svg.style.width = this.fitToWidth
        ? `min(100%, ${nativeWidth}px)`
        : `clamp(${Math.round(nativeWidth * 0.85)}px, 100%, ${nativeWidth}px)`;
      this.svg.style.maxWidth = "none";
    } else {
      this.svg.style.width = this.nativeSvgWidth;
      this.svg.style.maxWidth = this.nativeSvgMaxWidth;
    }
    if (this.zoomDisplay) this.zoomDisplay.textContent = `${Math.round(this.currentZoom * 100)}%`;
  }

  private refreshCanvasBounds() {
    this.initialViewBox = { ...this.nativeViewBox };
    if (this.previewMode === "custom" && this.nodesMap.size && typeof this.svg.getBBox === "function") {
      const content = this.svg.getBBox();
      const padding = 8;
      const x = Math.min(content.x - padding, this.nativeViewBox.x);
      const y = Math.min(content.y - padding, this.nativeViewBox.y);
      const right = Math.max(content.x + content.width + padding, this.nativeViewBox.x + this.nativeViewBox.w);
      const bottom = Math.max(content.y + content.height + padding, this.nativeViewBox.y + this.nativeViewBox.h);
      this.initialViewBox = { x, y, w: right - x, h: bottom - y };
    }
    this.viewBoxOrigin = { ...this.initialViewBox };
    this.updateSvgViewBox();
  }

  private applyNodeLink(nodeKey: string, nextTarget: string): void {
    const latest = parseMermaidNodeLinks(this.getCurrentCode());
    const trimmed = nextTarget.trim();
    if (trimmed) {
      latest[nodeKey] = trimmed;
    } else {
      delete latest[nodeKey];
    }
    const updated = writeMermaidNodeLinks(this.getCurrentCode(), latest);
    this.onSourceChange(updated);
    this.syncLinkDecorations();
  }

  /** 将 `%% {markweave_links: {...}} %%` 同步渲染为节点角标与点击提示 */
  public syncLinkDecorations(): void {
    if (!this.getCurrentCode || this.previewMode !== "custom") return;
    this.nodeLinks = parseMermaidNodeLinks(this.getCurrentCode());
    const svgNS = "http://www.w3.org/2000/svg";

    this.nodesMap.forEach((node) => {
      node.el.querySelectorAll(".mw-node-link-badge").forEach((el) => el.remove());
      const target = this.nodeLinks[node.key];
      if (!target) {
        node.el.classList.remove("mw-node-linked");
        node.el.removeAttribute("data-link-target");
        node.el.removeAttribute("title");
        return;
      }

      node.el.classList.add("mw-node-linked");
      node.el.setAttribute("data-link-target", target);
      node.el.setAttribute("title", `点击跳转：${target}（右键绑定或修改索引）`);

      const bx = Math.round(node.bbox.x + node.bbox.width - 6);
      const by = Math.round(node.bbox.y + 6);
      const badge = document.createElementNS(svgNS, "g");
      badge.setAttribute("class", "mw-node-link-badge");
      badge.setAttribute("pointer-events", "none");
      const circle = document.createElementNS(svgNS, "circle");
      circle.setAttribute("cx", String(bx));
      circle.setAttribute("cy", String(by));
      circle.setAttribute("r", "7");
      circle.setAttribute("fill", "#2563eb");
      const icon = document.createElementNS(svgNS, "text");
      icon.setAttribute("x", String(bx));
      icon.setAttribute("y", String(by + 3));
      icon.setAttribute("text-anchor", "middle");
      icon.setAttribute("font-size", "9");
      icon.setAttribute("font-weight", "700");
      icon.setAttribute("fill", "#ffffff");
      icon.textContent = "↗";
      badge.append(circle, icon);
      node.el.appendChild(badge);
    });
  }

  /**
   * 绑定 Pointer / Click / Wheel 事件
   */
  private bindEvents() {
    // 0. 顶部浮动控制栏专属感应区域交互优化 (四周外延 24-30px 的感应缓冲区域，挪开后消失)
    const onContainerMouseMove = (e: MouseEvent) => {
      if (this.isEditMode || !this.toolbarEl || !this.toolbarWrapEl) return;
      const rect = this.toolbarEl.getBoundingClientRect();
      const inZone =
        e.clientX >= rect.left - 30 &&
        e.clientX <= rect.right + 20 &&
        e.clientY >= rect.top - 20 &&
        e.clientY <= rect.bottom + 30;

      if (inZone) {
        if (this.hideToolbarTimer) {
          clearTimeout(this.hideToolbarTimer);
          this.hideToolbarTimer = null;
        }
        this.toolbarWrapEl.classList.add("is-toolbar-visible");
      } else {
        if (!this.hideToolbarTimer && this.toolbarWrapEl.classList.contains("is-toolbar-visible")) {
          this.hideToolbarTimer = setTimeout(() => {
            this.toolbarWrapEl?.classList.remove("is-toolbar-visible");
            this.hideToolbarTimer = null;
          }, 200);
        }
      }
    };

    const onContainerMouseLeave = () => {
      if (this.isEditMode || !this.toolbarWrapEl) return;
      this.hideToolbarTimer = setTimeout(() => {
        this.toolbarWrapEl?.classList.remove("is-toolbar-visible");
        this.hideToolbarTimer = null;
      }, 200);
    };

    this.container.addEventListener("mousemove", onContainerMouseMove);
    this.container.addEventListener("mouseleave", onContainerMouseLeave);
    this.cleanupFns.push(() => {
      this.container.removeEventListener("mousemove", onContainerMouseMove);
      this.container.removeEventListener("mouseleave", onContainerMouseLeave);
      if (this.hideToolbarTimer) clearTimeout(this.hideToolbarTimer);
    });

    // 1. 节点拖拽与文字实时编辑事件绑定 (区分拖拽位移与点击，防范历史错误)
    this.nodesMap.forEach((node) => {
      let dragStartScreen = { x: 0, y: 0 };
      let hasDragged = false;

      const onPointerDown = (e: PointerEvent) => {
        dragStartScreen = { x: e.clientX, y: e.clientY };
        hasDragged = false;

        if (!this.isEditMode) return;
        e.stopPropagation();
        e.preventDefault();
        this.closePopover();
        this.closeInlineInput();

        this.isDraggingNode = true;
        this.activeNodeKey = node.key;
        this.dragStartPointer = this.getSvgPoint(e);
        this.nodeOriginBeforeDrag = { x: node.currentX, y: node.currentY };
        node.el.classList.add("is-dragging");
        this.svg.setPointerCapture(e.pointerId);
      };

      const onPointerMove = (e: PointerEvent) => {
        if (Math.hypot(e.clientX - dragStartScreen.x, e.clientY - dragStartScreen.y) > 4) {
          hasDragged = true;
        }
      };

      const onClick = (e: MouseEvent) => {
        if (this.previewMode === "custom" && !this.isEditMode && !hasDragged) {
          const boundTarget = this.nodeLinks[node.key];
          if (boundTarget) {
            e.stopPropagation();
            e.preventDefault();
            window.dispatchEvent(
              new CustomEvent("markweave:open-note-link", { detail: { target: boundTarget } })
            );
            return;
          }
        }
        // 编辑模式下未发生拖动时，单击节点文字直接原地编辑
        if (!this.isEditMode || hasDragged) return;
        e.stopPropagation();
        e.preventDefault();
        this.openInlineNodeEditor(node, e);
      };

      const onContextMenu = (e: MouseEvent) => {
        if (this.previewMode !== "custom") return;
        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(
          new CustomEvent("markweave:bind-diagram-link", {
            detail: {
              nodeKey: node.key,
              label: node.labelText || node.key,
              currentTarget: this.nodeLinks[node.key] || "",
              onApply: (nextTarget: string) => this.applyNodeLink(node.key, nextTarget),
            },
          })
        );
      };

      const onDblClick = (e: MouseEvent) => {
        if (this.previewMode !== "custom") return;
        e.stopPropagation();
        e.preventDefault();
        this.openInlineNodeEditor(node, e);
      };

      node.el.addEventListener("pointerdown", onPointerDown);
      node.el.addEventListener("pointermove", onPointerMove);
      node.el.addEventListener("click", onClick);
      node.el.addEventListener("contextmenu", onContextMenu);
      node.el.addEventListener("dblclick", onDblClick);

      this.cleanupFns.push(() => {
        node.el.removeEventListener("pointerdown", onPointerDown);
        node.el.removeEventListener("pointermove", onPointerMove);
        node.el.removeEventListener("click", onClick);
        node.el.removeEventListener("contextmenu", onContextMenu);
        node.el.removeEventListener("dblclick", onDblClick);
      });
    });

    // 2. 连线点击事件 (改变箭头方向)
    this.edgesList.forEach((edge) => {
      const onEdgeClick = (e: MouseEvent) => {
        if (!this.isEditMode) return;
        e.stopPropagation();
        e.preventDefault();
        this.openEdgeDirectionPopover(edge, e);
      };

      edge.el.style.cursor = "pointer";
      edge.el.addEventListener("click", onEdgeClick);
      this.cleanupFns.push(() => edge.el.removeEventListener("click", onEdgeClick));

      // 3. 连线文字点击行内修改 (修改箭头横线上的文字)
      if (edge.labelEl) {
        const onLabelClick = (e: MouseEvent) => {
          if (!this.isEditMode) return;
          e.stopPropagation();
          e.preventDefault();
          this.openInlineLabelEditor(edge, e);
        };
        const targets = [edge.labelEl, ...Array.from(edge.labelEl.querySelectorAll("*"))];
        targets.forEach((target) => {
          (target as HTMLElement).style.cursor = "text";
          target.setAttribute("title", "点击修改此连线上的说明文字");
          target.addEventListener("click", onLabelClick as any);
          this.cleanupFns.push(() => target.removeEventListener("click", onLabelClick as any));
        });
      }
    });

    // 4. 全局指针移动与释放 (带 GRID_SIZE 格点吸附计算)
    const onPointerMove = (e: PointerEvent) => {
      if (this.isDraggingNode && this.activeNodeKey) {
        e.preventDefault();
        const currentPt = this.getSvgPoint(e);
        const deltaX = currentPt.x - this.dragStartPointer.x;
        const deltaY = currentPt.y - this.dragStartPointer.y;

        const node = this.nodesMap.get(this.activeNodeKey);
        if (node) {
          // 格点吸附 (Snap to Grid)：设置里关掉时按 0 处理，即自由拖拽
          const grid = readGridSnapSize();
          const rawTargetX = this.nodeOriginBeforeDrag.x + deltaX;
          const rawTargetY = this.nodeOriginBeforeDrag.y + deltaY;
          node.currentX = grid > 0 ? Math.round(rawTargetX / grid) * grid : rawTargetX;
          node.currentY = grid > 0 ? Math.round(rawTargetY / grid) * grid : rawTargetY;
          node.dx = node.currentX - node.baseX;
          node.dy = node.currentY - node.baseY;

          node.el.setAttribute("transform", `translate(${node.currentX}, ${node.currentY})`);
          this.rerouteEdgesForNode(node);
        }
        return;
      }

      if (this.isPanning) {
        e.preventDefault();
        if (this.container.scrollWidth > this.container.clientWidth || this.zoomBase !== null) {
          this.container.scrollLeft -= e.clientX - this.panStartPointer.x;
          this.container.scrollTop -= e.clientY - this.panStartPointer.y;
          this.panStartPointer = { x: e.clientX, y: e.clientY };
        } else {
          const scale = this.svg.getScreenCTM()?.a || 1;
          const dx = (e.clientX - this.panStartPointer.x) / scale;
          const dy = (e.clientY - this.panStartPointer.y) / scale;
          this.viewBoxOrigin.x -= dx;
          this.viewBoxOrigin.y -= dy;
          this.panStartPointer = { x: e.clientX, y: e.clientY };
          this.svg.setAttribute(
            "viewBox",
            `${this.viewBoxOrigin.x} ${this.viewBoxOrigin.y} ${this.viewBoxOrigin.w} ${this.viewBoxOrigin.h}`
          );
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (this.isDraggingNode) {
        this.isDraggingNode = false;
        if (this.activeNodeKey) {
          const node = this.nodesMap.get(this.activeNodeKey);
          node?.el.classList.remove("is-dragging");
          this.activeNodeKey = null;
        }
        if (this.svg.hasPointerCapture(e.pointerId)) {
          this.svg.releasePointerCapture(e.pointerId);
        }
        this.savePositionsToSource();
      }

      if (this.isPanning) {
        this.isPanning = false;
        this.svg.style.cursor = "";
      }
    };

    const onSvgPointerDown = (e: PointerEvent) => {
      const target = e.target as SVGElement;
      if (target === this.svg || target.tagName === "svg" || target.classList.contains("background")) {
        this.closePopover();
        this.closeInlineInput();
        this.isPanning = true;
        this.panStartPointer = { x: e.clientX, y: e.clientY };
        this.svg.style.cursor = "grabbing";
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || this.isEditMode) {
        e.preventDefault();
        const zoomDelta = e.deltaY < 0 ? 1.08 : 0.92;
        this.zoom(zoomDelta);
      }
    };

    this.svg.addEventListener("pointerdown", onSvgPointerDown);
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    this.container.addEventListener("wheel", onWheel, { passive: false });

    this.onDefaultModeChange = (e: any) => {
      const newMode = e?.detail?.mode;
      if (newMode === "custom" || newMode === "standard") {
        this.switchPreviewMode(newMode);
      }
    };
    window.addEventListener("markweave-default-mode-change", this.onDefaultModeChange);

    this.cleanupFns.push(() => {
      this.svg.removeEventListener("pointerdown", onSvgPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      this.container.removeEventListener("wheel", onWheel);
      if (this.onDefaultModeChange) {
        window.removeEventListener("markweave-default-mode-change", this.onDefaultModeChange);
      }
    });
  }

  /**
   * 打开改变箭头方向浮动小菜单
   */
  private openEdgeDirectionPopover(edge: EdgeTopology, e: MouseEvent) {
    this.closePopover();
    this.closeInlineInput();

    const rect = this.container.getBoundingClientRect();
    const popover = document.createElement("div");
    popover.className = "md-edge-popover";
    popover.setAttribute("contenteditable", "false");
    let left = e.clientX ? e.clientX - rect.left : 0;
    let top = e.clientY ? e.clientY - rect.top - 36 : 0;
    if ((!e.clientX && !e.clientY) || left <= 0 || top <= 0) {
      const box = edge.el.getBoundingClientRect();
      left = box.left + box.width / 2 - rect.left;
      top = box.top + box.height / 2 - rect.top - 36;
    }
    popover.style.left = `${Math.max(10, left)}px`;
    popover.style.top = `${Math.max(10, top)}px`;

    const options: Array<{ label: string; icon: string; style: "forward" | "backward" | "bi" | "none" }> = [
      { label: "正向", icon: "➔", style: "forward" },
      { label: "反向", icon: "⬅", style: "backward" },
      { label: "双向", icon: "⮂", style: "bi" },
      { label: "无箭头", icon: "—", style: "none" },
    ];

    options.forEach((opt) => {
      const btn = document.createElement("button");
      btn.className = "md-edge-popover-btn";
      btn.innerHTML = `${opt.icon} ${opt.label}`;
      btn.setAttribute("contenteditable", "false");
      btn.addEventListener("mousedown", (evt) => evt.preventDefault());
      btn.addEventListener("click", (evt) => {
        evt.stopPropagation();
        this.changeArrowDirection(edge, opt.style);
        this.closePopover();
      });
      popover.appendChild(btn);
    });

    this.container.appendChild(popover);
    this.popoverEl = popover;

    // 点空白处要能关掉：否则浮层会一直挂在页面上（截图里那种残留）
    const onOutsideDown = (evt: MouseEvent) => {
      if (!this.popoverEl) return;
      if (this.popoverEl.contains(evt.target as Node)) return;
      this.closePopover();
    };
    const onKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape") this.closePopover();
    };
    // 延后一拍注册，避免触发它的那次点击立刻把它关掉
    setTimeout(() => {
      document.addEventListener("mousedown", onOutsideDown, true);
      document.addEventListener("keydown", onKeyDown, true);
    }, 0);
    const previousClose = this.closePopover.bind(this);
    this.closePopover = () => {
      document.removeEventListener("mousedown", onOutsideDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      previousClose();
    };
  }

  private closePopover(): void {
    if (this.popoverEl) {
      if (this.popoverEl.parentNode) {
        this.popoverEl.remove();
      }
      this.popoverEl = null;
    }
  }

  /**
   * 在源码中查找并替换特定两个节点间的连线定义
   */
  private replaceEdgeInSource(
    src: string,
    tgt: string,
    replacer: (prefix: string, srcNodeText: string, arrow: string, label: string, tgtNodeText: string) => string
  ): boolean {
    const code = this.getCurrentCode();
    // 匹配如 [xxx], (xxx), {xxx}, >xxx] 等节点形状及文本
    const shape = `(?:\\s*(?:\\[(?:[^\\]]|\\"[^\"]*\\")*\\]|\\((?:[^\\)]|\\\"[^\\\"]*\\\")*\\)|\\{(?:[^\\}]|\\\"[^\\\"]*\\\")*\\}|>(?:[^\\]]|\\\"[^\\\"]*\\\")*\\]))*`;
    const arrow = `(<-->|-->|<--|---|==>|===|-\\.-|--->)`;

    // 1. 正向匹配: src -> tgt
    const fwdPattern = new RegExp(
      `((?:^|[\\n;])\\s*)(\\b${src}\\b${shape}\\s*)${arrow}(?:\\s*\\|([^|\\n]*)\\|)?(\\s*\\b${tgt}\\b${shape})`,
      "m"
    );
    const fwdMatch = fwdPattern.exec(code);
    if (fwdMatch) {
      const prefix = fwdMatch[1];
      const srcNodeText = fwdMatch[2];
      const arrowSym = fwdMatch[3];
      const labelText = fwdMatch[4] || "";
      const tgtNodeText = fwdMatch[5];
      const newPart = replacer(prefix, srcNodeText, arrowSym, labelText, tgtNodeText);
      const updatedCode = code.replace(fwdPattern, newPart);
      if (updatedCode !== code) {
        this.onSourceChange(updatedCode);
        return true;
      }
    }

    // 2. 逆向匹配: tgt -> src
    const revPattern = new RegExp(
      `((?:^|[\\n;])\\s*)(\\b${tgt}\\b${shape}\\s*)${arrow}(?:\\s*\\|([^|\\n]*)\\|)?(\\s*\\b${src}\\b${shape})`,
      "m"
    );
    const revMatch = revPattern.exec(code);
    if (revMatch) {
      const prefix = revMatch[1];
      const tgtNodeText = revMatch[2];
      const arrowSym = revMatch[3];
      const labelText = revMatch[4] || "";
      const srcNodeText = revMatch[5];
      const newPart = replacer(prefix, tgtNodeText, arrowSym, labelText, srcNodeText);
      const updatedCode = code.replace(revPattern, newPart);
      if (updatedCode !== code) {
        this.onSourceChange(updatedCode);
        return true;
      }
    }

    return false;
  }

  /**
   * 改变箭头指向并在源码中更新
   */
  public changeArrowDirection(edge: EdgeTopology, style: "forward" | "backward" | "bi" | "none") {
    let arrowSym = "-->";
    if (style === "backward") arrowSym = "<--";
    else if (style === "bi") arrowSym = "<-->";
    else if (style === "none") arrowSym = "---";

    this.replaceEdgeInSource(edge.sourceKey, edge.targetKey, (prefix, firstNode, _oldArrow, label, secondNode) => {
      const labelPart = label ? `|${label}|` : "";
      return `${prefix}${firstNode}${arrowSym}${labelPart ? labelPart + " " : ""}${secondNode.trimStart()}`;
    });
  }

  /**
   * 打开连线文字原地行内编辑框 (修改箭头横线上的文字)
   */
  private openInlineLabelEditor(edge: EdgeTopology, e: MouseEvent) {
    this.closeInlineInput();
    this.closePopover();

    const rect = this.container.getBoundingClientRect();
    const wrapper = document.createElement("div");
    wrapper.className = "md-inline-label-editor";

    let left = e.clientX ? e.clientX - rect.left - 50 : 0;
    let top = e.clientY ? e.clientY - rect.top - 16 : 0;

    if ((!e.clientX && !e.clientY) || left <= 0 || top <= 0) {
      if (edge.labelEl) {
        const lBox = edge.labelEl.getBoundingClientRect();
        left = lBox.left - rect.left;
        top = lBox.top - rect.top;
      } else {
        const pBox = edge.el.getBoundingClientRect();
        left = pBox.left + pBox.width / 2 - rect.left - 50;
        top = pBox.top + pBox.height / 2 - rect.top - 16;
      }
    }

    wrapper.style.left = `${Math.max(10, left)}px`;
    wrapper.style.top = `${Math.max(10, top)}px`;

    const input = document.createElement("input");
    input.type = "text";
    input.className = "md-inline-label-input";
    input.value = edge.labelText || "";
    input.placeholder = "连线说明文字...";

    let isSaving = false;
    const save = () => {
      if (isSaving) return;
      isSaving = true;
      const newText = input.value.trim();
      this.closeInlineInput();
      this.updateEdgeLabelInSource(edge, newText);
    };

    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        save();
      } else if (evt.key === "Escape") {
        this.closeInlineInput();
      }
    });

    input.addEventListener("blur", save);

    wrapper.appendChild(input);
    this.container.appendChild(wrapper);
    this.activeInlineInput = wrapper;
    setTimeout(() => {
      input.focus();
      input.select();
    }, 50);
  }

  private closeInlineInput() {
    if (this.activeInlineInput) {
      if (this.activeInlineInput.parentNode) {
        this.activeInlineInput.remove();
      }
      this.activeInlineInput = null;
    }
  }

  /**
   * 更新连线横线文字并同步回源码
   */
  public updateEdgeLabelInSource(edge: EdgeTopology, newText: string) {
    this.replaceEdgeInSource(edge.sourceKey, edge.targetKey, (prefix, firstNode, arrow, _oldLabel, secondNode) => {
      const labelPart = newText ? `|${newText}|` : "";
      return `${prefix}${firstNode}${arrow}${labelPart ? labelPart + " " : ""}${secondNode.trimStart()}`;
    });
  }

  /**
   * 打开节点文字原地行内编辑框 (实时修改图表中的文字)
   */
  public openInlineNodeEditor(node: NodeTopology, _e?: MouseEvent) {
    this.closeInlineInput();
    this.closePopover();

    const rect = this.container.getBoundingClientRect();
    const wrapper = document.createElement("div");
    wrapper.className = "md-inline-node-editor";

    const targetEl = node.labelEl || node.el;
    const box = targetEl.getBoundingClientRect();

    const centerX = box.left + box.width / 2 - rect.left;
    const centerY = box.top + box.height / 2 - rect.top;

    wrapper.style.left = `${Math.max(10, centerX)}px`;
    wrapper.style.top = `${Math.max(10, centerY)}px`;

    const input = document.createElement("input");
    input.type = "text";
    input.className = "md-inline-node-input";
    input.value = node.labelText || "";
    input.placeholder = "节点文字...";

    let isSaving = false;
    const save = () => {
      if (isSaving) return;
      isSaving = true;
      const newText = input.value.trim();
      this.closeInlineInput();
      if (newText && newText !== node.labelText) {
        this.updateNodeLabelInSource(node.key, newText, node.labelText);
      }
    };

    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter") {
        evt.preventDefault();
        save();
      } else if (evt.key === "Escape") {
        this.closeInlineInput();
      }
    });

    input.addEventListener("blur", save);

    wrapper.appendChild(input);
    this.container.appendChild(wrapper);
    this.activeInlineInput = wrapper;
    setTimeout(() => {
      input.focus();
      input.select();
    }, 50);
  }

  /**
   * 更新节点文字并无缝同步回 Markdown 源码
   * 保留节点的形状括号符号、避免破坏任何相邻连线与位置元数据
   */
  public updateNodeLabelInSource(nodeKey: string, newText: string, oldText?: string) {
    const code = this.getCurrentCode();
    const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

    // Mermaid 形状括号对（按长度降序排序，杜绝短符号先行吞噬长符号）
    const bracketPairs = [
      { open: "[[", close: "]]" },
      { open: "[(", close: ")]" },
      { open: "([", close: "])" },
      { open: "((", close: "))" },
      { open: "{{", close: "}}" },
      { open: "[/", close: "/]" },
      { open: "[\\", close: "\\]" },
      { open: "[/", close: "\\]" },
      { open: "[\\", close: "/]" },
      { open: ">", close: "]" },
      { open: "[", close: "]" },
      { open: "(", close: ")" },
      { open: "{", close: "}" },
    ];

    let updatedCode = code;
    let matched = false;

    for (const pair of bracketPairs) {
      const openEsc = escapeRegex(pair.open);
      const closeEsc = escapeRegex(pair.close);
      const pattern = new RegExp(
        `((?:^|[^\\w\\-])\\b${escapeRegex(nodeKey)}\\b\\s*${openEsc})([\\s\\S]*?)(${closeEsc})`,
        "m"
      );
      if (pattern.test(updatedCode)) {
        updatedCode = updatedCode.replace(pattern, (_m, p1, oldContent, p3) => {
          if (oldContent.trim().startsWith('"') && oldContent.trim().endsWith('"')) {
            return `${p1}"${newText}"${p3}`;
          }
          return `${p1}${newText}${p3}`;
        });
        matched = true;
        break;
      }
    }

    if (!matched) {
      // 容错 1：若是无括号节点（如 A --> B），为其补充标准矩形 [newText]
      const barePattern = new RegExp(`((?:^|[^\\w\\-])\\b)(${escapeRegex(nodeKey)})(\\b(?![\\w\\-\\[\\(\\{>]))`, "m");
      if (barePattern.test(updatedCode)) {
        updatedCode = updatedCode.replace(barePattern, `$1$2[${newText}]`);
        matched = true;
      }
    }

    if (!matched && oldText) {
      // 容错 2：非 flowchart 图表或特殊语法，安全替换已知旧文字
      const textPattern = new RegExp(escapeRegex(oldText), "g");
      if (textPattern.test(updatedCode)) {
        updatedCode = updatedCode.replace(textPattern, newText);
        matched = true;
      }
    }

    if (matched && updatedCode !== code) {
      this.onSourceChange(updatedCode);
    }
  }

  private getSvgPoint(e: PointerEvent): Point {
    const pt = this.svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const ctm = this.svg.getScreenCTM();
    if (ctm) {
      const transformed = pt.matrixTransform(ctm.inverse());
      return { x: transformed.x, y: transformed.y };
    }
    return { x: e.clientX, y: e.clientY };
  }

  /**
   * 智能正交航线与交叠规避计算引擎
   * - 保证全直角折线（90度）几何纯净度，杜绝斜向折角
   * - 端口分流与车道偏移，防止同源线条粘连交叠
   * - 连线说明标签始终精确定位在线段几何中点
   */
  private calculateEdgeRoute(
    edge: EdgeTopology,
    edgeIndex: number
  ): { pathD: string; labelPos: Point } {
    const srcNode = this.nodesMap.get(edge.sourceKey);
    const tgtNode = this.nodesMap.get(edge.targetKey);
    if (!srcNode || !tgtNode) {
      return { pathD: edge.initialD, labelPos: { x: 0, y: 0 } };
    }

    const curveStyle = this.detectCurveStyle();

    // 计算源节点与目标节点的实时边界框与中心
    const sBox = {
      left: srcNode.currentX + srcNode.bbox.x,
      top: srcNode.currentY + srcNode.bbox.y,
      right: srcNode.currentX + srcNode.bbox.x + srcNode.bbox.width,
      bottom: srcNode.currentY + srcNode.bbox.y + srcNode.bbox.height,
      cx: srcNode.currentX + srcNode.bbox.x + srcNode.bbox.width / 2,
      cy: srcNode.currentY + srcNode.bbox.y + srcNode.bbox.height / 2,
    };

    const tBox = {
      left: tgtNode.currentX + tgtNode.bbox.x,
      top: tgtNode.currentY + tgtNode.bbox.y,
      right: tgtNode.currentX + tgtNode.bbox.x + tgtNode.bbox.width,
      bottom: tgtNode.currentY + tgtNode.bbox.y + tgtNode.bbox.height,
      cx: tgtNode.currentX + tgtNode.bbox.x + tgtNode.bbox.width / 2,
      cy: tgtNode.currentY + tgtNode.bbox.y + tgtNode.bbox.height / 2,
    };

    // 统计同源/同目标的端口偏移，防止线条在端点粘连交叠 (Issue 4)
    const sameSrcEdges = this.edgesList.filter((e) => e.sourceKey === edge.sourceKey);
    const sameTgtEdges = this.edgesList.filter((e) => e.targetKey === edge.targetKey);
    const srcIdx = sameSrcEdges.indexOf(edge);
    const tgtIdx = sameTgtEdges.indexOf(edge);

    const portSpacing = 16;
    const srcPortOffset = (srcIdx - (sameSrcEdges.length - 1) / 2) * portSpacing;
    const tgtPortOffset = (tgtIdx - (sameTgtEdges.length - 1) / 2) * portSpacing;
    const clampOffset = (offset: number, size: number) => {
      const half = size * 0.35;
      return Math.max(-half, Math.min(half, offset));
    };

    // 避免中间主干交叠的多车道分流偏移 (Lane offset)
    const laneOffset = ((edgeIndex % 5) - 2) * 12;

    let start: Point;
    let end: Point;
    let exitDir: "down" | "up" | "right" | "left";

    const dx = tBox.cx - sBox.cx;
    const dy = tBox.cy - sBox.cy;
    const absDx = Math.abs(dx);
    const absDy = Math.abs(dy);

    // 计算 Y 轴与 X 轴重叠空间
    const yOverlap = Math.min(sBox.bottom, tBox.bottom) - Math.max(sBox.top, tBox.top);

    // 智能动态端口选边算法：
    // 无论图表全局方向是纵向还是横向，一旦图形被拖动到左边或右边 (absDx > absDy * 0.75 或 Y 轴有重叠且水平分散)，
    // 箭头的起始端点立即切换为起始图形的左侧或右侧端点，箭头指向的图形同样切换为对应的右侧或左侧端点对接
    const isHorizontal = (yOverlap > -30 && absDx > 30) || (absDx > absDy * 0.75);

    if (isHorizontal) {
      const srcY = sBox.cy + clampOffset(srcPortOffset, srcNode.bbox.height);
      const tgtY = tBox.cy + clampOffset(tgtPortOffset, tgtNode.bbox.height);
      if (dx >= 0) {
        // Target 位于 Source 右侧：Source 从右端点出发，Target 从左端点进入
        start = { x: sBox.right, y: srcY };
        end = { x: tBox.left, y: tgtY };
        exitDir = "right";
      } else {
        // Target 位于 Source 左侧：Source 从左端点出发，Target 从右端点进入
        start = { x: sBox.left, y: srcY };
        end = { x: tBox.right, y: tgtY };
        exitDir = "left";
      }
    } else {
      const srcX = sBox.cx + clampOffset(srcPortOffset, srcNode.bbox.width);
      const tgtX = tBox.cx + clampOffset(tgtPortOffset, tgtNode.bbox.width);
      if (dy >= 0) {
        // Target 位于 Source 下方：Source 从底端点出发，Target 从顶端点进入
        start = { x: srcX, y: sBox.bottom };
        end = { x: tgtX, y: tBox.top };
        exitDir = "down";
      } else {
        // Target 位于 Source 上方：Source 从顶端点出发，Target 从底端点进入
        start = { x: srcX, y: sBox.top };
        end = { x: tgtX, y: tBox.bottom };
        exitDir = "up";
      }
    }

    start = this.intersectShape(srcNode, start, isHorizontal);
    end = this.intersectShape(tgtNode, end, isHorizontal);

    let pathD = "";
    let labelPos: Point = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 };

    if (curveStyle === "linear") {
      // 1. 直线风格 (Linear)
      const sx = Math.round(start.x);
      const sy = Math.round(start.y);
      const ex = Math.round(end.x);
      const ey = Math.round(end.y);
      pathD = `M${sx},${sy}L${ex},${ey}`;
      labelPos = { x: Math.round((sx + ex) / 2), y: Math.round((sy + ey) / 2) };
    } else {
      // 2. 正交折线体系 (Orthogonal Manhattan / Elbow)
      // - "stepBefore": 严谨 90 度全直角折线 (cornerRadius = 0)
      // - "basis": 折弯处带有平滑圆润弧度的圆角折线 (cornerRadius = 10，保持横平竖直主干，拐角圆弧倒角)
      const cornerRadius = curveStyle === "stepBefore" ? 0 : 10;
      const sx = Math.round(start.x);
      const sy = Math.round(start.y);
      const ex = Math.round(end.x);
      const ey = Math.round(end.y);

      let waypoints: Point[];

      if (exitDir === "down" || exitDir === "up") {
        const yMid = Math.round((sy + ey) / 2 + clampOffset(laneOffset, Math.abs(sy - ey)));
        waypoints = [
          { x: sx, y: sy },
          { x: sx, y: yMid },
          { x: ex, y: yMid },
          { x: ex, y: ey },
        ];
        labelPos = { x: Math.round((sx + ex) / 2), y: yMid };
      } else {
        const xMid = Math.round((sx + ex) / 2 + clampOffset(laneOffset, Math.abs(sx - ex)));
        waypoints = [
          { x: sx, y: sy },
          { x: xMid, y: sy },
          { x: xMid, y: ey },
          { x: ex, y: ey },
        ];
        labelPos = { x: xMid, y: Math.round((sy + ey) / 2) };
      }

      pathD = this.buildOrthogonalPath(waypoints, cornerRadius);
    }

    return { pathD, labelPos };
  }

  private intersectShape(node: NodeTopology, port: Point, horizontal: boolean): Point {
    const shape = node.shape;
    const shapeMatrix = shape?.getCTM?.();
    const nodeMatrix = node.el.getCTM?.();
    if (!shape || !shapeMatrix || !nodeMatrix || typeof shape.isPointInFill !== "function") return port;

    const matrix = shapeMatrix.inverse().multiply(nodeMatrix);
    let inside = { ...port };
    if (horizontal) inside.x = node.currentX + node.bbox.x + node.bbox.width / 2;
    else inside.y = node.currentY + node.bbox.y + node.bbox.height / 2;
    // DOMMatrix 本身没有 transformPoint（那是旧 SVGMatrix 的非标准扩展）。
    // 标准写法是用 DOMPoint.matrixTransform；缺失时退回手工矩阵乘法，
    // 避免相关错误把直角/圆角连线渲染整体打断。
    const transformPoint = (point: Point): DOMPointInit => {
      if (typeof DOMPoint !== "undefined" && typeof DOMPoint.prototype.matrixTransform === "function") {
        return new DOMPoint(point.x, point.y).matrixTransform(matrix);
      }
      // 2D 仿射：(a, b, c, d, e, f)
      return {
        x: matrix.a * point.x + matrix.c * point.y + matrix.e,
        y: matrix.b * point.x + matrix.d * point.y + matrix.f,
      };
    };
    const contains = (point: Point) => shape.isPointInFill(transformPoint({
      x: point.x - node.currentX,
      y: point.y - node.currentY,
    }));
    if (contains(port) || !contains(inside)) return port;

    let outer = port;
    for (let step = 0; step < 10; step++) {
      const midpoint = { x: (inside.x + outer.x) / 2, y: (inside.y + outer.y) / 2 };
      if (contains(midpoint)) inside = midpoint;
      else outer = midpoint;
    }
    return outer;
  }

  /**
   * 构造正交航线 SVG 路径 (支持指定折角圆弧半径 cornerRadius)
   * - cornerRadius = 0: 严谨 90 度尖角全直角折线
   * - cornerRadius > 0: 折弯处平滑圆弧倒角过渡 (Rounded Elbow)
   */
  private buildOrthogonalPath(rawPoints: Point[], cornerRadius: number = 0): string {
    // 1. 过滤连续重合点 (避免零长度线段畸变)
    const points: Point[] = [];
    for (const p of rawPoints) {
      if (points.length === 0) {
        points.push(p);
      } else {
        const last = points[points.length - 1];
        if (Math.abs(last.x - p.x) >= 1 || Math.abs(last.y - p.y) >= 1) {
          points.push(p);
        }
      }
    }

    if (points.length <= 1) return "";
    if (points.length === 2 || cornerRadius <= 0) {
      // 纯直线或 90 度尖角全直角正交折线
      let d = `M${points[0].x},${points[0].y}`;
      for (let i = 1; i < points.length; i++) {
        d += `L${points[i].x},${points[i].y}`;
      }
      return d;
    }

    // 2. 带圆角弧度的正交折线 (Rounded Elbow Routing)
    // 每个折弯角通过二次贝塞尔曲线 Q 进行平滑圆弧倒角过渡
    let d = `M${points[0].x},${points[0].y}`;

    for (let i = 1; i < points.length - 1; i++) {
      const prev = points[i - 1];
      const curr = points[i];
      const next = points[i + 1];

      // 入向向量
      const dx1 = curr.x - prev.x;
      const dy1 = curr.y - prev.y;
      const len1 = Math.hypot(dx1, dy1);

      // 出向向量
      const dx2 = next.x - curr.x;
      const dy2 = next.y - curr.y;
      const len2 = Math.hypot(dx2, dy2);

      // 如果共线或段长极短，直接直线连接当前点
      if (
        len1 < 2 ||
        len2 < 2 ||
        (dx1 === 0 && dx2 === 0) ||
        (dy1 === 0 && dy2 === 0)
      ) {
        d += `L${curr.x},${curr.y}`;
        continue;
      }

      // 单位向量
      const ux1 = dx1 / len1;
      const uy1 = dy1 / len1;
      const ux2 = dx2 / len2;
      const uy2 = dy2 / len2;

      // 动态自适应拐角弧度半径（不超过相邻任一线段长度的一半，防止过冲）
      const r = Math.min(cornerRadius, len1 / 2, len2 / 2);

      const startX = Math.round(curr.x - ux1 * r);
      const startY = Math.round(curr.y - uy1 * r);
      const endX = Math.round(curr.x + ux2 * r);
      const endY = Math.round(curr.y + uy2 * r);

      // 直线段抵达倒角起点，使用 Q 二次贝塞尔曲线优雅圆弧过渡到出线点
      d += `L${startX},${startY}Q${curr.x},${curr.y} ${endX},${endY}`;
    }

    // 连接终点
    const last = points[points.length - 1];
    d += `L${last.x},${last.y}`;
    return d;
  }

  private rerouteEdgesForNode(_node: NodeTopology) {
    this.rerouteAllEdges(false);
  }

  public rerouteAllEdges(forceRecalculate: boolean = false) {
    if (!this.svg || this.previewMode !== "custom") return;
    const hasGroups = Boolean(this.svg.querySelector("g.cluster"));
    this.edgesList.forEach((edge, idx) => {
      const srcNode = this.nodesMap.get(edge.sourceKey);
      const tgtNode = this.nodesMap.get(edge.targetKey);
      if (!srcNode || !tgtNode) return;

      const hasMoved =
        Math.abs(srcNode.dx) > 1 ||
        Math.abs(srcNode.dy) > 1 ||
        Math.abs(tgtNode.dx) > 1 ||
        Math.abs(tgtNode.dy) > 1;

      const root = edge.el.closest("g.root");
      const nativeRoute = (!hasMoved && (!forceRecalculate || hasGroups)) || srcNode === tgtNode ||
        srcNode.el.closest("g.root") !== root || tgtNode.el.closest("g.root") !== root;
      if (nativeRoute) {
        edge.el.setAttribute("d", edge.initialD);
        if (edge.labelEl && edge.initialLabelTransform !== null) {
          edge.labelEl.setAttribute("transform", edge.initialLabelTransform);
        }
        return;
      }

      const { pathD, labelPos } = this.calculateEdgeRoute(edge, idx);
      edge.el.setAttribute("d", pathD);

      if (edge.labelEl) {
        edge.labelEl.setAttribute("transform", `translate(${labelPos.x}, ${labelPos.y})`);
      }
    });
  }

  private savePositionsToSource() {
    const posRecord: Record<string, [number, number]> = {};
    let hasMoved = false;

    this.nodesMap.forEach((node) => {
      if (Math.abs(node.dx) > 1 || Math.abs(node.dy) > 1) {
        posRecord[node.key] = [Math.round(node.currentX), Math.round(node.currentY)];
        hasMoved = true;
      }
    });

    const code = this.getCurrentCode();
    const cleanCode = code.replace(MERMAID_POSITION_COMMENT, "");

    if (!hasMoved) {
      if (cleanCode !== code) {
        this.onSourceChange(cleanCode);
      }
      return;
    }

    const annotation = `%% {${POSITION_ANNOTATION_NAME}: ${JSON.stringify(posRecord)}} %%`;
    const newCode = `${annotation}\n${cleanCode}`;
    if (newCode !== code) {
      this.onSourceChange(newCode);
    }
  }

  private applySavedPositions() {
    const code = this.getCurrentCode();
    const match = POSITION_ANNOTATION_PATTERN.exec(code);
    let positions: Record<string, unknown> = {};
    try {
      if (match) positions = JSON.parse(match[1]) ?? {};
    } catch {
      // Malformed comments fall back to the current Mermaid layout.
    }

    this.nodesMap.forEach((node) => {
      const point = positions[node.key];
      const valid = Array.isArray(point) && point.length === 2 && point.every(Number.isFinite);
      node.currentX = valid ? point[0] : node.baseX;
      node.currentY = valid ? point[1] : node.baseY;
      node.dx = node.currentX - node.baseX;
      node.dy = node.currentY - node.baseY;
      node.el.setAttribute("transform", valid ? `translate(${point[0]}, ${point[1]})` : node.initialTransform);
    });
  }

  public syncSavedLayout() {
    if (!this.svg || this.previewMode !== "custom") return;
    this.applySavedPositions();
    this.rerouteAllEdges(Boolean(readSourceMermaidCurve(this.getCurrentCode())));
    this.syncLinkDecorations();
    this.refreshCanvasBounds();
  }

  private cleanupListeners() {
    this.cleanupFns.forEach((fn) => fn());
    this.cleanupFns = [];
    this.toolbarWrapEl?.remove();
    this.toolbarWrapEl = null;
    this.toolbarEl?.remove();
    this.toolbarEl = null;
    this.closePopover();
    this.closeInlineInput();
    this.nodesMap.clear();
    this.edgesList = [];
    this.isDraggingNode = false;
    this.activeNodeKey = null;
    this.isPanning = false;
  }

  public destroy() {
    this.cleanupListeners();
    this.isEditMode = false;
  }
}
