"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

const MAX_REQUEST = 256 * 1024;
const MAX_RESPONSE = 4 * 1024 * 1024;
const REQUEST_ID = /^[a-f0-9-]{36}$/i;

function endpoint(value, suffix) {
  if (typeof value !== "string" || value.length > 2048) throw new Error("无效的模型接口。");
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.username || url.password || url.hash || !url.pathname.endsWith(suffix) ||
      (url.protocol !== "https:" && !(local && url.protocol === "http:"))) {
    throw new Error("无效的模型接口。");
  }
  return url;
}

function registerModelHandlers({ ipcMain, app, safeStorage }) {
  const pending = new Map();
  let saveQueue = Promise.resolve();

  function owner(event) {
    const frame = event.senderFrame;
    if (!frame || frame.parent) throw new Error("无法使用模型服务。");
    const url = new URL(frame.url);
    if (url.protocol === "app:" && url.hostname === "markweave") return event.sender;
    const devUrl = !app.isPackaged && process.env.MARKWEAVE_DEV_URL;
    if (devUrl && url.origin === new URL(devUrl).origin) return event.sender;
    // The default development shell loads the local Vite server.
    if (!app.isPackaged && url.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(url.hostname) && url.port === "5173") return event.sender;
    throw new Error("无法使用模型服务。");
  }

  function shutdown(request) {
    if (pending.get(request.token) !== request) return;
    pending.delete(request.token);
    clearTimeout(request.timer);
    request.sender.removeListener("destroyed", request.stop);
    request.controller.abort();
    request.reader?.cancel().catch(() => {});
  }

  ipcMain.handle("ai-model:start", async (event, payload) => {
    const sender = owner(event);
    const { id, url, key, body } = payload ?? {};
    const chat = body !== undefined;
    if (typeof id !== "string" || !REQUEST_ID.test(id) || typeof key !== "string" || key.length > 8192 ||
        (chat && (typeof body !== "string" || body.length > MAX_REQUEST))) {
      throw new Error("模型请求参数无效。");
    }
    const route = chat && typeof url === "string" && new URL(url).pathname.endsWith("/embeddings")
      ? "/embeddings" : chat ? "/chat/completions" : "/models";
    const target = endpoint(url, route);
    const token = `${sender.id}:${id}`;
    if (pending.has(token) || [...pending.values()].filter((entry) => entry.sender === sender).length >= 8) {
      throw new Error("模型请求过多。");
    }
    const request = { token, sender, controller: new AbortController(), bytes: 0 };
    request.stop = () => shutdown(request);
    request.timer = setTimeout(request.stop, 125_000);
    pending.set(token, request);
    sender.once("destroyed", request.stop);

    const headers = { accept: route === "/chat/completions" ? "text/event-stream, application/json" : "application/json" };
    if (chat) headers["content-type"] = "application/json";
    if (key) headers.authorization = `Bearer ${key}`;
    try {
      const response = await fetch(target, {
        method: chat ? "POST" : "GET",
        headers,
        body,
        signal: request.controller.signal,
        redirect: "error",
        credentials: "omit",
        referrerPolicy: "no-referrer",
      });
      request.reader = response.body?.getReader();
      const hasBody = Boolean(response.ok && request.reader);
      if (!hasBody) shutdown(request);
      return { status: response.status, contentType: response.headers.get("content-type"), hasBody };
    } catch {
      shutdown(request);
      throw new Error("无法连接模型服务。");
    }
  });

  ipcMain.handle("ai-model:read", async (event, id) => {
    const request = pending.get(`${owner(event).id}:${id}`);
    if (!request?.reader) throw new Error("模型连接已关闭。");
    try {
      const { value, done } = await request.reader.read();
      if (done) {
        shutdown(request);
        return null;
      }
      request.bytes += value.byteLength;
      if (request.bytes > MAX_RESPONSE) throw new Error("模型响应超过大小限制。");
      return value;
    } catch {
      shutdown(request);
      throw new Error("模型响应中断或超过大小限制。");
    }
  });

  ipcMain.handle("ai-model:cancel", (event, id) => {
    const request = pending.get(`${owner(event).id}:${id}`);
    if (request) shutdown(request);
  });

  const keyPath = (kind) => path.join(app.getPath("userData"), kind === "embedding" ? "ai-embedding-credential.bin" : "ai-model-credential.bin");
  const credentialRoute = (kind) => kind === "embedding" ? "/embeddings" : "/chat/completions";
  function encryptedStorage() {
    return safeStorage.isEncryptionAvailable() &&
      (process.platform !== "linux" || safeStorage.getSelectedStorageBackend?.() !== "basic_text");
  }

  ipcMain.handle("ai-model:read-key", async (event, configuredEndpoint, kind) => {
    owner(event);
    const wanted = endpoint(configuredEndpoint, credentialRoute(kind)).href;
    if (!encryptedStorage()) return "";
    await saveQueue;
    try {
      const bytes = await fs.readFile(keyPath(kind));
      if (!bytes.length) return "";
      const record = JSON.parse(safeStorage.decryptString(bytes));
      return record.endpoint === wanted && typeof record.key === "string" ? record.key : "";
    } catch {
      return "";
    }
  });

  ipcMain.handle("ai-model:write-key", async (event, payload) => {
    owner(event);
    const { endpoint: configuredEndpoint, key, kind } = payload ?? {};
    if (typeof key !== "string" || key.length > 8192) throw new Error("API Key 格式不正确。");
    let encrypted = Buffer.alloc(0);
    if (key) {
      if (!encryptedStorage()) throw new Error("系统加密存储不可用，请取消保存 API Key。");
      const target = endpoint(configuredEndpoint, "/chat/completions").href;
      encrypted = safeStorage.encryptString(JSON.stringify({ endpoint: target, key }));
    }
    const update = saveQueue.then(async () => {
      const file = keyPath(kind);
      const temp = file + ".tmp";
      await fs.writeFile(temp, encrypted, { mode: 0o600 });
      await fs.rename(temp, file);
    });
    saveQueue = update.catch(() => {});
    try {
      await update;
    } catch {
      throw new Error("无法更新本机 API Key，请检查应用数据目录。");
    }
  });
}

module.exports = { registerModelHandlers };
