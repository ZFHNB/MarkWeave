// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { createRequire } from "node:module";
import {
  filterCommandItems,
  isCommandPaletteOpen,
  openCommandPalette,
  type CommandItem,
} from "../src/ui/command-palette";

const require = createRequire(import.meta.url);
const { buildMenuTemplate } = require("../electron/menu.cjs");

describe("Stage A-5: Global Command Palette (Ctrl+Shift+P)", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  const sampleItems: CommandItem[] = [
    {
      id: "save",
      category: "文件",
      title: "保存当前文档",
      keywords: ["save", "disk"],
      shortcut: "Ctrl+S",
      run: vi.fn(),
    },
    {
      id: "theme-night",
      category: "外观主题",
      title: "切换主题：Night 暗色",
      keywords: ["theme", "dark", "night"],
      run: vi.fn(),
      onPreview: vi.fn(),
    },
    {
      id: "export-pdf",
      category: "导入与导出",
      title: "导出为 PDF 文档…",
      keywords: ["pdf", "print"],
      shortcut: "Ctrl+Alt+P",
      run: vi.fn(),
    },
  ];

  it("filters command items by Chinese text, keywords, and multi-token queries", () => {
    expect(filterCommandItems(sampleItems, "").length).toBe(3);
    expect(filterCommandItems(sampleItems, "pdf")[0]?.id).toBe("export-pdf");
    expect(filterCommandItems(sampleItems, "theme dark")[0]?.id).toBe("theme-night");
    expect(filterCommandItems(sampleItems, "保存")[0]?.id).toBe("save");
    expect(filterCommandItems(sampleItems, "nonexistent-command")).toHaveLength(0);
  });

  it("navigates with arrow keys, triggers live preview, executes on Enter, and cancels on Escape", () => {
    const onCancel = vi.fn();
    const runSpy = vi.fn();
    const previewSpy = vi.fn();
    const items: CommandItem[] = [
      { id: "first", category: "文件", title: "新建文档", run: vi.fn() },
      { id: "second", category: "外观主题", title: "Night 主题", run: runSpy, onPreview: previewSpy },
    ];

    openCommandPalette({ items, onCancel });
    expect(isCommandPaletteOpen()).toBe(true);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(previewSpy).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(isCommandPaletteOpen()).toBe(false);

    // Reopen and execute second item with Enter
    openCommandPalette({ items, onCancel });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    expect(runSpy).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(isCommandPaletteOpen()).toBe(false);
  });

  it("assigns CmdOrCtrl+Shift+P to command-palette and moves export-pdf to CmdOrCtrl+Alt+P in menu.cjs", () => {
    const template = buildMenuTemplate(() => {}, { language: "zh" });
    const flatten = (entries: Array<any>): Array<any> =>
      entries.flatMap((entry) => (Array.isArray(entry.submenu) ? [entry, ...flatten(entry.submenu)] : [entry]));
    const all = flatten(template);

    const paletteItem = all.find((item) => item.id === "command-palette");
    expect(paletteItem).toBeDefined();
    expect(paletteItem.accelerator).toBe("CmdOrCtrl+Shift+P");

    const pdfItem = all.find((item) => item.id === "export-pdf");
    expect(pdfItem).toBeDefined();
    expect(pdfItem.accelerator).toBe("CmdOrCtrl+Alt+P");
  });
});
