import { describe, expect, it } from "vitest";
import {
  activateDocInPane,
  closeDocInPane,
  collapsePane,
  createTabGroupsState,
  findPaneOfDoc,
  isSplitOpen,
  moveDocBetweenPanes,
  normalizeGroups,
  openDocInPane,
  pruneMissingDocs,
  reorderInPane,
  restoreGroups,
  setFocusedPane,
  snapshotGroups,
  type TabGroupsState,
} from "../src/workspace/tab-groups";

function groupsWith(primary: string[], secondary: string[], focused: "primary" | "secondary" = "primary"): TabGroupsState {
  return {
    primary: { tabs: primary, activeDocId: primary.at(-1) ?? null },
    secondary: { tabs: secondary, activeDocId: secondary.at(-1) ?? null },
    focused,
  } as TabGroupsState;
}

describe("tab groups: opening and closing", () => {
  it("starts with an empty secondary pane", () => {
    const state = createTabGroupsState(["a"], "a");
    expect(isSplitOpen(state)).toBe(false);
    expect(findPaneOfDoc(state, "a")).toBe("primary");
  });

  it("opens a document in the secondary pane and focuses it", () => {
    let state = groupsWith(["a"], []);
    state = openDocInPane(state, "secondary", "b");
    expect(state.secondary.tabs).toEqual(["b"]);
    expect(state.secondary.activeDocId).toBe("b");
    expect(state.focused).toBe("secondary");
    expect(isSplitOpen(state)).toBe(true);
  });

  it("moves an already-open document out of the primary pane instead of duplicating it", () => {
    const state = openDocInPane(groupsWith(["a", "b"], []), "secondary", "a");
    expect(state.secondary.tabs).toEqual(["a"]);
    expect(state.primary.tabs).toEqual(["b"]);
  });

  it("keeps the document in place when move is disabled", () => {
    const state = openDocInPane(groupsWith(["a"], []), "secondary", "a", { move: false });
    expect(state.primary.tabs).toEqual(["a"]);
    expect(state.secondary.tabs).toEqual(["a"]);
  });

  it("activates a neighbouring tab after closing", () => {
    const state = closeDocInPane(groupsWith(["a", "b", "c"], [], "primary"), "primary", "b");
    expect(state.primary.tabs).toEqual(["a", "c"]);
    expect(state.primary.activeDocId).toBe("c");
  });

  it("returns focus to the primary pane when the secondary empties", () => {
    const state = closeDocInPane(groupsWith(["a"], ["b"], "secondary"), "secondary", "b");
    expect(state.secondary.tabs).toEqual([]);
    expect(state.secondary.activeDocId).toBeNull();
    expect(state.focused).toBe("primary");
    expect(isSplitOpen(state)).toBe(false);
  });

  it("ignores closing a document that is not in the pane", () => {
    const state = groupsWith(["a"], []);
    expect(closeDocInPane(state, "secondary", "a")).toBe(state);
  });
});

describe("tab groups: moving and reordering", () => {
  it("moves a tab between panes at the requested index", () => {
    const state = moveDocBetweenPanes(groupsWith(["a", "b"], ["c", "d"]), "primary", "secondary", "a", 1);
    expect(state.primary.tabs).toEqual(["b"]);
    expect(state.secondary.tabs).toEqual(["c", "a", "d"]);
    expect(state.secondary.activeDocId).toBe("a");
    expect(state.focused).toBe("secondary");
  });

  it("reorders within the same pane", () => {
    const state = reorderInPane(groupsWith(["a", "b", "c"], []), "primary", "c", 0);
    expect(state.primary.tabs).toEqual(["c", "a", "b"]);
  });

  it("does not move a tab that is absent", () => {
    const state = groupsWith(["a"], []);
    expect(moveDocBetweenPanes(state, "primary", "secondary", "zzz", 0)).toBe(state);
  });

  it("activates only documents present in the pane", () => {
    const state = groupsWith(["a"], ["b"]);
    expect(activateDocInPane(state, "secondary", "a").secondary.activeDocId).toBe("b");
    expect(activateDocInPane(state, "secondary", "b").focused).toBe("secondary");
  });

  it("refuses to focus an empty secondary pane", () => {
    const state = groupsWith(["a"], []);
    expect(setFocusedPane(state, "secondary")).toBe(state);
  });
});

describe("tab groups: collapsing and pruning", () => {
  it("collapses the secondary pane into the primary", () => {
    const state = collapsePane(groupsWith(["a"], ["b"], "secondary"), "secondary");
    expect(state.primary.tabs).toEqual(["a", "b"]);
    expect(state.secondary.tabs).toEqual([]);
    expect(state.focused).toBe("primary");
  });

  it("is a no-op when collapsing the primary pane", () => {
    const state = groupsWith(["a"], ["b"]);
    expect(collapsePane(state, "primary")).toBe(state);
  });

  it("drops deleted documents from both panes", () => {
    const state = pruneMissingDocs(groupsWith(["a", "b"], ["c"], "secondary"), (id) => id !== "b" && id !== "c");
    expect(state.primary.tabs).toEqual(["a"]);
    expect(state.secondary.tabs).toEqual([]);
    expect(state.focused).toBe("primary");
  });

  it("normalizes focus away from an empty secondary pane", () => {
    const state = groupsWith(["a"], [], "secondary");
    expect(normalizeGroups(state).focused).toBe("primary");
  });
});

describe("tab groups: persistence", () => {
  it("round-trips the secondary pane and focus", () => {
    const state = groupsWith(["a"], ["b"], "secondary");
    const restored = restoreGroups(snapshotGroups(state), ["a"], "a");
    expect(restored.secondary.tabs).toEqual(["b"]);
    expect(restored.focused).toBe("secondary");
  });

  it("never restores a document into both panes", () => {
    const restored = restoreGroups(
      { secondaryTabs: ["a", "b"], secondaryActive: "b", focused: "secondary" },
      ["a"],
      "a"
    );
    expect(restored.secondary.tabs).toEqual(["b"]);
  });

  it("falls back to a single pane for invalid snapshots", () => {
    const restored = restoreGroups(null, ["a"], "a");
    expect(isSplitOpen(restored)).toBe(false);
    expect(restored.focused).toBe("primary");
  });

  it("ignores an unknown focused pane", () => {
    const restored = restoreGroups(
      { secondaryTabs: ["b"], secondaryActive: "b", focused: "bogus" as never },
      ["a"],
      "a"
    );
    expect(restored.focused).toBe("primary");
  });
});
