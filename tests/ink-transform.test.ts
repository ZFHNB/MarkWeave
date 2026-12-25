import { describe, expect, it } from "vitest";
import {
  applyInkTransform,
  inkPathsBounds,
  isIdentityInkTransform,
  isInkTransform,
  parseMwDocumentInk,
  serializeMwDocumentInk,
  type MwDocumentInk,
} from "../src/drawing/document-ink";
import type { MwCanvasPoint } from "../src/drawing/mw-canvas";

const square = (): MwCanvasPoint[][] => [[
  { x: 0, y: 0, pressure: 0.5 },
  { x: 100, y: 0, pressure: 0.5 },
  { x: 100, y: 100, pressure: 0.5 },
  { x: 0, y: 100, pressure: 0.5 },
]];

describe("墨迹变换（手形工具）", () => {
  it("恒等变换原样返回", () => {
    const paths = square();
    expect(applyInkTransform(paths, undefined)).toBe(paths);
    expect(applyInkTransform(paths, { dx: 0, dy: 0, scale: 1, rotation: 0 })).toBe(paths);
    expect(isIdentityInkTransform(undefined)).toBe(true);
    expect(isIdentityInkTransform({ dx: 0, dy: 0, scale: 1, rotation: 0 })).toBe(true);
    expect(isIdentityInkTransform({ dx: 1, dy: 0, scale: 1, rotation: 0 })).toBe(false);
  });

  it("平移只改变位置，包围盒尺寸不变", () => {
    const before = inkPathsBounds(square())!;
    const moved = applyInkTransform(square(), { dx: 40, dy: -25, scale: 1, rotation: 0 });
    const after = inkPathsBounds(moved)!;
    expect(after.left - before.left).toBeCloseTo(40);
    expect(after.top - before.top).toBeCloseTo(-25);
    expect(after.right - after.left).toBeCloseTo(before.right - before.left);
  });

  it("以包围盒中心缩放", () => {
    const scaled = applyInkTransform(square(), { dx: 0, dy: 0, scale: 2, rotation: 0 });
    const box = inkPathsBounds(scaled)!;
    expect(box.right - box.left).toBeCloseTo(200);
    // 中心保持不变
    expect((box.left + box.right) / 2).toBeCloseTo(50);
    expect((box.top + box.bottom) / 2).toBeCloseTo(50);
  });

  it("旋转 90° 后宽高互换", () => {
    const rect = [[{ x: 0, y: 0, pressure: 0.5 }, { x: 100, y: 0, pressure: 0.5 }, { x: 100, y: 20, pressure: 0.5 }, { x: 0, y: 20, pressure: 0.5 }]];
    const rotated = applyInkTransform(rect, { dx: 0, dy: 0, scale: 1, rotation: Math.PI / 2 });
    const box = inkPathsBounds(rotated)!;
    expect(box.right - box.left).toBeCloseTo(20, 0);
    expect(box.bottom - box.top).toBeCloseTo(100, 0);
  });

  it("包围盒对空输入返回 null", () => {
    expect(inkPathsBounds([])).toBeNull();
    expect(inkPathsBounds([[]])).toBeNull();
  });
});

describe("墨迹变换的持久化校验", () => {
  const base: MwDocumentInk = {
    version: 1,
    strokes: [{
      id: "s1",
      segments: [{ block: 0, signature: "paragraph:abc", points: [{ x: 1, y: 2, pressure: 0.5 }] }],
      style: { color: "#e84d59", width: 3, opacity: 1, cap: "round" },
    }],
  };

  it("接受合法的 transform", () => {
    const ink: MwDocumentInk = {
      ...base,
      strokes: [{ ...base.strokes[0], transform: { dx: 12, dy: -8, scale: 1.5, rotation: 0.5 } }],
    };
    expect(parseMwDocumentInk(serializeMwDocumentInk(ink))).toEqual(ink);
  });

  it("拒绝越界或非有限的 transform", () => {
    const bad = [
      { dx: 0, dy: 0, scale: 0, rotation: 0 },       // scale 过小
      { dx: 0, dy: 0, scale: 100, rotation: 0 },     // scale 过大
      { dx: 0, dy: 0, scale: 1, rotation: 99 },      // rotation 越界
      { dx: Infinity, dy: 0, scale: 1, rotation: 0 },
      { dx: "1", dy: 0, scale: 1, rotation: 0 },
    ];
    for (const transform of bad) {
      expect(isInkTransform(transform)).toBe(false);
      const ink = { ...base, strokes: [{ ...base.strokes[0], transform }] };
      expect(parseMwDocumentInk(JSON.stringify(ink))).toBeNull();
    }
  });

  it("缺少 transform 的旧数据仍然合法", () => {
    expect(parseMwDocumentInk(serializeMwDocumentInk(base))).toEqual(base);
  });
});
