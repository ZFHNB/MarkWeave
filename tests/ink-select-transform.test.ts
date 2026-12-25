import { describe, expect, it } from "vitest";
import {
  inkPathInsidePolygon,
  inkPathInsideRect,
  pointInPolygon,
} from "../src/drawing/document-ink-geometry";
import { applyInkTransform, isInkTransform } from "../src/drawing/document-ink";
import type { MwCanvasPoint } from "../src/drawing/mw-canvas";

const line = (x1: number, y1: number, x2: number, y2: number): MwCanvasPoint[] => [
  { x: x1, y: y1, pressure: 0.5 },
  { x: x2, y: y2, pressure: 0.5 },
];

describe("矩形框选：必须完全包含（rnote 语义）", () => {
  const rect = { left: 0, top: 0, right: 100, bottom: 100 };

  it("整条笔迹在框内才算选中", () => {
    expect(inkPathInsideRect(line(10, 10, 90, 90), rect)).toBe(true);
  });

  it("只框住一半不选中（旧实现用相交判定会误选）", () => {
    expect(inkPathInsideRect(line(50, 50, 200, 90), rect)).toBe(false);
  });

  it("边框正好压在边界上仍算在内", () => {
    expect(inkPathInsideRect(line(0, 0, 100, 100), rect)).toBe(true);
  });

  it("容差允许轻微越界", () => {
    expect(inkPathInsideRect(line(-3, 10, 90, 90), rect, 5)).toBe(true);
    expect(inkPathInsideRect(line(-8, 10, 90, 90), rect, 5)).toBe(false);
  });

  it("空路径不选中", () => {
    expect(inkPathInsideRect([], rect)).toBe(false);
  });
});

describe("套索框选：多边形包含", () => {
  const triangle: MwCanvasPoint[] = [
    { x: 0, y: 0, pressure: 0.5 },
    { x: 100, y: 0, pressure: 0.5 },
    { x: 50, y: 100, pressure: 0.5 },
  ];

  it("射线法判定点是否在多边形内", () => {
    expect(pointInPolygon(triangle, 50, 30)).toBe(true);
    expect(pointInPolygon(triangle, 10, 90)).toBe(false);
  });

  it("整条笔迹在多边形内才选中", () => {
    expect(inkPathInsidePolygon(line(30, 10, 70, 10), triangle)).toBe(true);
    expect(inkPathInsidePolygon(line(30, 10, 95, 90), triangle)).toBe(false);
  });

  it("多边形点数不足时不选中", () => {
    expect(inkPathInsidePolygon(line(1, 1, 2, 2), [])).toBe(false);
    expect(inkPathInsidePolygon(line(1, 1, 2, 2), [triangle[0], triangle[1]])).toBe(false);
  });
});

describe("非均匀伸缩（边中点手柄）", () => {
  const square: MwCanvasPoint[][] = [[
    { x: 0, y: 0, pressure: 0.5 },
    { x: 100, y: 0, pressure: 0.5 },
    { x: 100, y: 100, pressure: 0.5 },
    { x: 0, y: 100, pressure: 0.5 },
  ]];

  it("只拉宽不变高", () => {
    const out = applyInkTransform(square, { dx: 0, dy: 0, scale: 1, rotation: 0, scaleX: 2, scaleY: 1 });
    const xs = out[0].map((p) => p.x);
    const ys = out[0].map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(200);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(100);
  });

  it("只拉高不变宽", () => {
    const out = applyInkTransform(square, { dx: 0, dy: 0, scale: 1, rotation: 0, scaleX: 1, scaleY: 3 });
    const xs = out[0].map((p) => p.x);
    const ys = out[0].map((p) => p.y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(100);
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(300);
  });

  it("缺省 scaleX/scaleY 时退回等比 scale", () => {
    const out = applyInkTransform(square, { dx: 0, dy: 0, scale: 2, rotation: 0 });
    const xs = out[0].map((p) => p.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(200);
  });

  it("校验接受合法的 scaleX/scaleY", () => {
    expect(isInkTransform({ dx: 0, dy: 0, scale: 1, rotation: 0, scaleX: 2, scaleY: 0.5 })).toBe(true);
    expect(isInkTransform({ dx: 0, dy: 0, scale: 1, rotation: 0, scaleX: 0 })).toBe(false);
    expect(isInkTransform({ dx: 0, dy: 0, scale: 1, rotation: 0, scaleY: 30 })).toBe(false);
  });
});

describe("旋转吸附：15° 的整数倍", () => {
  /** 复刻 overlay.snapAngle 的规则 */
  function snap(radians: number): number {
    const stepDeg = 15;
    const step = (stepDeg * Math.PI) / 180;
    const nearest = Math.round(radians / step) * step;
    const tolerance = ((stepDeg / 2 - 1.5) * Math.PI) / 180;
    return Math.abs(radians - nearest) <= tolerance ? nearest : radians;
  }
  const deg = (d: number) => (d * Math.PI) / 180;

  it("靠近 15/30/45/60/75/90 均吸附", () => {
    for (const target of [15, 30, 45, 60, 75, 90, 120, 135, 180]) {
      expect(Math.round((snap(deg(target + 2)) * 180) / Math.PI)).toBe(target);
    }
  });

  it("不在吸附范围内保持原值", () => {
    const raw = deg(52);
    expect(snap(raw)).toBeCloseTo(raw, 6);
  });

  it("负角度同样吸附", () => {
    expect(Math.round((snap(deg(-88)) * 180) / Math.PI)).toBe(-90);
  });

  it("任意角度的补角读数正确", () => {
    const format = (radians: number): [number, number] => {
      const d = ((Math.round((radians * 180) / Math.PI) % 360) + 360) % 360;
      const n = d > 180 ? d - 360 : d;
      const shown = Math.abs(n) > 90 ? 180 - Math.abs(n) : Math.abs(n);
      return [shown, Math.abs(90 - shown)];
    };
    expect(format(deg(0))).toEqual([0, 90]);
    expect(format(deg(90))).toEqual([90, 0]);
    expect(format(deg(57))).toEqual([57, 33]);
    expect(format(deg(-33))).toEqual([33, 57]);
  });
});
