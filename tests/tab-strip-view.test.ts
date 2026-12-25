import { describe, expect, it, vi } from "vitest";
import { reconcileTabs } from "../src/workspace/tab-strip-view";

function tab(id: string, active = false) {
  return { id, active, title: id + ".md", dirty: false };
}

describe("workspace tab updates", () => {
  it("updates a tab without replacing its focused button or rebinding actions", () => {
    const strip = document.createElement("div");
    strip.dataset.pane = "primary";
    document.body.appendChild(strip);
    const closeTab = vi.fn();
    const bind = vi.fn((_: HTMLElement, close: HTMLButtonElement, id: string) => {
      close.onclick = () => closeTab(id);
    });
    try {
      const first = reconcileTabs(strip, [tab("a", true), tab("b")], bind)!;
      const close = first.querySelector("button")!;
      close.focus();
      first.classList.add("is-dragging");
      const changed = { ...tab("a"), title: "改名.md", dirty: true };
      const next = reconcileTabs(strip, [changed, tab("b", true)], bind)!;
      expect(first).toBe(strip.firstElementChild);
      expect(first.classList.contains("is-dragging")).toBe(true);
      expect(first.classList.contains("is-dirty")).toBe(true);
      expect(first.firstElementChild?.textContent).toBe("改名.md");
      expect(close.getAttribute("aria-label")).toContain("改名.md");
      expect(first.hasAttribute("aria-current")).toBe(false);
      expect(next.getAttribute("aria-current")).toBe("page");
      expect(document.activeElement).toBe(close);
      close.click();
      expect(closeTab).toHaveBeenCalledExactlyOnceWith("a");
      expect(bind).toHaveBeenCalledTimes(2);
    } finally {
      strip.remove();
    }
  });

  it("preserves retained nodes through insertion, reordering and removal within each pane", () => {
    const strip = document.createElement("div");
    strip.dataset.pane = "secondary";
    const bind = vi.fn();
    const b = reconcileTabs(strip, [tab("a"), tab("b", true), tab("c")], bind)!;
    const c = strip.lastElementChild;
    strip.scrollLeft = 71;
    reconcileTabs(strip, [tab("c"), tab("d"), tab("b", true)], bind);
    expect(Array.from(strip.children, el => el.getAttribute("data-doc-id"))).toEqual(["c", "d", "b"]);
    expect(strip.firstElementChild).toBe(c);
    expect(strip.lastElementChild).toBe(b);
    expect(b.dataset.pane).toBe("secondary");
    expect(strip.scrollLeft).toBe(71);
    expect(bind).toHaveBeenCalledTimes(4);
    expect(reconcileTabs(strip, [], bind)).toBeNull();
    expect(strip.childElementCount).toBe(0);
  });
});
