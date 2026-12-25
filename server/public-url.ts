import { lookup } from "node:dns/promises";
import { request as http, type IncomingMessage } from "node:http";
import { request as https } from "node:https";
import { isIP } from "node:net";
import ipaddr from "ipaddr.js";

export class ServiceError extends Error {
  statusCode: number;
  constructor(code: number, message: string) {
    super(message);
    this.statusCode = code;
  }
}

export function publicUrl(value: string, secureOnly = false): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw new ServiceError(400, "网址格式错误"); }
  if (value.length > 8192 || url.port || url.username || url.password ||
      !(url.protocol === "https:" || (!secureOnly && url.protocol === "http:"))) {
    throw new ServiceError(403, "仅支持公开网页的标准 HTTP 或 HTTPS 地址");
  }
  url.hash = "";
  return url;
}

export function publicAddress(address: string) {
  if (!isIP(address)) return false;
  const ip = ipaddr.parse(address);
  // Accept global unicast only. Do not unwrap mapped IPv4 or transition addresses.
  return ip.range() === "unicast" && (ip.kind() === "ipv4" || (ip.toByteArray()[0] & 0xe0) === 0x20);
}

export type Resolve = (name: string) => Promise<{ address: string }[]>;
export async function pinnedAddress(url: URL, resolve: Resolve = name => lookup(name, { all: true })) {
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const list = isIP(hostname) ? [{ address: hostname }] : await resolve(hostname);
  if (!list.length || list.some(({ address }) => !publicAddress(address))) {
    throw new ServiceError(403, "目标地址不属于公网");
  }
  return list.find(item => isIP(item.address) === 4)?.address ?? list[0].address;
}

// Connect to the checked address itself. Host, SNI and certificate verification use the original name.
async function connect(url: URL, signal: AbortSignal, payload?: Buffer): Promise<IncomingMessage> {
  const address = await pinnedAddress(url);
  signal.throwIfAborted();
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const secure = url.protocol === "https:";
  return new Promise((resolve, reject) => {
    const request = (secure ? https : http)({
      method: payload ? "PUT" : "GET", hostname: address, agent: false, signal,
      ...(secure && !isIP(hostname) ? { servername: hostname } : {}),
      path: url.pathname + url.search,
      headers: {
        Host: url.host, "Accept-Encoding": "identity",
        ...(payload ? { "Content-Length": payload.length } : { "User-Agent": "MarkWeave/1.0" }),
      },
    }, resolve);
    request.once("error", reject);
    request.end(payload);
  });
}

export async function readLimited(stream: AsyncIterable<Uint8Array>, limit: number) {
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for await (const chunk of stream) {
    bytes += chunk.length;
    if (bytes > limit) throw new ServiceError(413, "服务响应过大");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function transfer(value: string, signal: AbortSignal, kind: "article" | "archive" | "upload", payload?: Buffer) {
  let url = publicUrl(value, kind !== "article");
  for (let hop = 0; hop <= 4; hop++) {
    const res = await connect(url, signal, payload);
    try {
      const status = res.statusCode ?? 0;
      if (kind === "article" && [301, 302, 303, 307, 308].includes(status) && res.headers.location) {
        url = publicUrl(new URL(res.headers.location, url).href);
        continue;
      }
      if (status < 200 || status >= 300) throw new ServiceError(502, "无法获取远端资源");
      if (kind === "article" && !/^(?:text\/html|application\/xhtml\+xml)(?:;|$)/i.test(res.headers["content-type"] ?? "")) {
        throw new ServiceError(415, "此地址未返回 HTML 网页");
      }
      const limit = kind === "archive" ? 32 * 1024 * 1024 : 2 * 1024 * 1024;
      const bytes = await readLimited(res, limit);
      return { bytes, finalUrl: url.href };
    } finally {
      res.destroy();
    }
  }
  throw new ServiceError(502, "网页重定向次数过多");
}
