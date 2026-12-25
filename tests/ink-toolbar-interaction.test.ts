import { describe, expect, it } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

/**
 * 回归：两处很容易被"顺手改回去"的交互细节。
 *
 * 1) 工具按钮不能设 draggable=true。
 *    原生 HTML5 drag 会抢走鼠标手势——pointermove 序列被打断、pointerup 被吞，
 *    表现为「工具拖不动，单击也没反应」。排序统一走 Pointer Events。
 *
 * 2) 绘图模式下 Ctrl+Z 必须在 overlay 层兜底。
 *    绘图时焦点常在工具栏按钮或画布上，ProseMirror 的 keymap 只监听自己的 DOM，
 *    收不到按键，撤销就失效了。
 */
describe("绘图工具栏交互约束", () => {
  const toolsSrc = read("src/editor/document-ink-tools.ts");

  it("工具按钮显式关闭原生 HTML5 拖拽", () => {
    expect(toolsSrc).toContain("button.draggable = false");
    // 不允许再出现开启的写法
    expect(toolsSrc).not.toMatch(/draggable\s*=\s*true/);
  });

  it("排序使用 Pointer Events（而非 drag/drop）", () => {
    expect(toolsSrc).toContain("onReorderMove");
    expect(toolsSrc).toContain("onReorderEnd");
    expect(toolsSrc).not.toContain('addEventListener("dragstart"');
    expect(toolsSrc).not.toContain('addEventListener("drop"');
  });
});

describe("绘图模式下的撤销兜底", () => {
  const overlaySrc = read("src/editor/document-ink-overlay.ts");

  it("overlay 的 keyDown 处理 Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y", () => {
    expect(overlaySrc).toContain("applyHistory");
    // 同时覆盖 z 与 y
    expect(overlaySrc).toMatch(/key === "z" \|\| key === "y"/);
    // 重做要识别 Shift
    expect(overlaySrc).toContain("event.shiftKey");
  });

  it("编辑器把历史命令注入 overlay", () => {
    const editorSrc = read("src/editor/index.ts");
    expect(editorSrc).toMatch(/\(redo\) => this\.applyHistory\(redo\)/);
  });

  it("不会在输入框内拦截撤销（避免破坏原生输入历史）", () => {
    expect(overlaySrc).toMatch(/input, select, textarea/);
  });
});
