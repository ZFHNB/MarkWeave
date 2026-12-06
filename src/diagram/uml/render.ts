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
  /** 是否按图元实际外接矩形自动裁剪视口（用于文档嵌入卡片，消除大片空白网格） */
  cropToContent?: boolean;
  placementPreview?: UMLNode;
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

const fallbackText: Partial<Record<UMLNode["kind"], string>> = {
  uml_class: "ClassName\n---\n+ field: Type\n---\n+ method()",
  uml_interface: "«interface»\nService",
  uml_actor: "Actor",
  uml_lifeline: "Object",
};

export function nodeDisplayText(node: UMLNode): string {
  return node.text ?? fallbackText[node.kind] ?? "";
}

function wrapNodeGroup(node: UMLNode, includeId: boolean, inner: string): string {
  const idAttr = includeId ? ` data-node-id="${esc(node.id)}"` : "";
  const link = (node.linkTarget ?? "").trim();
  const linkAttr = link ? ` data-link-target="${esc(link)}"` : "";
  const cls = link ? "uml-node uml-node-linked" : "uml-node";
  const bx = round(node.x + node.width - 10);
  const by = round(node.y + 10);
  const badge = link
    ? `<g class="uml-link-badge" pointer-events="none"><circle cx="${bx}" cy="${by}" r="7" fill="#2563eb"/><text x="${bx}" y="${round(
        by + 3.2
      )}" text-anchor="middle" font-size="9" font-weight="700" fill="#ffffff">↗</text></g>`
    : "";
  return `<g class="${cls}"${idAttr}${linkAttr}>${inner}${badge}</g>`;
}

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
      const fold = Math.min(w * 0.18, h / 2, 24);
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
    case "uml_class": {
      const sections = nodeDisplayText(node)
        .split(/\n-{3,}\n/)
        .map((s) => s.split(/\r?\n/).filter((l) => l.trim().length > 0));
      const headLines = sections[0];
      const attrLines = sections[1] ?? [];
      const methodLines = sections[2] ?? [];
      const fs = node.fontSize ?? 13;
      const lh = Math.round(fs * 1.3);
      const headH = Math.max(28, headLines.length * lh + 10);
      const attrH = Math.max(attrLines.length > 0 ? attrLines.length * lh + 10 : 20, Math.round((h - headH) * 0.45));
      const yAttr = y + headH;
      const yMethod = Math.min(y + h - 14, yAttr + attrH);
      const tc = esc(node.textColor || theme.text);

      shape = `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" ${common} />`;
      shape += `<line x1="${round(x)}" y1="${round(yAttr)}" x2="${round(x + w)}" y2="${round(yAttr)}" stroke="${esc(stroke)}" stroke-width="1.5" />`;
      shape += `<line x1="${round(x)}" y1="${round(yMethod)}" x2="${round(x + w)}" y2="${round(yMethod)}" stroke="${esc(stroke)}" stroke-width="1.5" />`;
      let customText = `<text text-anchor="middle" font-size="${round(fs)}" font-weight="600" fill="${tc}" style="user-select:none">`;
      headLines.forEach((line, i) => {
        customText += `<tspan x="${round(x + w / 2)}" y="${round(y + 18 + i * lh)}">${esc(line)}</tspan>`;
      });
      customText += `</text><text text-anchor="start" font-size="${round(Math.max(11, fs - 1))}" fill="${tc}" style="user-select:none">`;
      attrLines.forEach((line, i) => {
        const ty = yAttr + 15 + i * lh;
        if (ty < yMethod - 2) customText += `<tspan x="${round(x + 8)}" y="${round(ty)}">${esc(line)}</tspan>`;
      });
      methodLines.forEach((line, i) => {
        const ty = yMethod + 15 + i * lh;
        if (ty < y + h - 2) customText += `<tspan x="${round(x + 8)}" y="${round(ty)}">${esc(line)}</tspan>`;
      });
      customText += `</text>`;
      return wrapNodeGroup(node, includeId, `${shape}${customText}`);
    }
    case "uml_interface": {
      const lines = nodeDisplayText(node).split(/\r?\n/).filter((l) => l.trim().length > 0);
      const headH = Math.min(h * 0.45, 34);
      const fs = node.fontSize ?? 13;
      const tc = esc(node.textColor || theme.text);
      shape = `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" rx="4" ${common} />`;
      shape += `<line x1="${round(x)}" y1="${round(y + headH)}" x2="${round(x + w)}" y2="${round(y + headH)}" stroke="${esc(stroke)}" stroke-width="1.5" />`;
      const header = lines[0] ?? "";
      const rest = lines.slice(1);
      let customText = `<text text-anchor="middle" font-size="${round(Math.max(11, fs - 1))}" font-style="italic" fill="${tc}" style="user-select:none"><tspan x="${round(x + w / 2)}" y="${round(y + headH * 0.65)}">${esc(header)}</tspan></text>`;
      if (rest.length > 0) {
        const lh = Math.round(fs * 1.3);
        customText += `<text text-anchor="middle" font-size="${round(fs)}" font-weight="600" fill="${tc}" style="user-select:none">`;
        rest.forEach((line, i) => {
          customText += `<tspan x="${round(x + w / 2)}" y="${round(y + headH + 18 + i * lh)}">${esc(line)}</tspan>`;
        });
        customText += `</text>`;
      }
      return wrapNodeGroup(node, includeId, `${shape}${customText}`);
    }
    case "uml_component": {
      const tabW = 16;
      const tabH = 10;
      const xBody = x + 6;
      const wBody = Math.max(24, w - 6);
      shape =
        `<rect x="${round(xBody)}" y="${round(y)}" width="${round(wBody)}" height="${round(h)}" rx="3" ${common} />` +
        `<rect x="${round(x)}" y="${round(y + Math.max(10, h * 0.22))}" width="${tabW}" height="${tabH}" ${common} />` +
        `<rect x="${round(x)}" y="${round(y + Math.min(h - 20, h * 0.62))}" width="${tabW}" height="${tabH}" ${common} />`;
      break;
    }
    case "uml_database": {
      const ry = Math.min(14, Math.max(8, h * 0.16));
      const rx = w / 2;
      const cx = x + rx;
      shape =
        `<path d="M ${round(x)} ${round(y + ry)} V ${round(y + h - ry)} A ${round(rx)} ${round(ry)} 0 0 0 ${round(x + w)} ${round(y + h - ry)} V ${round(y + ry)} Z" ${common} />` +
        `<ellipse cx="${round(cx)}" cy="${round(y + ry)}" rx="${round(rx)}" ry="${round(ry)}" ${common} />`;
      break;
    }
    case "uml_actor": {
      const cx = x + w / 2;
      const headR = Math.min(14, Math.max(8, Math.min(w, h) * 0.13));
      const headCy = y + headR + 6;
      const neckY = headCy + headR;
      const waistY = y + Math.max(headR * 2 + 28, h * 0.56);
      const armY = neckY + Math.max(10, (waistY - neckY) * 0.35);
      const armSpan = Math.min(w * 0.34, 24);
      const legSpan = Math.min(w * 0.28, 20);
      const footY = waistY + Math.min(28, h * 0.2);
      const sw = round(strokeWidth);
      shape =
        `<circle cx="${round(cx)}" cy="${round(headCy)}" r="${round(headR)}" ${common} />` +
        `<line x1="${round(cx)}" y1="${round(neckY)}" x2="${round(cx)}" y2="${round(waistY)}" stroke="${esc(stroke)}" stroke-width="${sw}" />` +
        `<line x1="${round(cx - armSpan)}" y1="${round(armY)}" x2="${round(cx + armSpan)}" y2="${round(armY)}" stroke="${esc(stroke)}" stroke-width="${sw}" />` +
        `<line x1="${round(cx)}" y1="${round(waistY)}" x2="${round(cx - legSpan)}" y2="${round(footY)}" stroke="${esc(stroke)}" stroke-width="${sw}" />` +
        `<line x1="${round(cx)}" y1="${round(waistY)}" x2="${round(cx + legSpan)}" y2="${round(footY)}" stroke="${esc(stroke)}" stroke-width="${sw}" />`;
      const actorText = nodeDisplayText(node).trim();
      const tc = esc(node.textColor || theme.text);
      const fs = node.fontSize ?? 13;
      const textEl = actorText
        ? `<text text-anchor="middle" font-size="${round(fs)}" fill="${tc}" style="user-select:none"><tspan x="${round(cx)}" y="${round(Math.min(y + h - 4, footY + 16))}">${esc(actorText)}</tspan></text>`
        : "";
      return wrapNodeGroup(node, includeId, `${shape}${textEl}`);
    }
    case "uml_lifeline": {
      const boxH = Math.min(44, Math.max(28, h * 0.28));
      const cx = x + w / 2;
      shape =
        `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(boxH)}" rx="3" ${common} />` +
        `<line x1="${round(cx)}" y1="${round(y + boxH)}" x2="${round(cx)}" y2="${round(y + h)}" stroke="${esc(stroke)}" stroke-width="1.5" stroke-dasharray="6 5" />`;
      const lifeText = nodeDisplayText(node).trim();
      const tc = esc(node.textColor || theme.text);
      const fs = node.fontSize ?? 13;
      const textEl = lifeText
        ? `<text text-anchor="middle" font-size="${round(fs)}" font-weight="600" fill="${tc}" style="user-select:none"><tspan x="${round(cx)}" y="${round(y + boxH / 2 + fs * 0.35)}">${esc(lifeText)}</tspan></text>`
        : "";
      return wrapNodeGroup(node, includeId, `${shape}${textEl}`);
    }
    case "rectangle":
    default:
      shape = `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(
        h
      )}" ${common} />`;
      break;
  }

  return wrapNodeGroup(node, includeId, `${shape}${nodeText(node, theme)}`);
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

/** 网格线（按视口范围绘制，支持裁剪预览模式） */
function gridMarkup(
  x0: number,
  y0: number,
  width: number,
  height: number,
  theme: UMLTheme,
  step = 20
): string {
  const lines: string[] = [];
  const startX = Math.floor(x0 / step) * step;
  const endX = x0 + width;
  const startY = Math.floor(y0 / step) * step;
  const endY = y0 + height;
  for (let x = startX; x < endX; x += step) {
    if (x > x0) lines.push(`M ${round(x)} ${round(y0)} V ${round(endY)}`);
  }
  for (let y = startY; y < endY; y += step) {
    if (y > y0) lines.push(`M ${round(x0)} ${round(y)} H ${round(endX)}`);
  }
  if (lines.length === 0) return "";
  return `<path class="uml-grid" d="${lines.join(" ")}" stroke="${esc(
    theme.grid
  )}" stroke-width="1" fill="none" opacity="0.6" />`;
}

/** 计算图形与连线的紧凑外接矩形，用于文档内嵌卡片自动裁剪空白画布 */
export function computeContentBounds(
  doc: UMLDocument,
  padding = 24
): { x: number; y: number; width: number; height: number } {
  if (doc.nodes.length === 0 && doc.edges.length === 0) {
    return {
      x: 0,
      y: 0,
      width: Math.min(360, Math.max(160, Math.round(doc.width))),
      height: Math.min(180, Math.max(100, Math.round(doc.height))),
    };
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const expand = (x: number, y: number) => {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  const nodeMap = new Map(doc.nodes.map((n) => [n.id, n]));
  for (const n of doc.nodes) {
    expand(n.x, n.y);
    expand(n.x + n.width, n.y + n.height);
  }
  for (const e of doc.edges) {
    const f = resolveEndpoint(e.from, nodeMap);
    const t = resolveEndpoint(e.to, nodeMap);
    expand(f.x, f.y);
    expand(t.x, t.y);
    for (const p of e.points ?? []) expand(p.x, p.y);
    if (e.label) {
      const mx = (f.x + t.x) / 2;
      const my = (f.y + t.y) / 2;
      const halfW = Math.max(16, (e.label.length * 8 + 12) / 2);
      expand(mx - halfW, my - 12);
      expand(mx + halfW, my + 12);
    }
  }

  const x = Math.floor(minX - padding);
  const y = Math.floor(minY - padding);
  const width = Math.max(120, Math.ceil(maxX - minX + padding * 2));
  const height = Math.max(80, Math.ceil(maxY - minY + padding * 2));
  return { x, y, width, height };
}

/**
 * 渲染整幅图形为 SVG 字符串。
 *
 * `cropToContent: true` 时根据图元实际外接矩形自动裁剪视口（用于嵌入卡片，
 * 消除画布空白）；默认（false）使用完整文档画布尺寸供全屏编辑器操作。
 */
export function renderUMLToSVG(doc: UMLDocument, options: UMLRenderOptions = {}): string {
  const theme = themeFor(Boolean(options.dark));
  const padding = options.padding ?? 0;
  const bounds = options.cropToContent
    ? computeContentBounds(doc, Math.max(16, padding || 24))
    : {
        x: 0,
        y: 0,
        width: Math.max(1, Math.round(doc.width)),
        height: Math.max(1, Math.round(doc.height)),
      };
  const includeIds = options.includeIds !== false;

  const nodes = new Map(doc.nodes.map((n) => [n.id, n]));

  const grid =
    options.grid === false || doc.showGrid === false
      ? ""
      : gridMarkup(bounds.x, bounds.y, bounds.width, bounds.height, theme);

  // 先画连线再画图形，避免线压在图形上方
  const edgeLayer = doc.edges
    .map((e) => edgeMarkup(e, nodes, theme, includeIds))
    .join("\n");
  const nodeLayer = doc.nodes
    .map((n) => shapeMarkup(n, theme, includeIds))
    .join("\n");
  const placement = options.placementPreview
    ? `<g class="uml-shape-preview" opacity="0.6">${shapeMarkup(options.placementPreview, theme, false)}</g>`
    : "";

  const svgWidth = options.cropToContent ? bounds.width : bounds.width + padding * 2;
  const svgHeight = options.cropToContent ? bounds.height : bounds.height + padding * 2;

  return `<svg class="uml-svg" xmlns="http://www.w3.org/2000/svg" viewBox="${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}" width="${svgWidth}" height="${svgHeight}" role="img" aria-label="UML 图形">
<rect class="uml-bg" x="${bounds.x}" y="${bounds.y}" width="${bounds.width}" height="${bounds.height}" fill="${esc(
    theme.background
  )}" />
${grid}
<g class="uml-edges">${edgeLayer}</g>
<g class="uml-nodes">${nodeLayer}${placement}</g>
</svg>`;
}
