/**
 * UML 图形的 SVG 渲染。
 *
 * 输出**纯字符串**而不是 DOM：便于单元测试逐字断言，也能直接用于
 * 导出（内联进 HTML）和剪贴板图像。DOM 相关的工作交给调用方。
 */

import type { UMLEdge, UMLEndpoint, UMLNode, UMLPoint, UMLDocument } from "./model";

export interface UMLRenderOptions {
  /** 暗色主题下的配色 */
  dark?: boolean;
  /** 是否绘制背景网格 */
  grid?: boolean;
  /** 内边距（画布外围留白） */
  padding?: number;
  /** 每个图形的 data-id，便于交互层挂事件 */
  includeIds?: boolean;
}

export interface UMLTheme {
  background: string;
  grid: string;
  nodeFill: string;
  nodeStroke: string;
  text: string;
  edge: string;
  edgeLabelBg: string;
}

export const LIGHT_THEME: UMLTheme = {
  background: "#ffffff",
  grid: "#eceff3",
  nodeFill: "#ffffff",
  nodeStroke: "#4a5568",
  text: "#1f2430",
  edge: "#4a5568",
  edgeLabelBg: "#ffffff",
};

export const DARK_THEME: UMLTheme = {
  background: "#1e2228",
  grid: "#2a2f37",
  nodeFill: "#262b33",
  nodeStroke: "#8b95a5",
  text: "#e6e8ec",
  edge: "#8b95a5",
  edgeLabelBg: "#1e2228",
};

export function themeFor(dark: boolean): UMLTheme {
  return dark ? DARK_THEME : LIGHT_THEME;
}

function esc(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/* ================= 形状路径 ================= */

/** 生成单个图形的 SVG 元素（内部坐标基于绝对画布坐标） */
export function shapeMarkup(
  node: UMLNode,
  theme: UMLTheme,
  includeId = true
): string {
  const { x, y, width: w, height: h } = node;
  const fill = node.fill || theme.nodeFill;
  const stroke = node.stroke || theme.nodeStroke;
  const strokeWidth = node.strokeWidth ?? 2;
  const strokeDash =
    node.strokeStyle === "dashed"
      ? ` stroke-dasharray="8 6"`
      : node.strokeStyle === "dotted"
      ? ` stroke-dasharray="2 4"`
      : "";
  const common = `fill="${esc(fill)}" stroke="${esc(stroke)}" stroke-width="${round(
    strokeWidth
  )}"${strokeDash}`;
  const idAttr = includeId ? ` data-node-id="${esc(node.id)}"` : "";

  let shape = "";
  switch (node.kind) {
    case "ellipse":
      shape = `<ellipse cx="${round(x + w / 2)}" cy="${round(y + h / 2)}" rx="${round(
        w / 2
      )}" ry="${round(h / 2)}" ${common} />`;
      break;
    case "circle": {
      // 用较短边作直径，保持正圆
      const d = Math.min(w, h);
      shape = `<circle cx="${round(x + w / 2)}" cy="${round(y + h / 2)}" r="${round(
        d / 2
      )}" ${common} />`;
      break;
    }
    case "diamond":
      shape = `<polygon points="${round(x + w / 2)},${round(y)} ${round(x + w)},${round(
        y + h / 2
      )} ${round(x + w / 2)},${round(y + h)} ${round(x)},${round(y + h / 2)}" ${common} />`;
      break;
    case "triangle":
      shape = `<polygon points="${round(x + w / 2)},${round(y)} ${round(x + w)},${round(
        y + h
      )} ${round(x)},${round(y + h)}" ${common} />`;
      break;
    case "parallelogram": {
      const skew = Math.min(w * 0.2, 40);
      shape = `<polygon points="${round(x + skew)},${round(y)} ${round(x + w)},${round(y)} ${round(
        x + w - skew
      )},${round(y + h)} ${round(x)},${round(y + h)}" ${common} />`;
      break;
    }
    case "hexagon": {
      const cut = Math.min(w * 0.2, 40);
      shape = `<polygon points="${round(x + cut)},${round(y)} ${round(x + w - cut)},${round(
        y
      )} ${round(x + w)},${round(y + h / 2)} ${round(x + w - cut)},${round(y + h)} ${round(
        x + cut
      )},${round(y + h)} ${round(x)},${round(y + h / 2)}" ${common} />`;
      break;
    }
    case "star": {
      const pts = starPoints(x + w / 2, y + h / 2, w / 2, h / 2);
      shape = `<polygon points="${pts}" ${common} />`;
      break;
    }
    case "note": {
      // 便签：右上角折角
      const fold = Math.min(w * 0.18, 24);
      shape =
        `<path d="M ${round(x)} ${round(y)} H ${round(x + w - fold)} L ${round(
          x + w
        )} ${round(y + fold)} V ${round(y + h)} H ${round(x)} Z" ${common} />` +
        `<path d="M ${round(x + w - fold)} ${round(y)} V ${round(y + fold)} H ${round(
          x + w
        )}" fill="none" stroke="${esc(stroke)}" stroke-width="1.5" />`;
      break;
    }
    case "rounded":
      shape = `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(
        h
      )}" rx="${round(node.radius ?? Math.min(w, h) * 0.18)}" ${common} />`;
      break;
    case "rectangle":
    default:
      shape = `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(
        h
      )}" ${common} />`;
      break;
  }

  return `<g class="uml-node"${idAttr}>${shape}${nodeText(node, theme)}</g>`;
}

/** 5 角星顶点 */
function starPoints(cx: number, cy: number, rx: number, ry: number): string {
  const pts: string[] = [];
  const spikes = 5;
  for (let i = 0; i < spikes * 2; i++) {
    const angle = (Math.PI / spikes) * i - Math.PI / 2;
    const r = i % 2 === 0 ? 1 : 0.45;
    pts.push(`${round(cx + Math.cos(angle) * rx * r)},${round(cy + Math.sin(angle) * ry * r)}`);
  }
  return pts.join(" ");
}

/** 图形内的文字（简单按宽度折行） */
function nodeText(node: UMLNode, theme: UMLTheme): string {
  const text = (node.text || "").trim();
  if (!text) return "";

  const anchor =
    node.textAlign === "left" ? "start" : node.textAlign === "right" ? "end" : "middle";
  const x =
    node.textAlign === "left"
      ? node.x + 12
      : node.textAlign === "right"
      ? node.x + node.width - 12
      : node.x + node.width / 2;

  // 粗略按字符宽度折行：CJK 视为 1em，ASCII 视为 0.55em
  const fontSize = node.fontSize ?? 14;
  const maxWidth = node.width - 20;
  const lines = wrapText(text, maxWidth, fontSize);

  const lineHeight = Math.round(fontSize * 1.3);
  const startY = node.y + node.height / 2 - ((lines.length - 1) * lineHeight) / 2;

  const tspans = lines
    .map(
      (line, i) =>
        `<tspan x="${round(x)}" y="${round(
          startY + i * lineHeight + fontSize * 0.35
        )}">${esc(line)}</tspan>`
    )
    .join("");

  return `<text text-anchor="${anchor}" font-size="${round(fontSize)}" fill="${esc(
    node.textColor || theme.text
  )}" style="user-select:none">${tspans}</text>`;
}

/** 按估算宽度折行，尽量在空白或 CJK 边界断开 */
export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  const charWidth = (ch: string) => (/[一-鿿　-〿＀-￯]/.test(ch) ? fontSize : fontSize * 0.55);
  const lines: string[] = [];
  let current = "";
  let currentWidth = 0;

  for (const ch of text) {
    if (ch === "\n") {
      lines.push(current);
      current = "";
      currentWidth = 0;
      continue;
    }
    const w = charWidth(ch);
    if (currentWidth + w > maxWidth && current.length > 0) {
      lines.push(current);
      current = ch;
      currentWidth = w;
    } else {
      current += ch;
      currentWidth += w;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

/* ================= 连线 ================= */

/** 把端点解析成画布坐标 */
export function resolveEndpoint(ep: UMLEndpoint, nodes: Map<string, UMLNode>): UMLPoint {
  if (ep.type === "point") return { x: ep.x, y: ep.y };

  const node = nodes.get(ep.nodeId);
  if (!node) return { x: 0, y: 0 };

  const cx = node.x + node.width / 2;
  const cy = node.y + node.height / 2;
  switch (ep.port) {
    case "top":
      return { x: cx, y: node.y };
    case "bottom":
      return { x: cx, y: node.y + node.height };
    case "left":
      return { x: node.x, y: cy };
    case "right":
      return { x: node.x + node.width, y: cy };
    default:
      return { x: cx, y: cy };
  }
}

/**
 * 计算连线路径。
 *
 * 直线直接连两点；正交折线在中间开一条拐弯；曲线用三次贝塞尔。
 * 调用方若提供显式折点（points），优先使用。
 */
export function edgePath(edge: UMLEdge, from: UMLPoint, to: UMLPoint): string {
  if (edge.points && edge.points.length > 0) {
    const all = [from, ...edge.points, to];
    return all.map((p, i) => `${i === 0 ? "M" : "L"} ${round(p.x)} ${round(p.y)}`).join(" ");
  }

  switch (edge.curve) {
    case "orthogonal": {
      // 水平优先：走中点为拐点
      const midX = (from.x + to.x) / 2;
      return `M ${round(from.x)} ${round(from.y)} L ${round(midX)} ${round(from.y)} L ${round(
        midX
      )} ${round(to.y)} L ${round(to.x)} ${round(to.y)}`;
    }
    case "curve": {
      const dx = Math.max(40, Math.abs(to.x - from.x) / 2);
      return `M ${round(from.x)} ${round(from.y)} C ${round(from.x + dx)} ${round(
        from.y
      )}, ${round(to.x - dx)} ${round(to.y)}, ${round(to.x)} ${round(to.y)}`;
    }
    case "straight":
    default:
      return `M ${round(from.x)} ${round(from.y)} L ${round(to.x)} ${round(to.y)}`;
  }
}

/** 箭头（三角形）标记，按终点方向旋转 */
function arrowMarkup(
  kind: "arrow" | "triangle" | "diamond",
  tip: UMLPoint,
  prev: UMLPoint,
  theme: UMLTheme
): string {
  const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x) * (180 / Math.PI);
  const color = esc(theme.edge);

  if (kind === "diamond") {
    return `<polygon points="0,0 -16,-7 -26,0 -16,7" fill="${color}" transform="translate(${round(
      tip.x
    )},${round(tip.y)}) rotate(${round(angle)})" />`;
  }

  if (kind === "triangle") {
    return `<polygon points="0,0 -14,-6 -14,6" fill="${color}" transform="translate(${round(
      tip.x
    )},${round(tip.y)}) rotate(${round(angle)})" />`;
  }

  // 开放式箭头：两条线
  return `<polyline points="-12,-5 0,0 -12,5" fill="none" stroke="${color}" stroke-width="2" transform="translate(${round(
    tip.x
  )},${round(tip.y)}) rotate(${round(angle)})" />`;
}

function dashArray(style: UMLEdge["style"]): string {
  if (style === "dashed") return ` stroke-dasharray="8 6"`;
  if (style === "dotted") return ` stroke-dasharray="2 4"`;
  return "";
}

/** 生成单条连线 */
export function edgeMarkup(
  edge: UMLEdge,
  nodes: Map<string, UMLNode>,
  theme: UMLTheme,
  includeId = true
): string {
  const from = resolveEndpoint(edge.from, nodes);
  const to = resolveEndpoint(edge.to, nodes);
  const path = edgePath(edge, from, to);
  const stroke = esc(edge.stroke || theme.edge);
  const idAttr = includeId ? ` data-edge-id="${esc(edge.id)}"` : "";

  // 箭头方向用路径最后一段的方向
  const lastPoint =
    edge.points && edge.points.length > 0 ? edge.points[edge.points.length - 1] : from;
  const firstPoint =
    edge.points && edge.points.length > 0 ? edge.points[0] : to;

  let out = `<g class="uml-edge"${idAttr}>`;
  out += `<path d="${path}" fill="none" stroke="${stroke}" stroke-width="2"${dashArray(
    edge.style
  )} />`;

  if (edge.endHead && edge.endHead !== "none") {
    out += arrowMarkup(edge.endHead, to, lastPoint, theme);
  }
  if (edge.startHead && edge.startHead !== "none") {
    out += arrowMarkup(edge.startHead, from, firstPoint, theme);
  }

  if (edge.label) {
    const mx = (from.x + to.x) / 2;
    const my = (from.y + to.y) / 2;
    const w = Math.max(28, edge.label.length * 8 + 12);
    out += `<rect x="${round(mx - w / 2)}" y="${round(my - 11)}" width="${round(
      w
    )}" height="20" rx="3" fill="${esc(theme.edgeLabelBg)}" opacity="0.92" />`;
    out += `<text x="${round(mx)}" y="${round(my + 4)}" text-anchor="middle" font-size="12" fill="${esc(
      theme.text
    )}" style="user-select:none">${esc(edge.label)}</text>`;
  }

  out += `</g>`;
  return out;
}

/* ================= 整幅画布 ================= */

/** 网格线 */
function gridMarkup(width: number, height: number, theme: UMLTheme, step = 20): string {
  const lines: string[] = [];
  for (let x = step; x < width; x += step) {
    lines.push(`M ${x} 0 V ${height}`);
  }
  for (let y = step; y < height; y += step) {
    lines.push(`M 0 ${y} H ${width}`);
  }
  if (lines.length === 0) return "";
  return `<path class="uml-grid" d="${lines.join(" ")}" stroke="${esc(
    theme.grid
  )}" stroke-width="1" fill="none" opacity="0.6" />`;
}

/**
 * 渲染整幅图形为 SVG 字符串。
 *
 * `viewBox` 固定为文档尺寸，外层用 CSS 缩放到容器宽度，
 * 这样同一份数据在预览、导出、打印中的比例始终一致。
 */
export function renderUMLToSVG(doc: UMLDocument, options: UMLRenderOptions = {}): string {
  const theme = themeFor(Boolean(options.dark));
  const padding = options.padding ?? 0;
  const width = Math.max(1, Math.round(doc.width));
  const height = Math.max(1, Math.round(doc.height));
  const includeIds = options.includeIds !== false;

  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));

  const grid = options.grid === false || doc.showGrid === false
    ? ""
    : gridMarkup(width, height, theme);

  // 先画连线再画图形，避免线压在图形上方
  const edgeLayer = doc.edges
    .map((e) => edgeMarkup(e, nodes, theme, includeIds))
    .join("\n");
  const nodeLayer = doc.nodes
    .map((n) => shapeMarkup(n, theme, includeIds))
    .join("\n");

  return `<svg class="uml-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${
    width + padding * 2
  }" height="${height + padding * 2}" role="img" aria-label="UML 图形">
<rect class="uml-bg" x="0" y="0" width="${width}" height="${height}" fill="${esc(
    theme.background
  )}" />
${grid}
<g class="uml-edges">${edgeLayer}</g>
<g class="uml-nodes">${nodeLayer}</g>
</svg>`;
}
