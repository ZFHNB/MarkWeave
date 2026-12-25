// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import {
  CanvasSpatialGrid,
  computeBackingSize,
  computeCanvasContentBounds,
  computeGridStepWorld,
  computeVisibleTiles,
  eraseCanvasObjects,
  fitCameraToContent,
  mwCanvasToSvg,
  panCameraByScreenDelta,
  screenToWorld,
  splitStrokeBySweptSegment,
  worldToScreen,
  zoomCameraAt,
} from "../src/drawing/mw-canvas-geometry";
import { serializeMwCanvas, type MwCanvas, type MwCanvasStroke } from "../src/drawing/mw-canvas";
import { MarkWeaveEditor } from "../src/editor";
import { toStandaloneHtml } from "../src/export/html-export";
import { schema } from "../src/editor/schema";
import { markdownToDoc } from "../src/editor/serializer/markdown";

function dispatchPointer(target: EventTarget, type: string, init: Partial<PointerEventInit> & { pointerId?: number; pointerType?: string; clientX?: number; clientY?: number }) {
  const ctor = typeof PointerEvent !== "undefined" ? PointerEvent : MouseEvent;
  const event = new ctor(type, {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  });
  Object.defineProperty(event, "pointerId", { value: init.pointerId ?? 1 });
  Object.defineProperty(event, "pointerType", { value: init.pointerType ?? "mouse" });
  Object.defineProperty(event, "pressure", { value: init.pressure ?? 0.5 });
  target.dispatchEvent(event);
}

describe("P2 自由画布纯几何、相机与局部橡皮", () => {
  it("视口相机往返坐标转换且指下缩放固定指针处世界坐标", () => {
    const cam = { x: -120, y: 85, zoom: 1.25 };
    const anchor = { x: 240, y: 150 };
    const worldBefore = screenToWorld(anchor, cam);
    const zoomed = zoomCameraAt(cam, anchor, 2.75);
    const worldAfter = screenToWorld(anchor, zoomed);
    expect(worldAfter.x).toBeCloseTo(worldBefore.x, 6);
    expect(worldAfter.y).toBeCloseTo(worldBefore.y, 6);

    const screenCheck = worldToScreen(worldBefore, zoomed);
    expect(screenCheck.x).toBeCloseTo(anchor.x, 6);
    expect(screenCheck.y).toBeCloseTo(anchor.y, 6);

    const extremeLow = zoomCameraAt(cam, anchor, 0.01);
    const extremeHigh = zoomCameraAt(cam, anchor, 20);
    expect(extremeLow.zoom).toBe(0.2);
    expect(extremeHigh.zoom).toBe(6);

    const panned = panCameraByScreenDelta({ x: 0, y: 0, zoom: 2 }, 100, -50);
    expect(panned.x).toBe(-50);
    expect(panned.y).toBe(25);
  });

  it("可见分块与底层位图内存上界控制有效", () => {
    const tiles = computeVisibleTiles({ left: -300, top: -10, right: 520, bottom: 510 }, 256);
    expect(tiles.minTx).toBe(-2);
    expect(tiles.maxTx).toBe(2);
    expect(tiles.minTy).toBe(-1);
    expect(tiles.maxTy).toBe(1);
    expect(tiles.tiles).toHaveLength(15);

    const capped = computeBackingSize(4000, 3000, 2, 4_000_000);
    expect(capped.width * capped.height).toBeLessThanOrEqual(4_010_000);
    expect(capped.scale).toBeLessThan(2);

    expect(computeGridStepWorld(0.25, 24)).toBe(96);
  });

  it("适配全图能把负坐标与远端对象整体居中纳入视野", () => {
    const emptyCam = fitCameraToContent([], 720, 380);
    expect(emptyCam).toEqual({ x: 0, y: 0, zoom: 1 });

    const objects: MwCanvas["objects"] = [
      { id: "s1", type: "stroke", points: [{ x: -400, y: -200, pressure: 0.5 }, { x: 1200, y: 800, pressure: 0.5 }] },
      { id: "t1", type: "text", x: 1300, y: 820, text: "远端文字" },
    ];
    const fit = fitCameraToContent(objects, 720, 380, 36);
    const bounds = computeCanvasContentBounds(objects)!;
    const tl = worldToScreen({ x: bounds.left, y: bounds.top }, fit);
    const br = worldToScreen({ x: bounds.right, y: bounds.bottom }, fit);
    expect(tl.x).toBeGreaterThanOrEqual(20);
    expect(tl.y).toBeGreaterThanOrEqual(20);
    expect(br.x).toBeLessThanOrEqual(700);
    expect(br.y).toBeLessThanOrEqual(360);
  });

  it("局部橡皮精确从笔迹中段切开并保留样式与压感插值", () => {
    const stroke: MwCanvasStroke = {
      id: "stroke-main",
      type: "stroke",
      color: "#2599ed",
      width: 4,
      opacity: 0.85,
      points: [
        { x: 0, y: 100, pressure: 0.2 },
        { x: 200, y: 100, pressure: 0.8 },
      ],
    };
    let seq = 0;
    const split = splitStrokeBySweptSegment(stroke, { x: 100, y: 40 }, { x: 100, y: 160 }, 10, () => `split-${++seq}`);
    expect(split.changed).toBe(true);
    expect(split.strokes).toHaveLength(2);

    const [left, right] = split.strokes;
    expect(left.id).toBe("stroke-main");
    expect(right.id).toBe("split-1");
    expect(left.color).toBe("#2599ed");
    expect(left.width).toBe(4);
    expect(left.opacity).toBe(0.85);
    expect(right.color).toBe("#2599ed");

    // 半径 10 + 半宽 2 = 12，因此在 x=100 处擦出 [88, 112]
    expect(left.points[0].x).toBe(0);
    expect(left.points[left.points.length - 1].x).toBeCloseTo(88, 4);
    expect(left.points[left.points.length - 1].pressure).toBeCloseTo(0.2 + 0.6 * (88 / 200), 4);
    expect(right.points[0].x).toBeCloseTo(112, 4);
    expect(right.points[right.points.length - 1].x).toBe(200);
  });

  it("局部橡皮裁剪头尾、忽略未命中对象并支持整笔模式及保留文字", () => {
    const objects: MwCanvas["objects"] = [
      { id: "s1", type: "stroke", points: [{ x: 0, y: 0, pressure: 0.5 }, { x: 100, y: 0, pressure: 0.5 }], width: 2 },
      { id: "sh1", type: "shape", kind: "line", x1: 0, y1: 50, x2: 100, y2: 50 },
      { id: "t1", type: "text", x: 10, y: -10, text: "不可被橡皮误删的文本" },
    ];
    let seq = 0;
    const miss = eraseCanvasObjects(objects, { x: 500, y: 500 }, { x: 540, y: 540 }, 10, "partial", () => `m-${++seq}`);
    expect(miss.changed).toBe(false);

    // 扫过 s1 左侧头部 [0..21]（x=0..21）
    const trimHead = eraseCanvasObjects(objects, { x: 0, y: -15 }, { x: 0, y: 15 }, 20, "partial", () => `p-${++seq}`);
    expect(trimHead.changed).toBe(true);
    const s1After = trimHead.objects.find((o) => o.id === "s1") as MwCanvasStroke;
    expect(s1After.points[0].x).toBeCloseTo(21, 3);
    expect(s1After.points[s1After.points.length - 1].x).toBe(100);
    expect(trimHead.objects.some((o) => o.id === "t1")).toBe(true);

    // 整笔模式命中 sh1 删除整条形状
    const whole = eraseCanvasObjects(objects, { x: 50, y: 30 }, { x: 50, y: 70 }, 8, "whole", () => `w-${++seq}`);
    expect(whole.changed).toBe(true);
    expect(whole.objects.some((o) => o.id === "sh1")).toBe(false);
    expect(whole.objects.some((o) => o.id === "t1")).toBe(true);
  });

  it("空间网格索引在千级跨负坐标对象上快速返回精确候选", () => {
    const objects: MwCanvas["objects"] = [];
    for (let i = 0; i < 1200; i++) {
      const base = (i - 600) * 20;
      objects.push({
        id: `obj-${i}`,
        type: "stroke",
        points: [{ x: base, y: base, pressure: 0.5 }, { x: base + 12, y: base + 8, pressure: 0.5 }],
      });
    }
    const grid = new CanvasSpatialGrid(objects, 256);
    const hits = grid.queryIndices({ left: -50, top: -50, right: 50, bottom: 50 }, 0);
    expect(hits.length).toBeLessThan(60);
    expect(hits).toContain(600);
  });

  it("SVG 导出渲染自由画布全部对象并转义特殊字符", () => {
    const scene: MwCanvas = {
      version: 1,
      id: "svg-1",
      objects: [
        { id: "s1", type: "stroke", points: [{ x: -50, y: 0, pressure: 0.5 }, { x: 150, y: 80, pressure: 0.7 }], color: "#e84d59", width: 4 },
        { id: "sh1", type: "shape", kind: "rect", x1: 10, y1: 10, x2: 90, y2: 60 },
        { id: "t1", type: "text", x: 20, y: 30, text: '<script>&"A"\nB' },
      ],
    };
    const svg = mwCanvasToSvg(scene);
    expect(svg).toContain('class="mw-canvas-export-svg"');
    expect(svg).toContain('viewBox="-76 -26');
    expect(svg).toContain("&lt;script&gt;&amp;&quot;A&quot;");
    expect(svg).not.toContain("<script>");
  });
});

describe("P2 自由画布编辑器视图集成", () => {
  let editor: MarkWeaveEditor | undefined;

  afterEach(() => {
    editor?.destroy();
    editor = undefined;
    document.body.replaceChildren();
  });

  it("支持缩放、平移、负坐标绘制、局部橡皮拆段撤销、可编辑文字移动及 HTML SVG 导出", async () => {
    const prevResizeObserver = globalThis.ResizeObserver;
    if (!globalThis.ResizeObserver) {
      globalThis.ResizeObserver = class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      } as unknown as typeof ResizeObserver;
    }

    try {
      const mountEl = document.createElement("div");
      document.body.append(mountEl);
      let docChanges = 0;
      const initialScene: MwCanvas = {
        version: 1,
        id: "canvas-p2",
        objects: [
          {
            id: "cut-me",
            type: "stroke",
            points: [{ x: 40, y: 120, pressure: 0.5 }, { x: 240, y: 120, pressure: 0.5 }],
            color: "#e84d59",
            width: 4,
          },
          {
            id: "note-1",
            type: "text",
            x: 60,
            y: 40,
            text: "原始标注",
          },
        ],
      };

      const md = `# 自由画布测试\n\n\`\`\`mw-canvas\n${serializeMwCanvas(initialScene)}\n\`\`\`\n`;
      editor = new MarkWeaveEditor({
        mountEl,
        initialMarkdown: md,
        allowMwCanvas: () => true,
        onInsertMwCanvas: () => {},
        onDocChange: () => { docChanges++; },
      });

      const view = (editor as unknown as { view: { state: any } }).view;
      const canvasNode = mountEl.querySelector<HTMLElement>(".mw-canvas")!;
      const surface = canvasNode.querySelector<HTMLCanvasElement>(".mw-canvas-surface")!;
      expect(canvasNode).toBeTruthy();

      const changesBeforeCam = docChanges;
      // 1) Ctrl+Wheel 指下缩放与手形平移不触发文档脏修改
      canvasNode.querySelector<HTMLButtonElement>('[data-action="zoom-in"]')?.click();
      expect(canvasNode.querySelector('[data-action="zoom-reset"]')?.textContent).toBe("125%");
      canvasNode.querySelector<HTMLButtonElement>('[data-action="hand"]')?.click();
      dispatchPointer(surface, "pointerdown", { pointerId: 2, clientX: 200, clientY: 120 });
      dispatchPointer(surface, "pointermove", { pointerId: 2, clientX: 400, clientY: 220 });
      dispatchPointer(surface, "pointerup", { pointerId: 2, clientX: 400, clientY: 220 });
      expect(docChanges).toBe(changesBeforeCam);

      // 2) 平移后绘制（会生成负坐标笔迹）
      canvasNode.querySelector<HTMLButtonElement>('[data-action="draw"]')?.click();
      dispatchPointer(surface, "pointerdown", { pointerId: 3, pointerType: "pen", clientX: 20, clientY: 20, pressure: 0.6 });
      dispatchPointer(surface, "pointermove", { pointerId: 3, pointerType: "pen", clientX: 80, clientY: 40, pressure: 0.7 });
      dispatchPointer(surface, "pointerup", { pointerId: 3, pointerType: "pen", clientX: 80, clientY: 40, pressure: 0.7 });

      let scene = view.state.doc.child(1).attrs.scene as MwCanvas;
      expect(scene.objects).toHaveLength(3);
      const drawn = scene.objects[2] as MwCanvasStroke;
      expect(drawn.points[0].x).toBeLessThan(0);
      expect(scene.camera).toBeDefined();

      // 3) 适配全图、重置缩放，再用新 ID 重载画布验证局部橡皮在原点视角切割 cut-me
      canvasNode.querySelector<HTMLButtonElement>('[data-action="fit-view"]')?.click();
      canvasNode.querySelector<HTMLButtonElement>('[data-action="zoom-reset"]')?.click();
      const cutScene: MwCanvas = { ...initialScene, id: "canvas-p2-cut" };
      const posDoc = markdownToDoc(`\`\`\`mw-canvas\n${serializeMwCanvas(cutScene)}\n\`\`\`\n`, schema, { allowMwCanvas: true });
      editor.setMarkdown(`# 局部橡皮重置\n\n\`\`\`mw-canvas\n${serializeMwCanvas(cutScene)}\n\`\`\`\n`, { resetHistory: true });
      const canvas2 = mountEl.querySelector<HTMLElement>(".mw-canvas")!;
      const surface2 = canvas2.querySelector<HTMLCanvasElement>(".mw-canvas-surface")!;
      canvas2.querySelector<HTMLButtonElement>('[data-action="eraser"]')?.click();
      expect(canvas2.querySelector('[data-action="eraser-mode"]')?.textContent).toBe("局部");
      dispatchPointer(surface2, "pointerdown", { pointerId: 5, clientX: 140, clientY: 80 });
      dispatchPointer(surface2, "pointermove", { pointerId: 5, clientX: 140, clientY: 160 });
      dispatchPointer(surface2, "pointerup", { pointerId: 5, clientX: 140, clientY: 160 });

      scene = (editor as unknown as { view: { state: any } }).view.state.doc.child(1).attrs.scene as MwCanvas;
      const strokesAfterCut = scene.objects.filter((o) => o.type === "stroke");
      expect(strokesAfterCut).toHaveLength(2);

      // Ctrl+Z 一次撤销恢复未切割的 1 条完整笔迹
      canvas2.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true }));
      scene = (editor as unknown as { view: { state: any } }).view.state.doc.child(1).attrs.scene as MwCanvas;
      expect(scene.objects.filter((o) => o.type === "stroke")).toHaveLength(1);

      // 4) 图形工具绘制矩形与文本对象拖拽移动
      canvas2.querySelector<HTMLButtonElement>('[data-action="shape"]')?.click();
      dispatchPointer(surface2, "pointerdown", { pointerId: 6, clientX: 300, clientY: 60 });
      dispatchPointer(surface2, "pointermove", { pointerId: 6, clientX: 420, clientY: 140 });
      dispatchPointer(surface2, "pointerup", { pointerId: 6, clientX: 420, clientY: 140 });
      scene = (editor as unknown as { view: { state: any } }).view.state.doc.child(1).attrs.scene as MwCanvas;
      expect(scene.objects.some((o) => o.type === "shape" && o.kind === "rect")).toBe(true);

      const labelToDrag = canvas2.querySelector<HTMLButtonElement>('.mw-canvas-text[data-object-id="note-1"]')!;
      dispatchPointer(labelToDrag, "pointerdown", { pointerId: 7, clientX: 64, clientY: 44 });
      dispatchPointer(labelToDrag, "pointermove", { pointerId: 7, clientX: 114, clientY: 84 });
      dispatchPointer(labelToDrag, "pointerup", { pointerId: 7, clientX: 114, clientY: 84 });
      scene = (editor as unknown as { view: { state: any } }).view.state.doc.child(1).attrs.scene as MwCanvas;
      const movedText = scene.objects.find((o) => o.id === "note-1") as { x: number; y: number };
      expect(movedText.x).toBe(110);
      expect(movedText.y).toBe(80);

      // 5) 文字输入、IME 组字保护与编辑提交
      const labelBtn = canvas2.querySelector<HTMLButtonElement>('.mw-canvas-text[data-object-id="note-1"]')!;
      dispatchPointer(labelBtn, "pointerdown", { pointerId: 8, clientX: 112, clientY: 82 });
      dispatchPointer(labelBtn, "pointerup", { pointerId: 8, clientX: 112, clientY: 82 });
      const textarea = canvas2.querySelector<HTMLTextAreaElement>(".mw-canvas-text-editor")!;
      textarea.dispatchEvent(new Event("compositionstart"));
      expect(editor.commitMwCanvasText()).toBe(false);
      textarea.value = "更新后的画布文字";
      textarea.dispatchEvent(new Event("compositionend"));
      expect(editor.commitMwCanvasText()).toBe(true);

      scene = (editor as unknown as { view: { state: any } }).view.state.doc.child(1).attrs.scene as MwCanvas;
      expect((scene.objects.find((o) => o.id === "note-1") as { text: string }).text).toBe("更新后的画布文字");

      // 6) 独立 HTML 导出包含渲染后的 SVG，而非空白
      const html = await toStandaloneHtml(posDoc);
      expect(html).toContain("mw-canvas-export-svg");
      expect(html).toContain("原始标注");
    } finally {
      globalThis.ResizeObserver = prevResizeObserver;
    }
  });
});
