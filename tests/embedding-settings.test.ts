import { describe, expect, it } from "vitest";
import { embeddingEndpoint, readEmbeddingVectors } from "../src/search/embedding-settings";
import { SemanticIndex } from "../src/search/semantic-index";
import { chunkDocument } from "../src/search/passages";
import { nextNewDocumentTitle, createDocument } from "../src/workspace/store";
import { suggestedSaveName } from "../src/platform/documents";

describe("configurable embeddings", () => {
  it("preserves the custom service path and accepts a pasted full endpoint", () => {
    expect(embeddingEndpoint("https://example.test/compatible/v1")).toHaveProperty("pathname", "/compatible/v1/embeddings");
    expect(embeddingEndpoint("http://localhost:11434/v1/embeddings").pathname).toBe("/v1/embeddings");
    expect(() => embeddingEndpoint("http://example.test/v1")).toThrow();
  });

  it("validates vectors, respects explicit indices and normalizes magnitude", () => {
    const result = readEmbeddingVectors({ data: [{ index: 1, embedding: [0, 2] }, { index: 0, embedding: [3, 0] }] }, 2);
    expect(result.map((vector) => [...vector])).toEqual([[1, 0], [0, 1]]);
    expect(() => readEmbeddingVectors({ data: [{ embedding: [0, 0] }] }, 1)).toThrow();
    expect(() => readEmbeddingVectors({ data: [{ embedding: [1, 0] }, { embedding: [1] }] }, 2)).toThrow();
  });

  it("discards results from an old model when a different model is configured", async () => {
    const part = chunkDocument({ id: "a", title: "a.md", content: "可检索内容" })[0];
    let finish!: (vectors: Float32Array[]) => void;
    const index = new SemanticIndex({ embed: () => new Promise((resolve) => { finish = resolve; }), reset: () => {} });
    index.setCorpus([[part]]);
    index.configure({ embed: async (texts) => texts.map(() => new Float32Array([0, 1])), reset: () => {} }, "");
    finish([new Float32Array([1])]);
    await Promise.resolve();
    expect(index.snapshot().phase).toBe("ready");
    expect(index.vector(part)).toEqual(new Float32Array([0, 1]));
  });
});

describe("new document titles", () => {
  it("counts Markdown filenames and begins duplicate suffixes at one", () => {
    expect(nextNewDocumentTitle(["未命名文档.md"])).toBe("新建文档");
    expect(nextNewDocumentTitle(["新建文档.md"])).toBe("新建文档 (1)");
    expect(nextNewDocumentTitle(["新建文档", "新建文档 (1).md"])).toBe("新建文档 (2)");
    const draft = createDocument("新建文档 (2)");
    expect(suggestedSaveName([draft], draft.id)).toBe("新建文档 (2).md");
  });
});
