import { describe, expect, it } from "vitest";
import { applyInkTransform } from "../src/drawing/document-ink";
import { inkPathInsideRect } from "../src/drawing/document-ink-geometry";
import {
  DEFAULT_INK_TOOLS,
  applyBuiltinOverrides,
  normalizeBuiltinOverrides,
  parseInkToolConfig,
} from "../src/drawing/ink-tool-config";
import type { MwCanvasPoint } from "../src/drawing/mw-canvas";

/**
 * 审查 P0 回归：
 *  1) 命中判定必须基于「已应用变换的可见路径」，否则移动后错擦错选。
 *  2) 内置工具的样式改动必须持久化，否则改色无效。
 */
describe("移动后的命中位置（审查 P0-1）", () => {
  const stroke = (): MwCanvasPoint[] => [
    { x: 100, y: 100, pressure: 0.5 },
    { x: 200, y: 100, pressure: 0.5 },
  ];

  it("原始位置在未变换时命中", () => {
    const rect = { left: 90, top: 90, right: 210, bottom: 110 };
    expect(inkPathInsideRect(stroke(), rect)).toBe(true);
  });

  it("平移 180px 后，新位置命中、原位置不命中", () => {
    const moved = applyInkTransform([stroke()], { dx: 180, dy: 0, scale: 1, rotation: 0 })[0];
    const newRect = { left: 270, top: 90, right: 390, bottom: 110 };
    const oldRect = { left: 90, top: 90, right: 210, bottom: 110 };
    expect(inkPathInsideRect(moved, newRect)).toBe(true);
    expect(inkPathInsideRect(moved, oldRect)).toBe(false);
  });

  it("缩放后包围盒随之变化，命中跟随", () => {
    const scaled = applyInkTransform([stroke()], { dx: 0, dy: 0, scale: 2, rotation: 0 })[0];
    const xs = scaled.map((p) => p.x);
    expect(Math.min(...xs)).toBeCloseTo(50);
    expect(Math.max(...xs)).toBeCloseTo(250);
    expect(inkPathInsideRect(scaled, { left: 40, top: 40, right: 260, bottom: 160 })).toBe(true);
  });

  it("旋转 90° 后变成纵向，横向旧框不再命中", () => {
    const rotated = applyInkTransform([stroke()], { dx: 0, dy: 0, scale: 1, rotation: Math.PI / 2 })[0];
    const horizontalOld = { left: 90, top: 90, right: 210, bottom: 110 };
    expect(inkPathInsideRect(rotated, horizontalOld)).toBe(false);
  });
});

describe("内置工具样式持久化（审查 P0-3）", () => {
  it("默认值来自 DEFAULT_INK_TOOLS", () => {
    const tools = applyBuiltinOverrides(undefined);
    const pen1 = tools.find((t) => t.id === "pen-1")!;
    expect(pen1.style.color).toBe(DEFAULT_INK_TOOLS.find((t) => t.id === "pen-1")!.style.color);
  });

  it("覆盖颜色后，合并结果与默认值不同", () => {
    const tools = applyBuiltinOverrides({ "pen-1": { style: { color: "#e91755", width: 3, opacity: 1, cap: "round" } } });
    expect(tools.find((t) => t.id === "pen-1")!.style.color).toBe("#e91755");
    // 其他内置工具不受影响
    expect(tools.find((t) => t.id === "pen-2")!.style.color).toBe(
      DEFAULT_INK_TOOLS.find((t) => t.id === "pen-2")!.style.color,
    );
  });

  it("非法覆盖被丢弃（只认内置 ID 与合法样式）", () => {
    const cleaned = normalizeBuiltinOverrides({
      "pen-1": { style: { color: "red", width: 3, opacity: 1, cap: "round" } },
      "not-builtin": { label: "x" },
      shape: { shape: "hexagon" },
      eraser: { style: { color: "#123456", width: 20, opacity: 1, cap: "round" } },
    });
    expect(cleaned["pen-1"]).toBeUndefined();
    expect(cleaned["not-builtin"]).toBeUndefined();
    expect(cleaned.shape).toBeUndefined();
    expect(cleaned.eraser?.style?.color).toBe("#123456");
  });

  it("配置往返后保留覆盖", () => {
    const config = parseInkToolConfig({
      order: DEFAULT_INK_TOOLS.map((t) => t.id),
      custom: [],
      builtinOverrides: { "pen-1": { style: { color: "#e91755", width: 5, opacity: 0.8, cap: "square" } } },
    });
    expect(config.builtinOverrides?.["pen-1"]?.style).toMatchObject({ color: "#e91755", width: 5, opacity: 0.8 });
    const merged = applyBuiltinOverrides(config.builtinOverrides);
    expect(merged.find((t) => t.id === "pen-1")!.style.width).toBe(5);
  });

  it("图形种类覆盖生效", () => {
    const merged = applyBuiltinOverrides({ shape: { shape: "ellipse" } });
    expect(merged.find((t) => t.id === "shape")!.shape).toBe("ellipse");
  });
});
