import { expect, it, vi } from "vitest";
import { mountWindowTitleBar } from "../src/ui/window-titlebar";

it("uses the native menu identifiers after a language change and restores focus state", async () => {
  const app = document.createElement("div");
  const root = document.createElement("div");
  root.append(app);
  document.body.append(root);
  let update!: (items: { id: string; label: string }[]) => void;
  const popup = vi.fn(async () => true);
  try {
    const caption = mountWindowTitleBar(app, {
      setDark: vi.fn(),
      popup,
      onMenuTitles: callback => { update = callback; return () => {}; },
    });
    caption.textContent = "笔记.md";
    update([{ id: "file", label: "文件" }]);
    update([{ id: "file", label: "&File" }, { id: "edit", label: "&Edit && Format" }]);
    const buttons = root.querySelectorAll("button");
    expect(buttons).toHaveLength(2);
    expect(Array.from(buttons, button => button.textContent)).toEqual(["File", "Edit & Format"]);
    expect(caption.textContent).toBe("笔记.md");
    buttons[0].focus();
    buttons[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    expect(document.activeElement).toBe(buttons[1]);
    buttons[1].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    expect(popup).toHaveBeenCalledExactlyOnceWith("edit", 0, 2);
    expect(buttons[1].getAttribute("aria-expanded")).toBe("true");
    await vi.waitFor(() => expect(buttons[1].getAttribute("aria-expanded")).toBe("false"));
  } finally {
    root.remove();
  }
});
