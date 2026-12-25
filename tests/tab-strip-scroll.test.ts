// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { bindTabStripWheelScroll, computeTabStripWheelDelta } from "../src/workspace/tab-strip-scroll";

describe("分栏标签栏横向滚轮滚动", () => {
  it("将垂直滚轮 deltaY 与触控板 deltaX 转为横向滚动增量，支持行/页单位", () => {
    expect(computeTabStripWheelDelta({ deltaX: 0, deltaY: 120, deltaMode: 0 }, 320)).toBe(120);
    expect(computeTabStripWheelDelta({ deltaX: -60, deltaY: 12, deltaMode: 0 }, 320)).toBe(-60);
    expect(computeTabStripWheelDelta({ deltaX: 0, deltaY: 3, deltaMode: 1 }, 320)).toBe(108);
    expect(computeTabStripWheelDelta({ deltaX: 0, deltaY: 1, deltaMode: 2 }, 400)).toBe(340);
    expect(computeTabStripWheelDelta({ deltaX: 0, deltaY: 0, deltaMode: 0 }, 320)).toBe(0);
    expect(computeTabStripWheelDelta({ deltaX: Number.NaN, deltaY: Number.NaN, deltaMode: 0 }, 320)).toBe(0);
  });

  it("标签溢出时阻止默认滚动并推进 scrollLeft，未溢出时放行", () => {
    const strip = document.createElement("div");
    let scrollWidth = 1000;
    let clientWidth = 300;
    Object.defineProperty(strip, "scrollWidth", { get: () => scrollWidth, configurable: true });
    Object.defineProperty(strip, "clientWidth", { get: () => clientWidth, configurable: true });
    strip.scrollLeft = 0;

    bindTabStripWheelScroll(strip);

    const overflowWheel = new WheelEvent("wheel", { deltaY: 120, deltaX: 0, deltaMode: 0, cancelable: true });
    const preventOverflow = vi.spyOn(overflowWheel, "preventDefault");
    strip.dispatchEvent(overflowWheel);
    expect(preventOverflow).toHaveBeenCalledTimes(1);
    expect(strip.scrollLeft).toBe(120);

    // 反向滚回起点
    const reverseWheel = new WheelEvent("wheel", { deltaY: -80, deltaX: 0, deltaMode: 0, cancelable: true });
    strip.dispatchEvent(reverseWheel);
    expect(strip.scrollLeft).toBe(40);

    // 未溢出时不拦截事件
    scrollWidth = 300;
    clientWidth = 300;
    const noOverflowWheel = new WheelEvent("wheel", { deltaY: 120, deltaX: 0, deltaMode: 0, cancelable: true });
    const preventNoOverflow = vi.spyOn(noOverflowWheel, "preventDefault");
    strip.dispatchEvent(noOverflowWheel);
    expect(preventNoOverflow).not.toHaveBeenCalled();
    expect(strip.scrollLeft).toBe(40);
  });
});
