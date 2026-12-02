import { describe, expect, it, vi } from "vitest";
import { chunkDocument, retrievePassages } from "../src/search/passages";
import { WorkspaceSearchIndex } from "../src/workspace/search-scope";

const folder = "D:/notes";
const file = (relativePath: string, mtime = 1) => ({
  name: relativePath.split("/").at(-1)!,
  relativePath,
  path: `${folder}/${relativePath}`,
  size: 40,
  mtime,
});
const signal = () => new AbortController().signal;

describe("incremental working folder index", () => {
  it("shares disk reads across lookups, prefers drafts, and rereads only paths changed by size, time or a watcher event", async () => {
    const a = file("spec/plan.md");
    const b = file("spec/schedule.md");
    const disk = new Map([[a.path, "已保存的蓝图"], [b.path, "旧版日期"]]);
    const reader = vi.fn(async (path: string) => ({ path, content: disk.get(path)! }));
    const index = new WorkspaceSearchIndex(reader);
    expect(index.update(folder, [a, b])).toBe(true);
    const first = await index.scope(() => [], signal());
    expect(first.documents).toHaveLength(2);
    const overlay = { id: "draft", path: a.path.replace(/\//g, "\\"), title: "正在写", content: "未保存的交付清单", dirty: true };
    const second = await index.scope(() => [overlay], signal());
    expect(second.documents.map((doc) => doc.content)).toEqual([overlay.content, "旧版日期"]);
    const hits = retrievePassages("交付清单", second.documents.flatMap(chunkDocument));
    expect(hits[0]?.document.id).toBe("draft");
    expect(reader).toHaveBeenCalledTimes(2);

    reader.mockClear();
    disk.set(b.path, "新版日期");
    const bChanged = { ...b, mtime: 2 };
    index.update(folder, [a, bChanged]);
    const refreshed = await index.scope(() => [], signal());
    expect(refreshed.documents[1].content).toBe("新版日期");
    expect(reader.mock.calls.map(([path]) => path)).toEqual([b.path]);

    disk.set(b.path, "外部改到同样长度");
    index.update(folder, [a, bChanged], [b.path]);
    expect((await index.scope(() => [], signal())).documents[1].content).toBe("外部改到同样长度");
    index.recordSave(a.path, "已保存的新蓝图");
    expect((await index.scope(() => [], signal())).documents[0].content).toBe("已保存的新蓝图");
  });

  it("removes renamed and deleted paths even when their old copies remain open", async () => {
    const old = file("drafts/old.md");
    const renamed = file("drafts/final.md", 2);
    const reader = vi.fn(async (path: string) => ({ path, content: "试行方案含预算" }));
    const index = new WorkspaceSearchIndex(reader);
    index.update(folder, [old]);
    const before = await index.scope(() => [], signal());
    index.update(folder, [renamed]);
    const after = await index.scope(() => before.documents, signal());
    const hits = retrievePassages("预算", after.documents.flatMap(chunkDocument));
    expect(hits.map(({ document }) => document.path)).toEqual([renamed.path]);
    expect(index.wasRemoved(old.path)).toBe(true);
    index.update(folder, []);
    expect((await index.scope(() => [...before.documents, ...after.documents], signal())).documents).toEqual([]);
  });

  it("cannot publish previous-folder reads after the user switches folders", async () => {
    const old = file("old.md");
    const fresh = { ...file("new.md"), path: "D:/other/new.md" };
    let finish!: (result: { path: string; content: string }) => void;
    const oldRead = new Promise<{ path: string; content: string }>((resolve) => { finish = resolve; });
    const reader = vi.fn(async (path: string) => path === old.path ? oldRead : { path, content: "新工作区" });
    const index = new WorkspaceSearchIndex(reader);
    index.update(folder, [old]);
    const request = index.scope(() => [], signal());
    index.update("D:/other", [fresh]);
    finish({ path: old.path, content: "之前的工作区" });
    expect((await request).documents.map((doc) => doc.path)).toEqual([fresh.path]);
  });
});
