import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import ts from "typescript";

/**
 * 回归：模块初始化顺序与 DOM 绑定一致性。
 *
 * 曾经 DEFAULT_MINERU_SETTINGS、tabState、isSourceMode 等顶层变量定义在使用点之后，
 * 启动早期经由 syncTitle() / loadSettings() / refreshLinkableNotesCache() 访问时触发
 * TDZ（ReferenceError）或打包后读到 undefined（TypeError: Cannot read properties of undefined），
 * 导致整个应用入口中断、编辑器无法挂载。
 */
describe("main.ts initialisation order", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../src/main.ts"), "utf8");
  // 源文件是 CRLF，按行切分时必须兼容，否则每行尾部带 \r，
  // 以 \b 结尾的正则会失效。
  const lines = source.split(/\r?\n/);

  /** 找到顶层 const / let 声明所在行号（1-based），找不到返回 -1 */
  function topDeclLine(name: string): number {
    const idx = lines.findIndex((l) => l.startsWith(`const ${name}`) || l.startsWith(`let ${name}`));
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

    // 这些常量/初始值会被 loadEditorBehavior / loadSettings 在启动时用到
    for (const name of [
      "DEFAULT_MINERU_SETTINGS",
      "DEFAULT_IMAGE_ASSET_DIR",
      "currentMermaidThemePreference",
    ]) {
      const decl = topDeclLine(name);
      expect(decl, `${name} 应当有顶层声明`).toBeGreaterThan(0);
      expect(decl, `${name} 必须在启动逻辑之前声明，否则触发 TDZ`).toBeLessThan(boot);
    }
  });

  it("does not reference the constant before its declaration", () => {
    const decl = topDeclLine("DEFAULT_MINERU_SETTINGS");
    const early = lines
      .slice(0, decl - 1)
      .map((line, i) => ({ line, no: i + 1 }))
      // 只看实际使用（排除注释）
      .filter(({ line }) => !line.trim().startsWith("//") && line.includes("DEFAULT_MINERU_SETTINGS"));
    expect(early, `应为空，实际命中：${JSON.stringify(early)}`).toEqual([]);
  });

  it("has zero forward references to top-level let/const declarations (AST check)", () => {
    const sf = ts.createSourceFile("src/main.ts", source, ts.ScriptTarget.Latest, true);
    const topDecls = new Map<string, number>();

    const collectBindingNames = (name: ts.BindingName, out: Set<string>) => {
      if (ts.isIdentifier(name)) {
        out.add(name.text);
      } else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
        for (const el of name.elements) {
          if (ts.isBindingElement(el)) collectBindingNames(el.name, out);
        }
      }
    };

    for (const st of sf.statements) {
      if (ts.isVariableStatement(st)) {
        const isVar = (st.declarationList.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const)) === 0;
        if (!isVar) {
          for (const d of st.declarationList.declarations) {
            const names = new Set<string>();
            collectBindingNames(d.name, names);
            const line = sf.getLineAndCharacterOfPosition(d.getStart()).line + 1;
            for (const name of names) topDecls.set(name, line);
          }
        }
      }
    }

    const forwardRefs: Record<string, { declLine: number; uses: number[] }> = {};

    const collectStmtScopeDecls = (stmts: readonly ts.Statement[] | undefined, target: Set<string>) => {
      if (!stmts) return;
      for (const s of stmts) {
        if (ts.isVariableStatement(s)) {
          for (const d of s.declarationList.declarations) collectBindingNames(d.name, target);
        } else if (ts.isFunctionDeclaration(s) && s.name) {
          target.add(s.name.text);
        }
      }
    };

    const isInsideTypePosition = (node: ts.Node): boolean => {
      let p: ts.Node | undefined = node.parent;
      while (p) {
        if (ts.isTypeNode(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p)) {
          return true;
        }
        p = p.parent;
      }
      return false;
    };

    const walk = (node: ts.Node, scope: Set<string>) => {
      let cur = scope;
      if (
        ts.isFunctionLike(node) ||
        ts.isBlock(node) ||
        ts.isSourceFile(node) ||
        ts.isForStatement(node) ||
        ts.isForOfStatement(node) ||
        ts.isForInStatement(node) ||
        ts.isCatchClause(node)
      ) {
        cur = new Set(scope);
        if (ts.isFunctionLike(node)) {
          for (const param of node.parameters) collectBindingNames(param.name, cur);
          if ("name" in node && node.name && ts.isIdentifier(node.name)) cur.add(node.name.text);
        }
        if ((ts.isBlock(node) || ts.isSourceFile(node)) && node !== sf) {
          collectStmtScopeDecls(node.statements, cur);
        }
        if (
          (ts.isForStatement(node) || ts.isForOfStatement(node) || ts.isForInStatement(node)) &&
          node.initializer &&
          ts.isVariableDeclarationList(node.initializer)
        ) {
          for (const d of node.initializer.declarations) collectBindingNames(d.name, cur);
        }
        if (ts.isCatchClause(node) && node.variableDeclaration) {
          collectBindingNames(node.variableDeclaration.name, cur);
        }
        if (ts.isFunctionLike(node) && node.body && ts.isBlock(node.body)) {
          collectStmtScopeDecls(node.body.statements, cur);
        }
      }

      if (ts.isIdentifier(node) && !isInsideTypePosition(node)) {
        const p = node.parent;
        const isDeclOrMember =
          (ts.isVariableDeclaration(p) && p.name === node) ||
          (ts.isBindingElement(p) && p.name === node) ||
          (ts.isParameter(p) && p.name === node) ||
          (ts.isFunctionDeclaration(p) && p.name === node) ||
          (ts.isPropertyAccessExpression(p) && p.name === node) ||
          (ts.isPropertyAssignment(p) && p.name === node);

        if (!isDeclOrMember && !cur.has(node.text) && topDecls.has(node.text)) {
          const useLine = sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;
          const declLine = topDecls.get(node.text)!;
          if (useLine < declLine) {
            if (!forwardRefs[node.text]) {
              forwardRefs[node.text] = { declLine, uses: [] };
            }
            forwardRefs[node.text].uses.push(useLine);
          }
        }
      }

      ts.forEachChild(node, (child) => walk(child, cur));
    };

    walk(sf, new Set());
    expect(forwardRefs, "src/main.ts 中存在声明前引用的顶层变量，易触发启动 TDZ 崩溃").toEqual({});
  });

  it("matches every non-null top-level document.getElementById lookup to an id in app.innerHTML", () => {
    const htmlIds = new Set([...source.matchAll(/id=["']([a-zA-Z0-9_-]+)["']/g)].map((m) => m[1]));
    const lookups = [
      ...source.matchAll(/document\.getElementById\(["']([a-zA-Z0-9_-]+)["']\)(!|\s+as\s+(?!.*\|\s*null))/g),
    ].map((m) => ({
      id: m[1],
      line: source.slice(0, m.index).split(/\r?\n/).length,
    }));
    const missing = lookups.filter((x) => !htmlIds.has(x.id));
    expect(missing).toEqual([]);
  });
});
