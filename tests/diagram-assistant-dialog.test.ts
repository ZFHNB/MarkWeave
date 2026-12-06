import { afterEach, describe, expect, it, vi } from "vitest";
import { showAiDiagramDialog } from "../src/ai/diagram-dialog";
import { renderMermaidSvg } from "../src/editor/diagram/mermaid-preview";

vi.mock("../src/editor/diagram/mermaid-preview", async (importOriginal) => ({
  ...await importOriginal<typeof import("../src/editor/diagram/mermaid-preview")>(),
  renderMermaidSvg: vi.fn(async (code: string) => {
    if (code.includes("BROKEN")) throw new Error("Mermaid 语法错误");
    return `<svg viewBox="0 0 100 100"><text>${code.includes("候选") ? "候选" : "原图"}</text></svg>`;
  }),
}));

let handle: ReturnType<typeof showAiDiagramDialog> | undefined;

afterEach(() => {
  handle?.close();
  handle = undefined;
  vi.clearAllMocks();
});

describe("AI 图表重构窗口", () => {
  it("compares the original and validated candidate in the diagram's preview mode", async () => {
    const source = 'flowchart TB\n  A["原图"] --> B["目标"]';
    const onApply = vi.fn();
    handle = showAiDiagramDialog({ existingCode: source, previewMode: "standard", onApply });
    const preview = handle.query("#ai-diagram-preview")!;
    const apply = handle.query<HTMLButtonElement>("[data-action-index='1']")!;
    const engine = handle.query<HTMLSelectElement>("#ai-diagram-engine")!;
    const template = handle.query<HTMLSelectElement>("#ai-diagram-template")!;
    await vi.waitFor(() => expect(preview.querySelector("svg")).toBeTruthy());
    expect(renderMermaidSvg).toHaveBeenCalledWith(source, expect.objectContaining({ mode: "standard" }));
    expect(apply.disabled).toBe(true);

    template.value = "architecture";
    template.dispatchEvent(new Event("change"));
    expect(handle.query<HTMLTextAreaElement>("#ai-diagram-prompt")?.value).toContain("跨层依赖");
    expect(handle.query<HTMLSelectElement>("#ai-diagram-direction")?.value).toBe("LR");
    engine.value = "local";
    engine.dispatchEvent(new Event("change"));
    handle.query<HTMLButtonElement>("#ai-diagram-regen")!.click();
    await vi.waitFor(() => expect(apply.disabled).toBe(false));
    const candidate = handle.query<HTMLTextAreaElement>("#ai-diagram-code")!.value;
    expect(candidate).toContain("flowchart LR");
    expect(renderMermaidSvg).toHaveBeenCalledWith(candidate, expect.objectContaining({ mode: "standard" }));
    handle.query<HTMLButtonElement>("#ai-diagram-before")!.click();
    expect(preview.textContent).toBe("原图");
    handle.query<HTMLButtonElement>("#ai-diagram-after")!.click();
    expect(preview.querySelector("svg")).toBeTruthy();
    apply.click();
    await vi.waitFor(() => expect(onApply).toHaveBeenCalledWith(candidate, "flowchart"));
  });

  it("requires a new valid preview after editing candidate source", async () => {
    const onApply = vi.fn();
    handle = showAiDiagramDialog({ existingCode: "flowchart TD\n  A --> B", onApply });
    const code = handle.query<HTMLTextAreaElement>("#ai-diagram-code")!;
    const apply = handle.query<HTMLButtonElement>("[data-action-index='1']")!;
    const status = handle.query("#ai-diagram-status")!;

    code.value = 'flowchart TD\n A["候选"] --> B';
    code.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(apply.disabled).toBe(false));
    expect(handle.query("#ai-diagram-preview svg")?.textContent).toBe("候选");

    code.value = "BROKEN";
    code.dispatchEvent(new Event("input"));
    expect(apply.disabled).toBe(true);
    await vi.waitFor(() => expect(status.textContent).toContain("Mermaid 语法错误"));
    apply.click();
    expect(onApply).not.toHaveBeenCalled();

    code.value = 'flowchart LR\n A["候选"] --> C';
    code.dispatchEvent(new Event("input"));
    await vi.waitFor(() => expect(apply.disabled).toBe(false));
    apply.click();
    expect(onApply).toHaveBeenCalledWith(code.value, "flowchart");
  });

  it("scopes zoom shortcuts to the preview and resets its zoom limits when fitting", async () => {
    handle = showAiDiagramDialog({ existingCode: "flowchart TD\nA --> B", previewMode: "standard", onApply: vi.fn() });
    const preview = handle.query("#ai-diagram-preview")!;
    const prompt = handle.query("#ai-diagram-prompt")!;
    const code = handle.query("#ai-diagram-code")!;
    const smaller = handle.query<HTMLButtonElement>("#ai-diagram-zoom-out")!;
    const larger = handle.query<HTMLButtonElement>("#ai-diagram-zoom")!;
    const fit = handle.query<HTMLButtonElement>("#ai-diagram-fit")!;
    expect([smaller.disabled, larger.disabled, fit.disabled]).toEqual([true, true, true]);

    await vi.waitFor(() => expect(larger.disabled).toBe(false));
    const svg = preview.querySelector("svg")!;
    vi.spyOn(svg, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));

    const wheel = (target: HTMLElement, ctrlKey: boolean) => target.dispatchEvent(new WheelEvent("wheel", {
      deltaY: -100, ctrlKey, bubbles: true, cancelable: true,
    }));
    const press = (target: HTMLElement, key: string) => {
      target.focus();
      return target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
    };
    expect(wheel(preview, false)).toBe(true);
    expect(wheel(prompt, true)).toBe(true);
    expect(press(prompt, "+")).toBe(true);
    expect(press(code, "-")).toBe(true);
    expect(svg.style.width).toBe("");

    expect(wheel(preview, true)).toBe(false);
    expect(svg.style.width).toBe("120px");
    expect(press(preview, "-")).toBe(false);
    expect(svg.style.width).toBe("100px");
    expect(press(preview, "+")).toBe(false);
    expect(svg.style.width).toBe("120px");

    for (let step = 0; step < 20; step++) larger.click();
    expect(larger.disabled).toBe(true);
    expect(svg.style.width).toBe("300px");
    for (let step = 0; step < 20; step++) smaller.click();
    expect(smaller.disabled).toBe(true);
    expect(svg.style.width).toBe("30px");
    fit.click();
    expect([smaller.disabled, larger.disabled]).toEqual([false, false]);
    expect(svg.style.maxWidth).toBe("100%");
  });
});
