// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { schema } from "../src/editor/schema";
import { markdownToDoc } from "../src/editor/serializer/markdown";
import { toStandaloneHtml } from "../src/export/html-export";
import {
  EXPORT_TEMPLATES,
  buildStandaloneSlideHtml,
  buildTemplateExtraCss,
  buildTemplatePandocMetadata,
  openSlideModeOverlay,
  splitMarkdownIntoSlides,
} from "../src/export/slides-and-templates";

describe("Stage B-4: Slide Mode & Publication Export Templates", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
  });

  it("splits markdown into slides by horizontal rules while ignoring YAML & fenced --- and supports heading fallback", () => {
    const withHr = [
      "---",
      'title: "架构评审汇报"',
      "---",
      "# 第一页：背景",
      "",
      "```yaml",
      "---",
      "```",
      "",
      "---",
      "",
      "## 第二页：方案",
      "核心内容。",
      "",
      "---",
      "",
      "## 第三页：结论",
    ].join("\n");

    const deck = splitMarkdownIntoSlides(withHr, "fallback");
    expect(deck.title).toBe("架构评审汇报");
    expect(deck.slides).toHaveLength(3);
    expect(deck.slides[0].markdown).toContain("```yaml");
    expect(deck.slides[1].heading).toBe("第二页：方案");

    const noHr = "# 封面\n\n简介\n\n## 背景\n\n详细说明\n\n## 展望\n\n下一步";
    const autoDeck = splitMarkdownIntoSlides(noHr);
    expect(autoDeck.slides).toHaveLength(3);
    expect(autoDeck.slides.map((s) => s.heading)).toEqual(["封面", "背景", "展望"]);
  });

  it("provides pure-Chinese export templates, template CSS, and Pandoc metadata", () => {
    expect(EXPORT_TEMPLATES).toHaveLength(5);
    for (const tpl of EXPORT_TEMPLATES) {
      expect(tpl.label).not.toMatch(/\([A-Za-z]/);
    }

    expect(buildTemplateExtraCss("default")).toBe("");
    for (const id of ["academic-thesis", "tech-rfc", "resume", "wechat"] as const) {
      expect(buildTemplateExtraCss(id)).toContain("#write");
    }
    expect(buildTemplatePandocMetadata("academic-thesis")).toMatchObject({
      fontsize: "12pt",
      linestretch: "1.5",
    });
  });

  it("builds self-contained offline slide HTML and embeds template CSS into standalone HTML export", async () => {
    const slideHtml = buildStandaloneSlideHtml({
      title: "<Demo>",
      slidesHtml: ["<h1>Slide 1</h1>", "<h2>Slide 2</h2>"],
      dark: false,
    });
    expect(slideHtml).toContain("<!DOCTYPE html>");
    expect(slideHtml).toContain("<title>&lt;Demo&gt;</title>");
    expect(slideHtml).toContain('data-slide-index="0"');
    expect(slideHtml).toContain('data-slide-index="1"');
    expect(slideHtml).toContain(".katex");

    const exported = await toStandaloneHtml(markdownToDoc("# Title\n\nBody", schema), {
      title: "论文导出",
      templateId: "academic-thesis",
    });
    expect(exported).toContain("MarkWeave Export Template: academic-thesis");
    expect(exported).toContain("Songti SC");
  });

  it("opens Slide Mode overlay and responds to ArrowRight / ArrowLeft / Escape navigation", () => {
    openSlideModeOverlay({
      title: "技术汇报",
      slidesHtml: ["<h1>P1</h1>", "<h2>P2</h2>", "<h2>P3</h2>"],
      dark: true,
    });

    const overlay = document.querySelector<HTMLElement>(".ty-slide-overlay");
    expect(overlay).not.toBeNull();
    expect(overlay!.querySelector(".ty-slide-counter")?.textContent).toBe("1 / 3");
    expect(overlay!.querySelector(".ty-slide-card")?.innerHTML).toContain("P1");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", cancelable: true }));
    expect(overlay!.querySelector(".ty-slide-counter")?.textContent).toBe("2 / 3");
    expect(overlay!.querySelector(".ty-slide-card")?.innerHTML).toContain("P2");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", cancelable: true }));
    expect(overlay!.querySelector(".ty-slide-counter")?.textContent).toBe("1 / 3");

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    expect(document.querySelector(".ty-slide-overlay")).toBeNull();
  });
});
