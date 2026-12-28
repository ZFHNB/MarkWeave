"use strict";
const { readFile } = require("node:fs/promises");
const { createHash } = require("node:crypto");
const { extractMineruZip } = require("./mineru-output.cjs");

const endpoint = "https://mineru.net/api/v4";

function failure(json, status) {
  const code = String(json?.code || status);
  const kind = code === "A0202" || code === "A0211" || status === 401 ? "auth"
    : code === "-60018" || code === "-60019" || status === 429 ? "quota"
    : /^-6000[3-7]$/.test(code) ? "parse" : "unknown";
  return { ok: false, error: json?.msg || "MinerU 请求失败（HTTP " + status + "）", code, kind };
}

// Keep signed URLs and credentials in the main process. Only the batch id
// survives reloads, so an interrupted download doesn't consume another upload.
async function parseCloud({ payload, paper, apiKey, complete, request = fetch }) {
  const headers = { Authorization: "Bearer " + apiKey };
  const call = (url, init, ms = 30000) => request(url, { redirect: "error", signal: AbortSignal.timeout(ms), ...init });
  let batchId = paper?.batchId;
  try {
    if (!batchId) {
      const bytes = await readFile(payload.pdfPath);
      if (paper && createHash("sha256").update(bytes).digest("hex") !== paper.hash)
        throw Error("中文 PDF 已变化，未上传。");
      const name = paper ? "translated.pdf" : require("node:path").basename(payload.pdfPath);
      const res = await call(endpoint + "/file-urls/batch", {
        method: "POST", headers: { ...headers, "Content-Type": "application/json" },
        body: JSON.stringify({
          files: [{ name, is_ocr: payload.enableOcr !== false }],
          enable_formula: payload.enableFormula !== false,
          enable_table: true,
          language: payload.language || "ch",
        }),
      });
      const json = await res.json();
      if (!res.ok || json.code !== 0) return failure(json, res.status);
      batchId = json.data.batch_id;
      const url = json.data.file_urls?.[0];
      if (!batchId || new URL(url).protocol !== "https:") throw Error("MinerU 上传地址无效。");
      // The signed object-store URL must not receive the Bearer header or Content-Type.
      const put = await call(url, { method: "PUT", body: bytes }, 180000);
      if (!put.ok) return { ok: false, error: "上传失败（HTTP " + put.status + "）", kind: "network" };
      await paper?.rememberBatch(batchId);
    }

    const deadline = Date.now() + (payload.timeoutMs || 10 * 60 * 1000);
    while (Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, payload.pollIntervalMs || 3000));
      const res = await call(endpoint + "/extract-results/batch/" + encodeURIComponent(batchId), { headers });
      const json = await res.json();
      if (!res.ok || json.code !== 0) {
        if (res.status === 404 || res.status === 410) await paper?.rememberBatch(undefined);
        return failure(json, res.status);
      }
      const item = json.data?.extract_result?.[0];
      if (item?.state === "failed") {
        await paper?.rememberBatch(undefined);
        return { ok: false, error: item.err_msg || "解析失败", kind: "parse" };
      }
      if (item?.state !== "done") continue;
      if (new URL(item.full_zip_url).protocol !== "https:") throw Error("MinerU 下载地址无效。");
      const zip = await call(item.full_zip_url, {}, 180000);
      if (!zip.ok) return { ok: false, error: "下载结果失败（HTTP " + zip.status + "）", kind: "network", retryable: true };
      const output = extractMineruZip(Buffer.from(await zip.arrayBuffer()));
      return await complete(output, payload, paper);
    }
    return { ok: false, error: "解析超时", kind: "network", retryable: true };
  } catch (err) {
    const message = String(err?.message || err);
    const network = /fetch failed|ENOTFOUND|ECONN|timed out/i.test(message);
    return { ok: false, kind: network ? "network" : "unknown", retryable: true,
      error: network && batchId && paper?.batchId ? "MinerU 连接中断，重试可继续获取解析结果。" : message };
  }
}

module.exports = { parseCloud };
