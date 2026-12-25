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

  function search(input: HTMLInputElement, value: string) {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  it("filters and highlights a theme without previewing it while typing or clearing a query", () => {
    const onPreview = vi.fn();
    const run = vi.fn();
    openCommandPalette({ items: [
      { id: "paper", title: "切换主题：Newsprint", category: "主题", keywords: ["theme", "newsprint", "Newsprint"], onPreview, run },
      { id: "translate", title: "文献翻译", category: "AI", run: vi.fn() },
    ] });
    const input = document.querySelector<HTMLInputElement>(".ty-cmd-palette-input")!;
    for (const q of ["we", "wen", "wen'xian", "文献", "", "newsprint"]) search(input, q);
    expect(document.querySelector('[aria-selected="true"]')?.textContent).toContain("Newsprint");
    expect(onPreview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(run).toHaveBeenCalledOnce();
  });

  it("leaves arrows, Escape and Enter to the input method until 文献 is committed", () => {
    const onPreview = vi.fn(), run = vi.fn(), translate = vi.fn();
    openCommandPalette({ items: [
      { id: "paper", title: "Newsprint", keywords: ["theme", "newsprint", "Newsprint"], category: "主题", onPreview, run },
      { id: "translate", title: "文献翻译", category: "AI", run: translate },
    ] });
    const input = document.querySelector<HTMLInputElement>(".ty-cmd-palette-input")!;
    input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
    search(input, "wen");
    for (const key of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) {
      const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing: true });
      input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(isCommandPaletteOpen()).toBe(true);
    expect(onPreview).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    input.value = "文献";
    input.dispatchEvent(new CompositionEvent("compositionend", { data: "文献", bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(translate).toHaveBeenCalledOnce();
  });

  it("restores an explicit preview when leaving it or filtering, without a flash on commit", () => {
    const events: string[] = [];
    openCommandPalette({ items: [
      { id: "save", title: "保存", category: "文件", run: vi.fn() },
      { id: "light", title: "浅色", category: "主题", onPreview: () => { events.push("light"); },
        run: () => { events.push("save light"); } },
    ], onPreviewEnd: () => { events.push("reset"); } });
    const input = document.querySelector<HTMLInputElement>(".ty-cmd-palette-input")!;
    const press = (key: string) => input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
    press("ArrowDown");
    press("ArrowUp");
    press("ArrowDown");
    search(input, "no results");
    search(input, "浅色");
    const row = document.querySelector(".ty-cmd-palette-item")!;
    row.dispatchEvent(new MouseEvent("mouseenter"));
    expect(events).toEqual(["light", "reset", "light", "reset"]);
    row.dispatchEvent(new MouseEvent("pointermove", { bubbles: true }));
    press("Enter");
    expect(events.slice(-2)).toEqual(["light", "save light"]);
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
