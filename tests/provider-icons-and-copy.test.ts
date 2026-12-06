// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { providerPresets } from "../src/ai/qoder/ai/model-catalog";
import { getProviderIconSpec, renderProviderIconHtml } from "../src/ai/qoder/ai/provider-icons";
import { modelSettingsMarkup } from "../src/ai/qoder/model-settings";
import { bindEmbeddingSettings } from "../src/ai/qoder/embedding-preferences";
import { AiModeBadge } from "../src/ai/qoder/components/ai/AiModeBadge";
import { ProviderIcon } from "../src/ai/qoder/components/ai/ProviderIcon";
import { openTableInsertDialog } from "../src/editor/table/insert-dialog";
import { openDialog } from "../src/ui/components";
import { enhanceSettingsDescriptions } from "../src/ui/settings-tooltip";

const root = process.cwd();

afterEach(() => {
  document.body.innerHTML = "";
});

describe("official AI provider icons", () => {
  it("embeds unique offline SVG icons for all 7 official providers and keeps a generic custom icon", () => {
    const seenPaths = new Set<string>();
    for (const preset of providerPresets) {
      const spec = getProviderIconSpec(preset.id);
      expect(spec.id).toBe(preset.id);
      const svg = renderProviderIconHtml(preset.id, 15);
      expect(svg).toContain("<svg");
      expect(svg).not.toContain("<img");
      expect(svg.replace("http://www.w3.org/2000/svg", "")).not.toMatch(/https?:\/\//i);
      const signature = spec.paths.map((p) => p.d).join("|");
      expect(seenPaths.has(signature)).toBe(false);
      seenPaths.add(signature);
    }

    const customSvg = renderProviderIconHtml("", 15);
    expect(customSvg).toContain("<svg");
    for (const placeholder of ["◈", "智", "☾", "✳", "✦", "⬡", "◎", "⌘"]) {
      expect(customSvg).not.toContain(placeholder);
    }
  });

  it("renders official SVG icons in modelSettingsMarkup and collapses notes into info buttons", () => {
    const host = document.createElement("div");
    host.innerHTML = modelSettingsMarkup();
    document.body.appendChild(host);

    const buttons = [...host.querySelectorAll<HTMLButtonElement>("[data-model-provider]")];
    expect(buttons).toHaveLength(providerPresets.length + 1);
    for (const btn of buttons) {
      const symbol = btn.querySelector(".mw-provider-symbol");
      expect(symbol?.querySelector("svg")).not.toBeNull();
    }

    const controller = enhanceSettingsDescriptions(host);
    expect(host.querySelector(".ty-settings-desc")).toBeNull();
    const infoBtn = host.querySelector<HTMLButtonElement>(".ty-info-btn");
    expect(infoBtn?.dataset.tooltip).toContain("摘要会发送当前文档部分内容");
    controller.destroy();
  });

  it("collapses explanatory notes in embedding settings into info buttons", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const binding = await bindEmbeddingSettings(host);
    const controller = enhanceSettingsDescriptions(host);

    expect(host.querySelector(".ty-settings-desc")).toBeNull();
    expect(host.querySelectorAll(".ty-info-btn").length).toBeGreaterThanOrEqual(2);

    controller.destroy();
    binding.destroy();
  });

  it("renders matching official provider SVG inside AI sidebar mode badge", () => {
    const html = renderToStaticMarkup(
      createElement(AiModeBadge, {
        info: {
          mode: "custom",
          badge: "deepseek-chat",
          compact: "deepseek-chat",
          hover: "DeepSeek · deepseek-chat",
          tone: "success",
          providerId: "deepseek",
        },
      })
    );
    expect(html).toContain("<svg");
    expect(html).toContain("var(--mw-icon-deepseek");

    const qwenIcon = renderToStaticMarkup(createElement(ProviderIcon, { id: "qwen", size: 13 }));
    expect(qwenIcon).toContain("var(--mw-icon-qwen");
  });
});

describe("dialog and UI copy clarity", () => {
  it("supports titleInfo tooltips in openDialog and cleans up on close", () => {
    const handle = openDialog({
      title: "导出格式",
      titleInfo: "选择保留增强排版或标准兼容语法。",
      body: `<label class="ty-export-option-card"><input type="radio" /><div class="ty-export-option-content"><div class="ty-export-option-title">选项</div><div class="ty-export-option-desc">卡片说明</div></div></label>`,
    });

    expect(handle.overlay.querySelector(".ty-export-option-desc")).toBeNull();
    const titleInfoBtn = handle.overlay.querySelector<HTMLButtonElement>(".ty-modal-title-row .ty-info-btn");
    const cardInfoBtn = handle.overlay.querySelector<HTMLButtonElement>(".ty-export-option-card .ty-info-btn");
    expect(titleInfoBtn?.dataset.tooltip).toBe("选择保留增强排版或标准兼容语法。");
    expect(cardInfoBtn?.dataset.tooltip).toBe("卡片说明");

    handle.close();
    expect(document.querySelector(".ty-info-tooltip")).toBeNull();
  });

  it("uses pure Chinese labels and tooltip for table insert dialog", () => {
    openTableInsertDialog(() => {});
    const colsLabel = document.querySelector('label[for="table-input-cols"]')?.textContent;
    const rowsLabel = document.querySelector('label[for="table-input-rows"]')?.textContent;
    expect(colsLabel).toBe("列数");
    expect(rowsLabel).toBe("行数（含表头）");
    expect(document.querySelector("#table-insert-dialog-overlay .ty-modal-desc")).toBeNull();
    const infoBtn = document.querySelector<HTMLButtonElement>("#table-insert-dialog-overlay .ty-info-btn");
    expect(infoBtn?.dataset.tooltip).toContain("1–50");
  });

  it("keeps version fallback and about copy synchronized with package.json", () => {
    const mainSrc = fs.readFileSync(path.join(root, "src/main.ts"), "utf8");
    expect(mainSrc).toContain('import { version as PACKAGE_VERSION } from "../package.json"');
    expect(mainSrc).toContain('id="about-version">v${PACKAGE_VERSION}');
    expect(mainSrc).toContain("info?.version ?? PACKAGE_VERSION");
    expect(mainSrc).not.toContain('info?.version ?? "0.1.1"');
    expect(mainSrc).not.toContain("v0.3.0");
    expect(mainSrc).not.toContain("Rounded Step");
    expect(mainSrc).not.toContain("Orthogonal Step");
    expect(mainSrc).not.toContain("144 DPI, 推荐");
    expect(mainSrc).not.toContain("夜间深色模式 (Night)");
    expect(mainSrc).not.toContain("菜单栏语言 / Menu language");
  });
});
