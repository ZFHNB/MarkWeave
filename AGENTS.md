# MarkWeave 协作规约（给所有 Agent）

> 本文件约束在本仓库工作的所有 AI Agent 与开发者。
> 修改项目约定前先更新本文件并提交，不要各自另立规则。

---

## 1. 项目定位与硬约束

MarkWeave 是 Electron + Vite + TypeScript + ProseMirror 的所见即所得 Markdown 编辑器。

**不可破坏的三条底线**：

1. **Markdown 是可逆真源**。任何排版元数据都必须以标准注释语法持久化
（如 `%% {markweave_positions: ...} %%`），不得引入私有二进制格式。
新增语法时必须在 `tests/` 里补往返（round-trip）用例。
2. **Mermaid 与 UML 两套绘图互不影响**。Mermaid 走 ````mermaid` 代码块，
UML 走独立 `.uml.json` 文件引用。改其中一个不得改变另一个的序列化行为。
3. **数据安全优先于新功能**。涉及「覆盖用户内容」「删除文件」「关窗退出」的改动，
必须先确认再执行，宁可多问一句。

---

## 2. 环境与依赖

```bash
node >= 20        # 推荐 22+
npm install       # 首次
```

- 依赖目录 `node_modules/`、构建产物 `dist/`、打包输出 `released/`
均已被 `.gitignore` 排除，**不要提交**。
- 不要提交 `released/`、`.package-staging/`、`.deleted/`、`test-artifacts/`。

---

## 3. 构建与打包

### 3.1 构建（含类型检查）

```bash
npm run build
```

等价于 `tsc && vite build`。**提交前必须通过**，类型错误一律不提交。

### 3.2 打包产物规则

打包脚本：`scripts/package.mjs`。产物路径由 `package.json` 的 `version` 决定：

```
released/v<version>/MarkWeave-<version>-win-x64/    目录版（免解压，启动约 1.5s）
released/v<version>/MarkWeave-<version>-portable.exe  便携版（无要求不需要打包此版本，每次解压约 475MB，启动约 17s）
released/v<version>/BUILD-INFO.json                   构建元信息
```

命令：

```bash
npm run package           # 目录版 + 便携版
npm run package:dir       # 只出目录版（日常用，快）
npm run package:portable  # 只出便携单文件
```

### 3.3 打包前置条件（必须遵守）

1. **先关闭所有正在运行的 MarkWeave 进程**，否则输出目录被占用，**关闭进程前必须询问用户**
脚本报「无法覆盖 … 文件被占用」并退出：

  ```bash
  taskkill //IM MarkWeave.exe //F
  ```
2. 版本号**不是硬性规定**，按需递增即可。需要新的产物目录时，
直接升 `package.json` 的 `version`（建议用 `npm version <x.y.z> --no-git-tag-version`
一并同步 `package-lock.json`）后打包，**不需要改回去**；
如只想起个区分名，用 `0.4.1-fixed` 这类合法 semver 预发布号即可。
已发布/已交付的版本**不要原地覆盖**——旧产物将无法再获取；
确需覆盖时先确认用户同意。
3. 构建信息里会记录 `gitCommit` 与 `gitWorkingTreeDirty`。
工作区有未提交改动时 `gitWorkingTreeDirty: true`，这是预期行为，
但交付前应确保要发的代码已提交。
4. Windows 上 electron-builder 解压后重命名 `win-unpacked.tmp` 可能报 EPERM
（杀软占用句柄）。`scripts/package.mjs` 已内置接管逻辑，属正常现象。

---

## 4. 测试

### 4.1 单元测试

```bash
npm test            # vitest run，输出 reports/junit.xml
```

**基线：提交前必须全绿。** 当前基线为 102 个测试文件 / 1023 项用例
（随功能增加只增不减）。新增功能必须补测试，尤其是：

- Markdown 往返保真（`tests/markdown-coverage.test.ts`、
`tests/serializer-fidelity.test.ts`）
- 持久化格式（`.uml.json`、workspace localStorage）
- 纯逻辑模块（命中测试、几何计算、脏状态判定）

### 4.2 端到端测试（E2E）

```bash
# 终端 1：先起开发服务器
npm run dev

# 终端 2：跑 E2E
npm run test:e2e
```

**端口注意**：E2E 默认连 `5173`。Windows 有时会把 5108–5207 整段
保留给系统（`netsh interface ipv4 show excludedportrange protocol=tcp` 可查），
此时 5173 会 `EACCES`，需换端口：

```bash
# 终端 1
npx vite --port 3000 --host 127.0.0.1

# 终端 2
MARKWEAVE_E2E_PORT=3000 node scripts/test-e2e.mjs
```

E2E 脚本 `scripts/test-e2e.mjs` 用 Puppeteer 驱动本机 Chrome，
要求 `C:\Program Files\Google\Chrome\Application\chrome.exe` 存在。
基线为 **89 项断言全绿**。

### 4.3 桌面版冒烟（可选但推荐）

打包后用 CDP 连上去验证关键路径：

```bash
# 启动（带远程调试端口）
released/v<version>/MarkWeave-<version>-win-x64/MarkWeave.exe \
  --remote-debugging-port=9999

# 用 puppeteer.connect({ browserURL: "http://127.0.0.1:9999" }) 操作
```

至少确认：编辑器挂载、标签页恢复、图片加载、UML 预览、保存回写。

---

## 5. Git 与推送

### 5.1 提交规范

- 提交信息用英文 Conventional Commits 风格（`feat:` / `fix:` / `chore:` / `docs:`），
正文可用中文说明"为什么"。
- 提交前依次确认：`npm run build` 通过 → `npm test` 全绿 → `git status` 无意外文件。
- **不要提交 ****`released/`**。分发产物走 GitHub Releases，不进 Git 历史。
历史里一旦混入大文件（>100MB）会被 GitHub 拒绝推送，清理成本很高。

### 5.2 推送方式

本机访问 GitHub 需要走本地代理（Clash/Mihomo 等）：

```bash
export HTTPS_PROXY=http://127.0.0.1:7897
export HTTP_PROXY=http://127.0.0.1:7897
```

（代理端口见本机代理客户端设置，混合端口默认 7897。）

推送前先确认无冲突：

```bash
git fetch origin
git rev-list --count origin/main..HEAD   # 领先几个提交
git rev-list --count HEAD..origin/main   # 落后几个提交
```

落后不为 0 时先 `git pull --rebase origin main`，不要强推。

```bash
git push origin main
```

### 5.3 标签与发布

```bash
git tag -a v<version> -m "MarkWeave v<version>"
git push origin v<version>
```

标签推送会触发 CI（`.github/workflows/build.yml`），
`release` job 会构建便携版并创建 draft release。
**注意**：CI 之前因产物路径写错（在 `release/` 找 exe，实际在 `released/v<version>/`）
长期失败，已完成修复；若再次失败先看 `scripts/package.mjs` 的输出路径是否变化。

---

## 6. 代码约定

### 6.1 结构

```
src/
├── editor/        ProseMirror 内核、序列化、插件、NodeView
├── diagram/uml/   独立 UML 模块（模型 / 序列化 / 渲染 / 画布 / 编辑器）
├── drawing/       文档墨迹标注
├── ai/            AI 助手、图形生成、语义检索
├── workspace/     文档、标签页、文件操作、自动保存
├── export/        HTML / PDF / Pandoc / slides
├── platform/      主题、字体、i18n、桌面 API
└── ui/            统一对话框、菜单、命令面板
electron/          主进程、preload、原生菜单
tests/             Vitest 单元测试
scripts/           打包与验证脚本
```

### 6.2 纯逻辑优先

凡是能脱离 DOM 的规则（脏状态判定、路径解析、几何计算、序列化容错），
都抽成纯函数放独立模块并补单测。UI 层只负责组装与事件分发。

### 6.3 已知坑（务必避开）

| # | 坑 | 说明 |
| :--- | :--- | :--- |
| 1 | **TDZ 崩溃** | 启动期引用的顶层 `const` 必须声明在启动逻辑之前。函数声明会提升，`const` 不会。已有 `tests/startup-order.test.ts` 守护。 |
| 2 | **`file://` 被拦截** | 页面从 `app://markweave/` 加载，Chromium 拦截 `file://` 资源。本地图片必须走 `app://markweave/__local/<绝对路径>`，主进程处理器已实现，仅放行图片扩展名。 |
| 3 | **脏状态误报** | 判断"是否有未保存修改"必须与基线 `savedContent` 比较并归一化（CRLF、行尾空白、末尾换行），不能直接比字符串——Markdown 序列化会规范化写法。见 `src/workspace/dirty-state.ts`。 |
| 4 | **Mermaid 主题** | MarkdownIt 的 `breaks`/`linkify` 构造时固定，改配置必须重建实例（`serializer/markdown.ts` 有 parser 缓存）。 |
| 5 | **设置面板说明文字** | 不能给动态更新的元素加 `.ty-settings-desc` 类——`ui/settings-tooltip.ts` 会把它整个移走塞进问号提示。 |
| 6 | **原生菜单抢键** | Electron 菜单 accelerator 优先于渲染层 keymap。`CmdOrCtrl+Shift+<字母>` 在编辑器里再绑也不会触发。 |
| 7 | **源码模式** | textarea 模式下 ProseMirror 文档是旧的，导出/统计必须走 `documentForExport()` 或 `sourceEditor.value`。 |
| 8 | **快照轮转** | 自动保存每次写盘都会轮转历史槽位，导致历史版本被"上一毫秒"挤掉。已加会话级守卫（`archivedThisSession`），改动相关逻辑时注意保留。 |

### 6.4 删除文件

删除任何文件/目录必须用 `file-deleter` 技能（移入 `.deleted/` 可恢复），
不要用 `rm`/`rmdir`。

---

## 7. 提交前自检清单

- [ ] 

1. [ ] `npm run build` 通过（含 tsc）
2. [ ] `npm test` 全绿（不低于当前基线）

- [ ] 新增功能有对应测试

1. [ ] `git status` 无 `released/`、无临时调试文件

- [ ] 提交信息符合 Conventional Commits

1. [ ] 推送前 `git fetch` 并确认无落后
2. [ ] 推送走代理（`HTTPS_PROXY=http://127.0.0.1:7897`）
