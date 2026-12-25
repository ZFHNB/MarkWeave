import { describe, expect, it } from "vitest";
import {
  BUILTIN_INK_TOOL_IDS,
  DEFAULT_INK_TOOLS,
  DEFAULT_PEN_BINDINGS,
  MAX_CUSTOM_INK_TOOLS,
  addCustomInkTool,
  isInkStyleLike,
  isInkToolDefinition,
  mergeInkTools,
  moveInkTool,
  normalizeCustomInkTools,
  normalizeInkToolOrder,
  parseInkPenBindings,
  parseInkToolConfig,
  removeCustomInkTool,
  reorderInkTool,
  resolvePenButtonTool,
  updateInkToolStyle,
  type InkToolConfig,
} from "../src/drawing/ink-tool-config";

function baseConfig(): InkToolConfig {
  return { order: [...BUILTIN_INK_TOOL_IDS], custom: [] };
}

const customPen = {
  id: "ink-custom-abc",
  kind: "pen" as const,
  label: "红色批注",
  style: { color: "#ff0000", width: 2, opacity: 0.8, cap: "round" as const },
};

describe("ink tool config: defaults and validation", () => {
  it("ships the built-in tools in order", () => {
    expect(DEFAULT_INK_TOOLS.map((tool) => tool.id)).toEqual([
      "pen-1", "pen-2", "eraser", "select", "lasso", "hand", "shape",
    ]);
    expect(new Set(BUILTIN_INK_TOOL_IDS).size).toBe(7);
  });

  it("accepts a well-formed style and rejects partial ones", () => {
    expect(isInkStyleLike({ color: "#abcdef", width: 3, opacity: 1, cap: "round" })).toBe(true);
    expect(isInkStyleLike({ color: "red", width: 3, opacity: 1, cap: "round" })).toBe(false);
    expect(isInkStyleLike({ color: "#abcdef", width: 99, opacity: 1, cap: "round" })).toBe(false);
    expect(isInkStyleLike({ color: "#abcdef", width: 3, opacity: 2, cap: "round" })).toBe(false);
  });

  it("validates custom tool definitions", () => {
    expect(isInkToolDefinition(customPen)).toBe(true);
    expect(isInkToolDefinition({ ...customPen, style: null })).toBe(false);
    // shape 只能出现在图形工具上
    expect(isInkToolDefinition({ ...customPen, shape: "rectangle" })).toBe(false);
    expect(isInkToolDefinition({ ...customPen, kind: "shape", shape: "rectangle" })).toBe(true);
    expect(isInkToolDefinition({ ...customPen, kind: "shape", shape: "hexagon" })).toBe(false);
  });

  it("rejects unknown, duplicate and misplaced order ids", () => {
    const order = normalizeInkToolOrder(["pen-2", "nope", "pen-2", 42, "shape"], mergeInkTools([]));
    expect(order.slice(0, 2)).toEqual(["pen-2", "shape"]);
    // 缺失的内置工具补在末尾，且不重复
    expect(new Set(order).size).toBe(order.length);
    expect(order).toContain("pen-1");
    expect(order).toContain("eraser");
    expect(order).toContain("select");
  });

  it("drops custom tools that collide with built-ins", () => {
    const custom = normalizeCustomInkTools([
      { ...customPen, id: "pen-1" },
      { ...customPen, id: "ink-a" },
      { ...customPen, id: "ink-a", label: "重复 id" },
      { ...customPen, id: "ink-b", kind: "eraser" },
    ]);
    expect(custom.map((tool) => tool.id)).toEqual(["ink-a"]);
  });

  it("caps the number of custom tools", () => {
    const many = Array.from({ length: MAX_CUSTOM_INK_TOOLS + 5 }, (_, i) => ({
      ...customPen,
      id: `ink-${i}`,
    }));
    expect(normalizeCustomInkTools(many)).toHaveLength(MAX_CUSTOM_INK_TOOLS);
  });

  it("parses a full config and repairs the order", () => {
    const config = parseInkToolConfig({
      order: ["ink-custom-abc", "pen-1", "pen-1"],
      custom: [customPen, { bad: true }],
    });
    expect(config.custom.map((tool) => tool.id)).toEqual(["ink-custom-abc"]);
    expect(config.order[0]).toBe("ink-custom-abc");
    expect(config.order).toContain("eraser");
    expect(new Set(config.order).size).toBe(config.order.length);
  });

  it("falls back to defaults for malformed configs", () => {
    const config = parseInkToolConfig("nope");
    expect(config.custom).toEqual([]);
    expect(config.order).toEqual(BUILTIN_INK_TOOL_IDS);
  });
});

describe("ink tool config: ordering", () => {
  it("moves a tool up and down within bounds", () => {
    const order = [...BUILTIN_INK_TOOL_IDS];
    expect(moveInkTool(order, "pen-2", -1)[0]).toBe("pen-2");
    expect(moveInkTool(order, "pen-2", 1)[2]).toBe("pen-2");
    expect(moveInkTool(order, "pen-1", -1)).toBe(order);
    expect(moveInkTool(order, "shape", 1)).toBe(order);
    expect(moveInkTool(order, "unknown", 1)).toBe(order);
  });

  it("reorders by dropping onto an index", () => {
    const order = [...BUILTIN_INK_TOOL_IDS];
    const next = reorderInkTool(order, "eraser", 0);
    expect(next[0]).toBe("eraser");
    expect(next).toHaveLength(order.length);
  });
});

describe("ink tool config: adding, updating, removing", () => {
  it("adds a custom tool at the end of the order", () => {
    const result = addCustomInkTool(baseConfig(), {
      label: "荧光笔",
      color: "#22cc88",
      width: 8,
      opacity: 0.45,
      cap: "square",
    }, "ink-new");
    expect(result.ok).toBe(true);
    expect(result.custom?.at(-1)).toMatchObject({
      id: "ink-new",
      kind: "pen",
      label: "荧光笔",
      style: { color: "#22cc88", width: 8, opacity: 0.45, cap: "square" },
    });
    expect(result.order?.at(-1)).toBe("ink-new");
  });

  it("clamps width and opacity into range", () => {
    const result = addCustomInkTool(baseConfig(), {
      label: "越界",
      color: "#000000",
      width: 500,
      opacity: 5,
      cap: "round",
    }, "ink-clamp");
    expect(result.custom?.at(-1)?.style.width).toBe(32);
    expect(result.custom?.at(-1)?.style.opacity).toBe(1);
  });

  it("rejects duplicate labels, bad colors and a full list", () => {
    const withOne: InkToolConfig = { order: [...BUILTIN_INK_TOOL_IDS, "x"], custom: [{ ...customPen, id: "x" }] };
    expect(addCustomInkTool(withOne, { label: "画笔 1", color: "#000000", width: 2, opacity: 1, cap: "round" }, "y").ok).toBe(false);
    expect(addCustomInkTool(withOne, { label: "x", color: "not-a-color", width: 2, opacity: 1, cap: "round" }, "y").ok).toBe(false);
    const full: InkToolConfig = {
      order: [],
      custom: Array.from({ length: MAX_CUSTOM_INK_TOOLS }, (_, i) => ({ ...customPen, id: `ink-${i}` })),
    };
    expect(addCustomInkTool(full, { label: "新", color: "#000000", width: 2, opacity: 1, cap: "round" }, "z").ok).toBe(false);
  });

  it("updates custom styles but leaves built-ins alone", () => {
    const customConfig: InkToolConfig = { order: [...BUILTIN_INK_TOOL_IDS, customPen.id], custom: [customPen] };
    const updated = updateInkToolStyle(customConfig, customPen.id, { width: 20, color: "#123456" }, customPen);
    expect(updated.custom[0].style).toMatchObject({ width: 20, color: "#123456" });

    const builtin = DEFAULT_INK_TOOLS[0];
    const untouched = updateInkToolStyle(customConfig, builtin.id, { width: 99 }, builtin);
    expect(untouched).toBe(customConfig);
  });

  it("removes only custom tools", () => {
    const customConfig: InkToolConfig = { order: [...BUILTIN_INK_TOOL_IDS, customPen.id], custom: [customPen] };
    expect(removeCustomInkTool(customConfig, customPen.id).custom).toEqual([]);
    expect(removeCustomInkTool(customConfig, "pen-1")).toBe(customConfig);
    expect(removeCustomInkTool(customConfig, "missing")).toBe(customConfig);
  });
});

describe("ink pen button bindings", () => {
  it("defaults barrel and eraser tip to a temporary eraser", () => {
    const bindings = parseInkPenBindings(null);
    expect(bindings.barrel).toEqual({ action: "eraser", mode: "temporary" });
    expect(bindings.eraserTip).toEqual({ action: "eraser", mode: "temporary" });
    expect(bindings.keyboardToggleEnabled).toBe(true);
    expect(DEFAULT_PEN_BINDINGS.mouseSecondary.action).toBe("eraser");
  });

  it("repairs invalid actions and modes", () => {
    const bindings = parseInkPenBindings({
      barrel: { action: "explode", mode: "sometimes" },
      eraserTip: { action: "select", mode: "toggle" },
    });
    expect(bindings.barrel).toEqual({ action: "eraser", mode: "temporary" });
    expect(bindings.eraserTip).toEqual({ action: "select", mode: "toggle" });
  });

  it("maps pen barrel, eraser tip and mouse right to their bindings", () => {
    const tools = mergeInkTools([]);
    expect(resolvePenButtonTool({ pointerType: "pen", button: 2 }, DEFAULT_PEN_BINDINGS, tools))
      .toEqual({ action: "eraser", mode: "temporary" });
    expect(resolvePenButtonTool({ pointerType: "pen", button: 5 }, DEFAULT_PEN_BINDINGS, tools))
      .toEqual({ action: "eraser", mode: "temporary" });
    expect(resolvePenButtonTool({ pointerType: "mouse", button: 2 }, DEFAULT_PEN_BINDINGS, tools))
      .toEqual({ action: "eraser", mode: "temporary" });
  });

  it("does not hijack the primary button or unbound pointers", () => {
    const tools = mergeInkTools([]);
    expect(resolvePenButtonTool({ pointerType: "pen", button: 0 }, DEFAULT_PEN_BINDINGS, tools)).toBeNull();
    expect(resolvePenButtonTool({ pointerType: "touch", button: 2 }, DEFAULT_PEN_BINDINGS, tools)).toBeNull();
  });

  it("falls back to the eraser when the bound action has no tool", () => {
    const noEraser = mergeInkTools([]).filter((tool) => tool.kind !== "eraser");
    expect(resolvePenButtonTool({ pointerType: "pen", button: 2 }, DEFAULT_PEN_BINDINGS, noEraser))
      .toEqual({ action: "eraser", mode: "temporary" });
  });

  it("honours disabled bindings", () => {
    const bindings = parseInkPenBindings({
      barrel: { action: "none", mode: "temporary" },
      mouseSecondary: { action: "none", mode: "temporary" },
    });
    const tools = mergeInkTools([]);
    expect(resolvePenButtonTool({ pointerType: "pen", button: 2 }, bindings, tools)).toBeNull();
    expect(resolvePenButtonTool({ pointerType: "mouse", button: 2 }, bindings, tools)).toBeNull();
  });
});
