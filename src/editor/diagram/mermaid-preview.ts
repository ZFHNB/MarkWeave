import { getMermaidThemePreference, resolveMermaidTheme } from "../../platform/mermaid-theme";
import { stripMermaidNodeLinks } from "../../diagram/diagram-index";
import { loadMermaid } from "./mermaid-loader";

export type MermaidPreviewMode = "custom" | "standard";
export type MermaidCurve = "basis" | "stepBefore" | "linear";
export const MERMAID_POSITION_COMMENT = /^[ \t]*%%[ \t]*\{(?:typemark|markweave)_positions:.*?\}[ \t]*%%\r?\n?/gm;

export function getDefaultMermaidPreviewMode(): MermaidPreviewMode {
  try {
    return localStorage.getItem("markweave_mermaid_default_mode") === "standard" ? "standard" : "custom";
  } catch {
    return "custom";
  }
}

export function readDefaultCurveStyle(): MermaidCurve {
  try {
    const curve = localStorage.getItem("markweave_mermaid_default_curve");
    if (curve === "linear") return "linear";
    if (curve === "step" || curve === "step-round") return "stepBefore";
  } catch {
    // The default also applies when browser storage is unavailable.
  }
  return "basis";
}

export function readSourceMermaidCurve(code: string): MermaidCurve | undefined {
  const match = [...code.matchAll(/"curve"\s*:\s*"(basis|stepBefore|stepAfter|linear|cardinal)"/gi)].at(-1);
  const curve = match?.[1].toLowerCase();
  if (curve === "stepbefore" || curve === "stepafter") return "stepBefore";
  if (curve === "linear") return "linear";
  if (curve) return "basis";
}

// Mermaid measures these elements while drawing, before assigning positions and edge routes.
// max-width comes from Mermaid, including any width specified on a shape in the source.
const FLOWCHART_LABEL_STYLES = `
  .node foreignObject > div, .cluster-label foreignObject > div, .edgeLabels foreignObject > div {
    display: block !important;
    width: max-content !important;
    white-space: normal !important;
    overflow-wrap: anywhere;
    text-align: center;
  }
  path.flowchart-link.edge-pattern-solid {
    stroke-dasharray: none !important;
    stroke-dashoffset: 0 !important;
  }
`;

let renderQueue: Promise<unknown> = Promise.resolve();
let nextRenderId = 0;

/** Share Mermaid's global configuration between editor, dialog and export renders. */
export function renderMermaidSvg(
  code: string,
  options: { mode: MermaidPreviewMode; dark?: boolean; curve?: MermaidCurve; signal?: AbortSignal }
): Promise<string> {
  const render = renderQueue.then(async () => {
    options.signal?.throwIfAborted();
    const mermaid = await loadMermaid();
    options.signal?.throwIfAborted();
    const theme = resolveMermaidTheme(
      getMermaidThemePreference(),
      options.dark ?? document.body.classList.contains("theme-night")
    );
    const fontFamily = window.getComputedStyle(document.body).fontFamily || '"Microsoft YaHei", sans-serif';
    const enhanced = options.mode === "custom";
    mermaid.initialize({
      startOnLoad: false,
      suppressErrorRendering: true,
      theme,
      securityLevel: "antiscript",
      fontFamily,
      ...(enhanced ? {
        themeCSS: FLOWCHART_LABEL_STYLES,
        flowchart: {
          curve: options.curve ?? readDefaultCurveStyle(),
          htmlLabels: true,
          padding: 18,
          wrappingWidth: 235,
          nodeSpacing: 48,
          rankSpacing: 52,
        },
      } : {}),
    });
    const id = `mermaid-svg-${++nextRenderId}`;
    try {
      const source = stripMermaidNodeLinks(code).replace(MERMAID_POSITION_COMMENT, "").trim();
      const { svg, diagramType } = await mermaid.render(id, source);
      if (diagramType === "error") throw new Error("Mermaid 无法渲染该源码。");
      options.signal?.throwIfAborted();
      return svg;
    } finally {
      document.getElementById(`d${id}`)?.remove();
    }
  });
  renderQueue = render.catch(() => undefined);
  return render;
}
