import { describe, expect, it } from "vitest";
import { schema } from "../src/editor/schema";
import { markdownToDoc } from "../src/editor/serializer/markdown";
import { projectInkStroke } from "../src/drawing/document-ink-geometry";
import { inkBlockSignature, type MwInkSegment } from "../src/drawing/document-ink";

/**
 * 回归：墨迹锚点的「容错投影」。
 *
 * 输入法组字期间 ProseMirror 文档里会临时插入未提交文字，块的签名随之改变。
 * 早期实现用严格签名相等判定锚点，导致整笔笔迹被判为失配而不绘制 ——
 * 用户看到的是「一打字墨迹就消失，提交后又回来」。
 *
 * 现在按序号优先、签名兜底、签名变了仍按序号渲染。下面用纯函数模拟
 * overlay.resolveAnchor 的同一套规则，确保行为不被改坏。
 */
function resolveAnchor(
  segment: MwInkSegment,
  signatures: string[]
): number | null {
  const blockCount = signatures.length;
  if (!blockCount) return null;
  const index = segment.block;
  if (index >= 0 && index < blockCount && signatures[index] === segment.signature) return index;
  if (segment.signature) {
    for (let i = 0; i < blockCount; i++) {
      if (signatures[i] === segment.signature) return i;
    }
  }
  if (index >= 0 && index < blockCount) return index;
  return index < 0 ? 0 : blockCount - 1;
}

function sigs(doc: ReturnType<typeof markdownToDoc>): string[] {
  const out: string[] = [];
  doc.forEach((node) => out.push(inkBlockSignature(node)));
  return out;
}

describe("墨迹锚点容错投影", () => {
  it("签名未变时按序号精确命中", () => {
    const doc = markdownToDoc("甲。\n\n乙。\n\n丙。", schema);
    const signatures = sigs(doc);
    const segment: MwInkSegment = { block: 1, signature: signatures[1], points: [{ x: 1, y: 1, pressure: 0.5 }] };
    expect(resolveAnchor(segment, signatures)).toBe(1);
  });

  it("签名改变（例如组字/局部编辑）时仍按原序号渲染，不返回 null", () => {
    const before = sigs(markdownToDoc("甲。\n\n乙。\n\n丙。", schema));
    const during = sigs(markdownToDoc("甲。\n\n乙nǐ。\n\n丙。", schema)); // 组字中的临时文字
    expect(during[1]).not.toBe(before[1]);
    const segment: MwInkSegment = { block: 1, signature: before[1], points: [{ x: 1, y: 1, pressure: 0.5 }] };
    expect(resolveAnchor(segment, during)).toBe(1);
  });

  it("段落被插入后，靠签名跟随到新位置", () => {
    const before = sigs(markdownToDoc("甲。\n\n乙。\n\n丙。", schema));
    const shifted = sigs(markdownToDoc("新插入。\n\n甲。\n\n乙。\n\n丙。", schema));
    const segment: MwInkSegment = { block: 1, signature: before[1], points: [{ x: 1, y: 1, pressure: 0.5 }] };
    expect(resolveAnchor(segment, shifted)).toBe(2);
  });

  it("序号越界时钳到最近的块而不是丢弃", () => {
    const signatures = sigs(markdownToDoc("甲。\n\n乙。", schema));
    const segment: MwInkSegment = { block: 9, signature: "paragraph:gone", points: [{ x: 1, y: 1, pressure: 0.5 }] };
    expect(resolveAnchor(segment, signatures)).toBe(signatures.length - 1);
    const negative: MwInkSegment = { block: -3, signature: "paragraph:gone", points: [{ x: 1, y: 1, pressure: 0.5 }] };
    expect(resolveAnchor(negative, signatures)).toBe(0);
  });

  it("投影始终产出一条连续路径（组字期间不会整笔消失）", () => {
    const before = sigs(markdownToDoc("甲。\n\n乙。\n\n丙。", schema));
    const during = sigs(markdownToDoc("甲。\n\n乙nǐ。\n\n丙。", schema));
    const stroke = {
      segments: [
        { block: 1, signature: before[1], points: [{ x: 0, y: 0, pressure: 0.5 }, { x: 10, y: 4, pressure: 0.5 }] },
      ],
    };
    const paths = projectInkStroke(stroke, (segment) => {
      const block = resolveAnchor(segment, during);
      return block === null ? null : { x: 100 + block * 50, y: 200 + block * 30 };
    });
    expect(paths).toHaveLength(1);
    expect(paths[0]).toHaveLength(2);
  });
});
