import { describe, expect, it } from "vitest";
import { MarkWeaveEditor } from "../src/editor";
import { inkPathSweptBySegment, inkRectsOverlap } from "../src/drawing/document-ink-geometry";
import { buildPastedInkStrokes, type InkClipboardEntry, type MwInkStroke } from "../src/drawing/document-ink";
import { normalizeEditorBehavior, DEFAULT_EDITOR_BEHAVIOR } from "../src/editor/behavior-settings";
import type { MwCanvasPoint } from "../src/drawing/mw-canvas";

/**
 * 审查 P1 回归：
 *  1) 橡皮连续扫掠（快速划过细线也要命中）
 *  2) 手指绘图开关的默认值与归一化
 *  3) 采样：去重但保留端点
 */
describe("橡皮连续扫掠（P1-2）", () => {
  const horizontal: MwCanvasPoint[] = [
    { x: 100, y: 200, pressure: 0.5 },
    { x: 300, y: 200, pressure: 0.5 },
  ];

  it("逐点检测会漏、扫掠能命中的情形", () => {
    // 擦头从 (80,150) 垂直向下扫到 (80,250)，整段跨过 x=80，笔迹在 x∈[100,300]
    // 逐点检测两个端点都离笔迹很远
    const from = { x: 80, y: 150 };
    const to = { x: 80, y: 250 };
    // 半径足够大时命中（80 到 100 距离 20）
    expect(inkPathSweptBySegment(horizontal, from, to, 25)).toBe(true);
    // 半径很小时不命中
    expect(inkPathSweptBySegment(horizontal, from, to, 5)).toBe(false);
  });

  it("扫掠线段与笔迹相交必然命中", () => {
    const from = { x: 200, y: 100 };
    const to = { x: 200, y: 300 };
    expect(inkPathSweptBySegment(horizontal, from, to, 1)).toBe(true);
  });

  it("远离笔迹的扫掠不命中（包围盒粗筛生效）", () => {
    const from = { x: 1000, y: 1000 };
    const to = { x: 1100, y: 1100 };
    expect(inkPathSweptBySegment(horizontal, from, to, 8)).toBe(false);
  });

  it("空笔迹不命中", () => {
    expect(inkPathSweptBySegment([], { x: 0, y: 0 }, { x: 10, y: 10 }, 5)).toBe(false);
  });
});

describe("手指绘图开关（P1-6）", () => {
  it("默认关闭：手指只用于滚动", () => {
    expect(DEFAULT_EDITOR_BEHAVIOR.touchDraw).toBe(false);
    expect(normalizeEditorBehavior({}).touchDraw).toBe(false);
  });

  it("显式开启后保留", () => {
    expect(normalizeEditorBehavior({ touchDraw: true }).touchDraw).toBe(true);
  });

  it("非布尔值退回默认（关闭）", () => {
    expect(normalizeEditorBehavior({ touchDraw: "yes" }).touchDraw).toBe(false);
    expect(normalizeEditorBehavior({ touchDraw: 1 }).touchDraw).toBe(false);
  });

  it("不影响其它行为设置", () => {
    const merged = normalizeEditorBehavior({ touchDraw: true, spellcheck: true });
    expect(merged.spellcheck).toBe(true);
    expect(merged.autoLink).toBe(DEFAULT_EDITOR_BEHAVIOR.autoLink);
    expect(merged.codeWrap).toBe(DEFAULT_EDITOR_BEHAVIOR.codeWrap);
  });
});

describe("包围盒粗筛（P1-8 视口与扫掠裁剪）", () => {
  const box = { left: 100, top: 200, right: 300, bottom: 260 };

  it("重叠和边界接触均返回 true", () => {
    expect(inkRectsOverlap(box, { left: 250, top: 220, right: 400, bottom: 300 })).toBe(true);
    expect(inkRectsOverlap(box, { left: 300, top: 260, right: 350, bottom: 320 })).toBe(true);
  });

  it("完全分离返回 false，但扩展容差覆盖到时返回 true", () => {
    const near = { left: 308, top: 200, right: 320, bottom: 240 };
    expect(inkRectsOverlap(box, near, 0)).toBe(false);
    expect(inkRectsOverlap(box, near, 10)).toBe(true);
  });
});

describe("同文档与跨文档粘贴重建锚点（P1-7）", () => {
  const sampleStroke: MwInkStroke = {
    id: "orig-1",
    segments: [
      { block: 2, signature: "paragraph:src2", points: [{ x: 10, y: 8, pressure: 0.4 }] },
      { block: 3, signature: "paragraph:src3", points: [{ x: 20, y: 6, pressure: 0.8 }] },
    ],
    style: { color: "#2599ed", width: 4, opacity: 0.9, cap: "square" },
    transform: { dx: 12, dy: 200, scale: 1.2, rotation: 0.25 },
  };

  it("同文档粘贴保留原锚点与几何，生成新 ID 并递增偏移", () => {
    const entry: InkClipboardEntry = { stroke: sampleStroke, segmentOffsetsY: [0, 36], visualDyAdjust: 0 };
    let seq = 0;
    const out = buildPastedInkStrokes([entry], {
      sameDoc: true,
      offset: 16,
      targetBlock: 9,
      targetSignature: "paragraph:ignored",
      createId: () => `copy-${++seq}`,
    });
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("copy-1");
    expect(out[0].segments).toEqual(sampleStroke.segments);
    expect(out[0].transform).toMatchObject({ dx: 28, dy: 216, scale: 1.2, rotation: 0.25 });
  });

  it("跨文档粘贴重建为目标块锚点并保持多段纵向间隔与视觉落点修正", () => {
    const entry: InkClipboardEntry = { stroke: sampleStroke, segmentOffsetsY: [0, 36], visualDyAdjust: -200 };
    let seq = 0;
    const out = buildPastedInkStrokes([entry], {
      sameDoc: false,
      offset: 16,
      targetBlock: 5,
      targetSignature: "paragraph:dst5",
      createId: () => `paste-${++seq}`,
    });
    expect(out).toHaveLength(1);
    expect(out[0].id).toBe("paste-1");
    expect(out[0].style).toEqual(sampleStroke.style);
    expect(out[0].segments[0]).toEqual({ block: 5, signature: "paragraph:dst5", points: [{ x: 10, y: 8, pressure: 0.4 }] });
    expect(out[0].segments[1]).toEqual({ block: 5, signature: "paragraph:dst5", points: [{ x: 20, y: 42, pressure: 0.8 }] });
    expect(out[0].transform).toMatchObject({ dx: 28, dy: 16, scale: 1.2, rotation: 0.25 });
  });
});

describe("分栏共享绘图按钮状态隔离（P1 回归）", () => {
  it("非焦点分栏 setAvailable(false) 或 refresh 不覆盖主栏共享按钮的可用性与按下态", () => {
    const prevResizeObserver = globalThis.ResizeObserver;
    if (!globalThis.ResizeObserver) {
      globalThis.ResizeObserver = class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      } as unknown as typeof ResizeObserver;
    }

    const scroller1 = document.createElement("div");
    const mount1 = scroller1.appendChild(document.createElement("div"));
    const scroller2 = document.createElement("div");
    const mount2 = scroller2.appendChild(document.createElement("div"));
    const toolbar = document.createElement("div");
    const sharedButton = document.createElement("button");
    document.body.append(scroller1, scroller2, toolbar, sharedButton);

    let pane: "primary" | "secondary" = "primary";
    let ed1: MarkWeaveEditor | undefined;
    let ed2: MarkWeaveEditor | undefined;
    try {
      ed1 = new MarkWeaveEditor({ mountEl: mount1, initialMarkdown: "主栏正文" });
      ed2 = new MarkWeaveEditor({ mountEl: mount2, initialMarkdown: "右栏正文" });
      const primaryOverlay = ed1.attachDocumentInk(scroller1, sharedButton, toolbar, {
        isFocusedPane: () => pane === "primary",
      });
      const secondaryOverlay = ed2.attachDocumentInk(scroller2, sharedButton, toolbar, {
        isFocusedPane: () => pane === "secondary",
      });

      secondaryOverlay.setPaneFocused(false);
      secondaryOverlay.setAvailable(false);
      expect(sharedButton.disabled).toBe(false);

      // 切到右栏并开启绘图，再切回主栏收起右栏
      pane = "secondary";
      primaryOverlay.setPaneFocused(false);
      secondaryOverlay.setPaneFocused(true);
      secondaryOverlay.setAvailable(true);
      secondaryOverlay.toggle();
      expect(sharedButton.getAttribute("aria-pressed")).toBe("true");

      pane = "primary";
      primaryOverlay.setPaneFocused(true);
      secondaryOverlay.setPaneFocused(false);
      secondaryOverlay.setAvailable(false);

      expect(sharedButton.disabled).toBe(false);
      expect(sharedButton.getAttribute("aria-pressed")).toBe("false");
      primaryOverlay.toggle();
      expect(primaryOverlay.isDrawing).toBe(true);
      expect(sharedButton.getAttribute("aria-pressed")).toBe("true");
    } finally {
      ed1?.destroy();
      ed2?.destroy();
      document.body.replaceChildren();
      globalThis.ResizeObserver = prevResizeObserver;
    }
  });
});

describe("套索选中变形框与直接变换（UI 回归）", () => {
  function dispatchInkPointer(
    target: EventTarget,
    type: string,
    coords: { clientX: number; clientY: number; pointerId?: number; pointerType?: string; button?: number; shiftKey?: boolean },
  ): void {
    const Ctor = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
    const ev = new Ctor(type, {
      bubbles: true,
      cancelable: true,
      button: coords.button ?? 0,
      clientX: coords.clientX,
      clientY: coords.clientY,
      shiftKey: coords.shiftKey ?? false,
    });
    Object.defineProperty(ev, "pointerId", { value: coords.pointerId ?? 1 });
    Object.defineProperty(ev, "pointerType", { value: coords.pointerType ?? "mouse" });
    Object.defineProperty(ev, "pressure", { value: 0.5 });
    target.dispatchEvent(ev);
  }

  it("套索圈选后保持套索工具并绘制变形框，可直接拖拽移动/缩放且工具间切换保留选区", () => {
    const prevResizeObserver = globalThis.ResizeObserver;
    const prevPath2D = globalThis.Path2D;
    const prevGetContext = HTMLCanvasElement.prototype.getContext;
    const prevRaf = globalThis.requestAnimationFrame;
    const prevCancelRaf = globalThis.cancelAnimationFrame;

    const strokeStyles: string[] = [];
    const arcs: { x: number; y: number; r: number }[] = [];
    const mockCtx = {
      fillStyle: "",
      strokeStyle: "",
      globalAlpha: 1,
      lineWidth: 1,
      shadowColor: "",
      shadowBlur: 0,
      setTransform() {},
      clearRect() {},
      translate() {},
      save() {},
      restore() {},
      fill() {},
      fillRect() {},
      strokeRect() {
        strokeStyles.push(String(this.strokeStyle));
      },
      beginPath() {},
      moveTo() {},
      lineTo() {},
      arcTo() {},
      rect() {},
      closePath() {},
      setLineDash() {},
      arc(x: number, y: number, r: number) {
        arcs.push({ x, y, r });
      },
      stroke() {
        strokeStyles.push(String(this.strokeStyle));
      },
    } as unknown as CanvasRenderingContext2D;

    class MockPath2D {
      moveTo() {}
      lineTo() {}
      closePath() {}
      arc() {}
      rect() {}
    }

    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
    globalThis.Path2D = MockPath2D as unknown as typeof Path2D;
    HTMLCanvasElement.prototype.getContext = (() => mockCtx) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    const rafQueue: FrameRequestCallback[] = [];
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;
    const flushPaint = () => {
      while (rafQueue.length) rafQueue.shift()?.(0);
    };

    const scroller = document.createElement("div");
    Object.defineProperty(scroller, "clientWidth", { value: 800, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 600, configurable: true });
    Object.defineProperty(scroller, "scrollWidth", { value: 800, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", { value: 600, configurable: true });
    scroller.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0 } as DOMRect);
    const mount = scroller.appendChild(document.createElement("div"));
    const toolbar = document.createElement("div");
    const button = document.createElement("button");
    document.body.append(scroller, toolbar, button);

    let editor: MarkWeaveEditor | undefined;
    try {
      editor = new MarkWeaveEditor({ mountEl: mount, initialMarkdown: "套索选区测试段落" });
      const firstBlockDom = editor.view.nodeDOM(0);
      if (firstBlockDom instanceof Element) {
        firstBlockDom.getBoundingClientRect = () => ({ left: 40, top: 20, right: 700, bottom: 80, width: 660, height: 60, x: 40, y: 20 } as DOMRect);
      }

      const overlay = editor.attachDocumentInk(scroller, button, toolbar);
      overlay.refresh("doc-lasso-test");
      const canvas = document.body.querySelector<HTMLCanvasElement>("canvas.mw-document-ink-overlay")!;
      canvas.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600, x: 0, y: 0 } as DOMRect);
      canvas.hasPointerCapture = () => false;
      canvas.setPointerCapture = () => {};
      canvas.releasePointerCapture = () => {};
      overlay.toggle();

      // 1) 画一条在 x∈[120, 220], y=50 处的横线
      dispatchInkPointer(canvas, "pointerdown", { clientX: 120, clientY: 50 });
      dispatchInkPointer(canvas, "pointermove", { clientX: 170, clientY: 50 });
      dispatchInkPointer(canvas, "pointerup", { clientX: 220, clientY: 50 });
      expect(overlay.strokeCount).toBe(1);

      // 2) 切换到「套索框选」，绕着横线画闭合套索
      const lassoBtn = toolbar.querySelector<HTMLButtonElement>('[data-ink-tool="lasso"]')!;
      lassoBtn.click();
      expect(lassoBtn.getAttribute("aria-pressed")).toBe("true");

      dispatchInkPointer(canvas, "pointerdown", { clientX: 100, clientY: 30 });
      dispatchInkPointer(canvas, "pointermove", { clientX: 240, clientY: 30 });
      dispatchInkPointer(canvas, "pointermove", { clientX: 240, clientY: 75 });
      dispatchInkPointer(canvas, "pointermove", { clientX: 100, clientY: 75 });
      dispatchInkPointer(canvas, "pointerup", { clientX: 100, clientY: 35 });

      expect(lassoBtn.getAttribute("aria-pressed")).toBe("true");
      expect(overlay.selectionCount).toBe(1);

      // 3) 触发重绘，确认绘制了套索选区的蓝色虚线变形框（#0ea5e9）及四角 10px 缩放圆点
      strokeStyles.length = 0;
      arcs.length = 0;
      flushPaint();
      expect(strokeStyles).toContain("#0ea5e9");
      expect(arcs.some((a) => a.r === 10)).toBe(true);

      // 4) 保持「套索」工具不变，先悬停移动区域检查光标，再直接在选区中心拖动移动
      dispatchInkPointer(canvas, "pointermove", { clientX: 170, clientY: 50 });
      expect(canvas.style.cursor).toBe("move");

      dispatchInkPointer(canvas, "pointerdown", { clientX: 170, clientY: 50 });
      dispatchInkPointer(canvas, "pointermove", { clientX: 200, clientY: 80 });
      dispatchInkPointer(canvas, "pointerup", { clientX: 200, clientY: 80 });

      const afterMove = editor.getMarkdown();
      expect(afterMove).toContain("mw-ink");
      expect(afterMove).toContain('"dx": 30');
      expect(afterMove).toContain('"dy": 30');

      // 再在套索态直接拖右下角缩放手柄 (x≈261.5, y≈91.5)，验证组缩放生效且工具仍为套索
      dispatchInkPointer(canvas, "pointermove", { clientX: 262, clientY: 92 });
      expect(canvas.style.cursor).toBe("nwse-resize");
      dispatchInkPointer(canvas, "pointerdown", { clientX: 262, clientY: 92 });
      dispatchInkPointer(canvas, "pointermove", { clientX: 320, clientY: 120 });
      dispatchInkPointer(canvas, "pointerup", { clientX: 320, clientY: 120 });
      expect(lassoBtn.getAttribute("aria-pressed")).toBe("true");
      const afterScale = editor.getMarkdown();
      expect(afterScale).not.toContain('"scaleX": 1,');

      // 在选区新位置外拖拽框选（单机空白），应取消选中
      dispatchInkPointer(canvas, "pointerdown", { clientX: 520, clientY: 360 });
      dispatchInkPointer(canvas, "pointerup", { clientX: 520, clientY: 360 });
      expect(overlay.selectionCount).toBe(0);

      // 5) 重新套索选中后，在「套索」「矩形框选」「手形」间切换应保留选区；切到「橡皮」才清空
      dispatchInkPointer(canvas, "pointerdown", { clientX: 110, clientY: 30 });
      dispatchInkPointer(canvas, "pointermove", { clientX: 400, clientY: 30 });
      dispatchInkPointer(canvas, "pointermove", { clientX: 400, clientY: 160 });
      dispatchInkPointer(canvas, "pointermove", { clientX: 110, clientY: 160 });
      dispatchInkPointer(canvas, "pointerup", { clientX: 110, clientY: 35 });
      expect(overlay.selectionCount).toBe(1);

      toolbar.querySelector<HTMLButtonElement>('[data-ink-tool="select"]')!.click();
      expect(overlay.selectionCount).toBe(1);
      toolbar.querySelector<HTMLButtonElement>('[data-ink-tool="lasso"]')!.click();
      expect(overlay.selectionCount).toBe(1);
      toolbar.querySelector<HTMLButtonElement>('[data-ink-tool="hand"]')!.click();
      expect(overlay.selectionCount).toBe(1);
      toolbar.querySelector<HTMLButtonElement>('[data-ink-tool="eraser"]')!.click();
      expect(overlay.selectionCount).toBe(0);
    } finally {
      editor?.destroy();
      document.body.replaceChildren();
      globalThis.ResizeObserver = prevResizeObserver;
      globalThis.Path2D = prevPath2D;
      HTMLCanvasElement.prototype.getContext = prevGetContext;
      globalThis.requestAnimationFrame = prevRaf;
      globalThis.cancelAnimationFrame = prevCancelRaf;
    }
  });
});
