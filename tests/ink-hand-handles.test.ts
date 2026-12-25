import { describe, expect, it } from "vitest";
import { applyInkTransform, inkPathsBounds } from "../src/drawing/document-ink";
import type { MwCanvasPoint } from "../src/drawing/mw-canvas";

/**
 * 手形工具的手柄布局与操作语义（纯几何，便于单测）。
 *
 * 布局对照参考图：
 *   - 虚线框 = 笔迹包围盒 + pad
 *   - 四角 = 缩放手柄
 *   - 顶边外侧 = 胶囊（移动）
 *   - 底边外侧 = 圆钮（旋转）
 */

const PAD = 10;
type Box = { left: number; top: number; right: number; bottom: number };

function frameGeometry(box: Box) {
  const left = box.left - PAD;
  const top = box.top - PAD;
  const right = box.right + PAD;
  const bottom = box.bottom + PAD;
  return {
    left,
    top,
    right,
    bottom,
    corners: [
      [left, top],
      [right, top],
      [right, bottom],
      [left, bottom],
    ] as [number, number][],
    pill: { x: (left + right) / 2, y: top - 20 },
    rotate: { x: (left + right) / 2, y: bottom + 30 },
  };
}

/** 复刻 overlay.handHitTest（手柄优先，框内兜底为移动） */
function hitTest(box: Box, x: number, y: number): "corner" | "pill" | "rotate" | "inside" | "none" {
  const geo = frameGeometry(box);
  if (Math.hypot(x - geo.rotate.x, y - geo.rotate.y) <= 16) return "rotate";
  for (const [cx, cy] of geo.corners) {
    if (Math.hypot(x - cx, y - cy) <= 16) return "corner";
  }
  if (Math.abs(x - geo.pill.x) <= 27 && Math.abs(y - geo.pill.y) <= 13) return "pill";
  if (x >= geo.left && x <= geo.right && y >= geo.top && y <= geo.bottom) return "inside";
  return "none";
}

const box: Box = { left: 100, top: 100, right: 200, bottom: 160 };

describe("手形手柄布局与命中", () => {
  it("四角圆点命中缩放", () => {
    const geo = frameGeometry(box);
    for (const [x, y] of geo.corners) {
      expect(hitTest(box, x, y)).toBe("corner");
    }
  });

  it("顶部胶囊命中移动手柄", () => {
    const geo = frameGeometry(box);
    expect(hitTest(box, geo.pill.x, geo.pill.y)).toBe("pill");
  });

  it("底部圆钮命中旋转", () => {
    const geo = frameGeometry(box);
    expect(hitTest(box, geo.rotate.x, geo.rotate.y)).toBe("rotate");
  });

  it("框内空白处也可拖动（直接操作）", () => {
    expect(hitTest(box, 150, 130)).toBe("inside");
  });

  it("框外远处不命中", () => {
    expect(hitTest(box, 600, 600)).toBe("none");
  });

  it("手柄优先于框内判定（不会把点手柄当成整体拖动）", () => {
    const geo = frameGeometry(box);
    // 左上角点恰好同时落在框内范围，仍应判为 corner
    expect(hitTest(box, geo.corners[0][0], geo.corners[0][1])).toBe("corner");
  });

  it("胶囊位于框顶外侧，旋转钮位于框底外侧", () => {
    const geo = frameGeometry(box);
    expect(geo.pill.y).toBeLessThan(geo.top);
    expect(geo.rotate.y).toBeGreaterThan(geo.bottom);
  });
});

describe("边中点手柄与四角手柄的消歧", () => {
  /**
   * 复刻 overlay.handHitTest 的手柄判据：
   *   - 角点判定半径 16；
   *   - 边中点沿边 ±19、垂直 ±8；
   *   - 边中点若落在任一角点 18px 内，让位给角点（扁框退化保护）。
   */
  function hit(box: Box, x: number, y: number): "corner" | "edge-x" | "edge-y" | "none" {
    const geo = frameGeometry(box);
    const cx = (geo.left + geo.right) / 2;
    const cy = (geo.top + geo.bottom) / 2;
    let best: { mode: "corner" | "edge-x" | "edge-y"; dist: number } | null = null;
    for (const [px, py] of geo.corners) {
      const d = Math.hypot(x - px, y - py);
      if (d <= 16 && (!best || d < best.dist)) best = { mode: "corner", dist: d };
    }
    const edges: { x: number; y: number; axis: "x" | "y" }[] = [
      { x: geo.left, y: cy, axis: "x" },
      { x: geo.right, y: cy, axis: "x" },
      { x: cx, y: geo.bottom, axis: "y" },
    ];
    for (const edge of edges) {
      const along = edge.axis === "x" ? Math.abs(y - edge.y) : Math.abs(x - edge.x);
      const across = edge.axis === "x" ? Math.abs(x - edge.x) : Math.abs(y - edge.y);
      if (along > 19 || across > 8) continue;
      const nearCorner = geo.corners.some(([px, py]) => Math.hypot(edge.x - px, edge.y - py) <= 18);
      if (nearCorner) continue;
      const d = Math.hypot(across, along);
      if (!best || d + 2 < best.dist) best = { mode: edge.axis === "x" ? "edge-x" : "edge-y", dist: d };
    }
    return best?.mode ?? "none";
  }

  it("高框的右边中点命中横向拉伸", () => {
    const tall = { left: 100, top: 100, right: 200, bottom: 300 };
    const geo = frameGeometry(tall);
    expect(hit(tall, geo.right, (geo.top + geo.bottom) / 2)).toBe("edge-x");
  });

  it("高框的底边中点命中纵向拉伸", () => {
    const tall = { left: 100, top: 100, right: 200, bottom: 300 };
    const geo = frameGeometry(tall);
    expect(hit(tall, (geo.left + geo.right) / 2, geo.bottom)).toBe("edge-y");
  });

  it("扁框（一条水平线）的边中点让位给角点", () => {
    const flat = { left: 100, top: 200, right: 300, bottom: 200 };
    const geo = frameGeometry(flat);
    // 右边中点与右上/右下角点几乎重合，应判为角点缩放
    expect(hit(flat, geo.right, (geo.top + geo.bottom) / 2)).toBe("corner");
  });

  it("宽框的四角仍可命中角点", () => {
    const square = { left: 100, top: 100, right: 300, bottom: 300 };
    const geo = frameGeometry(square);
    for (const [x, y] of geo.corners) {
      expect(hit(square, x, y)).toBe("corner");
    }
  });
});

describe("手形变换与几何一致", () => {
  it("缩放后包围盒尺寸按比例变化，中心不变", () => {
    const paths: MwCanvasPoint[][] = [[
      { x: 0, y: 0, pressure: 0.5 },
      { x: 100, y: 0, pressure: 0.5 },
      { x: 100, y: 60, pressure: 0.5 },
      { x: 0, y: 60, pressure: 0.5 },
    ]];
    const before = inkPathsBounds(paths)!;
    const after = inkPathsBounds(applyInkTransform(paths, { dx: 0, dy: 0, scale: 1.5, rotation: 0 }))!;
    expect((after.right - after.left) / (before.right - before.left)).toBeCloseTo(1.5);
    expect((after.left + after.right) / 2).toBeCloseTo((before.left + before.right) / 2);
  });

  it("旋转 180° 后包围盒位置对称、尺寸不变", () => {
    const paths: MwCanvasPoint[][] = [[
      { x: 0, y: 0, pressure: 0.5 },
      { x: 100, y: 0, pressure: 0.5 },
      { x: 100, y: 40, pressure: 0.5 },
      { x: 0, y: 40, pressure: 0.5 },
    ]];
    const before = inkPathsBounds(paths)!;
    const after = inkPathsBounds(applyInkTransform(paths, { dx: 0, dy: 0, scale: 1, rotation: Math.PI }))!;
    expect(after.right - after.left).toBeCloseTo(before.right - before.left, 3);
    expect(after.bottom - after.top).toBeCloseTo(before.bottom - before.top, 3);
    expect((after.left + after.right) / 2).toBeCloseTo((before.left + before.right) / 2, 3);
  });
});
