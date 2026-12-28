// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { linkDesktopPdf } from "../src/translation/linked-pdf";
import { alignPages, groupRuns, type PageRun } from "../src/translation/page-layout";
import { readingPairs } from "../src/translation/edit";
import { readingMath } from "../src/translation/reading-math";

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });
const signal = new AbortController().signal;
const md = (source: string) => "---\nsource_file: " + JSON.stringify(source) + "\n---\n文字";
const fileResponse = () => ({ ok: true, blob: async () => new Blob(["%PDF-1.7 physical pages"]) });
const note = "D:/notes/paper-译文 (2).md";

it("loads the annotated local PDF lazily and encodes spaces and hash marks once", async () => {
  const get = vi.fn(async () => fileResponse());
  vi.stubGlobal("fetch", get);
  const api = {statFile:vi.fn(async (path: string) => ({path,mtime:0,size:30}))};
  const link = linkDesktopPdf(api, md("D:\\papers\\hello #3.pdf"), note);
  expect(get).not.toHaveBeenCalled();
  const data = await link.load(signal);
  expect(data?.name).toBe("hello #3.pdf");
  expect(get.mock.calls[0][0]).toBe("app://markweave/__local/D:/papers/hello%20%233.pdf");
  expect(api.statFile).toHaveBeenCalledOnce();
});
it("prefers the Markdown binding for translation, independently of the comparison PDF", async () => {
  const api = {
    statFile: vi.fn(async (path: string) => ({ path, size: 40, mtime: 1 })),
    getPathForFile: () => "D:/reader/different.pdf",
  };
  const linked = linkDesktopPdf(api, md("original.pdf"), note, "D:/alternate.pdf");
  linked.remember(new File(["pdf"], "different.pdf"));
  expect(await linked.locate!()).toBe("D:/notes/original.pdf");
  expect(api.statFile).toHaveBeenCalledOnce();
  const source = "---\nsource_pdf: original.pdf\n---\ntext";
  expect(await linkDesktopPdf(api, source, note).locate!()).toBe("D:/notes/original.pdf");
});

it("uses a corrected PDF binding only for the same note, then tries legacy links and a sibling file", async () => {
  const get = vi.fn(async () => fileResponse());
  vi.stubGlobal("fetch",get);
  const api = {getPathForFile: () => "D:/moved/new.pdf"};
  const source = "---\nsource_pdf: old.pdf\n---\ntext";
  const link = linkDesktopPdf(api, source, note);
  link.remember(new File(["pdf"],"new.pdf"));
  expect((await linkDesktopPdf(api,source,note).load(signal))?.name).toBe("new.pdf");
  expect((await linkDesktopPdf(api,source,"D:/notes/other.md").load(signal))?.name).toBe("old.pdf");
  get.mockRejectedValueOnce(new Error("moved")).mockRejectedValueOnce(new Error("moved"));
  expect((await link.load(signal))?.name).toBe("paper.pdf");
  expect(JSON.stringify(localStorage)).not.toContain("%PDF");
});
it("never fetches remote links, network shares, non-PDF notes or stale aborted work", async () => {
  const get = vi.fn(async () => fileResponse());
  vi.stubGlobal("fetch", get);
  for (const path of ["https://example.test/x.pdf","\\\\host\\share\\a.pdf","D:/x.jpg"]) {
    expect(await linkDesktopPdf({},md(path)).load(signal)).toBeUndefined();
  }
  const stop = new AbortController();
  stop.abort();
  await expect(linkDesktopPdf({},md("D:/x.pdf")).load(stop.signal)).rejects.toMatchObject({name:"AbortError"});
  expect(get).not.toHaveBeenCalled();
});
it("accepts local YAML PDF references and skips a non-PDF response", async () => {
  const get = vi.fn(async () => fileResponse());
  vi.stubGlobal("fetch", get);
  for (const path of ["original paper.pdf", "'original paper.pdf'"]) {
    const source = "---\nsource_file: " + path + "\n---\ntext";
    expect((await linkDesktopPdf({},source,note).load(signal))?.name).toBe("original paper.pdf");
  }
  get.mockResolvedValueOnce({ok:true,blob:async()=>new Blob(["not a PDF"])});
  expect((await linkDesktopPdf({},md("D:/broken.pdf"),note).load(signal))?.name).toBe("paper.pdf");
  expect(() => linkDesktopPdf({getPathForFile:()=>{ throw Error("unavailable"); }}, "", note)
    .remember(new File(["abc"], "paper.pdf"))).not.toThrow();
});
const row = (text: string, x: number, y: number, width: number, height=10): PageRun => ({text,x,y,width,height});
it("connects a bold label, script fragments and the continuation below an intervening page figure", () => {
  const pages = [
    [row("Training:",10,180,40),row("We train all agents on",60,180,124),row("the first available task with state",10,192,181),row("6",100,220,6)],
    [row("Figure 2",28,34,54),row("s",10,140,4),row("0",14,141,4,7),row("and a",19,140,25),row("t",44,142,4,7),row("before scheduling the",50,140,132),row("remaining tasks in parallel.",10,152,132)],
  ];
  const pair = {original:"Training: We train all agents on the first available task with state ⟦…⟧ and ⟦…⟧ before scheduling the remaining tasks in parallel.",text:"训练：各智能体以首个可用任务及对应状态开始训练，随后并行调度剩余任务。"};
  const book = alignPages(pages,[pair]);
  expect(book.pages.map(l=>l.length)).toEqual([2,2]);
  expect(book.pages.flat().map(l=>l.translation).join("")).toBe(pair.text);
  expect(book.pages[0][0].text).toContain("Training:");
  expect(book.pages[1][0].width).toBe(172);
  expect(groupRuns([row("A:",0,10,13),row("Another column",70,10,88)])).toHaveLength(2);
  expect(alignPages([[...pages[0],row("Unrelated content.",10,204,146)]],[pair]).mapped.size).toBe(0);
});
it("distinguishes repeated paragraphs in body and appendix using adjacent independent evidence", () => {
  const same = "A comparison of several existing methods is given below.";
  const pairs = [
    {original:"Experimental setup",text:"实验设置"}, {original:same,text:"这里比较几种方法。"},
    {original:"Results and discussion",text:"结果分析"},{original:"Appendix for models",text:"模型附录"},
    {original:same,text:"下文对比已有的多种方法。"},
  ];
  const pages = [[row("Experimental setup",10,22,140),row(same,10,44,260)],
    [row("Appendix for models",10,22,140),row(same,10,44,260)]];
  expect(alignPages(pages,pairs).pages.map(page=>page.find(l=>l.text===same)?.translation)).toEqual([pairs[1].text,pairs[4].text]);
  expect(alignPages([[row(same,10,44,260)]],pairs).mapped.size).toBe(0);
});
it("orders scripts at their horizontal position before joining the surrounding PDF words", () => {
  const lines = groupRuns([row("and then act",100,50,62),row("i",96,46,3,7),
    row("Observe state",10,50,80),row("s",91,50,5),row("0",96,52,3,7)]);
  expect(lines).toHaveLength(1);
  expect(lines[0].text.replace(/\s/g,"")).toMatch(/^Observestates(?:0i|i0)andthenact$/);
  expect(lines[0].below).toBeGreaterThan(0.27);
});
it("assigns two complete copies in one column in order when the section repeats a passage", () => {
  const same = "Each solver produced a feasible plan without violating any constraints.";
  const pairs = [{original:"Evaluation summary",text:"评估总结"},{original:same,text:"两个求解器都得到了可行解。"},
    {original:same,text:"各求解器均给出了满足约束的规划。"}];
  const result = alignPages([[row("Evaluation summary",10,22,120),
    row(same,10,44,300), row(same,10,92,300)]],pairs);
  expect(result.pages[0].filter(l=>l.text===same).map(l=>l.translation)).toEqual(pairs.slice(1).map(p=>p.text));
});
it("uses neighboring algorithm instructions to locate masked and unmasked loop counters", () => {
  const pairs=[
    {original:"Initialize the policy parameters",text:"初始化策略参数"},
    {original:"⟦…⟧: for i = ⟦…⟧ to N do",text:"4：对于 i 从 1 到 N 执行"},
    {original:"Initialize replay and critic",text:"初始化回放与评论家"},
    {original:"⟦…⟧: for ⟦…⟧ to ⟦…⟧ do",text:"4：对 i=1 到 N 执行"},
    {original:"⟦…⟧: Input: target graph ⟦…⟧",text:"1 输入：目标图 G"},
  ];
  const code = row("4: for i = 1 to N do",10,60,117);
  const book = alignPages([[row(pairs[0].original,10,35,162),code],
    [row(pairs[2].original,10,35,151),code,row("1: Input: target graph G",10,170,150)]],pairs);
  expect(book.pages.map(lines=>lines.find(l=>l.text===code.text)?.pair)).toEqual([1,3]);
  expect(book.mapped.has(4)).toBe(true);
});
it("joins old set-size fragments in prose and preserves deliberate table boundaries and edits", () => {
  localStorage.setItem("markweave.pairs.v1.example",JSON.stringify([
    {original:"We assign tasks to",text:"把任务分配给"}, {original:"A",text:"一个"},
    {original:"agents using the earliest available schedule.",text:"个智能体，使用最早可用的调度方案。"},
  ]));
  const paired = readingPairs("把任务分配给 |一个| 个智能体，使用最早可用的调度方案。","example");
  expect(paired).toEqual([{original:"We assign tasks to |A| agents using the earliest available schedule.",text:"把任务分配给 |A| 个智能体，使用最早可用的调度方案。"}]);
  expect(readingPairs("| 把任务分配给 |一个| 个智能体，使用最早可用的调度方案。 |","example")).toHaveLength(3);
  expect(readingPairs("个智能体，使用最早可用的调度方案完成。","example")[0].text).toContain("完成");
  expect(readingPairs("清晨湖面泛起涟漪。","example")).toEqual([]);
});
it("reassembles consecutive set sizes when a verbatim identifier needs no translation record", () => {
  localStorage.setItem("markweave.pairs.v1.counts",JSON.stringify([
    {original:"The number of agents",text:"智能体的数量"}, {original:"A",text:"一个"},
    {original:", and the number of tasks",text:"，以及任务的数量"},
    {original:"determine the cost.",text:"决定开销。"},
  ]));
  const pairs = readingPairs("智能体的数量 |一个|，以及任务的数量 |T|决定开销。","counts");
  expect(pairs.map(p=>p.original)).toEqual(["The number of agents |A|, and the number of tasks |T| determine the cost."]);
});
it("retains mathematical structure in compact PDF text without touching source Markdown", () => {
  expect(readingMath("状态 $s_{0}$ 和 $\\pi_{TA}$，$\\alpha + \\beta$。")).toBe("状态 s₀ 和 π_TA，α+β。");
  expect(readingMath("比例 $\\frac{a+b}{c}$")).toBe("比例 (a+b)/c");
  expect(readingMath("状态 $\\bar{T}$，$\\alpha_t$，$t^{th}$")).toBe("状态 T\u0305，αₜ，tᵗʰ");
  expect(readingMath("代价 $\\notacommand$")).toBe("代价 $\\notacommand$");
});
