"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID, createHash } = require("node:crypto");

const pages = require("./paper-pages.cjs");
const endpoint = "http://127.0.0.1:8890";
const service = "hymt-local";
const engine = "pdf2zh_next";
const offline = "http://127.0.0.1:8891";
const lightModel = "mw-argos-en-zh-v3";
const MiB = 1024 * 1024;
const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const digest = value => createHash("sha256").update(value).digest("hex");

class InvalidResult extends Error {}

function checkPdf(bytes) {
  if (bytes.toString("ascii", 0, 5) !== "%PDF-" || !bytes.subarray(-2048).includes("%%EOF"))
    throw Error("文件缺少 PDF 标头或结束标记。");
}

function createClient(request = fetch) {
  async function call(route, body, pdf = false) {
    const response = await request(endpoint + route, {
      redirect: "error", signal: AbortSignal.timeout(body || pdf ? 90000 : 10000),
      ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    });
    if (!response.ok) throw Error("PDF2zh 请求失败（HTTP " + response.status + "）。");
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > (pdf ? 192 : 8) * MiB) throw Error("PDF2zh 返回内容过大。");
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks);
    if (pdf) {
      try { checkPdf(bytes); } catch (error) { throw new InvalidResult(error.message); }
      return bytes;
    }
    return JSON.parse(bytes.toString());
  }

  return {
    async health() {
      const health = await call("/health");
      if (health.status !== "ok" || health.version !== "4.3.6" || !health.engines?.includes(engine) ||
          !health.chatProviders?.includes(service)) throw Error("请启动支持本地 Hy-MT 的 PDF2zh Server 4.3.6。");
    },
    async lightStatus() {
      const result = await request(offline + "/health", { signal: AbortSignal.timeout(2500), redirect: "error" });
      const info = await result.json();
      if (!result.ok || info.model !== lightModel || !Number.isInteger(info.failed))
        throw Error("请启动本机 Argos 轻量翻译服务。");
      return info;
    },
    async submit(stem, bytes, light = false) {
      const provider = light ? "openai" : service;
      const result = await call("/translate", {
        fileName: stem + ".pdf", fileContent: bytes.toString("base64"), asyncJob: true,
        engine, service: provider, next_service: provider, sourceLang: "en", targetLang: "zh-CN",
        // OpenAI-compatible protocol, fixed loopback receiver, no API credentials.
        ...(light && { qps: 4, poolSize: 1, disableGlossary: true,
          llm_api: { configMode: "replace", apiUrl: offline + "/v1", apiKey: "local-only", model: lightModel } }),
        mono: true, noMono: false, dual: true, noDual: false, dualMode: "LR",
        translateTableText: true, mathCompatibility: true, skipReferences: true, skipLastPages: 0,
      });
      if (result?.status !== "accepted" || !uuid.test(result.taskId)) throw Error("没有收到任务编号。");
      return result.taskId;
    },
    async poll(job) {
      const { history } = await call("/api/history");
      if (!Array.isArray(history)) throw Error("无法读取 PDF2zh 历史。");
      const match = item => job.id ? item.taskId === job.id : item.fileName === job.stem + ".pdf" && uuid.test(item.taskId);
      const item = history.find(match);
      if (!item) {
        const { tasks } = await call("/api/tasks");
        const task = tasks?.find(match);
        if (!task) throw Error("尚未找到任务，请刷新进度或核对本机 PDF2zh 历史。");
        return { id: task.taskId, progress: Math.min(100, Math.max(0, Number(task.progress) || 0)) };
      }
      // A terminated local model can leave a nominally successful, partly
      // English PDF. Never accept it as a completed range or send it to MinerU.
      const warnings = [item.error, ...(Array.isArray(item.warnings) ? item.warnings : [])].join("\n");
      if (/HYMT_MEMORY|Hy-MT3 MEMORY|内存或系统提交余量不足|可用内存不足/i.test(warnings))
        return { stopped: "Hy-MT 内存不足，已停止。请释放内存后重试，已完成的页会保留。" };
      if (/HYMT_PARTIAL|未译段落|untranslated passages/i.test(warnings))
        return { stopped: "Hy-MT 提示译文不完整，请重试当前页段。" };
      if (item.status !== "success") return { stopped: item.status === "cancelled" ? "任务已取消" :
        "翻译失败，请检查本机 PDF2zh 历史。" };
      if (item.engine !== engine || item.service !== (job.light ? "openai" : service) ||
          (job.light && item.modelName !== lightModel) || !Array.isArray(item.fileList))
        throw new InvalidResult("结果与提交的引擎或服务不符，已停止下载。");
      if (job.light && (await this.lightStatus()).failed !== job.failures)
        return { stopped: "本地轻量模型处理段落时出错，请检查服务并重试此页段。" };
      // The server can return the files in either order. Never use a dual PDF as the parser input.
      const select = suffix => {
        const list = item.fileList.filter(n => typeof n === "string" && n.startsWith(job.stem + ".") &&
          /^[\w.-]+$/.test(n) && !n.includes("..") && n.endsWith(suffix));
        if (list.length !== 1) throw new InvalidResult("缺少唯一的 " + suffix + " 文件，请检查 PDF2zh 输出。");
        return list[0];
      };
      return { id: item.taskId, mono: select(".mono.pdf"), dual: select(".LR_dual.pdf"), warning: !!item.warnings?.length };
    },
    download: name => call("/translatedFile/" + name, null, true),
    async cancel(id) {
      if (!uuid.test(id)) throw Error("请先刷新以确认任务编号。");
      const result = await call("/api/task/cancel", { taskId: id });
      if (result.status !== "success") throw Error("未确认取消，请刷新进度。");
    },
  };
}

// One durable checkpoint per original. Only the main process chooses result
// paths. Never accept a download name, task id or cloud upload path from a note.
function createPdf2zh({ confirm, store, parse, request }) {
  const client = createClient(request);
  let busy = false;
  const key = file => digest(process.platform === "win32" ? file.toLowerCase() : file);
  const index = file => path.join(store(), key(file) + ".json");
  // Earlier checkpoints kept the pair beside the original. New tasks stay in
  // the job cache until the user chooses which files to publish and where.
  const folder = job => job.cached ? path.join(store(), job.stem)
    : path.join(path.dirname(job.source), ".markweave-assets", job.stem);
  const artifact = (job, type) => path.join(folder(job), type + ".pdf");

  async function save(job) {
    await fs.mkdir(store(), { recursive: true });
    const target = index(job.source);
    const temporary = target + "." + randomUUID();
    await fs.writeFile(temporary, JSON.stringify(job), { flag: "wx", mode: 0o600 });
    await fs.rename(temporary, target);
  }

  const validStem = stem => typeof stem === "string" && stem.startsWith("mw-") && uuid.test(stem.slice(3));
  const cache = (job, part, type) => path.join(store(), job.stem, part.stem + "." + type + ".pdf");
  const completed = job => job.parts.reduce((n, part) => n + part.length, 0);

  async function load(source) {
    const raw = await fs.readFile(index(source), "utf8").catch(e => {
      if (e.code !== "ENOENT") throw e;
    });
    if (!raw) return;
    const job = JSON.parse(raw);
    if (key(job.source) !== key(source) || !validStem(job.stem) || !Array.isArray(job.parts) ||
        [...job.parts, ...(job.pending ? [job.pending] : [])].some(p => !validStem(p.stem) || (p.id && !uuid.test(p.id))))
      throw Error("本地任务记录无效，请先检查 PDF2zh 历史。");
    return job;
  }

  async function state(job, extra) {
    if (!job) return { active: false, ready: false, ...extra };
    const exists = async file => file && await fs.stat(file).then(s => s.isFile(), () => false) ? file : undefined;
    const mono = job.mono && await exists(artifact(job, "mono"));
    const dual = job.dual && await exists(artifact(job, "dual"));
    const ready = !!(mono && dual);
    const done = completed(job);
    return {
      active: !ready && !job.stopped, ready, source: job.source, mono: ready ? mono : undefined, dual: ready ? dual : undefined,
      saved: job.saved, markdown: await exists(job.markdown), missingImages: job.missingImages, warning: job.warning,
      completed: done, total: job.total, progress: Math.floor(done / job.total * 100),
      current: job.pending?.length, message: job.stopped, waitingForMineru: !!job.batchId,
      ...extra,
    };
  }

  async function original(source, job) {
    const stat = await fs.stat(source);
    if (!stat.isFile() || stat.size > 48 * MiB) throw Error("请选择不超过 48 MiB 的 PDF 文件。");
    const bytes = await fs.readFile(source);
    checkPdf(bytes);
    const hash = digest(bytes);
    if (job && job.hash !== hash) throw Error("原始 PDF 已更改，请重新开始翻译。");
    return { bytes, hash, size: stat.size, mtime: stat.mtimeMs };
  }

  async function writePdf(target, bytes) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    try { await fs.writeFile(target, bytes, { flag: "wx" }); }
    catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (digest(await fs.readFile(target)) !== digest(bytes)) throw Error("已有 PDF 内容发生变化，已停止覆盖。");
    }
    return digest(bytes);
  }

  async function submit(job, part) {
    const start = completed(job);
    job.total = part.pages;
    // Persist the unique filename before POST. If acknowledgement gets lost,
    // find that exact job in history/tasks instead of sending a duplicate.
    const failures = job.light ? (await client.lightStatus()).failed : undefined;
    job.pending = { start, length: part.length, stem: "mw-" + randomUUID(), hash: digest(part.bytes),
      light: job.light, failures };
    delete job.stopped;
    await save(job);
    try { job.pending.id = await client.submit(job.pending.stem, part.bytes, job.light); }
    catch {
      return state(job, { failed: true, message: "提交结果未确认，请刷新进度或核对 PDF2zh 历史。不会自动重发。" });
    }
    await save(job);
    return state(job);
  }

  async function start(source, previous, force) {
    const { bytes, hash, size, mtime } = await original(source);
    const same = previous?.hash === hash;
    if (same && previous.mtime !== mtime) {
      previous.mtime = mtime;
      await save(previous);
    }
    if (same && !previous.stopped && (!force || previous.pending?.id)) return state(previous);
    const resume = same && previous.stopped && !force;
    await client.health();
    const lowMemory = previous?.stopped?.includes("内存不足") || previous?.light || require("node:os").freemem() < 4608 * MiB;
    const offerLight = lowMemory && await client.lightStatus().then(() => true, () => false);
    // Read and validate the bound PDF before asking. The first group stays
    // local until the user confirms, and both entry points use the same bytes.
    const done = resume ? completed(previous) : 0;
    const part = await pages.slice(bytes, done, resume ? previous.total : undefined);
    const choice = await confirm({ kind: "translate", source, total: part.pages, completed: done,
      resume: !!resume, redo: !!force, offerLight: !!offerLight });
    const light = !!offerLight && choice === "light";
    if (choice !== "local" && !light) return state(previous, { canceled: true });
    const job = resume ? previous : { source, hash, size, mtime, cached: true, stem: "mw-" + randomUUID(), parts: [] };
    job.light = light;
    return submit(job, part);
  }

  async function finish(job) {
    for (const type of ["mono", "dual"]) {
      const read = async part => {
        const bytes = await fs.readFile(cache(job, part, type));
        if (digest(bytes) !== part[type]) throw Error("翻译分段已更改，请重新翻译原始 PDF。");
        return bytes;
      };
      const bytes = job.parts.length === 1 ? await read(job.parts[0]) : await pages.merge(job.parts, job.total, read);
      job[type] = await writePdf(artifact(job, type), bytes);
    }
    await save(job);
    return state(job);
  }

  async function poll(job) {
    const part = job.pending;
    if (part) {
      const item = await client.poll(part);
      if (item.stopped || (part.canceling && item.mono)) {
        job.stopped = item.stopped || "任务已取消";
        await save(job);
        if (part.canceling || job.stopped === "任务已取消") return state(job, { canceled: true });
        return state(job, { failed: true });
      }
      if (!part.id) {
        part.id = item.id;
        await save(job);
      }
      if (!item.mono) return state(job);
      for (const type of ["mono", "dual"]) {
        if (part[type]) continue;
        const bytes = await client.download(item[type]);
        const hash = digest(bytes);
        if (hash === part.hash || hash === job.hash || hash === part.mono)
          throw new InvalidResult("PDF2zh 返回了重复文件，请核对翻译结果。");
        try { await pages.load(bytes, part.length); }
        catch (error) { throw new InvalidResult(error.message); }
        part[type] = await writePdf(cache(job, part, type), bytes);
        await save(job);
      }
      job.warning ||= item.warning;
      job.parts.push(part);
      delete job.pending;
      await save(job);
    }
    if (completed(job) < job.total) {
      const { bytes } = await original(job.source, job);
      return submit(job, await pages.slice(bytes, completed(job), job.total));
    }
    return finish(job);
  }

  async function verified(job, type) {
    const bytes = await fs.readFile(artifact(job, type));
    if (!job[type] || digest(bytes) !== job[type]) throw Error("PDF 译文已更改，请先核对文件。");
    return bytes;
  }

  async function outputDirectory(value) {
    if (typeof value !== "string" || !path.isAbsolute(value) || /[\r\n\0]/.test(value) ||
        /^[\\/]{2}/.test(value) || !(await fs.stat(value).catch(() => null))?.isDirectory())
      throw Error("保存目录不可用，请重新选择本机文件夹。");
    return path.normalize(value);
  }

  async function publishPdf(directory, name, bytes) {
    for (let index = 0; ; index++) {
      const file = path.join(directory, name + (index ? "-" + index : "") + ".pdf");
      try {
        await fs.writeFile(file, bytes, { flag: "wx" });
        return file;
      } catch (err) {
        if (err.code !== "EEXIST") throw err;
        // A retry after a parse failure should not create another PDF.
        const stat = await fs.lstat(file);
        if (stat.isFile() && stat.size === bytes.length && bytes.equals(await fs.readFile(file))) return file;
      }
    }
  }

  async function exportPaper(job, options) {
    const labels = { dual: "双语对照", columns: "单列对照", mono: "中文" };
    const types = options?.formats;
    if (!job.mono || !job.dual || !Array.isArray(types) || types.length > 3 ||
        types.some(t => typeof t !== "string" || !Object.hasOwn(labels, t)) ||
        (!types.length && options.markdown !== true)) throw Error("请选择要保存的翻译成果。");
    const directory = await outputDirectory(options.directory);
    const { bytes } = await original(job.source, job);
    const mono = await verified(job, "mono"), dual = await verified(job, "dual");
    const columns = types.includes("columns")
      ? await pages.columns(bytes, mono, dual, options.columns, job.total) : undefined;
    const files = [];
    for (const type of new Set(types)) {
      const name = path.parse(job.source).name + "-" + labels[type];
      files.push(await publishPdf(directory, name, type === "columns" ? columns.bytes : type === "dual" ? dual : mono));
    }
    job.saved = { directory, files, divided: columns?.divided ?? 0 };
    await save(job);
    return state(job);
  }

  async function extract(job, mode) {
    if (!job.mono || !job.dual) throw Error("PDF 翻译尚未完成。");
    await original(job.source, job);
    const directory = await outputDirectory(job.saved?.directory ?? path.dirname(job.source));
    // A cloud batch already exists. Continue polling that exact submission.
    if (job.batchId) mode = "cloud";
    if (mode !== "cloud" && mode !== "local") throw Error("请选择 MinerU 解析方式。");
    if (mode === "cloud" && !job.batchId) {
      const answer = await confirm({ kind: "cloud", source: job.source, total: job.total });
      if (answer !== "cloud") return state(job, { canceled: true });
    }
    const assets = path.join(directory, ".markweave-assets", job.stem);
    for (const type of ["mono", "dual"]) {
      await writePdf(path.join(assets, type + ".pdf"), await verified(job, type));
    }
    const result = await parse({
      source: job.source, directory, pdfPath: path.join(assets, "mono.pdf"), mode, hash: job.mono,
      batchId: job.batchId,
      async rememberBatch(id) {
        job.batchId = id;
        await save(job);
      },
    });
    if (result.canceled) return state(job, { canceled: true });
    if (!result.ok || !result.path) throw Error(result.error || "MinerU 解析失败。");
    delete job.batchId;
    job.markdown = result.path;
    job.missingImages = result.missingImages || 0;
    await save(job);
    return state(job);
  }

  return async (action, file, mode) => {
    if (typeof file !== "string" || !path.isAbsolute(file) || !/\.pdf$/i.test(file) ||
        /[\r\n\0]/.test(file) || /^[\\/]{2}/.test(file))
      return { active: false, ready: false, failed: true, message: "请选择本机 PDF 原件。" };
    const source = path.normalize(file);
    const writing = action !== "state";
    if (writing && busy) return { active: false, ready: false, failed: true, message: "正在处理另一项操作。" };
    if (writing) busy = true;
    let job;
    try {
      job = await load(source);
      if (action === "state") {
        if (job) {
          const info = await fs.stat(source).catch(() => null);
          if (!info || job.size !== info.size || job.mtime !== info.mtimeMs) return state();
        }
        return await state(job);
      }
      if (action === "start" || action === "redo") return await start(source, job, action === "redo");
      if (!job || job.stopped) throw Error("没有可恢复的翻译任务。");
      if (action === "poll") return await poll(job);
      if (action === "export") return await exportPaper(job, mode);
      if (action === "parse") return await extract(job, mode);
      if (action === "cancel" && job.pending) {
        await client.cancel(job.pending.id);
        job.pending.canceling = true;
        await save(job);
        return await state(job, { message: "已请求取消，正在等待确认。" });
      }
      throw Error("当前任务不支持此操作。");
    } catch (error) {
      if (error instanceof InvalidResult && job?.pending) {
        job.stopped = error.message;
        await save(job);
      }
      const message = action === "export" && error.code ? "无法保存译文，请检查目录权限和磁盘空间，或选择其他文件夹。" :
        error.name === "TimeoutError" ? "本机服务超时，请检查 PDF2zh 历史。" :
        error instanceof TypeError || error instanceof SyntaxError ? "请检查本机 PDF2zh 服务是否正常运行。" : error.message;
      return state(job, { failed: true, message });
    } finally {
      if (writing) busy = false;
    }
  };
}
module.exports = { createPdf2zh, createClient };
