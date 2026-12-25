import { describe, expect, it, vi } from "vitest";
import { chunkDocument, retrievePassages, type Passage } from "../src/search/passages";
import { prepareHybridSearch, rankHybrid, retrieveHybridPassages } from "../src/search/hybrid";
import { SemanticIndex } from "../src/search/semantic-index";

function part(id: string, content: string): Passage {
  return chunkDocument({ id, title: id, content })[0];
}

describe("hybrid passage retrieval", () => {
  it("reuses a query as the index grows, then recomputes it after switching models", async () => {
    const first = part("a", "精确搜索");
    const second = part("b", "相近含义");
    const engine = { embed: vi.fn(async (texts: string[]) => texts.map(() => new Float32Array([1]))), reset: vi.fn() };
    const index = new SemanticIndex(engine);
    const query = vi.spyOn(index, "query");
    const search = prepareHybridSearch("精确搜索", [first, second], 4, 1, index);
    expect(search.lexical).toEqual([first]);
    expect(await search.rank()).toEqual({ hits: [first], hybrid: false });
    index.setCorpus([[first]]);
    await vi.waitFor(() => expect(index.snapshot().done).toBe(1));
    expect(await search.rank()).toEqual({ hits: [first], hybrid: true });
    index.setCorpus([[first, second]]);
    await vi.waitFor(() => expect(index.snapshot().done).toBe(2));
    expect((await search.rank()).hits).toEqual([first, second]);
    expect(query).toHaveBeenCalledTimes(1);
    await expect(search.rank(AbortSignal.abort())).rejects.toMatchObject({ name: "AbortError" });

    index.configure({
      embed: async (texts) => texts.map((text) => new Float32Array([text === second.text ? -1 : 1])),
      reset: vi.fn(),
    }, "");
    await vi.waitFor(() => expect(index.snapshot().done).toBe(2));
    expect(await search.rank()).toEqual({ hits: [first], hybrid: true });
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("includes synonymous prose without a matching keyword", () => {
    const passage = part("archive", "磁盘破损时，从云端快照还原文档是最佳办法。");
    const query = "怎样从备份恢复文件";
    expect(retrievePassages(query, [passage])).toEqual([]);
    expect(rankHybrid(query, [], [{ passage, score: 0.76 }], 3, 1)).toEqual([passage]);
    const direct = part("direct", query);
    const unrelated = part("other", "炒辣椒时放些盐");
    const scored = [{ passage: direct, score: 0.91 }, { passage, score: 0.61 }, { passage: unrelated, score: 0.44 }];
    expect(rankHybrid(query, [direct], scored, 3, 1)).toEqual([direct, passage]);
  });

  it("puts exact identifiers first and excludes semantic-only hits with different numbers", () => {
    const exact = part("match", "回退操作使用 ERR-2204。");
    const nearby = part("other", "格式检查失败的代号是 ERR-2205。");
    const query = "ERR-2204";
    const semantic = [{ passage: nearby, score: 0.95 }, { passage: exact, score: 0.7 }];
    expect(rankHybrid(query, [exact], semantic, 4, 1)).toEqual([exact]);
  });

  it("keeps lexical search available after embedding fails and supports retry", async () => {
    const passage = part("note", "离线编辑");
    const embed = vi.fn().mockRejectedValueOnce(new Error("missing model")).mockResolvedValue([new Float32Array([1])]);
    const index = new SemanticIndex({ embed, reset: vi.fn() });
    index.setCorpus([[passage]]);
    await vi.waitFor(() => expect(index.snapshot().phase).toBe("unavailable"));
    expect(await retrieveHybridPassages("离线编辑", [passage], 1, 1, undefined, index)).toEqual({ hits: [passage], hybrid: false });
    index.retry();
    await vi.waitFor(() => expect(index.snapshot().phase).toBe("ready"));
    expect(await retrieveHybridPassages("离线编辑", [passage], 1, 1, undefined, index)).toEqual({ hits: [passage], hybrid: true });
  });

  it("queries only supplied passages and does not reuse vectors for edited text", async () => {
    const old = part("note", "原段落");
    const edited = part("note", "新段落");
    const elsewhere = part("other", "石英");
    const engine = { embed: vi.fn(async (texts: string[]) => texts.map(() => new Float32Array([1]))), reset: vi.fn() };
    const index = new SemanticIndex(engine);
    index.setCorpus([[old], [elsewhere]]);
    await vi.waitFor(() => expect(index.snapshot().done).toBe(2));
    expect(index.vector(edited)).toBeUndefined();
    const result = await retrieveHybridPassages("石英", [edited], 3, 1, undefined, index);
    expect(result).toEqual({ hits: [], hybrid: false });
    index.setCorpus([[edited]]);
    await vi.waitFor(() => expect(index.snapshot().phase).toBe("ready"));
    expect(await retrieveHybridPassages("新段落", [edited], 3, 1, undefined, index)).toEqual({ hits: [edited], hybrid: true });
  });
});
