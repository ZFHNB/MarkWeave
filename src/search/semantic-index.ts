import type { Passage } from "./passages";
import { LocalEmbedding } from "./local-embedding";

const MAX_PASSAGES = 4096;
const BATCH_SIZE = 6;
const QUERY_PREFIX = "为这个句子生成表示以用于检索相关文章：";

type Embedding = Pick<LocalEmbedding, "embed" | "reset">;
export type SemanticStatus = {
  phase: "idle" | "loading" | "indexing" | "ready" | "unavailable";
  done: number;
  total: number;
  limited: boolean;
};

export class SemanticIndex {
  private readonly cache = new Map<string, Float32Array>();
  private readonly listeners = new Set<() => void>();
  private wanted = new Set<string>();
  private priority = new Set<string>();
  private pending = false;
  private limited = false;
  private status: SemanticStatus = { phase: "idle", done: 0, total: 0, limited: false };

  private engine: Embedding;
  private queryPrefix = QUERY_PREFIX;
  private revision = 0;

  get generation(): number { return this.revision; }

  configure(engine: Embedding, queryPrefix: string): void {
    this.revision++;
    this.engine.reset(new Error("嵌入模型已切换"));
    this.engine = engine;
    this.queryPrefix = queryPrefix;
    this.cache.clear();
    this.pending = false;
    this.publish("idle");
    this.start();
  }

  constructor(engine: Embedding = new LocalEmbedding()) {
    this.engine = engine;
  }

  snapshot = (): SemanticStatus => this.status;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private publish(phase: SemanticStatus["phase"]): void {
    let done = 0;
    for (const key of this.wanted) if (this.cache.has(key)) done++;
    const total = this.wanted.size;
    const previous = this.status;
    if (phase === previous.phase && done === previous.done && total === previous.total && this.limited === previous.limited) return;
    this.status = { phase, done, total, limited: this.limited };
    for (const listener of this.listeners) listener();
  }

  setCorpus(passagesByDocument: readonly (readonly Passage[])[]): void {
    const wanted = new Set<string>();
    // Give each file a turn before indexing more paragraphs from a long file.
    const files = passagesByDocument.filter((passages) => passages.length);
    const longest = files.reduce((size, passages) => Math.max(size, passages.length), 0);
    this.limited = false;
    outer: for (let index = 0; index < longest; index++) {
      for (const passages of files) {
        const text = passages[index]?.text;
        if (!text || wanted.has(text)) continue;
        if (wanted.size === MAX_PASSAGES) {
          this.limited = true;
          break outer;
        }
        wanted.add(text);
      }
    }
    this.wanted = wanted;
    this.priority = new Set([...this.priority].filter((text) => wanted.has(text)));
    this.start();
  }

  prioritize(passages: readonly Passage[]): void {
    if (this.status.phase === "unavailable") return;
    for (const { text } of passages) {
      if (this.priority.size >= BATCH_SIZE * 2) break;
      if (!this.cache.has(text)) this.priority.add(text);
    }
    this.start();
  }

  vector(passage: Passage): Float32Array | undefined {
    return this.cache.get(passage.text);
  }

  async query(text: string, signal?: AbortSignal): Promise<Float32Array | undefined> {
    if (!this.cache.size || this.status.phase === "unavailable") return;
    const revision = this.revision;
    try {
      const [vector] = await this.engine.embed([this.queryPrefix + text.slice(0, 480)], signal);
      return revision === this.revision ? vector : undefined;
    } catch (error) {
      signal?.throwIfAborted();
      if (revision === this.revision) this.fail(error);
      return undefined;
    }
  }

  retry(): void {
    if (this.status.phase !== "unavailable") return;
    this.publish("idle");
    this.start();
  }

  private fail(error: unknown): void {
    this.publish("unavailable");
    this.engine.reset(error);
  }

  private start(): void {
    if (this.pending || this.status.phase === "unavailable") return;
    void this.index();
  }

  private async index(): Promise<void> {
    this.pending = true;
    const revision = this.revision;
    try {
      while (revision === this.revision && this.status.phase !== "unavailable") {
        const batch = new Set<string>();
        for (const texts of [this.priority, this.wanted]) {
          for (const text of texts) {
            if (!this.cache.has(text)) batch.add(text);
            if (batch.size === BATCH_SIZE) break;
          }
          if (batch.size === BATCH_SIZE) break;
        }
        if (!batch.size) {
          this.publish(this.wanted.size ? "ready" : "idle");
          return;
        }
        this.publish(this.cache.size ? "indexing" : "loading");
        const texts = [...batch];
        const vectors = await this.engine.embed(texts);
        if (revision !== this.revision) return;
        texts.forEach((text, index) => {
          if (this.wanted.has(text) || this.priority.has(text)) this.cache.set(text, vectors[index]);
          this.priority.delete(text);
        });
        while (this.cache.size > MAX_PASSAGES + BATCH_SIZE * 2) {
          for (const text of this.cache.keys()) {
            if (this.wanted.has(text)) continue;
            this.cache.delete(text);
            break;
          }
        }
      }
    } catch (error) {
      if (revision === this.revision) this.fail(error);
    } finally {
      if (revision === this.revision) this.pending = false;
    }
  }
}

export const semanticIndex = new SemanticIndex();

export function cosine(left: Float32Array, right: Float32Array): number {
  if (left.length !== right.length) return -1;
  let score = 0;
  for (let index = 0; index < left.length; index++) score += left[index] * right[index];
  return score;
}

export function semanticStatusText({ phase, limited }: SemanticStatus): string {
  if (phase === "loading") return "正在准备语义模型";
  if (phase === "indexing") return "正在建立语义索引";
  if (phase === "unavailable") return "语义模型不可用，使用关键词检索";
  if (phase === "ready") return limited ? "关键词和语义检索 · 部分段落已建立语义索引" : "关键词和语义检索";
  return "";
}
