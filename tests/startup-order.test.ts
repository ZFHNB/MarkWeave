import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

/**
 * 回归：模块初始化顺序。
 *
 * 曾经 DEFAULT_MINERU_SETTINGS 定义在使用点（第 3000+ 行）之后，
 * 而启动早期恢复工作区时会经由 loadSettings() 访问它，触发 TDZ：
 *   ReferenceError: Cannot access 'DEFAULT_MINERU_SETTINGS' before initialization
 * 整个应用初始化中断，表现为标签栏空白、同一文件被重复打开、
 * 未修改的文件也弹「是否保存」。
 */
describe("main.ts initialisation order", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../src/main.ts"), "utf8");
  // 源文件是 CRLF，按行切分时必须兼容，否则每行尾部带 \r，
  // 以 \b 结尾的正则会失效。
  const lines = source.split(/\r?\n/);

  /** 找到顶层 const 声明所在行号（1-based），找不到返回 -1 */
  function constLine(name: string): number {
    const idx = lines.findIndex((l) => l.startsWith(`const ${name}`));
    return idx === -1 ? -1 : idx + 1;
  }

  /** 找到启动时恢复工作区的那段代码行号 */
  function bootstrapLine(): number {
    const idx = lines.findIndex((l) => l.includes("workspaceState = behavior.restoreSession"));
    return idx === -1 ? -1 : idx + 1;
  }

  it("declares every default used during bootstrap before bootstrap runs", () => {
    const boot = bootstrapLine();
    expect(boot).toBeGreaterThan(0);

    // 这些常量会被 loadEditorBehavior / loadSettings 在启动时用到
    for (const name of ["DEFAULT_MINERU_SETTINGS"]) {
      const decl = constLine(name);
      expect(decl, `${name} 应当有顶层 const 声明`).toBeGreaterThan(0);
      expect(decl, `${name} 必须在启动逻辑之前声明，否则触发 TDZ`).toBeLessThan(boot);
    }
  });

  it("does not reference the constant before its declaration", () => {
    const decl = constLine("DEFAULT_MINERU_SETTINGS");
    const early = lines
      .slice(0, decl - 1)
      .map((line, i) => ({ line, no: i + 1 }))
      // 只看实际使用（排除注释）
      .filter(({ line }) => !line.trim().startsWith("//") && line.includes("DEFAULT_MINERU_SETTINGS"));
    expect(early, `应为空，实际命中：${JSON.stringify(early)}`).toEqual([]);
  });
});
