import Fastify, { type FastifyRequest } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { Readable } from "node:stream";
import { readUsage, type Usage } from "../src/translation/meter.ts";
import { cleanHint, planDocument, type Task } from "../src/translation/document.ts";
import { maxArticleTypeLength } from "../src/translation/article.ts";
import { batchTexts, maxBatchChars, maxBatchSize, translationMessages, translateSegment } from "../src/translation/protocol.ts";
import { readLimited, ServiceError, transfer } from "./public-url.ts";
import { articleMarkdown } from "./article.ts";
import { pdfJobs } from "./pdf.ts";

const MiB = 1024 * 1024;
interface Config {
  token: string;
  origins: string[];
  endpoint?: string;
  model?: string;
  key?: string;
  mineruKey?: string;
  hourlyLimit?: number;
  fetch?: typeof fetch;
  transfer?: typeof transfer;
}

function validEndpoint(value: string) {
  const url = new URL(value);
  if (url.username || url.password || url.hash || url.search ||
      (url.protocol !== "https:" && !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)))) {
    throw new Error("模型必须使用 HTTPS 或本机 HTTP");
  }
  return url.href.replace(/\/+$/, "").replace(/\/chat\/completions$/, "") + "/chat/completions";
}

type Turn = { role: string; content: string };

function chatTurns(input: unknown): Turn[] {
  if (!Array.isArray(input) || !input.length || input.length > 64) throw new ServiceError(400, "消息数量不正确");
  return input.map(item => {
    if (!item || !["system", "user", "assistant"].includes(item.role) || typeof item.content !== "string") {
      throw new ServiceError(400, "消息格式不正确");
    }
    return { role: item.role, content: item.content };
  });
}

function articleType(value: unknown) {
  if (value === undefined) return;
  if (typeof value !== "string" || value.length > maxArticleTypeLength || /[\r\n\0]/.test(value)) {
    throw new ServiceError(400, "文章类型应为 80 字以内的单行文本");
  }
  return cleanHint(value) || undefined;
}

function checkTask(task: Task): Task {
  if (!task || typeof task.text !== "string" || !task.text.trim() || task.text.length > 6000 ||
      typeof task.context !== "string" || task.context.length > 500 || !Array.isArray(task.terms) ||
      [task.multipliers, task.quantities].some(list => list !== undefined && (!Array.isArray(list) || list.length > 256 ||
        list.some(id => typeof id !== "string" || !/^⟦\d{1,3}⟧$/.test(id) || !task.text.includes(id)))) ||
      task.terms.length > 256 || task.terms.some(t => !t || ![t.id, t.source, t.target, t.sense].every(s =>
        typeof s === "string" && s.length <= 256) || !/^⟦\d+⟧$/.test(t.id) || !task.text.includes(t.id))) {
    throw new ServiceError(400, "翻译段落或术语格式不正确");
  }
  return {
    text: task.text, context: cleanHint(task.context), articleType: articleType(task.articleType),
    ...(task.repair === "meaning" || task.repair === "structure" ? { repair: task.repair } : {}),
    ...(task.multipliers?.length ? { multipliers: task.multipliers } : {}),
    ...(task.quantities?.length ? { quantities: task.quantities } : {}),
    terms: task.terms.map(({ id, source, target, sense }) => ({ id, source, target, sense })),
  };
}

function signalFor(request: FastifyRequest, ms: number) {
  return AbortSignal.any([request.signal, AbortSignal.timeout(ms)]);
}

export function createBackend(config: Config) {
  if (!config.token || config.token.length < 24 || !/^[!-~]+$/.test(config.token)) throw new Error("请设置至少 24 位的 MW_ACCESS_TOKEN");
  const authorization = Buffer.from("Bearer " + config.token);
  const endpoint = config.endpoint ? validEndpoint(config.endpoint) : "";
  const upstream = config.fetch ?? fetch;
  const send = config.transfer ?? transfer;
  const jobs = pdfJobs(config.mineruKey ?? "", upstream, send);
  const app = Fastify({
    logger: false, bodyLimit: 128 * 1024, requestTimeout: 45_000, connectionTimeout: 130_000,
    routerOptions: { ignoreTrailingSlash: true },
  });
  const ipCounts = new Map<string, number>();
  let minute = 0, hour = 0, calls = 0, active = 0;
  const running = new WeakSet<FastifyRequest>();
  function charge(units: number) {
    const now = Math.floor(Date.now() / 3600000);
    if (hour !== now) { hour = now; calls = 0; }
    if (calls + units > (config.hourlyLimit ?? 240)) throw new ServiceError(429, "已达本小时服务额度");
    calls += units;
  }

  app.addHook("onRequest", async (req, reply) => {
    reply.header("Cache-Control", "no-store").header("X-Content-Type-Options", "nosniff");
    const origin = req.headers.origin;
    if (origin) {
      if (!config.origins.includes(origin)) throw new ServiceError(403, "来源未授权");
      reply.header("Access-Control-Allow-Origin", origin).header("Vary", "Origin");
      reply.header("Access-Control-Allow-Headers", "authorization,content-type");
      reply.header("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
      reply.header("Access-Control-Expose-Headers", "Retry-After");
    }
    if (req.method === "OPTIONS") return reply.code(204).send();
    const now = Math.floor(Date.now() / 60000);
    if (minute !== now) { minute = now; ipCounts.clear(); }
    const count = (ipCounts.get(req.ip) ?? 0) + 1;
    if (count > 30 || (ipCounts.size >= 4096 && !ipCounts.has(req.ip))) {
      reply.header("Retry-After", String(60 - Math.floor(Date.now() / 1000) % 60));
      throw new ServiceError(429, "请求过快，请稍后继续");
    }
    ipCounts.set(req.ip, count);
    const input = Buffer.from(req.headers.authorization ?? "");
    if (input.length !== authorization.length || !timingSafeEqual(input, authorization)) throw new ServiceError(401, "访问凭据无效");
    if (active >= 6) throw new ServiceError(429, "正在处理的请求过多");
    active++;
    running.add(req);
  });
  app.addHook("onResponse", async req => { if (running.delete(req)) active--; });
  app.addHook("onRequestAbort", async req => { if (running.delete(req)) active--; });
  app.setErrorHandler((error, _req, reply) => {
    if (error instanceof ServiceError) return reply.code(error.statusCode).send({ error: error.message });
    const code = (error as { statusCode?: number }).statusCode;
    if (code && code >= 400 && code < 500) return reply.code(code).send({ error: "请求格式或大小不符合要求" });
    return reply.code(502).send({ error: "上游请求失败或超时" });
  });

  const hasModel = Boolean(endpoint && config.model);
  async function model(messages: Turn[], stream: boolean, signal: AbortSignal) {
    if (!hasModel) throw new ServiceError(503, "后端未配置模型");
    charge(1);
    const res = await upstream(endpoint, {
      method: "POST", signal, redirect: "error",
      headers: { "content-type": "application/json", ...(config.key ? { authorization: "Bearer " + config.key } : {}) },
      body: JSON.stringify({ model: config.model, messages, stream, max_tokens: 4096 }),
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw new ServiceError(res.status === 429 ? 429 : 502, "模型服务未完成请求");
    }
    return res;
  }
  async function translate(task: Task, retry: boolean, signal: AbortSignal, batch?: Task[], bill?: { usage?: Usage }) {
    const response = await model(translationMessages(task, retry, batch), false, signal);
    const json = JSON.parse((await readLimited(response.body!, MiB)).toString("utf8"));
    const usage = readUsage(json.usage);
    if (bill && usage) bill.usage = usage;
    const choice = json.choices?.[0];
    if (typeof choice?.message?.content !== "string") throw new ServiceError(502, "模型未返回译文");
    return choice.finish_reason && choice.finish_reason !== "stop" ? "" : choice.message.content;
  }

  app.options("/*", async (_req, reply) => reply.code(204).send());
  app.get("/api/status", async () => ({ model: hasModel, batch: hasModel, pdf: !!config.mineruKey, clip: true }));
  app.get("/api/models", async () => ({ data: hasModel ? [{ id: config.model }] : [] }));
  for (const path of ["/api/chat", "/api/chat/completions"]) {
    app.post<{ Body: { messages: Turn[]; stream?: boolean } }>(path, async (req, reply) => {
      const response = await model(chatTurns(req.body?.messages), req.body.stream !== false, signalFor(req, 120_000));
      const sse = response.headers.get("content-type")?.includes("text/event-stream");
      if (!sse) {
        const raw = await readLimited(response.body!, 4 * MiB);
        const value = JSON.parse(raw.toString("utf8"));
        if (!value.choices) throw new ServiceError(502, "模型响应格式无效");
        return { choices: value.choices };
      }
      async function* chunks() {
        let total = 0;
        for await (const chunk of response.body!) {
          total += chunk.length;
          if (total > 4 * MiB) throw new ServiceError(413, "模型响应过大");
          yield chunk;
        }
      }
      return reply.type("text/event-stream; charset=utf-8").send(Readable.from(chunks()));
    });
  }
  app.post<{ Body: { tasks: Task[] } }>("/api/translate/batch", async req => {
    const items = req.body?.tasks;
    if (!Array.isArray(items) || !items.length || items.length > maxBatchSize) {
      throw new ServiceError(400, "请按 1 至 8 段分批送译");
    }
    const tasks = items.map(checkTask);
    const first = tasks[0];
    if (tasks.some(task => task.context !== first.context || task.articleType !== first.articleType) ||
        tasks.reduce((sum, task) => sum + task.text.length, 0) > maxBatchChars) {
      throw new ServiceError(400, "同批文体和方向需一致，正文合计不超过 4000 字符");
    }
    const bill = {};
    const content = await translate(first, false, signalFor(req, 120_000), tasks, bill);
    return { texts: batchTexts(tasks, content), ...bill };
  });
  app.post<{ Body: { task?: Task; retry?: boolean; text?: string; context?: string; articleType?: string } }>("/api/translate", async req => {
    const body = req.body;
    const signal = signalFor(req, 120_000);
    // UI sends a masked task. Plain API clients can send one unformatted paragraph.
    if (body?.task) {
      const bill = {};
      const text = await translate(checkTask(body.task), body.retry === true, signal, undefined, bill);
      return { text, ...bill };
    }
    if (typeof body?.text !== "string" || !body.text.trim() || body.text.length > 3000 || /[\r\n]/.test(body.text) ||
        (body.context !== undefined && (typeof body.context !== "string" || body.context.length > 500))) {
      throw new ServiceError(400, "请提交一段英文原文和可选的专业方向");
    }
    const parts = planDocument(body.text, { context: body.context, articleType: articleType(body.articleType) });
    if (parts.filter(p => p.task).length > 1) throw new ServiceError(400, "段落过长，请拆分后重试");
    const result = [];
    for (const part of parts) result.push(await translateSegment(part, translate, signal));
    const issues = result.flatMap(r => r.issues ?? []);
    return { text: result.map(r => r.text).join(""), review: result.some(r => r.review),
      ...(issues.length ? { issues } : {}),
      ...(result.some(r => r.failed) ? { failed: true } : {}) };
  });

  app.post<{ Body: { url: string } }>("/api/fetch-url", async req => {
    if (typeof req.body?.url !== "string") throw new ServiceError(400, "请输入网址");
    const { bytes, finalUrl } = await send(req.body.url, signalFor(req, 15_000), "article");
    return articleMarkdown(bytes, finalUrl);
  });
  app.addContentTypeParser("application/pdf", { parseAs: "buffer", bodyLimit: 20 * MiB }, (_req, bytes, done) => done(null, bytes));
  app.post<{ Body: Buffer; Querystring: { language: string } }>("/api/parse-doc", { bodyLimit: 20 * MiB }, async (req, reply) => {
    if (!Buffer.isBuffer(req.body) || !["ch", "en"].includes(req.query.language)) throw new ServiceError(400, "请指定 PDF 识别语言");
    charge(10);
    const result = await jobs.submit(req.body, req.query.language as "en" | "ch", signalFor(req, 90_000));
    return reply.code(202).send(result);
  });
  app.get<{ Params: { id: string } }>("/api/parse-doc/:id", req => jobs.poll(req.params.id, signalFor(req, 60_000)));
  return app;
}
