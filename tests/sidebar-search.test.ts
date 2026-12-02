import { describe, expect, it } from "vitest";
import { chunkDocument } from "../src/search/passages";
import { quickOpen } from "../src/workspace/file-tree";
import { mergeSearchResults } from "../src/workspace/sidebar-search";

describe("sidebar search results", () => {
  it("merges a literal filename hit with its first excerpt and keeps additional excerpts", () => {
    const file = { path: "D:\\Notes\\Design.md", name: "Design.md", relativePath: "Design.md" };
    const excerpts = chunkDocument({
      id: "draft-1", path: "D:/Notes/Design.md", title: "Design.md", content: "Design first.\n\nDesign second.",
    });
    const other = chunkDocument({ id: "other", title: "Notes.md", content: "Design third." });
    const hits = mergeSearchResults([file], [other[0], ...excerpts], "design");
    expect(hits).toEqual([
      { file, passage: excerpts[0] },
      { file: { path: "other", name: "Notes.md", relativePath: "" }, passage: other[0] },
      { file, passage: excerpts[1] },
    ]);
  });

  it("includes name-only and body-only results in the same list", () => {
    const literal = { path: "draft-1", name: "Plans", relativePath: "" };
    const fuzzy = { path: "draft-2", name: "Plnas.md", relativePath: "" };
    const body = chunkDocument({ id: "draft-3", title: "Outline", content: "These are our plans." });
    const hits = mergeSearchResults(quickOpen([literal, fuzzy], "plans"), body, "plans");
    expect(hits.map(({ file }) => file.path)).toEqual(["draft-1", "draft-3", "draft-2"]);
  });
});
