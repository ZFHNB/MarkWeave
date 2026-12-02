import { getDesktopAPI } from "../platform/desktop";

interface RequestOptions {
  key: string;
  body?: string;
  signal: AbortSignal;
}

export async function requestModel(url: URL, { key, body, signal }: RequestOptions): Promise<Response> {
  signal.throwIfAborted();
  const desktop = getDesktopAPI();
  if (desktop?.startModelRequest && desktop.readModelResponse && desktop.cancelModelRequest) {
    const id = crypto.randomUUID();
    const read = desktop.readModelResponse;
    const cancel = desktop.cancelModelRequest;
    const stop = () => { void cancel(id).catch(() => {}); };
    const release = () => signal.removeEventListener("abort", stop);
    signal.addEventListener("abort", stop, { once: true });
    try {
      const meta = await desktop.startModelRequest({ id, url: url.href, key: key.trim(), body });
      signal.throwIfAborted();
      const stream = meta.hasBody ? new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            signal.throwIfAborted();
            const chunk = await read(id);
            signal.throwIfAborted();
            if (chunk === null) {
              release();
              controller.close();
            } else {
              controller.enqueue(chunk);
            }
          } catch (error) {
            release();
            stop();
            controller.error(signal.aborted ? signal.reason : error);
          }
        },
        cancel() {
          release();
          stop();
        },
      }) : null;
      if (!stream) release();
      return new Response(stream, {
        status: meta.status,
        headers: meta.contentType ? { "content-type": meta.contentType } : undefined,
      });
    } catch (error) {
      release();
      stop();
      signal.throwIfAborted();
      throw error;
    }
  }

  const chat = body !== undefined && !url.pathname.endsWith("/embeddings");
  const headers = new Headers({ accept: chat ? "text/event-stream, application/json" : "application/json" });
  if (body !== undefined) headers.set("content-type", "application/json");
  if (key.trim()) headers.set("authorization", `Bearer ${key.trim()}`);
  return fetch(url, {
    method: body === undefined ? "GET" : "POST",
    headers, body, signal,
    redirect: "error", credentials: "omit", referrerPolicy: "no-referrer",
  });
}
