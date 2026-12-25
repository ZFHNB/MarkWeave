/**
 * 标签栏横向滚动辅助（纯逻辑 + 事件绑定，支持鼠标滚轮横滚多标签）。
 */

export interface TabWheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
}

/**
 * 将鼠标滚轮或触控板滑动增量转换为标签条横向滚动像素增量。
 */
export function computeTabStripWheelDelta(event: TabWheelLike, clientWidth: number): number {
  const raw = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
  if (!Number.isFinite(raw) || raw === 0) return 0;
  if (event.deltaMode === 1) return raw * 36;
  if (event.deltaMode === 2) return raw * Math.max(120, (clientWidth || 240) * 0.85);
  return raw;
}

/**
 * 为可溢出标签条绑定滚轮横向滚动，左右分栏各自独立生效。
 */
export function bindTabStripWheelScroll(strip: HTMLElement | null): void {
  if (!strip) return;
  strip.addEventListener(
    "wheel",
    (event) => {
      if (strip.scrollWidth <= strip.clientWidth + 1) return;
      const delta = computeTabStripWheelDelta(event, strip.clientWidth);
      if (delta === 0) return;
      event.preventDefault();
      strip.scrollLeft += delta;
    },
    { passive: false }
  );
}
