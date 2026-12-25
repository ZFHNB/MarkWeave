"use strict";

const { app, BrowserWindow, protocol, ipcMain, dialog, shell, Menu, safeStorage, clipboard, nativeImage } = require("electron");
const path = require("path");
const fs = require("fs");
const os = require("os");
const { execFile } = require("child_process");
const { buildMenuTemplate } = require("./menu.cjs");
const { saveDocumentFile, saveTranslation } = require("./document-save.cjs");
const { readInkCompanion, renameDocumentWithInk } = require("./document-ink-storage.cjs");
const { loadStorageConfigSync, normalizeBindingPath, saveStorageConfig } = require("./storage-config.cjs");
const {
  buildMineruLocalArgs,
  extractMineruZip,
  readLocalMineruOutput,
  saveMineruOutput,
} = require("./mineru-output.cjs");
const { embeddingModels } = require("./embedding-models.cjs");
const { registerModelHandlers } = require("./model-ipc.cjs");
const { migrateLegacyData } = require("./migrate-user-data.cjs");

/**
 * 数据目录策略。
 *
 * - 便携版（有 PORTABLE_EXECUTABLE_DIR）：数据跟着 exe 走，
 *   方便整个文件夹拷到 U 盘继续用。
 * - 目录版：用系统标准位置（Windows 是 %APPDATA%/MarkWeave）。
 *   早期版本把数据放在 exe 旁边，结果每次重新打包（整个产物目录被删掉重建）
 *   都会连配置和 API Key 一起丢掉。改到系统目录后，重新打包、升级版本都不受影响。
 *
 * 旧布局的数据会在首次启动时自动迁移过来。
 */
function configureUserData() {
  if (!app.isPackaged) return;

  const portableRoot = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableRoot) {
    const dataDir = path.join(portableRoot, "MarkWeaveData");
    try {
      fs.mkdirSync(dataDir, { recursive: true });
    } catch (err) {
      console.error("Failed to create portable data directory:", err);
    }
    app.setPath("userData", dataDir);
    return;
  }

  // 目录版：保持系统默认位置，不覆盖 app.setPath("userData")

  // 兼容旧布局：exe 旁边如果还有 MarkWeaveData，把内容搬过来
  const legacyDir = path.join(path.dirname(app.getPath("exe")), "MarkWeaveData");
  const currentDir = app.getPath("userData");
  try {
    migrateLegacyData(legacyDir, currentDir);
  } catch (err) {
    console.error("Migrating legacy data failed:", err);
  }
}


configureUserData();
registerModelHandlers({ ipcMain, app, safeStorage });
const serveEmbeddingAsset = embeddingModels({ app, shell, ipcMain });

// Register custom privileged scheme
protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

let mainWindow = null;
let currentLanguage = "zh";
const useWindowOverlay = process.platform === "win32";
function titleBarOptions(dark) {
  return {
    height: 36,
    color: dark ? "#1a1c1f" : "#f2f5f7",
    symbolColor: dark ? "#dce1e7" : "#324257",
  };
}
/** 渲染层确认可以关闭后置为 true，避免 close 事件重复拦截 */
let allowClose = false;

function normalizeLanguage(lang) {
  if (typeof lang === "string" && lang.toLowerCase() === "en") {
    return "en";
  }
  return "zh";
}

function applyApplicationMenu() {
  const isDev = Boolean(process.env.MARKWEAVE_DEV_URL || !app.isPackaged);
  const menuTemplate = buildMenuTemplate((action) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("menu:action", action);
    }
  }, { isDev, language: currentLanguage });
  const menu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(menu);
  if (useWindowOverlay && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setMenuBarVisibility(false);
  }
  return menu;
}

let pendingLaunchTarget = null;

function findTargetFilePath(args) {
  if (!Array.isArray(args)) return null;
  for (const arg of args) {
    if (typeof arg === "string" && !arg.startsWith("-")) {
      if (/\.(?:md|markdown|mw|txt|pdf)$/i.test(arg)) {
        return path.resolve(arg);
      }
    }
  }
  return null;
}

/** 解析命令行启动参数：同时支持直接传入工作区文件夹路径或单个文档路径 */
function findLaunchTarget(args) {
  if (!Array.isArray(args)) return null;
  const appPathNormalized = !app.isPackaged ? path.resolve(app.getAppPath()).toLowerCase() : "";
  for (const arg of args) {
    if (typeof arg !== "string" || !arg.trim() || arg.startsWith("-")) continue;
    // 开发模式下 electron . / electron <app-dir> 会把应用根目录作为首参传入，跳过它
    if (!app.isPackaged && (arg === "." || arg === "./" || arg === ".\\" || path.resolve(arg).toLowerCase() === appPathNormalized)) {
      continue;
    }
    const resolved = path.resolve(arg);
    try {
      const stat = fs.statSync(resolved);
      if (stat.isDirectory()) {
        return { type: "folder", path: resolved };
      }
      if (stat.isFile()) {
        if (/\.(?:md|markdown|mw|txt|pdf)$/i.test(resolved)) {
          return { type: "file", path: resolved };
        }
      }
    } catch {
      if (/\.(?:md|markdown|mw|txt|pdf)$/i.test(arg)) {
        return { type: "file", path: resolved };
      }
    }
  }
  return null;
}

function dispatchLaunchTarget(target) {
  if (!target || !mainWindow || mainWindow.isDestroyed()) return;
  if (target.type === "folder") {
    mainWindow.webContents.send("workspace:open-dir", target.path);
  } else if (target.type === "file") {
    mainWindow.webContents.send("file:open-path", target.path);
  }
}

const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on("second-instance", (_event, commandLine) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      const target = findLaunchTarget(commandLine.slice(1));
      if (target) {
        pendingLaunchTarget = target;
        dispatchLaunchTarget(target);
      } else {
        const filePath = findTargetFilePath(commandLine);
        if (filePath) mainWindow.webContents.send("file:open-path", filePath);
      }
    }
  });

  app.whenReady().then(() => {
    // Register protocol handler for app://markweave/<path>
    protocol.handle("app", async (request) => {
      try {
        const url = new URL(request.url);
        if (url.hostname !== "markweave") {
          return new Response("Not Found", { status: 404 });
        }

        const decodedPath = decodeURIComponent(url.pathname).replace(/^\/+/, "");
        if (decodedPath.startsWith("__embedding/")) {
          return serveEmbeddingAsset(decodedPath.slice("__embedding/".length), request.method);
        }

        // app://markweave/__local/<绝对路径> —— 读取本地图片和 PDF。
        //
        // 页面从 app:// 加载，Chromium 会拦截它对 file:// 的请求，
        // 文档里的相对路径图片因此全部加载失败。这里复用同一个协议，
        // 用 __local/ 前缀区分"打包资源"与"磁盘文件"。
        // 只放行编辑器和原文预览所需的格式。
        if (decodedPath.startsWith("__local/")) {
          const LOCAL_MIME = {
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".gif": "image/gif",
            ".webp": "image/webp",
            ".svg": "image/svg+xml",
            ".bmp": "image/bmp",
            ".avif": "image/avif",
            ".ico": "image/x-icon",
            ".pdf": "application/pdf",
          };
          let localPath = decodedPath.slice("__local/".length);
          // 去掉盘符前的多余斜杠：/D:/x → D:/x
          localPath = localPath.replace(/^\/+(?=[a-z]:\/)/i, "");
          if (!path.isAbsolute(localPath)) return new Response("Forbidden", { status: 403 });
          const ext = path.extname(localPath).toLowerCase();
          const mime = LOCAL_MIME[ext];
          if (!mime) return new Response("Unsupported Media Type", { status: 415 });

          try {
            const data = await fs.promises.readFile(localPath);
            return new Response(data, {
              status: 200,
              headers: {
                "Content-Type": mime,
                "X-Content-Type-Options": "nosniff",
                "Cache-Control": ext === ".pdf" ? "no-cache" : "max-age=60",
                ...(ext === ".svg" ? { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox" } : {}),
              },
            });
          } catch (err) {
            console.error("[app:local] 读取失败:", localPath, err && err.code);
            return new Response("Not Found", { status: 404 });
          }
        }
        const relativePath = path.normalize(decodedPath || "index.html");

        if (relativePath.startsWith("..") || path.isAbsolute(relativePath)) {
          return new Response("Forbidden", { status: 403 });
        }

        const distDir = path.resolve(__dirname, "..", "dist");
        const filePath = path.resolve(distDir, relativePath);

        if (!filePath.startsWith(distDir + path.sep) && filePath !== distDir) {
          return new Response("Forbidden", { status: 403 });
        }

        const data = await fs.promises.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        const mimeTypes = {
          ".html": "text/html; charset=utf-8",
          ".js": "text/javascript; charset=utf-8",
          ".mjs": "text/javascript; charset=utf-8",
          ".css": "text/css; charset=utf-8",
          ".json": "application/json; charset=utf-8",
          ".svg": "image/svg+xml",
          ".png": "image/png",
          ".jpg": "image/jpeg",
          ".jpeg": "image/jpeg",
          ".woff2": "font/woff2",
          ".wasm": "application/wasm",
          ".map": "application/json; charset=utf-8"
        };
        const contentType = mimeTypes[ext] || "application/octet-stream";

        return new Response(data, {
          status: 200,
          headers: {
            "Content-Type": contentType
          }
        });
      } catch (err) {
        if (err && err.code === "ENOENT") {
          return new Response("Not Found", { status: 404 });
        }
        return new Response("Internal Server Error", { status: 500 });
      }
    });

    createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });
}

function createWindow() {
  const icon = path.join(__dirname, app.isPackaged ? "../dist" : "../public", "markweave-icon.png");
  mainWindow = new BrowserWindow({
    icon,
    width: 1280,
    height: 900,
    minWidth: 900,
    minHeight: 600,
    show: false,
    ...(useWindowOverlay ? {
      titleBarStyle: "hidden",
      titleBarOverlay: titleBarOptions(false),
      autoHideMenuBar: true,
    } : {}),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      plugins: true
    }
  });

  applyApplicationMenu();

  mainWindow.once("ready-to-show", () => {
    mainWindow.show();
  });

  /**
   * 关窗前先让渲染层检查未保存修改：
   * 渲染层完成保存（或用户选择不保存）后回发 app:close-confirmed。
   */
  mainWindow.on("close", (event) => {
    if (allowClose) return;
    event.preventDefault();
    mainWindow.webContents.send("app:close-requested");
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (/^https?:\/\//i.test(url)) {
      event.preventDefault();
      shell.openExternal(url);
    }
  });

  const devUrl = process.env.MARKWEAVE_DEV_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadURL("app://markweave/index.html");
  }

  const initialTarget = findLaunchTarget(process.argv.slice(1));
  if (initialTarget) {
    pendingLaunchTarget = initialTarget;
    mainWindow.webContents.once("did-finish-load", () => {
      dispatchLaunchTarget(initialTarget);
    });
  } else {
    const initialFilePath = findTargetFilePath(process.argv.slice(1));
    if (initialFilePath) {
      pendingLaunchTarget = { type: "file", path: initialFilePath };
      mainWindow.webContents.once("did-finish-load", () => {
        mainWindow.webContents.send("file:open-path", initialFilePath);
      });
    }
  }
}

ipcMain.handle("workspace:get-launch-target", async () => {
  const target = pendingLaunchTarget;
  pendingLaunchTarget = null;
  return target;
});

// IPC Handlers
ipcMain.handle("file:open-dialog", async (_event, options) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: options?.literature ? "导入文献并翻译" : "打开文件",
    filters: options?.literature ? [{ name: "Markdown / PDF", extensions: ["md", "markdown", "mdown", "mkd", "pdf"] }]
      : options?.pdfOnly ? [{ name: "PDF 文件", extensions: ["pdf"] }] : [
      { name: "MarkWeave / Markdown / 文本 / PDF", extensions: ["mw", "md", "markdown", "mdown", "mkd", "txt", "pdf"] },
      { name: "MarkWeave 文档", extensions: ["mw"] },
      { name: "Markdown 文件", extensions: ["md", "markdown", "mdown", "mkd"] },
      { name: "PDF 文件", extensions: ["pdf"] },
      { name: "所有文件", extensions: ["*"] }
    ],
    properties: ["openFile"]
  });

  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return null;
  }

  const selectedPath = result.filePaths[0];
  try {
    const content = MARKDOWN_EXTENSIONS.has(path.extname(selectedPath).toLowerCase())
      ? await fs.promises.readFile(selectedPath, "utf8")
      : "";
    return { path: selectedPath, content };
  } catch (err) {
    console.error("Failed to read opened file:", err);
    return null;
  }
});

let lastDocumentSaveDirectory;
let cachedStorageConfig = null;

function getStorageConfig() {
  if (!cachedStorageConfig) {
    cachedStorageConfig = loadStorageConfigSync(app.getPath("userData"));
  }
  return cachedStorageConfig;
}

ipcMain.handle("storage:get-config", async () => getStorageConfig());

ipcMain.handle("storage:set-config", async (_event, patch) => {
  cachedStorageConfig = await saveStorageConfig(app.getPath("userData"), patch || {});
  return cachedStorageConfig;
});

ipcMain.handle("storage:open-dir", async (_event, targetDir) => {
  const cfg = getStorageConfig();
  const dir = typeof targetDir === "string" && path.isAbsolute(targetDir.trim())
    ? path.normalize(targetDir.trim())
    : cfg.backupDir;
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    await shell.openPath(dir);
    return { ok: true, path: dir };
  } catch (err) {
    console.error("打开存储目录失败:", err);
    return { ok: false, path: null };
  }
});

ipcMain.handle("file:save", async (_event, payload) => {
  if (!payload) return null;
  try {
    const cfg = getStorageConfig();
    const result = await saveDocumentFile(
      {
        ...payload,
        defaultDirectory: payload.defaultDirectory ?? lastDocumentSaveDirectory,
      },
      (options) => dialog.showSaveDialog(mainWindow, options),
      app.getPath("documents"),
      { defaultMwDir: cfg.defaultMwDir, backupDir: cfg.backupDir }
    );
    if (result && !payload.path && payload.format !== "mw") {
      lastDocumentSaveDirectory = path.dirname(result.path);
    }
    return result;
  } catch (err) {
    console.error("Failed to save file:", err);
    return null;
  }
});

ipcMain.handle("file:save-translation", (_event, payload) =>
  saveTranslation(payload, options => dialog.showSaveDialog(mainWindow, options)));

ipcMain.handle("file:read", async (_event, targetPath, maxBytes) => {
  if (!targetPath || typeof targetPath !== "string") return null;
  try {
    if (maxBytes !== undefined) {
      if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 1024 * 1024) return null;
      const file = await fs.promises.open(targetPath, "r");
      try {
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > maxBytes) return null;
        const buffer = Buffer.alloc(stat.size + 1);
        const { bytesRead } = await file.read(buffer);
        if (bytesRead !== stat.size) return null;
        return { path: targetPath, content: buffer.toString("utf8", 0, bytesRead) };
      } finally {
        await file.close();
      }
    }
    const content = await fs.promises.readFile(targetPath, "utf8");
    return { path: targetPath, content };
  } catch (err) {
    console.error("Failed to read file:", err);
    return null;
  }
});

ipcMain.handle("file:read-ink-companion", async (_event, targetPath) => {
  const cfg = getStorageConfig();
  return readInkCompanion(targetPath, { backupDir: cfg.backupDir });
});

const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown", ".mdown", ".mkd", ".txt", ".mw"]);

/**
 * 把本地图片读成 data URL（二进制安全）。
 * 独立 HTML 导出要把图片内联进去，按 utf8 读文本会损坏 PNG/JPEG。
 */
ipcMain.handle("file:read-image", async (_event, targetPath) => {
  if (!targetPath || typeof targetPath !== "string") return null;
  const MIME = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".bmp": "image/bmp",
    ".avif": "image/avif",
  };
  const mime = MIME[path.extname(targetPath).toLowerCase()];
  if (!mime) return null;
  try {
    const buffer = await fs.promises.readFile(targetPath);
    // 单图超过 20MB 就不再内联，避免导出文件失控
    if (buffer.length > 20 * 1024 * 1024) return null;
    return { dataUrl: `data:${mime};base64,${buffer.toString("base64")}` };
  } catch (err) {
    console.error("Failed to read image:", err);
    return null;
  }
});

/**
 * 把图片写入系统剪贴板。
 *
 * 支持两路输入：
 * - dataUrl：粘贴得到的图片（内存里只有 base64）
 * - path：磁盘上的图片文件
 *
 * 注意 Electron 44 的 clipboard 是异步 API（write(List<ClipboardItem>)），
 * 旧版的 writeImage/readImage 已移除。这里优先用新 API，旧版本才回退。
 */
ipcMain.handle("image:copy", async (_event, payload) => {
  try {
    let buffer = null;
    let mime = "image/png";
    if (payload && typeof payload.dataUrl === "string") {
      const m = /^data:([^;]+);base64,(.+)$/i.exec(payload.dataUrl);
      if (m) {
        mime = m[1].toLowerCase();
        buffer = Buffer.from(m[2], "base64");
      }
    } else if (payload && typeof payload.path === "string") {
      buffer = await fs.promises.readFile(payload.path);
      const ext = path.extname(payload.path).toLowerCase();
      const MIME = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".gif": "image/gif",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
        ".bmp": "image/bmp",
      };
      mime = MIME[ext] || "image/png";
    }
    if (!buffer) return { ok: false, error: "no-image-data" };

    const image = nativeImage.createFromBuffer(buffer);
    if (image.isEmpty()) return { ok: false, error: "unsupported-format" };

    const electron = require("electron");
    const clip = electron.clipboard || clipboard;

    // Electron 44 起 clipboard 换成 W3C 风格异步 API：
    //   await clipboard.write([new ClipboardItem({ "image/png": blob })])
    // 旧的 writeImage/readImage 已移除。
    if (clip && typeof clip.write === "function" && typeof electron.ClipboardItem === "function") {
      // 统一转成 PNG，避免某些格式（如 svg）系统剪贴板不认
      const png = image.toPNG();
      const blob = new Blob([png], { type: "image/png" });
      const item = new electron.ClipboardItem({ "image/png": blob });
      await clip.write([item]);

      // 回读确认系统确实接收了图片
      if (typeof clip.read === "function") {
        const items = await clip.read();
        const hasImage =
          Array.isArray(items) &&
          items.length > 0 &&
          items.some((entry) =>
            Array.isArray(entry.types) ? entry.types.some((t) => t.startsWith("image/")) : false
          );
        if (!hasImage) return { ok: false, error: "clipboard-rejected" };
      }
      return { ok: true };
    }

    // 旧版同步 API 回退
    if (typeof clip?.writeImage === "function") {
      clip.writeImage(image);
      return { ok: true };
    }

    return { ok: false, error: "clipboard-unavailable" };
  } catch (err) {
    console.error("Failed to copy image:", err);
    return { ok: false, error: err?.code || "copy-failed" };
  }
});

/**
 * 图片另存为：弹保存对话框，把 dataUrl 或磁盘文件写到用户选定的位置。
 */
ipcMain.handle("image:save-as", async (_event, payload) => {
  if (!payload) return { ok: false, error: "invalid-payload" };
  const suggested = typeof payload.suggestedName === "string" ? payload.suggestedName : "image.png";
  const ext = (path.extname(suggested).replace(".", "") || "png").toLowerCase();

  const picked = await dialog.showSaveDialog(mainWindow, {
    title: "图片另存为",
    defaultPath: path.join(app.getPath("documents"), suggested),
    filters: [{ name: "图片", extensions: [ext, "png", "jpg", "webp", "svg"] }],
  });
  if (picked.canceled || !picked.filePath) return { ok: false, canceled: true };

  try {
    let buffer = null;
    if (typeof payload.dataUrl === "string") {
      const m = /^data:[^;]+;base64,(.+)$/i.exec(payload.dataUrl);
      if (m) buffer = Buffer.from(m[1], "base64");
    } else if (typeof payload.path === "string") {
      buffer = await fs.promises.readFile(payload.path);
    }
    if (!buffer) return { ok: false, error: "no-image-data" };

    await fs.promises.mkdir(path.dirname(picked.filePath), { recursive: true });
    await fs.promises.writeFile(picked.filePath, buffer);
    return { ok: true, path: picked.filePath };
  } catch (err) {
    console.error("Failed to save image:", err);
    return { ok: false, error: err?.code || "write-failed" };
  }
});

async function listMarkdownFiles(rootDir, currentDir = rootDir, depth = 0, out = []) {
  if (depth > 12 || out.length >= 2000) return out;
  let entries;
  try {
    entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
  } catch {
    return out;
  }

  for (const entry of entries) {
    if (out.length >= 2000) break;
    if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      await listMarkdownFiles(rootDir, fullPath, depth + 1, out);
    } else if (entry.isFile() && MARKDOWN_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      const relative = path.relative(rootDir, fullPath).replace(/\\/g, "/");
      let stat = null;
      try {
        stat = await fs.promises.stat(fullPath);
      } catch {
        continue;
      }
      out.push({
        name: entry.name,
        path: fullPath,
        relativePath: relative,
        size: stat?.size,
        mtime: stat?.mtimeMs,
      });
    }
  }
  return out;
}

ipcMain.handle("workspace:open-folder", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "Open Folder",
    properties: ["openDirectory"],
  });
  if (result.canceled || !result.filePaths?.length) return null;
  const root = result.filePaths[0];
  const files = await listMarkdownFiles(root);
  return { root, files };
});

ipcMain.handle("workspace:list-files", async (_event, rootDir) => {
  if (!rootDir || typeof rootDir !== "string") return null;
  const files = await listMarkdownFiles(rootDir);
  return { root: rootDir, files };
});

let workspaceWatcher;
let workspaceWatchTimer;

function stopWorkspaceWatch() {
  workspaceWatcher?.close();
  workspaceWatcher = undefined;
  clearTimeout(workspaceWatchTimer);
}

app.on("before-quit", stopWorkspaceWatch);

ipcMain.handle("workspace:watch", ({ sender }, root) => {
  stopWorkspaceWatch();
  if (!root || typeof root !== "string" || !path.isAbsolute(root)) return false;

  const pendingPaths = new Set();
  const notify = (stopped = false) => {
    if (!sender.isDestroyed()) sender.send("workspace:changed", { root, paths: [...pendingPaths], stopped });
    pendingPaths.clear();
  };
  try {
    const watcher = fs.watch(root, { recursive: true }, (event, filename) => {
      const parts = filename?.split(/[\\/]/) ?? [];
      if (parts.some((part) => part.startsWith(".") || part === "node_modules")) return;
      if (filename && event === "change" && !MARKDOWN_EXTENSIONS.has(path.extname(filename).toLowerCase())) return;
      if (filename) pendingPaths.add(path.join(root, filename));
      clearTimeout(workspaceWatchTimer);
      workspaceWatchTimer = setTimeout(() => notify(), 250);
    });
    workspaceWatcher = watcher;
    watcher.on("error", () => {
      if (workspaceWatcher !== watcher) return;
      stopWorkspaceWatch();
      notify(true);
    });
    return true;
  } catch {
    return false;
  }
});

ipcMain.handle("file:write", async (_event, payload) => {
  if (!payload || typeof payload.path !== "string") return null;
  try {
    await fs.promises.mkdir(path.dirname(payload.path), { recursive: true });
    await fs.promises.writeFile(payload.path, payload.content ?? "", "utf8");
    return { path: payload.path };
  } catch (err) {
    console.error("Failed to write file:", err);
    return { path: null, error: err && err.code ? String(err.code) : String(err?.message || "WRITE_FAILED") };
  }
});

/**
 * 把图片写入文档旁的附件目录，供 Markdown 使用相对路径引用。
 *
 * 剪贴板里拿到的图片没有文件名，所以由渲染层传 dataUrl + 期望文件名；
 * 同名文件自动加 -1/-2 后缀，绝不覆盖用户已有图片。
 * 目录建不出来时返回 error，渲染层退回 data URL 内联。
 */
ipcMain.handle("file:save-image", async (_event, payload) => {
  if (!payload || typeof payload.directory !== "string" || typeof payload.dataUrl !== "string") {
    return { ok: false, error: "invalid-payload" };
  }

  const match = /^data:([^;,]+);base64,(.+)$/i.exec(payload.dataUrl);
  if (!match) return { ok: false, error: "unsupported-data-url" };

  const mime = match[1].toLowerCase();
  const MIME_EXT = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "image/bmp": "bmp",
    "image/avif": "avif",
  };
  const ext = MIME_EXT[mime];
  if (!ext) return { ok: false, error: "unsupported-mime" };

  const rawName = typeof payload.name === "string" ? payload.name : "image";
  const base = path
    .basename(rawName, path.extname(rawName))
    .replace(/[\\/:*?"<>|]/g, "-")
    .trim() || "image";

  try {
    await fs.promises.mkdir(payload.directory, { recursive: true });

    let target = null;
    // 后缀递增直到找到不存在的文件名（wx 兜底，避免并发覆盖）
    for (let i = 1; i <= 999; i++) {
      const name = i === 1 ? `${base}.${ext}` : `${base}-${i}.${ext}`;
      const candidate = path.join(payload.directory, name);
      try {
        await fs.promises.writeFile(candidate, Buffer.from(match[2], "base64"), {
          flag: "wx",
        });
        target = candidate;
        break;
      } catch (err) {
        if (err && err.code === "EEXIST") continue;
        throw err;
      }
    }
    if (!target) return { ok: false, error: "too-many-duplicates" };

    const stat = await fs.promises.stat(target);
    return { ok: true, path: target, bytes: stat.size };
  } catch (err) {
    console.error("Failed to save image:", err);
    return { ok: false, error: err?.code || "write-failed" };
  }
});

ipcMain.handle("file:create", async (_event, payload) => {
  if (!payload || typeof payload.path !== "string") return null;
  try {
    await fs.promises.mkdir(path.dirname(payload.path), { recursive: true });
    await fs.promises.writeFile(payload.path, payload.content ?? "", {
      encoding: "utf8",
      flag: "wx",
    });
    return { path: payload.path };
  } catch (err) {
    console.error("Failed to create file:", err);
    return { error: err?.code || "unknown" };
  }
});

ipcMain.handle("file:create-folder", async (_event, targetPath) => {
  if (!targetPath || typeof targetPath !== "string") return null;
  try {
    await fs.promises.mkdir(targetPath, { recursive: false });
    return { path: targetPath };
  } catch (err) {
    console.error("Failed to create folder:", err);
    return { error: err?.code || "unknown" };
  }
});

ipcMain.handle("file:rename", async (_event, payload) => {
  if (!payload || typeof payload.from !== "string" || typeof payload.to !== "string") {
    return null;
  }
  try {
    const cfg = getStorageConfig();
    await renameDocumentWithInk(payload.from, payload.to, { backupDir: cfg.backupDir });
    return { path: payload.to };
  } catch (err) {
    if (err?.code === "EEXIST") return { error: "目标文件已存在" };
    console.error("Failed to rename:", err);
    return { error: err?.code || "unknown" };
  }
});

ipcMain.handle("file:trash", async (_event, targetPath) => {
  if (!targetPath || typeof targetPath !== "string") return null;
  try {
    await shell.trashItem(targetPath);
    return { path: targetPath };
  } catch (err) {
    console.error("Failed to trash item:", err);
    return { error: err?.code || "unknown" };
  }
});

/**
 * 使用 Electron 的 printToPDF 导出 PDF：不会弹出打印对话框，
 * 支持纸张、方向、页边距与背景色。
 */
/**
 * Pandoc 桥：把 Markdown 转成 docx / epub 等格式。
 *
 * 只调用系统已安装的 pandoc，不做任何下载或安装。
 * 未安装时返回明确的结构化错误，由界面提示用户。
 */
const PANDOC_TIMEOUT_MS = 60 * 1000;

/** 允许用户通过环境变量指定 pandoc 路径（便携场景常用） */
function pandocExecutable() {
  const custom = process.env.MARKWEAVE_PANDOC_PATH || process.env.PANDOC_PATH;
  return custom && custom.trim() ? custom.trim() : "pandoc";
}

function runPandoc(args) {
  return new Promise((resolve) => {
    const executable = pandocExecutable();
    // Windows 上 .cmd/.bat 必须经 shell 才能启动（直接 execFile 会 EINVAL）
    const needsShell = process.platform === "win32" && /\.(cmd|bat)$/i.test(executable);

    execFile(
      executable,
      args,
      {
        timeout: PANDOC_TIMEOUT_MS,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024,
        ...(needsShell ? { shell: true } : {}),
      },
      (error, stdout, stderr) => {
        if (error) {
          resolve({
            ok: false,
            exitCode: typeof error.code === "number" ? error.code : null,
            stderr: String(stderr || error.message || ""),
          });
          return;
        }
        resolve({ ok: true, stdout: String(stdout || ""), stderr: String(stderr || "") });
      }
    );
  });
}

ipcMain.handle("pandoc:detect", async () => {
  const result = await runPandoc(["--version"]);
  if (!result.ok) {
    return { available: false, version: null, error: classifyPandocFailure(result) };
  }
  const firstLine = (result.stdout || "").trim().split("\n")[0] || "";
  return { available: true, version: firstLine, error: null };
});

function classifyPandocFailure(result) {
  const text = (result.stderr || "").trim();
  if (!text) return "pandoc 执行失败";
  if (/ENOENT|not found/i.test(text)) return "未安装 pandoc 或不在 PATH 中";
  return text.split("\n")[0].slice(0, 200);
}

/**
 * 执行转换。
 * payload: { markdown, format, outputPath, metadata }
 * 未提供 outputPath 时弹出保存对话框。
 */
/* ================= MinerU：密钥安全存储 ================= */

/**
 * 密钥存放位置：%userData%/mineru-credentials.bin
 *
 * 用 Electron 的 safeStorage 加密后写盘（Windows 走 DPAPI，
 * macOS 走 Keychain，Linux 走 libsecret）。
 * 明文密钥在任何情况下都不落盘，也不写入 localStorage。
 */
function credentialFilePath() {
  return path.join(app.getPath("userData"), "mineru-credentials.bin");
}

ipcMain.handle("mineru:save-key", async (_event, apiKey) => {
  if (typeof apiKey !== "string" || !apiKey.trim()) {
    return { ok: false, error: "empty" };
  }
  if (!safeStorage.isEncryptionAvailable()) {
    return { ok: false, error: "encryption-unavailable" };
  }

  try {
    const encrypted = safeStorage.encryptString(apiKey.trim());
    await fs.promises.writeFile(credentialFilePath(), encrypted, { mode: 0o600 });
    return { ok: true };
  } catch (err) {
    console.error("保存 MinerU 密钥失败:", err && err.message);
    return { ok: false, error: "write-failed" };
  }
});

ipcMain.handle("mineru:load-key", async () => {
  const file = credentialFilePath();
  if (!fs.existsSync(file)) {
    return { present: false, apiKey: null, source: "none" };
  }

  // 环境变量优先，便于 CI 与临时覆盖
  const envKey =
    (process.env.MINERU_TOKEN || process.env.MINERU_API_KEY || "").trim();
  if (envKey) {
    return { present: true, apiKey: envKey, source: "env", masked: mask(envKey) };
  }

  if (!safeStorage.isEncryptionAvailable()) {
    return { present: false, apiKey: null, source: "none", error: "encryption-unavailable" };
  }

  try {
    const encrypted = await fs.promises.readFile(file);
    const apiKey = safeStorage.decryptString(encrypted);
    return { present: true, apiKey, source: "keychain", masked: mask(apiKey) };
  } catch (err) {
    console.error("读取 MinerU 密钥失败:", err && err.message);
    return { present: false, apiKey: null, source: "none", error: "decrypt-failed" };
  }
});

/**
 * 测试云端连接：向官方接口发一个只读请求，验证密钥与网络。
 *
 * 用 `/api/v4/extract-results/batch/<不存在 id>`：
 * 有效密钥会得到业务错误（任务不存在），无效密钥得到鉴权错误。
 * 这样不会消耗解析额度，也不需要上传文件。
 */
ipcMain.handle("mineru:test-connection", async (_event, candidateKey) => {
  const apiKey =
    (typeof candidateKey === "string" && candidateKey.trim()) ||
    (process.env.MINERU_TOKEN || process.env.MINERU_API_KEY || "").trim() ||
    (fs.existsSync(credentialFilePath()) && safeStorage.isEncryptionAvailable()
      ? (() => {
          try {
            return safeStorage
              .decryptString(fs.readFileSync(credentialFilePath()))
              .trim();
          } catch {
            return "";
          }
        })()
      : "");

  if (!apiKey) {
    return { ok: false, kind: "not-configured", message: "尚未配置 API Key" };
  }

  const startedAt = Date.now();

  try {
    const res = await fetch(
      "https://mineru.net/api/v4/extract-results/batch/00000000-0000-0000-0000-000000000000",
      {
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: AbortSignal.timeout(20000),
      }
    );

    const elapsed = Date.now() - startedAt;
    const text = await res.text();

    let json = null;
    try {
      json = JSON.parse(text);
    } catch {
      // 非 JSON 响应
    }

    // 鉴权失败
    if (res.status === 401 || res.status === 403) {
      const msgCode = json && (json.msgCode || json.code);
      return {
        ok: false,
        kind: "auth",
        status: res.status,
        message:
          msgCode === "A0211" || msgCode === "A0202"
            ? "API Key 无效或已过期"
            : "鉴权失败，请检查 API Key",
        elapsedMs: elapsed,
      };
    }

    if (res.status === 429) {
      return { ok: false, kind: "quota", status: res.status, message: "请求过于频繁", elapsedMs: elapsed };
    }

    if (!res.ok) {
      return {
        ok: false,
        kind: "unknown",
        status: res.status,
        message: (json && json.msg) || `HTTP ${res.status}`,
        elapsedMs: elapsed,
      };
    }

    // 200 且返回业务码：只要不是鉴权错误，就说明密钥可用
    if (json && typeof json.code === "number" && json.code !== 0) {
      return {
        ok: true,
        kind: "authenticated",
        status: res.status,
        message: `连接正常（已鉴权）`,
        elapsedMs: elapsed,
      };
    }

    return {
      ok: true,
      kind: "authenticated",
      status: res.status,
      message: "连接正常",
      elapsedMs: elapsed,
    };
  } catch (err) {
    const message = String(err && err.message ? err.message : err);
    const isTimeout = /timeout|aborted/i.test(message);
    return {
      ok: false,
      kind: isTimeout ? "network" : "network",
      message: isTimeout ? "连接超时，请检查网络" : `网络错误：${message.slice(0, 120)}`,
      elapsedMs: Date.now() - startedAt,
    };
  }
});

ipcMain.handle("mineru:clear-key", async () => {
  try {
    await fs.promises.rm(credentialFilePath(), { force: true });
    return { ok: true };
  } catch (err) {
    console.error("清除 MinerU 密钥失败:", err && err.message);
    return { ok: false, error: "remove-failed" };
  }
});

/** 只保留首尾 4 位，用于界面展示 */
function mask(value) {
  const v = String(value || "").trim();
  if (v.length <= 8) return "***";
  return `${v.slice(0, 4)}…${v.slice(-4)}`;
}

/* ================= MinerU：本地运行时探测 ================= */

const MINERU_LOCAL_CANDIDATES = ["mineru-kit", "mineru", "magic-pdf"];

async function completeMineruImport(result, payload) {
  const target = payload.output?.targetPath;
  if (!target) return { ok: true, markdown: result.markdown };

  if (!payload.output.askEachTime) {
    try {
      return { ok: true, ...await saveMineruOutput(result, payload.pdfPath, target) };
    } catch (error) {
      if (!["EACCES", "EPERM", "ENOENT", "ENOTDIR", "EROFS"].includes(error.code)) throw error;
    }
  }

  const selected = await dialog.showSaveDialog(mainWindow, {
    title: "保存解析结果",
    defaultPath: target,
    filters: [{ name: "Markdown 文件", extensions: ["md", "markdown"] }],
  });
  if (selected.canceled || !selected.filePath) return { ok: true, canceled: true };
  return { ok: true, ...await saveMineruOutput(result, payload.pdfPath, selected.filePath, { overwrite: true }) };
}

function runCommand(command, args, timeoutMs = 15000) {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          ok: !error,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          errorCode: error && error.code ? String(error.code) : null,
        });
      }
    );
  });
}

ipcMain.handle("mineru:detect-local", async () => {
  for (const command of MINERU_LOCAL_CANDIDATES) {
    const result = await runCommand(command, ["--version"]);
    if (result.ok || /\d+\.\d+/.test(result.stdout || result.stderr || "")) {
      const output = `${result.stdout}\n${result.stderr}`;
      const versionMatch = output.match(/(\d+\.\d+\.\d+(?:[-+][\w.]+)?)/);
      return {
        available: true,
        command,
        version: versionMatch ? versionMatch[1] : null,
        detail: `已检测到 ${command}${versionMatch ? " " + versionMatch[1] : ""}`,
      };
    }
  }

  return {
    available: false,
    command: null,
    version: null,
    detail: "未检测到本地 MinerU。可用 `pip install -U mineru` 安装，或切换到云端模式。",
  };
});

/**
 * 本地解析：运行一次命令行解析，返回产出的 Markdown。
 * 只读取输出文件，不执行任何来自 PDF 的代码。
 */
ipcMain.handle("mineru:parse-local", async (_event, payload) => {
  if (!payload || typeof payload.pdfPath !== "string") {
    return { ok: false, error: "缺少 PDF 路径" };
  }

  const pdfPath = payload.pdfPath;
  if (!fs.existsSync(pdfPath)) {
    return { ok: false, error: "PDF 文件不存在" };
  }

  const command = payload.command || "mineru-kit";
  if (!MINERU_LOCAL_CANDIDATES.includes(command)) {
    return { ok: false, error: "不支持的 MinerU 命令", kind: "local-not-ready" };
  }
  let tmpDir = null;

  try {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "markweave-mineru-"));
    const base = path.basename(pdfPath).replace(/\.[^.]+$/, "");
    const timeout = payload.timeoutMs || 10 * 60 * 1000;
    let result = await runCommand(command, buildMineruLocalArgs(command, payload.version, pdfPath, tmpDir, base), timeout);
    if (!result.ok && command === "mineru-kit"
      && /(?:no such option|unknown option|invalid value|unrecognized arguments).*--format/i.test(`${result.stderr}\n${result.stdout}`)) {
      result = await runCommand(command, buildMineruLocalArgs(command, payload.version, pdfPath, tmpDir, base, false), timeout);
    }

    if (!result.ok) {
      return {
        ok: false,
        error: (result.stderr || result.stdout || "本地解析失败").slice(0, 500),
        command,
      };
    }

    const zipPath = path.join(tmpDir, "mineru.zip");
    const output = fs.existsSync(zipPath)
      ? extractMineruZip(await fs.promises.readFile(zipPath))
      : await readLocalMineruOutput(tmpDir, base);
    return { ...await completeMineruImport(output, payload), command };
  } catch (err) {
    console.error("本地 MinerU 解析失败:", err && err.message);
    return { ok: false, error: String(err && err.message ? err.message : err) };
  } finally {
    if (tmpDir) {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

/* ================= MinerU：云端解析代理 ================= */

/**
 * 云端解析在主进程发起：密钥不进入渲染进程，
 * 也避免渲染层的跨域限制。
 */
ipcMain.handle("mineru:parse-cloud", async (_event, payload) => {
  if (!payload || typeof payload.pdfPath !== "string") {
    return { ok: false, error: "缺少 PDF 路径", kind: "parse" };
  }

  // 读取密钥：环境变量优先，其次加密存储
  const envKey = (process.env.MINERU_TOKEN || process.env.MINERU_API_KEY || "").trim();
  let apiKey = envKey;

  if (!apiKey && fs.existsSync(credentialFilePath()) && safeStorage.isEncryptionAvailable()) {
    try {
      apiKey = safeStorage.decryptString(await fs.promises.readFile(credentialFilePath())).trim();
    } catch {
      return { ok: false, error: "无法读取已保存的 API Key", kind: "auth" };
    }
  }

  if (!apiKey) {
    return { ok: false, error: "尚未配置 API Key", kind: "not-configured" };
  }

  try {
    const bytes = await fs.promises.readFile(payload.pdfPath);
    const fileName = path.basename(payload.pdfPath);

    // 1) 申请上传地址
    const reqRes = await fetch("https://mineru.net/api/v4/file-urls/batch", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        files: [{ name: fileName, is_ocr: payload.enableOcr !== false }],
        enable_formula: payload.enableFormula !== false,
        language: payload.language || "ch",
      }),
    });
    const reqJson = await reqRes.json();

    if (reqJson.code !== 0) {
      return {
        ok: false,
        error: reqJson.msg || "申请上传地址失败",
        code: String(reqJson.code),
        kind: classifyKind(String(reqJson.code), reqRes.status),
      };
    }

    const batchId = reqJson.data.batch_id;
    const uploadUrl = reqJson.data.file_urls[0];

    // 2) 上传：切勿设置 Content-Type，否则 OSS 签名校验失败
    const putRes = await fetch(uploadUrl, { method: "PUT", body: bytes });
    if (!putRes.ok) {
      return { ok: false, error: `上传失败（HTTP ${putRes.status}）`, kind: "network" };
    }

    // 3) 轮询
    const deadline = Date.now() + (payload.timeoutMs || 10 * 60 * 1000);
    let zipUrl = null;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, payload.pollIntervalMs || 3000));
      const res = await fetch(`https://mineru.net/api/v4/extract-results/batch/${batchId}`, {
        headers: { Authorization: `Bearer ${apiKey}` },
      });
      const json = await res.json();
      const item = json?.data?.extract_result?.[0];
      if (!item) continue;

      if (item.state === "failed") {
        return {
          ok: false,
          error: item.err_msg || "解析失败",
          kind: "parse",
        };
      }
      if (item.state === "done") {
        zipUrl = item.full_zip_url;
        break;
      }
    }

    if (!zipUrl) {
      return { ok: false, error: "解析超时", kind: "network", retryable: true };
    }

    // 4) 下载并保存 Markdown 与其引用的图片
    const zipRes = await fetch(zipUrl);
    if (!zipRes.ok) return { ok: false, error: `下载结果失败（HTTP ${zipRes.status}）`, kind: "network", retryable: true };
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    return await completeMineruImport(extractMineruZip(zipBuf), payload);
  } catch (err) {
    const message = String(err && err.message ? err.message : err);
    return {
      ok: false,
      error: message,
      // 网络层异常通常是 fetch 抛出
      kind: /fetch failed|ENOTFOUND|ECONN/i.test(message) ? "network" : "unknown",
      retryable: true,
    };
  }
});

/** 官方业务码 → 界面动作类别 */
function classifyKind(code, status) {
  if (code === "A0202" || code === "A0211" || status === 401) return "auth";
  if (code === "-60018" || code === "-60019" || status === 429) return "quota";
  if (/^-6000[3-7]$/.test(code)) return "parse";
  return "unknown";
}

ipcMain.handle("pandoc:convert", async (_event, payload) => {
  if (!payload || typeof payload.markdown !== "string") {
    return { ok: false, error: "缺少输入内容" };
  }

  const format = typeof payload.format === "string" ? payload.format : "docx";
  const EXTENSIONS = {
    docx: "docx", odt: "odt", epub: "epub", latex: "tex", rtf: "rtf",
    pptx: "pptx", rst: "rst", org: "org", mediawiki: "wiki", plain: "txt",
  };
  const ext = EXTENSIONS[format] || "txt";

  let outputPath = payload.outputPath;
  if (!outputPath) {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: "导出文档",
      defaultPath: payload.suggestedName || `document.${ext}`,
      filters: [{ name: format.toUpperCase(), extensions: [ext] }],
    });
    if (result.canceled || !result.filePath) {
      return { ok: false, canceled: true, error: null };
    }
    outputPath = result.filePath;
  }

  // 先写临时 Markdown，再让 pandoc 读取
  let tmpDir = null;
  try {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "markweave-pandoc-"));
    const inputPath = path.join(tmpDir, "input.md");
    await fs.promises.writeFile(inputPath, payload.markdown, "utf8");

    const args = [
      inputPath,
      "-f",
      "markdown+pipe_tables+task_lists+footnotes+strikeout",
      "-t",
      format,
      "-o",
      outputPath,
      "--standalone",
    ];

    for (const [key, value] of Object.entries(payload.metadata || {})) {
      if (typeof value === "string" && value.trim()) {
        args.push("-M", `${key}=${value}`);
      }
    }

    const result = await runPandoc(args);
    if (!result.ok) {
      return { ok: false, error: classifyPandocFailure(result), exitCode: result.exitCode };
    }

    const stat = await fs.promises.stat(outputPath);
    return { ok: true, path: outputPath, bytes: stat.size };
  } catch (err) {
    console.error("Pandoc 转换失败:", err);
    return { ok: false, error: String(err && err.message ? err.message : err) };
  } finally {
    if (tmpDir) {
      fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  }
});

/**
 * PDF 导出。
 *
 * 与 HTML / Markdown 导出保持一致：总是先弹保存对话框，由用户决定落盘位置。
 * payload.path 只作为「建议路径」（对话框的初始目录/文件名），不再直接写入。
 * 没给建议路径时退回系统「文档」目录。
 */
ipcMain.handle("print:pdf", async (_event, payload) => {
  if (!mainWindow || mainWindow.isDestroyed()) return null;
  const options = payload?.options || {};

  const defaultPath =
    payload?.path && typeof payload.path === "string"
      ? payload.path
      : path.join(app.getPath("documents"), payload?.suggestedName || "document.pdf");

  const picked = await dialog.showSaveDialog(mainWindow, {
    title: "导出 PDF",
    defaultPath,
    filters: [{ name: "PDF", extensions: ["pdf"] }],
  });
  if (picked.canceled || !picked.filePath) {
    return { canceled: true };
  }

  try {
    const data = await mainWindow.webContents.printToPDF({
      landscape: Boolean(options.landscape),
      printBackground: options.printBackground !== false,
      scale: typeof options.scale === "number" ? options.scale : 1,
      displayHeaderFooter: Boolean(options.displayHeaderFooter),
      pageSize: options.pageSize,
      margins: options.margins,
    });

    await fs.promises.mkdir(path.dirname(picked.filePath), { recursive: true });
    await fs.promises.writeFile(picked.filePath, data);
    return { path: picked.filePath, bytes: data.length };
  } catch (err) {
    console.error("Failed to export PDF:", err);
    // 把系统错误码带回渲染层，否则界面只能显示一句「导出失败」
    return { error: err?.code || err?.message || "unknown" };
  }
});

ipcMain.handle("file:stat", async (_event, targetPath) => {
  if (!targetPath || typeof targetPath !== "string") return null;
  try {
    const stat = await fs.promises.stat(targetPath);
    return { path: targetPath, mtime: stat.mtimeMs, size: stat.size };
  } catch {
    return null;
  }
});

ipcMain.handle("file:reveal", async (_event, targetPath) => {
  if (!targetPath || typeof targetPath !== "string") return false;
  shell.showItemInFolder(targetPath);
  return true;
});

ipcMain.handle("shell:open-external", async (_event, targetUrl) => {
  if (typeof targetUrl !== "string") return false;
  try {
    const parsed = new URL(targetUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      await shell.openExternal(targetUrl);
      return true;
    }
  } catch {
    // Ignore invalid URL
  }
  return false;
});

ipcMain.handle("app:get-info", async () => {
  return {
    version: app.getVersion(),
    dataDir: app.getPath("userData"),
    portable: Boolean(process.env.PORTABLE_EXECUTABLE_DIR)
  };
});

/**
 * 自定义主题目录：%userData%/themes/*.css
 * 仅读取文件名与内容，不执行其中任何脚本。
 */
const MAX_THEME_BYTES = 512 * 1024;

function customThemesDir() {
  return path.join(app.getPath("userData"), "themes");
}

async function listCustomThemes() {
  const dir = customThemesDir();
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }

  const themes = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".css")) continue;
    const fullPath = path.join(dir, entry.name);
    try {
      const stat = await fs.promises.stat(fullPath);
      if (stat.size > MAX_THEME_BYTES) continue;
      const css = await fs.promises.readFile(fullPath, "utf8");
      themes.push({
        id: `custom:${entry.name.replace(/\.css$/i, "")}`,
        label: entry.name.replace(/\.css$/i, ""),
        css,
        path: fullPath,
      });
    } catch {
      // 跳过不可读文件
    }
  }
  return themes;
}

ipcMain.handle("themes:list-custom", async () => listCustomThemes());

ipcMain.handle("themes:open-folder", async () => {
  const dir = customThemesDir();
  try {
    await fs.promises.mkdir(dir, { recursive: true });
  } catch {
    return { path: null };
  }
  shell.openPath(dir);
  return { path: dir };
});

/**
 * 历史副本：写入、列举、清理。
 * 副本只写不读回编辑器，属于纯备份文件。
 */
ipcMain.handle("history:write", async (_event, payload) => {
  if (!payload || typeof payload.path !== "string") return null;
  try {
    const dir = path.dirname(payload.path);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(payload.path, payload.content ?? "", "utf8");
    if (typeof payload.sourcePath === "string" && payload.sourcePath.trim()) {
      await fs.promises.writeFile(
        path.join(dir, "binding.json"),
        JSON.stringify(
          {
            version: 1,
            sourcePath: payload.sourcePath,
            canonicalPath: normalizeBindingPath(payload.sourcePath),
            updatedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        "utf8"
      );
    }
    return { path: payload.path };
  } catch (err) {
    console.error("Failed to write history copy:", err);
    return null;
  }
});

ipcMain.handle("history:list", async (_event, dir) => {
  if (!dir || typeof dir !== "string") return [];
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
});

ipcMain.handle("history:remove", async (_event, payload) => {
  if (!payload || typeof payload.dir !== "string" || !Array.isArray(payload.names)) return 0;
  let removed = 0;
  for (const name of payload.names) {
    if (typeof name !== "string" || name.includes("/") || name.includes("\\")) continue;
    try {
      await fs.promises.unlink(path.join(payload.dir, name));
      removed += 1;
    } catch {
      // 文件可能已被外部删除
    }
  }
  return removed;
});

ipcMain.handle("dialog:choose-directory", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: "选择历史副本目录",
    properties: ["openDirectory", "createDirectory"],
  });
  if (result.canceled || !result.filePaths?.length) return null;
  return result.filePaths[0];
});

ipcMain.on("app:close-confirmed", () => {
  allowClose = true;
  if (!mainWindow || mainWindow.isDestroyed()) {
    app.quit();
    return;
  }

  // 第一次 close 已被 preventDefault 取消，Electron 会把窗口标记为
  // "正在关闭"，再调 close() 不会生效。这里显式销毁并退出应用。
  mainWindow.destroy();
  app.quit();
});

ipcMain.on("window:title-dark", ({ sender }, dark) => {
  if (!useWindowOverlay || !mainWindow || mainWindow.isDestroyed() || sender !== mainWindow.webContents) return;
  mainWindow.setTitleBarOverlay(titleBarOptions(dark === true));
});

ipcMain.handle("window:popup-menu", ({ sender }, id, x, y) => {
  if (!useWindowOverlay || !mainWindow || mainWindow.isDestroyed() || sender !== mainWindow.webContents) return;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return;
  const item = Menu.getApplicationMenu()?.items.find(entry => entry.id === id);
  if (!item?.submenu) return;
  const zoom = sender.getZoomFactor();
  return new Promise(resolve => item.submenu.popup({
    window: mainWindow,
    x: Math.round(x * zoom), y: Math.round(y * zoom),
    callback: () => resolve(true),
  }));
});

ipcMain.handle("app:set-language", async ({ sender }, lang) => {
  currentLanguage = normalizeLanguage(lang);
  const menu = applyApplicationMenu();
  if (useWindowOverlay) {
    sender.send("window:menu-titles", menu.items.map(({ id, label }) => ({ id, label })));
  }
  return true;
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
