type Reply = { id: number; vectors?: Float32Array[]; error?: string };
type Pending = (error: unknown, vectors?: Float32Array[]) => void;

export class LocalEmbedding {
  private worker?: Worker;
  private nextId = 0;
  private readonly model: string;
  private readonly dimension: number;
  private readonly downloadable: boolean;

  constructor(model = "Xenova/bge-small-zh-v1.5", dimension = 512, downloadable = false) {
    this.model = model;
    this.dimension = dimension;
    this.downloadable = downloadable;
  }
  private readonly pending = new Map<number, Pending>();

  private open(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL("./embed.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      this.pending.get(data.id)?.(data.error ? new Error(data.error) : null, data.vectors);
    };
    const crash = () => this.reset(new Error("无法运行本地语义模型"));
    worker.onerror = crash;
    worker.onmessageerror = crash;
    this.worker = worker;
    return worker;
  }

  embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    return new Promise((resolve, reject) => {
      const worker = this.open();
      const id = ++this.nextId;
      const root = new URL("./semantic-model/", document.baseURI).href;
      const abort = () => {
        finish(signal?.reason);
        worker.postMessage({ id, cancel: true });
      };
      const timeout = setTimeout(() => this.reset(new Error("本地语义模型响应超时")), 75_000);
      const finish: Pending = (error, vectors) => {
        this.pending.delete(id);
        clearTimeout(timeout);
        signal?.removeEventListener("abort", abort);
        if (vectors?.length === texts.length && vectors.every((vector) => vector.length === this.dimension)) {
          resolve(vectors);
        } else {
          reject(error ?? new Error("本地语义模型返回的数据不完整"));
        }
      };
      this.pending.set(id, finish);
      signal?.addEventListener("abort", abort, { once: true });
      try {
        worker.postMessage({ id, root, texts, model: this.model, downloadable: this.downloadable });
      } catch (error) {
        finish(error);
      }
    });
  }

  reset(error: unknown): void {
    this.worker?.terminate();
    this.worker = undefined;
    for (const finish of this.pending.values()) finish(error);
  }
}
