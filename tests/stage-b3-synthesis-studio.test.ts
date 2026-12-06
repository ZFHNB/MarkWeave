// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import {
  buildMultiNoteSynthesisReport,
  extractTopicPassages,
  type SynthesisSourceNote,
} from "../src/ai/synthesis-studio";

describe("Stage B-3: Multi-Note Cross-Synthesis Report Studio", () => {
  const sampleNotes: SynthesisSourceNote[] = [
    {
      id: "doc-1",
      title: "网关架构设计.md",
      path: "D:\\kb\\gateway.md",
      content: [
        "---",
        "title: \"网关架构设计\"",
        "---",
        "# 网关总览",
        "",
        "核心网关负责鉴权与路由分发。",
        "",
        "## 缓存策略",
        "",
        "采用多级缓存穿透保护与布隆过滤器拦截非法流量。",
      ].join("\n"),
    },
    {
      id: "doc-2",
      title: "存储引擎手记.md",
      path: "D:\\kb\\storage.md",
      content: [
        "# 存储设计",
        "",
        "## 一致性机制",
        "",
        "结合 Redis 缓存淘汰与 WAL 预写日志保障崩溃恢复与低延迟。",
      ].join("\n"),
    },
    {
      id: "doc-3",
      title: "运维演练.md",
      path: "D:\\kb\\ops.md",
      content: "# 容灾预案\n\n当缓存失效触发雪崩时自动开启降级熔断。",
    },
  ];

  it("extracts topic passages with accurate 1-based line numbers across Front Matter", () => {
    const passages = extractTopicPassages(sampleNotes[0], "多级缓存穿透保护", 2);
    expect(passages.length).toBeGreaterThanOrEqual(1);
    expect(passages[0].heading).toBe("缓存策略");
    expect(passages[0].startLine).toBe(10);
    expect(passages[0].endLine).toBe(10);
    expect(passages[0].snippet).toContain("布隆过滤器");
  });

  it("generates full offline synthesis report with YAML Front Matter, GFM table, Mermaid LR & line citations", async () => {
    const res = await buildMultiNoteSynthesisReport({
      topic: "缓存架构与容灾降级",
      notes: sampleNotes,
      useLlm: async () => null,
    });

    expect(res.usedLlm).toBe(false);
    expect(res.sourceCount).toBe(3);
    expect(res.markdown).toContain('title: "跨笔记综合研报：缓存架构与容灾降级"');
    expect(res.markdown).toContain("| 来源笔记 | 章节与行号定位 | 核心要点摘要 |");
    expect(res.markdown).toContain("| [[网关架构设计]] |");
    expect(res.markdown).toContain("```mermaid\nflowchart LR");
    expect(res.markdown).toContain("第 10–10 行");
    expect(res.citations.length).toBeGreaterThanOrEqual(3);
  });

  it("incorporates LLM output when available and falls back safely when LLM throws", async () => {
    const withLlm = await buildMultiNoteSynthesisReport({
      topic: "缓存策略",
      notes: sampleNotes.slice(0, 2),
      useLlm: async () => "综合结论：两篇文档共同强调通过多级缓存与 WAL 保证高可用。",
    });
    expect(withLlm.usedLlm).toBe(true);
    expect(withLlm.markdown).toContain("综合结论：两篇文档共同强调通过多级缓存与 WAL 保证高可用。");

    const fallback = await buildMultiNoteSynthesisReport({
      topic: "缓存策略",
      notes: sampleNotes.slice(0, 2),
      useLlm: async () => {
        throw new Error("Network timeout");
      },
    });
    expect(fallback.usedLlm).toBe(false);
    expect(fallback.markdown).toContain("综合分析 **2** 篇笔记");
  });
});
