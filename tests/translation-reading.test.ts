import { expect, it } from "vitest";
import { analyzeFrame, composeFrame, exportSheets, project } from "../src/translation/reading-frame";
import { alignPages, type PageLine, type PageRun } from "../src/translation/page-layout";
import { typeset } from "../src/translation/reading-type";
import { bookmark, readPairs, searchPairs } from "../src/translation/reading-state";

const size = { width: 400, height: 500 };
const row = (x: number, y: number, width = 160): PageRun =>
  ({ x, y, width, height: 10, text: "Current paper" });
function paper(single = false, solid = false) {
  const data = new Uint8ClampedArray(size.width * size.height * 4).fill(255);
  const lines = [row(80, 42, 240), row(80, 480, 240)];
  function ink(x: number, y: number, width: number, height: number) {
    for (let i = y; i < y + height; i++) for (let j = x; j < x + width; j++) data[(i * size.width + j) * 4] = 0;
  }
  for (let y = 80; y <= 420; y += 15) {
    if (y > 190 && y < 250) continue;
    if (single) lines.push(row(35, y, 324));
    else lines.push(row(35, y, 155), row(210, y, 150));
  }
  for (const l of lines) ink(l.x, l.y - 8, l.width, 9);
  // A full-width diagram with no text layer.
  ink(45, 195, 311, 40);
  if (solid) ink(195, 10, 10, 470);
  return analyzeFrame(size, lines, { ...size, data });
}
it("finds a real gutter and retains the title, full-width artwork and footer exactly once", () => {
  const frame = paper(), view = composeFrame(frame, true, true);
  expect(frame.seam).toBeCloseTo(200);
  expect(view.pieces.map(p => p.column)).toEqual(["full","left","right","full","left","right","full"]);
  expect(view.pieces.filter(p => p.y < 209 && p.y + p.height > 209).map(p => p.column)).toEqual(["full"]);
  expect(project(row(35, 155), view).y).toBeLessThan(project(row(210, 80), view).y);
  expect(project(row(35, 155), view).height).toBeGreaterThan(17);
  expect(frame.content.width).toBeLessThan(size.width);
  expect(view.pieces.reduce((sum,p)=>sum+p.width*p.height,0)).toBeCloseTo(frame.content.width * frame.content.height);
});
it("falls back for one-column pages and dangerous seams, and can keep every margin", () => {
  expect(composeFrame(paper(true), true, true).divided).toBe(false);
  expect(composeFrame(paper(false,true), true, true).divided).toBe(false);
  expect(composeFrame(paper(),false,false)).toMatchObject({ ...size, divided: false });
});
it("uses the same language order and page count in the exported layouts", () => {
  expect(exportSheets("spread",false)).toEqual([["en","zh"]]);
  expect(exportSheets("columns",true)).toEqual([["zh","en"]]);
  expect(exportSheets("vertical",true)).toEqual([["zh"],["en"]]);
  expect(exportSheets("translation",false)).toEqual([["zh"]]);
});
it("opens columns by default and remembers the independent reading choice on narrow screens", () => {
  expect(bookmark(null, [[]])).toMatchObject({ mode: "columns", cut: true, trim: true });
  for (const mode of ["translation", "vertical"] as const) {
    expect(bookmark({ mode }, [[]])).toMatchObject({ mode, cut: true });
    expect(bookmark({ mode, cut: false, reverse: true, trim: false }, [[]]))
      .toMatchObject({ mode, cut: false, reverse: true, trim: false });
  }
});
it("wraps translated paragraphs without changing decimals, units, acronyms or citations", () => {
  const original = ["We measured network traffic and compared","inference latency between workers with", "multiple network cards on each host."];
  const text = "在每个服务器上，GPU 通信带宽为 212 GB/s，首词元加速比为 1.04–2.73× [12, 20]。";
  const lines = original.map((s,i) => ({ ...row(20,100+i*12,191),text:s }));
  const mapping = alignPages([lines],[{original:original.join(" "),text}]);
  const printed = typeset(mapping.pages[0],s=>Array.from(s).reduce((n,c)=>n+(c.charCodeAt(0)>255?1:0.54),0));
  const strings = printed.map(l=>l.text);
  expect(strings.join("").replace(/\s/g,"")).toBe(text.replace(/\s/g,""));
  for (const term of ["212 GB/s","1.04–2.73×","[12, 20]"]) expect(strings.some(s=>s.includes(term))).toBe(true);
  expect(strings.every(s=>!/^[。，！：）】]/.test(s))).toBe(true);
  expect(printed.every(l => l.x >= 20 && l.x + l.width <= 211.001 && l.y < 128)).toBe(true);
});
it("deduplicates find hits per paragraph per page and revalidates stale reading preferences", () => {
  const pair: PageLine = { ...row(0,0), pair: 0, translation:"有流量" };
  const pages = [[], [pair,pair], [pair]];
  const input = [{original:"GPU traffic",text:"有流量"}];
  expect(searchPairs(pages,input,"gpu TRAFFIC")).toEqual([{index:1,pair:0},{index:2,pair:0}]);
  expect(searchPairs(pages,input,"流量")).toHaveLength(2);
  expect(bookmark({page:87,zoom:0,translatedOnly:true,left:-1,top:2},pages))
    .toMatchObject({page:1,zoom:100,left:0,top:1});
  expect(bookmark({translatedOnly:true},[[]]).translatedOnly).toBe(false);
});
it("starts at the first translation but retains a saved cover and finds masked source quantities", () => {
  const line: PageLine = { ...row(20,100), text: "Peak throughput: 212GBps", pair: 0, translation: "峰值吞吐量为 212 GB/s" };
  const pages = [[],[line]];
  expect(bookmark(null,pages).page).toBe(1);
  expect(bookmark({page:0},pages).page).toBe(0);
  expect(searchPairs(pages,[{ original:"Peak throughput: ⟦…⟧",text:line.translation }],"212 GBps"))
    .toEqual([{index:1,pair:0}]);
});
it("accepts a local reader snapshot and discards unrelated data", () => {
  const pairs = [{original:"Network",text:"网络"}];
  expect(readPairs(JSON.stringify({format:"markweave-reading-v1",pairs:[{...pairs[0],path:"ignored"}]}))).toEqual(pairs);
  expect(()=>readPairs(JSON.stringify({format:"other",pairs}))).toThrow();
  expect(()=>readPairs(JSON.stringify({format:"markweave-reading-v1",pairs:[{original:"missing"}]}))).toThrow();
});
