"use strict";

const { contextBridge, ipcRenderer, webUtils } = require("electron");

let paperConfirmation;
ipcRenderer.on("pdf2zh:confirm", async (event, prompt) => {
  const port = event.ports[0];
  if (!port) return;
  try { port.postMessage(await paperConfirmation?.(prompt) ?? "cancel"); }
  catch { port.postMessage("cancel"); }
  finally { port.close(); }
});

contextBridge.exposeInMainWorld("markweave", {
  isDesktop: true,
  titleBar: process.platform === "win32" ? {
    setDark: (dark) => ipcRenderer.send("window:title-dark", dark),
    popup: (id, x, y) => ipcRenderer.invoke("window:popup-menu", id, x, y),
    onMenuTitles: (callback) => {
      const update = (_event, titles) => callback(titles);
      ipcRenderer.on("window:menu-titles", update);
      return () => ipcRenderer.removeListener("window:menu-titles", update);
    },
  } : undefined,
  openFile: (options) => ipcRenderer.invoke("file:open-dialog", options),
  pdf2zh: (action, file, mode) => ipcRenderer.invoke("pdf2zh:task", action, file, mode),
  onPaperConfirmation: callback => {
    if (!paperConfirmation && typeof callback === "function") paperConfirmation = callback;
  },
  saveTranslation: (payload) => ipcRenderer.invoke("file:save-translation", payload),
  /**
   * 取拖入文件的磁盘路径。
   *
   * Electron 32 起移除了非标准的 `File.path`，必须改用 webUtils。
   * 这里包一层是因为 webUtils 只能在 preload 里访问。
   * 拿不到（例如拖入的是内存中的 File）时返回 null。
   */
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || null;
    } catch {
      return null;
    }
  },
  saveFile: (payload) => ipcRenderer.invoke("file:save", payload),
  readFile: (filePath, maxBytes) => ipcRenderer.invoke("file:read", filePath, maxBytes),
  readInkCompanion: (filePath) => ipcRenderer.invoke("file:read-ink-companion", filePath),
  readImage: (filePath) => ipcRenderer.invoke("file:read-image", filePath),
  copyImage: (payload) => ipcRenderer.invoke("image:copy", payload),
  saveImageAs: (payload) => ipcRenderer.invoke("image:save-as", payload),
  writeFile: (payload) => ipcRenderer.invoke("file:write", payload),
  saveImage: (payload) => ipcRenderer.invoke("file:save-image", payload),
  statFile: (filePath) => ipcRenderer.invoke("file:stat", filePath),
  printToPdf: (payload) => ipcRenderer.invoke("print:pdf", payload),
  createFile: (payload) => ipcRenderer.invoke("file:create", payload),
  createFolder: (folderPath) => ipcRenderer.invoke("file:create-folder", folderPath),
  renamePath: (payload) => ipcRenderer.invoke("file:rename", payload),
  trashPath: (filePath) => ipcRenderer.invoke("file:trash", filePath),
  revealInFolder: (filePath) => ipcRenderer.invoke("file:reveal", filePath),
  openFolder: () => ipcRenderer.invoke("workspace:open-folder"),
  listFolder: (rootDir) => ipcRenderer.invoke("workspace:list-files", rootDir),
  getLaunchTarget: () => ipcRenderer.invoke("workspace:get-launch-target"),
  onOpenFolder: (callback) => {
    if (typeof callback !== "function") return () => {};
    const subscription = (_event, dirPath) => callback(dirPath);
    ipcRenderer.on("workspace:open-dir", subscription);
    return () => ipcRenderer.removeListener("workspace:open-dir", subscription);
  },
  watchWorkspace: (rootDir) => ipcRenderer.invoke("workspace:watch", rootDir),
  onWorkspaceChanged: (callback) => {
    const subscription = (_event, change) => callback(change);
    ipcRenderer.on("workspace:changed", subscription);
    return () => ipcRenderer.removeListener("workspace:changed", subscription);
  },
  openExternal: (url) => ipcRenderer.invoke("shell:open-external", url),
  getInfo: () => ipcRenderer.invoke("app:get-info"),
  setLanguage: (language) => ipcRenderer.invoke("app:set-language", language),
  listCustomThemes: () => ipcRenderer.invoke("themes:list-custom"),
  writeHistory: (payload) => ipcRenderer.invoke("history:write", payload),
  listHistory: (dir) => ipcRenderer.invoke("history:list", dir),
  removeHistory: (payload) => ipcRenderer.invoke("history:remove", payload),
  getStorageConfig: () => ipcRenderer.invoke("storage:get-config"),
  setStorageConfig: (patch) => ipcRenderer.invoke("storage:set-config", patch),
  openStorageDirectory: (dir) => ipcRenderer.invoke("storage:open-dir", dir),
  chooseDirectory: (purpose, initial) => ipcRenderer.invoke("dialog:choose-directory", purpose, initial),
  detectPandoc: () => ipcRenderer.invoke("pandoc:detect"),
  startModelRequest: (request) => ipcRenderer.invoke("ai-model:start", request),
  readModelResponse: (id) => ipcRenderer.invoke("ai-model:read", id),
  cancelModelRequest: (id) => ipcRenderer.invoke("ai-model:cancel", id),
  readModelKey: (endpoint, kind) => ipcRenderer.invoke("ai-model:read-key", endpoint, kind),
  embeddingModelStatus: () => ipcRenderer.invoke("embeddings:status"),
  downloadEmbeddingModel: (id) => ipcRenderer.invoke("embeddings:download", id),
  cancelEmbeddingModel: (id) => ipcRenderer.invoke("embeddings:cancel", id),
  removeEmbeddingModel: (id) => ipcRenderer.invoke("embeddings:remove", id),
  writeModelKey: (credential) => ipcRenderer.invoke("ai-model:write-key", credential),
  mineruSaveKey: (apiKey) => ipcRenderer.invoke("mineru:save-key", apiKey),
  mineruLoadKey: () => ipcRenderer.invoke("mineru:load-key"),
  mineruClearKey: () => ipcRenderer.invoke("mineru:clear-key"),
  mineruTestConnection: (apiKey) => ipcRenderer.invoke("mineru:test-connection", apiKey),
  mineruDetectLocal: () => ipcRenderer.invoke("mineru:detect-local"),
  mineruParseLocal: (payload) => ipcRenderer.invoke("mineru:parse-local", payload),
  mineruParseCloud: (payload) => ipcRenderer.invoke("mineru:parse-cloud", payload),
  convertWithPandoc: (payload) => ipcRenderer.invoke("pandoc:convert", payload),
  openThemesFolder: () => ipcRenderer.invoke("themes:open-folder"),
  onMenuAction: (callback) => {
    if (typeof callback !== "function") return () => {};
    const subscription = (_event, action) => callback(action);
    ipcRenderer.on("menu:action", subscription);
    return () => {
      ipcRenderer.removeListener("menu:action", subscription);
    };
  },
  onCloseRequested: (callback) => {
    if (typeof callback !== "function") return () => {};
    const subscription = () => callback();
    ipcRenderer.on("app:close-requested", subscription);
    return () => {
      ipcRenderer.removeListener("app:close-requested", subscription);
    };
  },
  confirmClose: () => ipcRenderer.send("app:close-confirmed"),
  onOpenPath: (callback) => {
    if (typeof callback !== "function") return () => {};
    const subscription = (_event, filePath) => callback(filePath);
    ipcRenderer.on("file:open-path", subscription);
    return () => {
      ipcRenderer.removeListener("file:open-path", subscription);
    };
  }
});
