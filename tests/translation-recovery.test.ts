import { expect, it, vi } from "vitest";
import { planDocument, type Task } from "../src/translation/document";
import { checkMeaning } from "../src/translation/quality";
import { validTranslation, translateSegment, batchTexts } from "../src/translation/protocol";
import { integrityIssue, rechecked } from "../src/translation/validation";
import { splitRequests } from "../src/translation/fragments";
import { prepareReview, blankDraft, resultFor, remember } from "../src/translation/review";
import { runTranslation, translationOutput, translationDraft } from "../src/translation/job";
import { PaperSources } from "../src/translation/paper-sources";

const part = (s: string) => planDocument(s,{ abbreviations: true }).find(p=>p.task)!;
const signal = new AbortController().signal;

it("reuses the exact imported Markdown across papers until the user changes or saves it", () => {
  const sources = new PaperSources();
  const a = {id: "a", filePath: "a.md"}, b = {id: "b", filePath: "b.md"};
  const raw = "Author\\* author@example.org";
  const shown = "Author* [author@example.org](mailto:author@example.org)";
  sources.loaded(a, raw, shown);
  sources.loaded(b, "Other\\* title", "Other* title");
  expect(sources.read({...a}, shown, false)).toBe(raw);
  expect(sources.read(a, shown + " edited", false)).toBe(shown + " edited");
  expect(sources.read(a, shown, true)).toBe(shown);
  expect(sources.read({...a, filePath:"moved.md"}, shown, false)).toBe(shown);
  const again = shown + "\n";
  sources.redisplayed(a, shown, again);
  expect(sources.read(a, again, false)).toBe(raw);
  expect(sources.read(a, again + "edited", false)).toBe(again + "edited");
  sources.redisplayed(a, again + "edited", shown + " revised");
  expect(sources.read(a, shown + " revised", false)).toBe(again + "edited");
  sources.retain([b]);
  expect(sources.read(a, shown, false)).toBe(shown);
  expect(sources.read(b, "Other* title", false)).toBe("Other\\* title");
  sources.forget(b.id);
  expect(sources.read(b, "Other* title", false)).toBe("Other* title");
});

it.each([
  ["Does the study report all results regardless of whether the code is provided or not?", "无论是否提供代码，研究是否报告了所有结果？"],
  ["If the authors answer No, they should explain the circumstances.", "如果作者回答“否”，则应当解释具体情况。"],
  ["The arrows indicate higher is better and lower is better respectively.", "箭头分别表示越高越好和越低越好。"],
])("recognizes a preserved qualification in %s", (s,t) => expect(checkMeaning(s,t)).toEqual([]));

it("continues to flag real omissions and reversed comparisons", () => {
  expect(checkMeaning("If the authors answer No, they must not submit.", "如果作者回答“否”，则必须提交。").join()).toContain("否定");
  expect(checkMeaning("If the authors answer No, they should explain why.", "作者应解释原因。").join()).toContain("否定");
  expect(checkMeaning("The result did not improve.", "结果是否更好？").join()).toContain("否定");
  expect(checkMeaning("Higher is better and lower is better.", "越高越好。").join()).toContain("漏译");
  expect(checkMeaning("Higher is better and lower is better.", "越高越差且越低越好。").join()).toContain("相反");
});

it.each([
  ["It delivered 70.80% more feasible tasks than the MILP solver.", "可行任务比⟦1⟧求解器多⟦0⟧。"],
  ["Results show a 20×-250× speedup over the best GNN.", "相比最好的⟦2⟧，加速比为⟦0⟧至⟦1⟧。"],
  ["It is OK to report 1-sigma error bars.", "报告⟦1⟧西格玛误差棒是⟦0⟧的。"],
  ["We complete 125% more tasks in 4% of the time.", "仅用⟦1⟧的时间就能多完成⟦0⟧的任务。"],
])("accepts a localized reordering only when it preserves the relation in %s", (source,reply) => {
  const task = part(source).task!;
  expect(validTranslation(task,reply)).toBe(true);
  expect(batchTexts([task], JSON.stringify({translations:[{id:0,text:reply}]}))).toEqual([reply]);
  expect(validTranslation(task,reply.replace("⟦0⟧","⟦1⟧"))).toBe(false);
});
it("rejects swapped quantities, math, causal terms and ungrounded moves", () => {
  const task = part("We complete 125% more tasks in 4% of the time.").task!;
  expect(validTranslation(task,"仅用⟦0⟧的时间就能多完成⟦1⟧的任务。")).toBe(false);
  expect(validTranslation(task,"任务多⟦1⟧，耗时为⟦0⟧。")).toBe(false);
  expect(validTranslation(task,"仅用⟦1⟧的时间就能减少⟦0⟧的任务。")).toBe(false);
  expect(validTranslation(part("We complete $n$ more tasks in $t$ of the time.").task!,
    "仅用⟦1⟧的时间就能多完成⟦0⟧的任务。")).toBe(false);
  expect(validTranslation(part("ABC causes XYZ.").task!,"⟦1⟧导致⟦0⟧。")).toBe(false);
});

it("revalidates the exact prior candidate offline, honors edits and never marks an unsafe one done", async () => {
  const review=prepareReview("The solver completes 70.80% more jobs than the MILP solver.\n\nIf they answer No, they must explain.\n\nConfirmed.",{abbreviations:true},[]);
  const draft=blankDraft();
  const [a,b,c]=review.entries;
  draft.progress[a.key]=remember(a,{text:a.part.source,failed:true,review:true,suggestion:"该求解器比 MILP 求解器多完成 70.80% 的任务。"});
  draft.progress[b.key]=remember(b,{text:b.part.source,failed:true,review:true,suggestion:"若回答“否”，则须说明。",issues:["否定"]});
  draft.progress[c.key]=remember(c,{text:"已确定。",review:false,manual:true});
  const request=vi.fn();
  const before=JSON.stringify(draft);
  await runTranslation({review,draft,request,signal,onProgress:vi.fn()});
  expect(request).not.toHaveBeenCalled();
  expect(resultFor(a,draft.progress)?.recovered).toBe(true);
  expect(translationOutput(review,draft.progress)).toContain("已确定。");
  expect(JSON.stringify(draft)).toBe(before);
  for (const text of ["比 MILP 多 60.00% 的任务。","比 MILP 多 70.80% 和 70.80%。","比 MILP 多 70.80% 的任务。<a>"]) {
    expect(rechecked(a.part,text)).toBe(false);
  }
  draft.progress[a.key].version="different source settings";
  expect(resultFor(a,draft.progress)).toBeUndefined();
});

it("protects a complete model ID on the wire and does not override a glossary target",async()=>{
  const p=part("We compare CA-EDF and SeqTARGETNET\\ER with trained models.");
  const request=vi.fn().mockResolvedValue("我们比较了⟦0⟧和⟦1⟧与训练后的模型。");
  const result=await translateSegment(p,request,signal);
  expect(result.text).toContain("CA-EDF 和 SeqTARGETNET\\ER");
  expect(request.mock.calls[0][0].terms.map((t:{source:string})=>t.source)).toEqual(["CA-EDF","SeqTARGETNET\\ER"]);
  const explicit=planDocument("Use CA-EDF.",{abbreviations:true,glossary:[{source:"EDF",target:"最早截止时间"}]})[0];
  expect(splitRequests(explicit)).toBeUndefined();
});

it("separates HTML cells in single and batch pipelines, preserving identifiers, numeric cells, and spacing",async()=>{
  const table='<table><tr><td rowspan="2"> Title </td><td>Seq-MODEL\\ R-10 Seq-MODEL\\ R-11</td><td>11.2%</td><td>Score</td></tr></table>';
  const review=prepareReview(table,{abbreviations:true},[]);
  const request=Object.assign(vi.fn().mockResolvedValueOnce("标题").mockResolvedValueOnce("得分"),{batch:vi.fn()});
  const draft=blankDraft();
  await runTranslation({review,draft,request,signal,onProgress:vi.fn()});
  expect(request.batch).not.toHaveBeenCalled();
  expect(request.mock.calls.map(([task])=>task.text)).toEqual(["Title","Score"]);
  expect(translationOutput(review,draft.progress)).toBe(table.replace("Title","标题").replace("Score","得分"));
  const names=part("Seq-MODEL\\ R-10</td><td>Seq-MODEL\\R");
  expect(names.task?.verbatim).toBe(true);
  expect((await translateSegment(names,request,signal)).text).toBe(names.source);
  expect(request).toHaveBeenCalledTimes(2);
});
it("retains obviously damaged extraction without translating word endings",async()=>{
  const source="<tr><td>Tim</td><td>e Performanc</td><td>e of methods</td></tr>";
  const request=vi.fn();
  const result=await translateSegment(part(source),request,signal);
  expect(request).not.toHaveBeenCalled();
  expect(result).toMatchObject({text:source,review:true});
  expect(result.issues?.join()).toContain("断词");
  const review = prepareReview(source, {abbreviations:true}, []);
  const progress = { [review.entries[0].key]: remember(review.entries[0], result) };
  expect(translationOutput(review, progress)).toBe(source);
  expect(translationDraft(review, progress)).toContain("（原稿第 1 行）原表疑似跨单元格断词");
});

it("splits without leaking math, retries only bad fragments and keeps stable outer keys",async()=>{
  const text=Array.from({length:12},(_,i)=>"Our method measured the duration for an agent on the graph with reward $x_"+i+"$ at "+i+" seconds.").join(" ");
  const review=prepareReview(text,{},[]);
  expect(review.entries).toHaveLength(1);
  const p=review.entries[0].part;
  const fragments=splitRequests(p)!;
  expect(fragments.length).toBeGreaterThan(1);
  const good=(task:Task)=>"我们的方法测量了图上智能体的运行时间及对应的奖励值。".repeat(4)+(task.text.match(/⟦\d+⟧/g)??[]).join(" ");
  let count=0;
  const request=vi.fn(async(task:Task)=>++count>=fragments.length?"遗漏了标记":good(task));
  const first=await translateSegment(p,request,signal);
  expect(first.failed).toBe(true);
  expect(first.rejected).toContain("遗漏了标记");
  expect(first.issues?.join()).toContain("标记数量");
  expect(JSON.stringify(request.mock.calls)).not.toContain("$x_");
  const resume=vi.fn(async(task:Task)=>good(task));
  const final=await translateSegment(p,resume,signal,undefined,first);
  expect(resume).toHaveBeenCalledTimes(1);
  expect(final.failed).toBeUndefined();
  expect(final.text.match(/\$x_\d+\$/g)).toEqual(text.match(/\$x_\d+\$/g));
});

it.each(["pause", "disconnect"])("resumes inside a table after a %s without resending accepted cells", async reason => {
  const source = "<table><tr><td>Title</td><td>Duration</td><td>Comment</td></tr></table>";
  const review = prepareReview(source, {}, []);
  const [entry] = review.entries;
  const draft = blankDraft();
  const stop = new AbortController();
  const checkpoint = vi.fn();
  const request = vi.fn(async (task: Task) => {
    if (task.text === "Title") return "标题";
    if (reason === "disconnect") throw new Error("offline");
    stop.abort();
    return "过期返回";
  });
  await expect(runTranslation({review, draft, request, signal:stop.signal, onProgress:checkpoint})).rejects.toThrow();
  expect(checkpoint).toHaveBeenCalledWith(0, 0);
  const saved = JSON.parse(JSON.stringify(draft));
  const partial = resultFor(entry, saved.progress);
  expect(partial).toMatchObject({interrupted:true, failed:true, review:false});
  expect(Object.values(partial!.fragments!).map(f => f.text)).toEqual(["标题"]);
  expect(translationOutput(review, saved.progress)).toBeUndefined();
  expect(translationDraft(review, saved.progress)).toContain("本段已保存 1 / 3 个片段");
  const resume = vi.fn(async (task: Task) => task.text === "Duration" ? "耗时" : "说明");
  await runTranslation({review, draft:saved, request:resume, signal, onProgress:checkpoint});
  expect(resume.mock.calls.map(([t]) => t.text)).toEqual(["Duration","Comment"]);
  expect(checkpoint).toHaveBeenLastCalledWith(0, 1);
  expect(translationOutput(review, saved.progress)).toBe(
    "<table><tr><td>标题</td><td>耗时</td><td>说明</td></tr></table>");
  expect(resultFor(entry, saved.progress)?.fragments).toBeUndefined();
});

it("keeps a prior complete result if a single-paragraph retry loses the connection", async () => {
  const review = prepareReview("<tr><td>Duration</td><td>Cost</td></tr>", {}, []);
  const draft = blankDraft();
  const [entry] = review.entries;
  draft.progress[entry.key] = remember(entry, {text:"<tr><td>时长</td><td>费用</td></tr>",review:false});
  const request = vi.fn().mockResolvedValueOnce("耗时").mockRejectedValueOnce(new Error("offline"));
  await expect(runTranslation({review, draft, request, signal, only:entry, onProgress:vi.fn()})).rejects.toThrow("offline");
  expect(translationOutput(review,draft.progress)).toBe("<tr><td>时长</td><td>费用</td></tr>");
});

it("keeps raw failures read-only, diagnoses the cause and exports a separately marked, non-destructive draft",async()=>{
  const md='---\r\ntitle: Local\r\n---\r\n\r\n# Study\r\n\r\nCheck $x$.\r\n\r\n| Label | 10 |\r\n';
  const review=prepareReview(md,{},[]);
  const draft=blankDraft();
  const [a,b]=review.entries;
  draft.progress[a.key]=remember(a,{manual:true,text:"研究",review:false});
  const rejected=await translateSegment(b.part,async()=>"<img src=bad>缺失",signal);
  expect(rejected.suggestion).toBeUndefined();
  expect(rejected.rejected).toContain("img");
  draft.progress[b.key]=remember(b,rejected);
  expect(integrityIssue(b.part.task!,"检查⟦0⟧⟦0⟧")).toContain("数量");
  expect(translationOutput(review,draft.progress)).toBeUndefined();
  const output=translationDraft(review,draft.progress);
  expect(output.startsWith(md.replace("Study","研究"))).toBe(true);
  expect(output).toContain("第 2 段（原稿第 7 行）");
  expect(output).toContain("第 3 段（原稿第 9 行）");
  expect(output).not.toContain("img src");
  expect(translationOutput(review,draft.progress)).toBeUndefined();
});
