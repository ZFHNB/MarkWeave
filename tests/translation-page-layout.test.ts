import { expect, it } from "vitest";
import { alignPages, groupRuns } from "../src/translation/page-layout";
import { readingPairs, saveAlignment } from "../src/translation/edit";
import { blankDraft, prepareReview, remember } from "../src/translation/review";

function run(text: string, x = 5, y = 10, width = 140) { return { x, y, width, text, height: 10 }; }
it("joins words but keeps adjacent columns separate regardless of drawing order", () => {
  const lines = groupRuns([run("next column", 200), run("agreement", 54, 10, 56), run("Initial", 5, 10, 46)]);
  expect(lines.map(l => l.text)).toEqual(["Initial agreement","next column"]);
});
it("aligns hyphenated text across columns and pages, leaving adjacent figures intact", () => {
  const pairs = [
    { original:"We measured network performance across multiple servers and tested congestion control.", text:"我们在多台服务器上测量了网络性能，并测试了拥塞控制。" },
    { original:"This is a different paper.", text:"另一篇。" },
  ];
  const result = alignPages([[run("formance across multiple servers",220),run("We measured network per-"),run("Figure 3",10,50)],
    [run("and tested congestion control.")]],pairs);
  expect([...result.mapped]).toEqual([0]);
  expect(result.pages.flat().map(l=>l.translation).join("")).toBe(pairs[0].text);
  expect(result.pages[0].map(l=>l.x)).toEqual([5,220]);
  expect(alignPages([[run("This is a different")]], [...pairs,pairs[1]]).mapped.size).toBe(0);
});
it("avoids projecting stale translations after a user edit and preserves displayed values", () => {
  const review = prepareReview("We evaluated throughput.", {}, []);
  const draft = blankDraft();
  const e = review.entries[0];
  draft.progress[e.key] = remember(e, {text:"测量了 33% 的吞吐量。",review:false});
  saveAlignment("test", { review, draft });
  expect(readingPairs("测量了 45% 的吞吐量。", "test")[0].text).toContain("45%");
  expect(readingPairs("我们改测了延迟。", "test")).toEqual([]);
});
