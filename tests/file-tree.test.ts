import { describe, it, expect } from "vitest";
import {
  addRecent,
  assignDocToGroup,
  buildFileTree,
  buildWorkspaceFolderTree,
  clearRecent,
  collectAllCollapsibleKeys,
  createDocFolderGroup,
  createEmptyOrganizerState,
  dissolveDocFolderGroup,
  fuzzyScore,
  isOrganizerKeyCollapsed,
  moveOrganizerItem,
  naturalCompare,
  normalizeDocOrganizerState,
  orderedDocIdsFromOrganizer,
  quickOpen,
  renameDocFolderGroup,
  reorderDocumentsByIds,
  reorderSiblingKeys,
  setAllOrganizerKeysCollapsed,
  sortFiles,
  toggleOrganizerKeyCollapsed,
  type FlatFile,
  type RecentEntry,
} from "../src/workspace/file-tree";

const files: FlatFile[] = [
  { name: "alpha.md", path: "/docs/alpha.md", relativePath: "docs/alpha.md" },
  { name: "beta.md", path: "/docs/beta.md", relativePath: "docs/beta.md" },
  { name: "chapter1.md", path: "/notes/chapter1.md", relativePath: "notes/chapter1.md" },
  { name: "chapter2.md", path: "/notes/chapter2.md", relativePath: "notes/chapter2.md" },
  { name: "chapter10.md", path: "/notes/chapter10.md", relativePath: "notes/chapter10.md" },
];

describe("file tree", () => {
  it("groups files into folders", () => {
    const tree = buildFileTree(
      files.map((f) => ({ name: f.name, path: f.relativePath, type: "file" as const }))
    );
    const folders = tree.filter((node) => node.type === "folder").map((node) => node.name);
    expect(folders).toEqual(["docs", "notes"]);
    const notes = tree.find((node) => node.name === "notes")!;
    expect(notes.children!.map((c) => c.name)).toEqual(["chapter1.md", "chapter2.md", "chapter10.md"]);
  });

  it("keeps empty folders out of the tree unless provided", () => {
    expect(buildFileTree([])).toEqual([]);
  });
});

describe("sorting", () => {
  it("sorts naturally so chapter2 precedes chapter10", () => {
    const sorted = sortFiles(files, "natural-asc").map((f) => f.name);
    expect(sorted.indexOf("chapter2.md")).toBeLessThan(sorted.indexOf("chapter10.md"));
  });

  it("sorts alphabetically when requested", () => {
    const sorted = sortFiles(files, "name-asc").map((f) => f.name);
    expect(sorted[0]).toBe("alpha.md");
  });

  it("reverses ordering", () => {
    const asc = sortFiles(files, "name-asc").map((f) => f.name);
    const desc = sortFiles(files, "name-desc").map((f) => f.name);
    expect(desc).toEqual([...asc].reverse());
  });

  it("compares naturally", () => {
    expect(naturalCompare("a2", "a10")).toBeLessThan(0);
  });
});

describe("fuzzy search", () => {
  it("matches subsequences", () => {
    expect(fuzzyScore("ch1", "chapter1.md")).not.toBeNull();
    expect(fuzzyScore("xyz", "chapter1.md")).toBeNull();
  });

  it("prefers boundary and consecutive matches", () => {
    const boundary = fuzzyScore("alpha", "alpha.md")!;
    const scattered = fuzzyScore("alpha", "a-l-p-h-a.md")!;
    expect(boundary).toBeLessThan(scattered);
  });

  it("returns recent-style matches for quick open", () => {
    const results = quickOpen(files, "ch2");
    expect(results[0]?.name).toBe("chapter2.md");
  });

  it("returns everything when the query is empty", () => {
    expect(quickOpen(files, "").length).toBe(files.length);
  });

  it("matches on the relative path", () => {
    const results = quickOpen(files, "notes");
    expect(results.some((f) => f.relativePath.startsWith("notes/"))).toBe(true);
  });
});

describe("recent files", () => {
  const entry = (path: string, openedAt: number): RecentEntry => ({
    path,
    title: path.split("/").pop()!,
    openedAt,
  });

  it("puts the newest file first", () => {
    let list = addRecent([], entry("/a.md", 1));
    list = addRecent(list, entry("/b.md", 2));
    expect(list.map((e) => e.path)).toEqual(["/b.md", "/a.md"]);
  });

  it("moves a reopened file to the front without duplicating", () => {
    let list = [entry("/a.md", 1), entry("/b.md", 2)];
    list = addRecent(list, entry("/a.md", 3));
    expect(list.map((e) => e.path)).toEqual(["/a.md", "/b.md"]);
  });

  it("caps the list", () => {
    let list: RecentEntry[] = [];
    for (let i = 0; i < 30; i++) list = addRecent(list, entry(`/f${i}.md`, i));
    expect(list.length).toBe(20);
  });

  it("clears", () => {
    expect(clearRecent()).toEqual([]);
  });
});

describe("workspace folder tree custom order & collapse keys", () => {
  it("computes folder fileCount and honours per-folder custom sort order", () => {
    const customOrder = {
      "": ["notes", "docs"],
      "notes": ["notes/chapter10.md", "notes/chapter1.md", "notes/chapter2.md"],
    };
    const tree = buildWorkspaceFolderTree(files, customOrder);
    expect(tree.map((n) => n.name)).toEqual(["notes", "docs"]);
    const notes = tree.find((n) => n.name === "notes")!;
    expect(notes.fileCount).toBe(3);
    expect(notes.children!.map((c) => c.name)).toEqual([
      "chapter10.md",
      "chapter1.md",
      "chapter2.md",
    ]);
  });

  it("reorders sibling keys accurately for before/after placements", () => {
    expect(reorderSiblingKeys(["a", "b", "c"], "a", "c", "after")).toEqual(["b", "c", "a"]);
    expect(reorderSiblingKeys(["a", "b", "c"], "c", "a", "before")).toEqual(["c", "a", "b"]);
  });
});

describe("document organizer: drag reorder, directory groups, collapse all / expand all", () => {
  const docIds = ["d1", "d2", "d3", "d4"];

  it("creates, renames, populates, reorders and dissolves groups safely without losing docs", () => {
    let org = normalizeDocOrganizerState(createEmptyOrganizerState(), docIds);
    expect(org.rootOrder).toEqual(["doc:d1", "doc:d2", "doc:d3", "doc:d4"]);

    const created = createDocFolderGroup(org, docIds, "设计资料", ["d2"], "g1");
    org = created.state;
    expect(org.groups).toEqual([{ id: "g1", name: "设计资料", docIds: ["d2"] }]);
    expect(org.rootOrder).toEqual(["doc:d1", "group:g1", "doc:d3", "doc:d4"]);

    // 拖拽 d4 进收纳目录 g1
    org = moveOrganizerItem(org, docIds, "doc:d4", "group:g1", "inside");
    expect(org.groups[0].docIds).toEqual(["d2", "d4"]);
    expect(orderedDocIdsFromOrganizer(org, docIds)).toEqual(["d1", "d2", "d4", "d3"]);

    // 分组内把 d4 拖到 d2 前面
    org = moveOrganizerItem(org, docIds, "doc:d4", "doc:d2", "before");
    expect(org.groups[0].docIds).toEqual(["d4", "d2"]);

    // 把 d2 拖出分组放到 root d1 之前
    org = moveOrganizerItem(org, docIds, "doc:d2", "doc:d1", "before");
    expect(org.groups[0].docIds).toEqual(["d4"]);
    expect(org.rootOrder).toEqual(["doc:d2", "doc:d1", "group:g1", "doc:d3"]);

    // 重命名目录并解散目录（文档全部回归根层级）
    org = renameDocFolderGroup(org, "g1", "核心归档");
    expect(org.groups[0].name).toBe("核心归档");

    org = dissolveDocFolderGroup(org, docIds, "g1");
    expect(org.groups).toEqual([]);
    expect(org.rootOrder).toEqual(["doc:d2", "doc:d1", "doc:d4", "doc:d3"]);

    const objs = docIds.map((id) => ({ id }));
    expect(reorderDocumentsByIds(objs, orderedDocIdsFromOrganizer(org, docIds)).map((o) => o.id)).toEqual([
      "d2",
      "d1",
      "d4",
      "d3",
    ]);
  });

  it("supports assignDocToGroup and one-click collapse all / expand all", () => {
    let org = normalizeDocOrganizerState(null, ["d1", "d2"]);
    org = createDocFolderGroup(org, ["d1", "d2"], "目录A", [], "gA").state;
    org = assignDocToGroup(org, ["d1", "d2"], "d1", "gA");
    expect(org.groups[0].docIds).toEqual(["d1"]);

    const wsTree = buildWorkspaceFolderTree(files);
    const allKeys = collectAllCollapsibleKeys(wsTree, org, true, true);
    expect(allKeys).toEqual(expect.arrayContaining(["sec:workspace", "ws:docs", "ws:notes", "sec:docs", "group:gA"]));

    org = setAllOrganizerKeysCollapsed(org, allKeys, true);
    expect(allKeys.every((k) => isOrganizerKeyCollapsed(org, k))).toBe(true);

    org = toggleOrganizerKeyCollapsed(org, "group:gA");
    expect(isOrganizerKeyCollapsed(org, "group:gA")).toBe(false);

    org = setAllOrganizerKeysCollapsed(org, allKeys, false);
    expect(allKeys.some((k) => isOrganizerKeyCollapsed(org, k))).toBe(false);
  });
});
