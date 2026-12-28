#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(await fs.readFile(path.join(root, "package.json"), "utf8"));
const version = pkg.version;
const product = pkg.build.productName;
const versionDir = path.join(root, "released", `v${version}`);
const stagingRoot = path.join(root, ".package-staging");
const dirName = `${product}-${version}-win-x64`;
const portableName = `${product}-${version}-portable.exe`;
const [first, second] = process.argv.slice(2);

const log = (message) => console.log(`▸ ${message}`);
function git(...args) {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

const relative = (file) => path.relative(root, file).split(path.sep).join("/");
const fileStat = (file) => fs.lstat(file).catch((error) => {
  if (error.code === "ENOENT") return null;
  throw error;
});

async function digest(file) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
}

async function listFiles(directory, base = directory) {
  const found = [];
  for (const item of await fs.readdir(directory, { withFileTypes: true })) {
    const full = path.join(directory, item.name);
    if (item.isDirectory()) found.push(...await listFiles(full, base));
    else if (item.isFile()) found.push(path.relative(base, full));
    else throw new Error(`打包目录中包含非普通文件 ${full}`);
  }
  return found;
}

async function buildStage(wantDir, wantPortable) {
  await fs.mkdir(stagingRoot, { recursive: true });
  const stage = await fs.mkdtemp(path.join(stagingRoot, `v${version}-`));
  const projectDir = path.join(stage, "app");
  const electronDist = path.join(root, "node_modules", "electron", "dist");
  const tmp = path.join(stage, "tmp");
  await Promise.all([
    fs.mkdir(projectDir, { recursive: true }),
    fs.mkdir(tmp),
  ]);
  process.env.TMP = process.env.TEMP = tmp;
  if (!process.env.ELECTRON_BUILDER_CACHE) {
    const defaultCache = path.join(stagingRoot, "cache");
    await fs.mkdir(defaultCache, { recursive: true });
    await fs.writeFile(path.join(defaultCache, "package.json"), '{\n  "type": "commonjs"\n}\n');
    process.env.ELECTRON_BUILDER_CACHE = defaultCache;
  }
  if (!process.env.CI) {
    process.env.ELECTRON_BUILDER_BINARIES_MIRROR ??= "https://registry.npmmirror.com/-/binary/electron-builder-binaries/";
  }
  process.env.CSC_IDENTITY_AUTO_DISCOVERY ??= "false";

  const electronVersion = JSON.parse(await fs.readFile(path.join(root, "node_modules", "electron", "package.json"), "utf8")).version;
  const localRuntime = process.platform === "win32" && process.arch === "x64" &&
    (await fileStat(path.join(electronDist, "electron.exe")))?.isFile();
  const runNode = (script, ...args) => execFileSync(process.execPath, [path.join(root, script), ...args], {
    cwd: root, stdio: "inherit",
  });
  const commit = git("rev-parse", "--short", "HEAD");
  const status = git("status", "--porcelain");
  log(`构建 ${product} ${version} 的桌面资源`);
  runNode("node_modules/typescript/bin/tsc", "--pretty", "false");
  runNode("node_modules/vite/bin/vite.js", "build", "--logLevel", "warn", "--outDir", path.join(projectDir, "dist"));
  await Promise.all([
    fs.copyFile(path.join(root, "package.json"), path.join(projectDir, "package.json")),
    fs.cp(path.join(root, "electron"), path.join(projectDir, "electron"), { recursive: true }),
  ]);

  for (const [src, dest] of [["dist/pdf-lib.min.js", "pdf-lib.min.cjs"], ["LICENSE.md", "pdf-lib-LICENSE.md"]]) {
    await fs.copyFile(path.join(root, "node_modules", "pdf-lib", src), path.join(projectDir, "electron", dest));
  }

  // This app is type:module. Exercise the staged CommonJS bundle itself,
  // not the development dependency (which isn't in the shipped app).
  const validatePdf = `
    const { PDFDocument } = require("./electron/pdf-lib.min.cjs");
    const pages = require("./electron/paper-pages.cjs");
    (async () => {
      const doc = await PDFDocument.create();
      for (let n = 0; n < 7; n++) doc.addPage([320, 460]);
      const part = await pages.slice(Buffer.from(await doc.save()), 0);
      if (part.pages !== 7 || part.length !== 6) throw Error("PDF 读页自检失败");
      await pages.load(part.bytes, 6);
    })().catch(error => { console.error(error.message); process.exitCode = 1; });
  `;
  execFileSync(process.execPath, ["-e", validatePdf], { cwd: projectDir, stdio: "inherit" });

  const { default: builder } = await import("electron-builder");
  const { build, Platform, Arch } = builder;
  const output = path.join(stage, "directory");
  const unpacked = path.join(output, "win-unpacked");
  const shared = { electronVersion, ...(localRuntime ? { electronDist } : {}), npmRebuild: false, win: { signExecutable: false } };
  await build({
    projectDir, targets: Platform.WINDOWS.createTarget(["dir"], Arch.x64),
    config: { ...shared, directories: { output } }, publish: "never",
  });
  const exe = path.join(unpacked, `${product}.exe`);
  const asar = path.join(unpacked, "resources", "app.asar");
  if (!(await fileStat(exe))?.isFile() || !(await fileStat(asar))?.isFile()) {
    throw new Error("应用装配不完整，缺少程序或应用资源。");
  }
  if (wantPortable) {
    const portableOutput = path.join(stage, "portable");
    await build({
      projectDir, prepackaged: unpacked, targets: Platform.WINDOWS.createTarget(["portable"], Arch.x64),
      config: { ...shared, directories: { output: portableOutput } }, publish: "never",
    });
    if (!(await fileStat(path.join(portableOutput, portableName)))?.isFile()) {
      throw new Error("未生成便携版。");
    }
  }
  await fs.writeFile(path.join(stage, "READY.json"), JSON.stringify({
    version, electronVersion, wantDir, wantPortable, builtAt: new Date().toISOString(),
    gitCommit: commit, gitWorkingTreeDirty: status === null ? null : Boolean(status),
  }));
  log(`构建暂存 → ${relative(stage)}`);
  return stage;
}

async function outputDir() {
  const manifest = await fs.readFile(path.join(versionDir, "BUILD-INFO.json"), "utf8").then(JSON.parse).catch(() => null);
  const previous = manifest?.artifacts?.find((item) => item.kind === "dir")?.path;
  const entries = await fs.readdir(versionDir, { withFileTypes: true });
  const existing = [];
  for (const item of entries) {
    if (item.isDirectory() && (item.name === dirName || item.name.startsWith(dirName + "-"))) {
      const dir = path.join(versionDir, item.name);
      if ((await fileStat(path.join(dir, `${product}.exe`)))?.isFile()) existing.push(dir);
    }
  }
  const recorded = existing.find((dir) => relative(dir) === previous);
  if (recorded) return recorded;
  const canonical = path.join(versionDir, dirName);
  if (existing.includes(canonical) || existing.length === 0) return canonical;
  if (existing.length === 1) return existing[0];
  throw new Error("该版本有多个现有目录版，请在 BUILD-INFO.json 中指定要覆盖的目录。");
}

async function publishStage(stage) {
  const plan = JSON.parse(await fs.readFile(path.join(stage, "READY.json"), "utf8"));
  if (plan.version !== version) throw new Error("暂存构建的版本与 package.json 不一致。");
  await fs.mkdir(versionDir, { recursive: true });
  const targetDir = await outputDir();
  const unpacked = path.join(stage, "directory", "win-unpacked");
  const portable = path.join(stage, "portable", portableName);
  const files = plan.wantDir ? await listFiles(unpacked) : [];
  const targetPortable = path.join(versionDir, portableName);
  const manifest = {
    product, version, platform: "win32", arch: "x64", builtAt: plan.builtAt,
    gitCommit: plan.gitCommit ?? null, gitWorkingTreeDirty: plan.gitWorkingTreeDirty ?? null, electron: plan.electronVersion, artifacts: [],
  };
  const exe = path.join(targetDir, `${product}.exe`);
  const sourceExe = plan.wantDir ? path.join(unpacked, `${product}.exe`) : exe;
  if ((await fileStat(sourceExe))?.isFile()) {
    manifest.artifacts.push({ kind: "dir", path: relative(targetDir), executable: relative(exe), sha256: await digest(sourceExe) });
  }
  const portableFile = plan.wantPortable ? portable : targetPortable;
  if ((await fileStat(portableFile))?.isFile()) {
    manifest.artifacts.push({
      kind: "portable", path: relative(targetPortable), bytes: (await fs.stat(portableFile)).size, sha256: await digest(portableFile),
    });
  }

  const checkpoint = await fs.mkdtemp(path.join(stage, "publish-"));
  const manifestFile = path.join(checkpoint, "manifest.json");
  await fs.writeFile(manifestFile, JSON.stringify(manifest, null, 2) + "\n");
  const candidates = [
    ...files.map((file) => [path.join(unpacked, file), path.join(targetDir, file)]),
    ...(plan.wantPortable ? [[portable, targetPortable]] : []),
    [manifestFile, path.join(versionDir, "BUILD-INFO.json")],
  ];
  const replacements = [];
  for (const [source, target] of candidates) {
    const before = await fileStat(target);
    if (before && !before.isFile()) throw new Error(`无法覆盖非普通文件 ${relative(target)}`);
    const current = await fs.stat(source);
    if (before?.size === current.size && await digest(source) === await digest(target)) continue;
    const backup = path.join(checkpoint, `backup-${replacements.length}`);
    const incoming = path.join(checkpoint, `incoming-${replacements.length}`);
    await fs.copyFile(source, incoming);
    if (before) await fs.copyFile(target, backup);
    replacements.push({ incoming, target, backup: before ? backup : null });
  }
  const written = [];
  try {
    for (const item of replacements) {
      await fs.mkdir(path.dirname(item.target), { recursive: true });
      await fs.rename(item.incoming, item.target);
      written.push(item);
    }
  } catch (error) {
    for (const item of written.reverse()) {
      await fs.rename(item.backup ?? item.target, item.backup ? item.target : item.incoming);
    }
    if (error.code === "EPERM" || error.code === "EBUSY" || error.code === "EACCES") {
      throw new Error("发布文件正被占用。关闭 MarkWeave 后，可以用 --publish 重试同一暂存构建。", { cause: error });
    }
    throw error;
  }
  for (const artifact of manifest.artifacts) log(artifact.executable ?? artifact.path);
}

const args = process.argv.slice(2);
if (first === "--publish") {
  if (args.length !== 2 || !second.startsWith(`v${version}-`) || path.basename(second) !== second) {
    throw new Error("--publish 需要该版本在 .package-staging 下的目录名。");
  }
  await publishStage(path.join(stagingRoot, second));
} else {
  if (args.some((arg) => !["--dir", "--portable", "--all", "--stage-only"].includes(arg))) throw new Error("未知打包参数。");
  const wantDir = !args.includes("--portable") || args.includes("--dir") || args.includes("--all");
  const wantPortable = args.includes("--portable") || args.includes("--all");
  const stage = await buildStage(wantDir, wantPortable);
  if (!args.includes("--stage-only")) await publishStage(stage);
}
