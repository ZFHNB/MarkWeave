import { resolveProvider } from "./qoder/ai/providers";
import { useSettingsStore } from "./qoder/store/settingsStore";
import { createEmptyDocument, createNode, createEdge, type ShapeKind, type UMLDocument } from "../diagram/uml/model";
import { serializeUMLDocument } from "../diagram/uml/serializer";
import { parseMermaidNodeLinks, stripMermaidNodeLinks, writeMermaidNodeLinks } from "../diagram/diagram-index";
import { MERMAID_POSITION_COMMENT, type MermaidCurve } from "../editor/diagram/mermaid-preview";

export const DIAGRAM_KINDS = {
  flowchart: "流程图",
  architecture: "系统架构图",
  sequence: "时序图",
  class: "类图",
  state: "状态图",
  er: "实体关系图",
  uml: "UML 架构画布",
} as const;

export type AiDiagramKind = keyof typeof DIAGRAM_KINDS;
export type DiagramEngine = "auto" | "local" | "external";
export type DiagramDirection = "keep" | "TD" | "LR" | "BT" | "RL";
export type DiagramSpacing = "compact" | "balanced" | "spacious";

export const DIAGRAM_TEMPLATES = {
  readability: {
    label: "提高可读性",
    prompt: "保留节点、分组和连线含义。拆分过长标签，整理拥挤连线，让同层节点容易比较。",
    direction: "keep", spacing: "balanced", curve: "",
  },
  architecture: {
    label: "整理系统分层",
    prompt: "按职责归纳组件和接口，将同层节点放在命名分组内，清晰标示跨层依赖。保留原有接口与数据流向。",
    direction: "LR", spacing: "spacious", curve: "basis",
  },
  process: {
    label: "梳理流程与分支",
    prompt: "明确主路径和已有分支条件，区分成功、失败与结束节点。根据现有信息标出需要确认的异常路径。",
    direction: "TD", spacing: "balanced", curve: "stepBefore",
  },
  overview: {
    label: "提炼概览",
    prompt: "突出主干、外部依赖和关键决策。将重复细节归入已有分组，保留原始关系和术语。",
    direction: "keep", spacing: "compact", curve: "linear",
  },
} as const;

export interface DiagramGenerationOptions {
  engine?: DiagramEngine;
  direction?: DiagramDirection;
  spacing?: DiagramSpacing;
  curve?: MermaidCurve;
  preserveKind?: boolean;
  signal?: AbortSignal;
}

export interface GeneratedDiagramResult {
  kind: AiDiagramKind;
  mermaidCode?: string;
  umlJson?: string;
  umlDoc?: UMLDocument;
  usedLlm: boolean;
}

/** 从模型返回的 Markdown 回复中提取纯净 Mermaid 源码或 JSON */
export function extractFencedBlock(raw: string, lang?: string): string {
  const cleaned = raw.trim();
  const specific = lang
    ? new RegExp("```(?:" + lang + ")\\s*\\r?\\n([\\s\\S]*?)```", "i").exec(cleaned)
    : null;
  if (specific?.[1]) return specific[1].trim();
  const generic = /```[a-zA-Z0-9_-]*\s*\r?\n([\s\S]*?)```/.exec(cleaned);
  if (generic?.[1]) return generic[1].trim();
  return cleaned;
}

function splitClauses(input: string): string[] {
  const normalized = input
    .replace(/\r?\n+/g, "\n")
    .replace(/[；;。]+/g, "\n")
    .replace(/\s*(?:->|→|=>|然后|接着|最后)\s*/g, "\n");
  const rawLines = normalized
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replace(/^(?:\d+[.、)）]|[-*+•]|步骤\s*\d+[:：]?)\s*/i, "")
        .replace(/^[*_`]+|[*_`]+$/g, "")
        .trim()
    )
    .filter((line) => line.length >= 2);
  return rawLines.slice(0, 12);
}

function sanitizeLabel(text: string, maxLen = 22): string {
  const clean = text.replace(/["\[\]{}()|<>]/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean || "步骤";
  return clean.slice(0, maxLen - 1) + "…";
}

/** 本地智能规则引擎：把自然语言段落结构化合成为规范的 Mermaid 图表源码 */
export function synthesizeMermaidFromText(
  text: string,
  kind: Exclude<AiDiagramKind, "uml"> = "flowchart"
): string {
  const clauses = splitClauses(text);
  const steps = clauses.length > 0 ? clauses : ["开始流程", "处理核心任务", "输出结果"];

  if (kind === "sequence") {
    const roles = ["用户", "核心服务", "存储引擎"];
    const lines = [
      "sequenceDiagram",
      `    participant A as ${roles[0]}`,
      `    participant B as ${roles[1]}`,
      `    participant C as ${roles[2]}`,
    ];
    steps.slice(0, 8).forEach((step, idx) => {
      const msg = sanitizeLabel(step, 26);
      if (idx % 3 === 0) lines.push(`    A->>B: ${msg}`);
      else if (idx % 3 === 1) lines.push(`    B->>C: ${msg}`);
      else lines.push(`    C-->>A: ${msg}`);
    });
    return lines.join("\n");
  }

  const ids = steps.map((_, idx) => String.fromCharCode(65 + idx));
  if (kind === "class") {
    return ["classDiagram", ...steps.map((step, idx) => `    class ${ids[idx]}["${sanitizeLabel(step, 75)}"]`),
      ...ids.slice(1).map((id, idx) => `    ${ids[idx]} --> ${id}`)].join("\n");
  }
  if (kind === "state") {
    return ["stateDiagram-v2", ...steps.map((step, idx) => `    state "${sanitizeLabel(step, 75)}" as ${ids[idx]}`),
      `    [*] --> ${ids[0]}`, ...ids.slice(1).map((id, idx) => `    ${ids[idx]} --> ${id}`),
      `    ${ids.at(-1)} --> [*]`].join("\n");
  }
  if (kind === "er") {
    return ["erDiagram", ...steps.map((step, idx) => `    ${ids[idx]}["${sanitizeLabel(step, 75)}"]`),
      ...ids.slice(1).map((id, idx) => `    ${ids[idx]} ||--o{ ${id} : "关联"`)].join("\n");
  }

  const header = kind === "architecture" ? "flowchart LR" : "flowchart TD";
  const lines = [header];

  steps.forEach((step, idx) => {
    const id = ids[idx];
    const label = sanitizeLabel(step, 100);
    const isDecision = /^(?:如果|若|是否|判断|校验|检查|if\b)/i.test(step) || step.endsWith("?") || step.endsWith("？");
    const nodeDecl = isDecision ? `${id}{"${label}"}` : `${id}["${label}"]`;
    if (idx === 0) {
      lines.push(`    ${nodeDecl}`);
    } else {
      const prevId = ids[idx - 1];
      const prevIsDecision =
        /^(?:如果|若|是否|判断|校验|检查|if\b)/i.test(steps[idx - 1]) ||
        steps[idx - 1].endsWith("?") ||
        steps[idx - 1].endsWith("？");
      const edgeLabel = prevIsDecision ? "|是|" : "";
      lines.push(`    ${prevId} -->${edgeLabel} ${nodeDecl}`);
    }
  });

  return lines.join("\n");
}

/** 本地智能规则引擎：把自然语言模块清单合成为专业 UML 架构画布文档 */
export function synthesizeUmlFromText(text: string): UMLDocument {
  const clauses = splitClauses(text);
  const items = clauses.length > 0 ? clauses.slice(0, 6) : ["Web 界面层", "核心业务服务", "本地数据存储"];
  const doc = createEmptyDocument(1000, 680);

  const pickKind = (label: string, idx: number): ShapeKind => {
    if (/db|数据库|存储|索引|redis|mysql|sqlite|向量/i.test(label)) return "uml_database";
    if (/用户|客户|角色|actor|user/i.test(label)) return "uml_actor";
    if (/接口|api|interface/i.test(label)) return "uml_interface";
    if (/类|class|model/i.test(label)) return "uml_class";
    if (idx === items.length - 1 && items.length >= 3) return "uml_component";
    return "uml_component";
  };

  items.forEach((raw, idx) => {
    const col = idx % 3;
    const row = Math.floor(idx / 3);
    const kind = pickKind(raw, idx);
    const label = sanitizeLabel(raw, 20);
    doc.nodes.push(
      createNode({
        kind,
        x: 80 + col * 280,
        y: 120 + row * 220,
        width: kind === "uml_actor" ? 100 : 180,
        height: kind === "uml_class" ? 120 : 96,
        text: kind === "uml_class" ? `${label}\n---\n+ state\n---\n+ run()` : label,
      })
    );
  });

  for (let i = 0; i < doc.nodes.length - 1; i++) {
    const fromNode = doc.nodes[i];
    const toNode = doc.nodes[i + 1];
    const sameRow = Math.floor(i / 3) === Math.floor((i + 1) / 3);
    doc.edges.push(
      createEdge({
        from: { type: "node", nodeId: fromNode.id, port: sameRow ? "right" : "bottom" },
        to: { type: "node", nodeId: toNode.id, port: sameRow ? "left" : "top" },
        endHead: "arrow",
        curve: "orthogonal",
      })
    );
  }

  return doc;
}

const FLOWCHART_HEADER = /^([ \t]*(?:flowchart|graph))(?:[ \t]+(TD|TB|LR|BT|RL))?(?=[ \t]*(?:;|\r?$))/im;
const DIAGRAM_HEADER = /^\s*(?:flowchart|graph|sequenceDiagram|classDiagram(?:-v2)?|erDiagram|stateDiagram(?:-v2)?|architecture-beta|gantt|mindmap|journey|pie|timeline|kanban|block(?:-beta)?|sankey-beta|quadrantChart|xychart(?:-beta)?|requirementDiagram)\b/im;

export function inferDiagramKind(code: string): Exclude<AiDiagramKind, "uml"> {
  if (/^\s*sequenceDiagram\b/im.test(code)) return "sequence";
  if (/^\s*classDiagram\b/im.test(code)) return "class";
  if (/^\s*stateDiagram\b/im.test(code)) return "state";
  if (/^\s*erDiagram\b/im.test(code)) return "er";
  if (/^\s*architecture-beta\b/im.test(code)) return "architecture";
  const direction = FLOWCHART_HEADER.exec(code)?.[2]?.toUpperCase();
  return direction === "LR" || direction === "RL" ? "architecture" : "flowchart";
}

function applyFlowchartOptions(code: string, options: DiagramGenerationOptions): string {
  if (!FLOWCHART_HEADER.test(code)) return code;
  const direction = options.direction;
  if (direction && direction !== "keep") code = code.replace(FLOWCHART_HEADER, `$1 ${direction}`);
  const flowchart: { nodeSpacing?: number; rankSpacing?: number; wrappingWidth?: number; curve?: MermaidCurve } = {};
  if (options.spacing === "compact") Object.assign(flowchart, { nodeSpacing: 30, rankSpacing: 40, wrappingWidth: 185 });
  if (options.spacing === "balanced") Object.assign(flowchart, { nodeSpacing: 48, rankSpacing: 52, wrappingWidth: 235 });
  if (options.spacing === "spacious") Object.assign(flowchart, { nodeSpacing: 72, rankSpacing: 78, wrappingWidth: 250 });
  if (options.curve) flowchart.curve = options.curve;
  if (!Object.keys(flowchart).length) return code;
  const lineEnding = code.includes("\r\n") ? "\r\n" : "\n";
  const directive = `%%{init: ${JSON.stringify({ flowchart })}}%%`;
  return code.replace(FLOWCHART_HEADER, (header) => `${directive}${lineEnding}${header}`);
}

function buildDiagramPrompt(description: string, kind: AiDiagramKind, code: string | undefined, options: DiagramGenerationOptions): string {
  const output = options.preserveKind && code ? "保留当前 Mermaid 图表类型" : `图表类型为 ${DIAGRAM_KINDS[kind]}`;
  const constraints = [output];
  if (options.direction && options.direction !== "keep") constraints.push(`流程图方向为 ${options.direction}`);
  if (options.spacing) constraints.push(`布局间距为 ${options.spacing === "compact" ? "紧凑" : options.spacing === "spacious" ? "宽松" : "均衡"}`);
  if (code) constraints.push("保留输入里的节点 ID、关系、方向、分组、样式和业务术语，除非修改要求明确指定变更。由请求明确支持的分支才可加入图表。");
  const source = code ? `\n\n当前 Mermaid 源码\n${code}` : "";
  return `绘图要求\n${constraints.join("\n")}\n\n${code ? "修改要求" : "图表描述"}\n${description}${source}`;
}

/** 外部模式使用已配置模型，本地模式根据输入和所选参数生成或调整图表。 */
export async function generateDiagramFromDescription(
  description: string,
  kind: AiDiagramKind,
  existingCode?: string,
  options: DiagramGenerationOptions = {}
): Promise<GeneratedDiagramResult> {
  const engine = options.engine ?? "auto";
  const signal = options.signal ?? new AbortController().signal;
  signal.throwIfAborted();
  const promptInput = description.trim() || (existingCode ? DIAGRAM_TEMPLATES.readability.prompt : "接收输入；解析处理；持久化存储；输出展示");

  if (kind === "uml") {
    const umlDoc = synthesizeUmlFromText(promptInput);
    return {
      kind,
      umlDoc,
      umlJson: serializeUMLDocument(umlDoc),
      usedLlm: false,
    };
  }

  if (engine === "external" || (engine === "auto" && useSettingsStore.getState().providerMode === "custom")) {
    try {
      const resolution = await resolveProvider("custom");
      signal.throwIfAborted();
      if (!resolution.provider) throw new Error(resolution.detail || "请先配置外部 AI 模型。");
      const source = existingCode && stripMermaidNodeLinks(existingCode).replace(MERMAID_POSITION_COMMENT, "");
      let full = "";
      for await (const chunk of resolution.provider.stream([
        {
          role: "system",
          content: "将用户提供的描述或源码转换为合法 Mermaid。仅输出一个 Mermaid 代码块。使用稳定的节点 ID、清晰的中文或原语言短标签及有效语法。起始声明、所有边的端点、引号、括号和分组都需完整。",
        },
        { role: "user", content: buildDiagramPrompt(promptInput, kind, source, options) },
      ], { signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]) })) {
        full += chunk;
      }
      signal.throwIfAborted();
      const extracted = extractFencedBlock(full, "mermaid");
      if (!DIAGRAM_HEADER.test(extracted)) throw new Error("模型未返回可识别的 Mermaid 源码。");
      const cleanCode = stripMermaidNodeLinks(extracted).replace(MERMAID_POSITION_COMMENT, "");
      const configured = applyFlowchartOptions(cleanCode, options);
      const mermaidCode = existingCode ? writeMermaidNodeLinks(configured, parseMermaidNodeLinks(existingCode)) : configured;
      return { kind, mermaidCode, usedLlm: true };
    } catch (error) {
      signal.throwIfAborted();
      if (engine === "external") throw error;
    }
  }

  const localCode = existingCode
    ? existingCode.replace(MERMAID_POSITION_COMMENT, "")
    : synthesizeMermaidFromText(promptInput, kind);
  return {
    kind,
    mermaidCode: applyFlowchartOptions(localCode, {
      ...options,
      spacing: options.spacing ?? (existingCode ? "balanced" : undefined),
    }),
    usedLlm: false,
  };
}
