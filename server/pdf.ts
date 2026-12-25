import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { extname } from "node:path";
import { readLimited, ServiceError, transfer } from "./public-url.ts";

const { extractMineruZip, normalizeMineruTables, rewriteMineruImages } = createRequire(import.meta.url)("../electron/mineru-output.cjs");
const MiB = 1024 * 1024;
const base = "https://mineru.net/api/v4";
const formats = new Map([[".png", "png"], [".jpg", "jpeg"], [".jpeg", "jpeg"], [".webp", "webp"], [".gif", "gif"]]);

export function readPaper(bytes: Buffer): string {
  const { markdown, images } = extractMineruZip(bytes, 6 * MiB);
  let total = Buffer.byteLength(markdown);
  const embedded = new Map<string, string>();
  const result = rewriteMineruImages(markdown, images, (name: string) => {
    const format = formats.get(extname(name).toLowerCase());
    if (!format) throw new ServiceError(422, "PDF 包含不支持的图片格式");
    if (!embedded.has(name)) {
      const data: Buffer = images.get(name)();
      embedded.set(name, `data:image/${format};base64,${data.toString("base64")}`);
    }
    const src = embedded.get(name)!;
    total += src.length;
    if (total > 16 * MiB) throw new ServiceError(413, "含图文档过大，请使用桌面端本地解析");
    return src;
  });
  if (result.missing) throw new ServiceError(422, "解析结果中缺少图片，请使用桌面端本地解析");
  return normalizeMineruTables(result.markdown);
}

interface Batch {
  batch_id: string;
  file_urls: string[];
  extract_result: { state: string; full_zip_url?: string }[];
}

// The client receives a short-lived opaque handle, never a provider ID or signed URL.
export function pdfJobs(key: string, upstream: typeof fetch, send: typeof transfer) {
  const jobs = new Map<string, { batch: string; expires: number; next: number; busy: boolean }>();
  let submitting = 0;
  async function request(path: string, signal: AbortSignal, body?: object): Promise<Batch> {
    if (!key) throw new ServiceError(503, "后端未配置 MinerU");
    const res = await upstream(base + path, {
      method: body ? "POST" : "GET", headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined, signal, redirect: "error",
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      throw new ServiceError(502, "MinerU 请求未成功");
    }
    const json = JSON.parse((await readLimited(res.body, MiB)).toString("utf8"));
    if (json.code !== 0 || !json.data) throw new ServiceError(502, "MinerU 未接受此任务");
    return json.data;
  }
  return {
    async submit(pdf: Buffer, language: "en" | "ch", signal: AbortSignal) {
      if (!Buffer.isBuffer(pdf) || pdf.toString("ascii", 0, 5) !== "%PDF-") throw new ServiceError(400, "请选择有效 PDF");
      for (const [id, job] of jobs) if (job.expires < Date.now()) jobs.delete(id);
      if (jobs.size + submitting >= 8) throw new ServiceError(429, "PDF 解析任务过多");
      submitting++;
      try {
        const data = await request("/file-urls/batch", signal, {
          files: [{ name: "document.pdf", is_ocr: true }], enable_formula: true, enable_table: true, language,
        });
        if (!data.batch_id || !data.file_urls?.[0]) throw new ServiceError(502, "MinerU 未返回上传地址");
        await send(data.file_urls[0], signal, "upload", pdf);
        const id = randomUUID();
        jobs.set(id, { batch: data.batch_id, expires: Date.now() + 600_000, next: 0, busy: false });
        return { id };
      } finally { submitting--; }
    },
    async poll(id: string, signal: AbortSignal) {
      const job = jobs.get(id);
      if (!job || job.expires < Date.now()) {
        jobs.delete(id);
        throw new ServiceError(404, "解析任务不存在或已过期");
      }
      if (job.busy || job.next > Date.now()) return { state: "pending" };
      job.busy = true;
      job.next = Date.now() + 2500;
      try {
        const data = await request("/extract-results/batch/" + encodeURIComponent(job.batch), signal);
        const item = data.extract_result?.[0];
        if (item?.state === "failed") {
          jobs.delete(id);
          throw new ServiceError(502, "MinerU 解析失败");
        }
        if (item?.state !== "done" || !item.full_zip_url) return { state: "pending" };
        const { bytes } = await send(item.full_zip_url, signal, "archive");
        jobs.delete(id);
        return { state: "done", markdown: readPaper(bytes) };
      } finally { job.busy = false; }
    },
  };
}
