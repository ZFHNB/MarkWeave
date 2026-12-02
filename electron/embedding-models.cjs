"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");
const { Readable, Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const catalog = require("./embedding-catalog.json");

const assets = ["config.json", "tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "onnx/model_quantized.onnx"];

function embeddingModels({ app, shell, ipcMain }) {
  const jobs = new Map();
  const downloads = catalog.filter((model) => !model.bundled);
  const storage = () => path.join(app.getPath("userData"), "embedding-models");
  const modelDir = (id) => path.join(storage(), id);
  const installed = (id) => fs.existsSync(path.join(modelDir(id), "READY")) &&
    assets.every((file) => fs.existsSync(path.join(modelDir(id), file)));
  const lookup = (id) => {
    const entry = downloads.find((model) => model.id === id);
    if (!entry) throw new Error("未知的嵌入模型。");
    return entry;
  };
  const localOwner = (event) => {
    const frame = event.senderFrame;
    if (!frame || frame.parent) throw new Error("模型管理仅供应用使用。");
    const url = new URL(frame.url);
    if ((url.protocol === "app:" && url.hostname === "markweave") ||
        (!app.isPackaged && ["localhost", "127.0.0.1"].includes(url.hostname))) return;
    throw new Error("模型管理仅供应用使用。");
  };

  ipcMain.handle("embeddings:status", (event) => {
    localOwner(event);
    return downloads.map(({ id }) => ({ id, installed: installed(id), ...(jobs.get(id)?.status ?? {}) }));
  });

  ipcMain.handle("embeddings:download", async (event, id) => {
    localOwner(event);
    const model = lookup(id);
    if (installed(id) || jobs.has(id)) return;
    const controller = new AbortController();
    const status = { phase: "downloading", bytes: 0, total: 0 };
    jobs.set(id, { controller, status });
    let stage;
    try {
      if (fs.existsSync(modelDir(id))) await shell.trashItem(modelDir(id));
      await fs.promises.mkdir(storage(), { recursive: true });
      stage = await fs.promises.mkdtemp(path.join(storage(), "partial-"));
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(1_200_000)]);
      for (const file of assets) {
        const output = path.join(stage, file);
        await fs.promises.mkdir(path.dirname(output), { recursive: true });
        const weights = file.endsWith(".onnx");
        const response = await fetch(`https://huggingface.co/Xenova/${id}/resolve/${model.revision}/${file}`, {
          signal, credentials: "omit",
        });
        if (!response.ok || !response.body) throw new Error("模型资源下载失败，请检查网络后重试。");
        let bytes = 0;
        const hash = createHash("sha256");
        if (weights) {
          status.bytes = 0;
          status.total = Number(response.headers.get("content-length") ?? 0);
        }
        const count = new Transform({
          transform(chunk, _encoding, done) {
            bytes += chunk.length;
            if (bytes > (weights ? model.limit : 16_000_000)) return done(new Error("模型文件超过预期大小。"));
            if (weights) {
              status.bytes = bytes;
              hash.update(chunk);
            }
            done(null, chunk);
          },
        });
        await pipeline(Readable.fromWeb(response.body), count, fs.createWriteStream(output), { signal });
        if (!bytes || (weights && hash.digest("hex") !== model.sha256)) throw new Error("模型文件校验失败，请重试。");
      }
      await fs.promises.writeFile(path.join(stage, "READY"), model.revision);
      await fs.promises.rename(stage, modelDir(id));
      stage = undefined;
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      try {
        if (stage) await shell.trashItem(stage).catch(() => {});
      } finally {
        jobs.delete(id);
      }
    }
  });

  ipcMain.handle("embeddings:cancel", (event, id) => {
    localOwner(event);
    jobs.get(id)?.controller.abort();
  });

  ipcMain.handle("embeddings:remove", async (event, id) => {
    localOwner(event);
    lookup(id);
    if (jobs.has(id)) throw new Error("请等待下载结束。");
    const dir = modelDir(id);
    if (fs.existsSync(dir)) await shell.trashItem(dir);
  });

  return (relative, method) => {
    const [vendor, id, ...rest] = relative.split("/");
    const asset = rest.join("/");
    if ((method !== "GET" && method !== "HEAD") || vendor !== "Xenova" ||
        !downloads.some((model) => model.id === id) || !assets.includes(asset) || !installed(id)) {
      return new Response(null, { status: 404 });
    }
    const file = path.join(modelDir(id), asset);
    const stat = fs.lstatSync(file);
    if (!stat.isFile()) return new Response(null, { status: 404 });
    return new Response(method === "HEAD" ? null : Readable.toWeb(fs.createReadStream(file)), { headers: {
      "Content-Type": asset.endsWith(".json") ? "application/json" : "application/octet-stream",
      "Content-Length": String(stat.size),
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
    } });
  };
}

module.exports = { embeddingModels };
