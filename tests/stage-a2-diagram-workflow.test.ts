// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  extractFencedBlock,
  generateDiagramFromDescription,
  inferDiagramKind,
  synthesizeMermaidFromText,
  synthesizeUmlFromText,
} from "../src/ai/diagram-generator";
import { useSettingsStore } from "../src/ai/qoder/store/settingsStore";

describe("Stage A-2: AI natural language to Mermaid / UML workflow", () => {
  afterEach(() => {
    useSettingsStore.setState({ providerMode: "demo", apiBaseUrl: "", chatModel: "", apiKey: "" });
    vi.restoreAllMocks();
  });

  it("extracts Mermaid code fences cleanly", () => {
    const raw = "Here is the flow:\n```mermaid\nflowchart TD\n    A[Start] --> B[End]\n```\nDone.";
    expect(extractFencedBlock(raw, "mermaid")).toBe("flowchart TD\n    A[Start] --> B[End]");
  });

  it("synthesizes valid Mermaid flowchart, architecture, and sequence diagrams from natural language", () => {
    const flow = synthesizeMermaidFromText("1. 用户发起登录；2. 是否验证通过？；3. 写入会话返回首页", "flowchart");
    expect(flow).toContain("flowchart TD");
    expect(flow).toContain('B{"是否验证通过？"}');
    expect(flow).toContain("-->|是|");

    const arch = synthesizeMermaidFromText("接入层 -> 业务网关 -> 向量存储", "architecture");
    expect(arch).toContain("flowchart LR");

    const seq = synthesizeMermaidFromText("发起检索 -> 计算向量 -> 返回 TopK", "sequence");
    expect(seq).toContain("sequenceDiagram");
    expect(seq).toContain("participant A as 用户");
  });

  it("synthesizes structured UML document with UML shapes and edges", () => {
    const uml = synthesizeUmlFromText("用户角色；API 接口网关；核心服务类；本地向量数据库");
    expect(uml.nodes.length).toBe(4);
    expect(uml.nodes.map((n) => n.kind)).toContain("uml_database");
    expect(uml.nodes.map((n) => n.kind)).toContain("uml_actor");
    expect(uml.edges.length).toBe(3);
  });

  it("uses external LLM when configured and falls back gracefully offline", async () => {
    useSettingsStore.setState({
      providerMode: "custom",
      apiBaseUrl: "https://api.openai.com/v1",
      apiKey: "test-key",
      chatModel: "gpt-4o-mini",
    });
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      Response.json({
        choices: [{ message: { content: "```mermaid\nflowchart TD\n    X[Prompt] --> Y[Diagram]\n```" } }],
      })
    );

    const llmRes = await generateDiagramFromDescription("Prompt to diagram", "flowchart");
    expect(llmRes.usedLlm).toBe(true);
    expect(llmRes.mermaidCode).toContain("X[Prompt] --> Y[Diagram]");

    useSettingsStore.setState({ providerMode: "demo" });
    const localRes = await generateDiagramFromDescription("读取文件；解析 AST；渲染图表", "flowchart");
    expect(localRes.usedLlm).toBe(false);
    expect(localRes.mermaidCode).toContain("flowchart TD");

    const umlRes = await generateDiagramFromDescription("服务接口；本地存储", "uml");
    expect(umlRes.umlDoc?.nodes.length).toBe(2);
    expect(umlRes.umlJson).toBeTruthy();
  });

  it("applies local layout parameters to the original graph and preserves its content", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network must not be used"));
    useSettingsStore.setState({ providerMode: "custom", apiBaseUrl: "https://api.openai.com/v1", chatModel: "model", apiKey: "test-key" });
    const original = [
      "%% {markweave_positions: {\"client_a\":[10,20]}} %%",
      "%% {markweave_links: {\"client_a\":\"Notes.md#API\"}} %%",
      "graph TB",
      '  subgraph UI["交互层"]',
      '    client_a["原有客户端 Client"] -->|读取数据| store["存储层"]',
      "  end",
    ].join("\n");
    const result = await generateDiagramFromDescription("优化排版", "architecture", original, {
      engine: "local", direction: "LR", spacing: "spacious", curve: "linear",
    });
    expect(result.usedLlm).toBe(false);
    expect(result.mermaidCode).toContain('"rankSpacing":78');
    expect(result.mermaidCode).toContain('"curve":"linear"');
    expect(result.mermaidCode).toContain('graph LR\n  subgraph UI["交互层"]');
    expect(result.mermaidCode).toContain('client_a["原有客户端 Client"] -->|读取数据| store["存储层"]');
    expect(result.mermaidCode).toContain('"client_a":"Notes.md#API"');
    expect(result.mermaidCode).not.toContain("markweave_positions");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(inferDiagramKind(result.mermaidCode!)).toBe("architecture");
  });

  it("passes structured refactoring constraints to the external model and retains note links", async () => {
    useSettingsStore.setState({ providerMode: "demo", apiBaseUrl: "https://api.openai.com/v1", chatModel: "model", apiKey: "test-key" });
    const mock = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(Response.json({
      choices: [{ message: { content: '```mermaid\nflowchart TD\nA[Published] --> B[Archived]\n```' } }],
    }));
    const result = await generateDiagramFromDescription("整理操作流程", "flowchart", [
      '%% {markweave_links: {"A":"Notes.md"}} %%', 'flowchart TD', 'A[Draft] --> B[Archived]',
    ].join("\n"), { engine: "external", preserveKind: true, direction: "LR" });
    const request = JSON.parse(String(mock.mock.calls[0][1]?.body));
    const prompt = request.messages.find((item: { role: string }) => item.role === "user").content;
    expect(prompt).toContain("保留当前 Mermaid 图表类型");
    expect(prompt).toContain("节点 ID");
    expect(prompt).toContain("整理操作流程");
    expect(prompt).toContain("A[Draft] --> B[Archived]");
    expect(prompt).not.toContain("Notes.md");
    expect(result.usedLlm).toBe(true);
    expect(result.mermaidCode).toContain('"A":"Notes.md"');
    expect(result.mermaidCode).toContain("flowchart LR\nA[Published] --> B[Archived]");
  });
});
