import { expect, it, vi } from "vitest";
import { planDocument, type Task } from "../src/translation/document";
import { splitRequests } from "../src/translation/fragments";
import { blankDraft, prepareReview, remember, resultFor } from "../src/translation/review";
import { runTranslation, translationOutput } from "../src/translation/job";
import { batchTexts, translateSegment, validTranslation, translationMessages } from "../src/translation/protocol";

// Synthetic benchmark. Chinese moves both problem dimensions to the front
// and reports each time share before the corresponding performance gain.
const intro = "We compare two baselines and find that our plans are 12.40% better than competing metaheuristics in 0.80% of the time, with 31.50% better performance than the GNN baseline in 5.20% the time in 12 agent-24 task problems,";
const source = intro + " while improving on partial schedules by 52.30% after the exact solver ran for 3 hours and our planner ran for less than 8 seconds in 32 agent-150 task problems.";
const reply = "与两种基线比较后发现，在⟦5⟧智能体-⟦6⟧任务场景下，我们的方案在⟦1⟧的时间比例内比其他元启发式方法好⟦0⟧，在⟦4⟧的时间比例内比⟦3⟧基线性能好⟦2⟧，";
const rest = "与部分调度方案相比，性能提高了⟦0⟧，精确求解器耗时⟦1⟧小时，本方法用时不到⟦2⟧秒。上述结果来自⟦3⟧个智能体和⟦4⟧项任务的问题。";
const options = {abbreviations:true};
const review = prepareReview(source,options,[]);
const [entry] = review.entries;
const [first,second] = splitRequests(entry.part)!;
const task = first.task!;
const signal = new AbortController().signal;

it("validates dimensions, grouped gains, comparison method and time shares despite a Chinese change of order", async () => {
  expect(first.source).toBe(intro);
  expect(task.text.match(/⟦\d+⟧/g)).toHaveLength(7);
  expect(validTranslation(task,reply)).toBe(true);
  expect(batchTexts([task],JSON.stringify({translations:[{id:0,text:reply}]}))).toEqual([reply]);
  const request = vi.fn().mockResolvedValueOnce(reply).mockResolvedValueOnce(rest);
  const answer = await translateSegment(entry.part,request,signal);
  expect(request).toHaveBeenCalledTimes(2);
  expect(answer.failed).toBeUndefined();
  expect(answer.text).toMatch(/12智能体-24任务.*0\.80%.*12\.40%.*5\.20%.*GNN.*31\.50%/);
  expect(answer.text).not.toMatch(/⟦|We compare/);
});

const swap = (a:number,b:number) => reply.replace('⟦'+a+'⟧','@').replace('⟦'+b+'⟧','⟦'+a+'⟧').replace('@','⟦'+b+'⟧');
it.each([
  swap(0,1),swap(2,4),swap(0,2),swap(1,4),swap(5,6),swap(3,4),
  reply.replace("智能体","任务"),reply.replace("元启发式","启发式"),
  reply.replace("性能好","性能差"),reply.replace("性能好","性能并未提升"),
  reply.replace("⟦4⟧的时间比例内","⟦4⟧的精度下"),reply.replace("⟦6⟧","24"),
  reply.replace("⟦4⟧","⟦3⟧"),reply.replace("⟦3⟧",""),
])("rejects a broken comparison even when other marker roles are correct (%#)", bad=>{
  expect(validTranslation(task,bad)).toBe(false);
});
it("uses roles for other values without permitting a formula, reference or anonymous comparator to move",()=>{
  const make = (s:string) => planDocument(s,options)[0].task!;
  const template = "Our schedules are 8% better than the ABC solver in 50% of the time in 9 agent-75 task problems.";
  const output = "在⟦3⟧个智能体和⟦4⟧项任务的场景中，我们仅用⟦2⟧的时间，调度性能就比⟦1⟧求解器提高了⟦0⟧。";
  expect(validTranslation(make(template),output)).toBe(true);
  for (const s of [template.replace("8%","$x$"),template.replace("9 agent","[9] agent"),template.replace("ABC","$M$")]) {
    expect(validTranslation(make(s),output)).toBe(false);
  }
});

function previous(rejected:string) {
  const draft = blankDraft();
  draft.options = options;
  const start = second.start - entry.part.start;
  draft.progress[entry.key] = remember(entry,{
    text:source, failed:true, review:true, suggestion:first.source+" 已校验的第二片段。",
    fragments:{[start]:{source:second.source,text:"已校验的第二片段。",review:false}},
    issues:["分段校验未通过，缺少可靠译文的片段保留原文","片段 1/2　保护标记次序变化，无法确认术语、数值或公式的对应关系"],
    rejected,
  });
  return draft;
}
it("recovers a labeled rejected fragment from the saved release entirely offline and reuses the accepted sibling",async()=>{
  const draft = previous("片段 1/2　"+reply);
  const before = JSON.stringify(draft);
  const request = vi.fn();
  expect(resultFor(entry,draft.progress)?.recovered).toBe(true);
  await runTranslation({review,draft,request,signal,onProgress:vi.fn()});
  expect(request).not.toHaveBeenCalled();
  expect(translationOutput(review,draft.progress)).toMatch(/12\.40%.*31\.50%.*已校验的第二片段。/);
  expect(JSON.stringify(draft)).toBe(before);
});

it("never promotes a rejection with missing, stale or incorrect fragment evidence",()=>{
  for (const bad of ["片段 2/2　"+reply, "片段 1/3　"+reply, reply, "片段 1/2　"+swap(0,1), "片段 1/2　"+reply+"\nextra"]) {
    const draft=previous(bad);
    expect(translationOutput(review,draft.progress)).toBeUndefined();
    expect(resultFor(entry,draft.progress)?.suggestion).toBeUndefined();
  }
  const stale=previous("片段 1/2　"+reply);
  Object.values(stale.progress[entry.key].fragments!)[0].source="A changed article.";
  expect(translationOutput(review,stale.progress)).toBeUndefined();
});
it("does not use mixed source and target text as a review candidate",async()=>{
  const request = vi.fn(async (t:Task)=>t.text===task.text ? swap(0,1) : rest);
  const failed = await translateSegment(entry.part,request,signal);
  expect(failed.failed).toBe(true);
  expect(failed.suggestion).toBeUndefined();
  expect(Object.keys(failed.fragments!)).toHaveLength(1);
  const resume = vi.fn().mockResolvedValue(reply);
  const ok = await translateSegment(entry.part,resume,signal,undefined,failed);
  expect(resume).toHaveBeenCalledTimes(1);
  expect(ok.failed).toBeUndefined();
});

const fixed = planDocument("The scheduler evaluates $x$ and $y$ in 25 ms.")[0];
const slots = [{id:0,text:"调度器评估"}, {id:1,text:"和"}, {id:2,text:"，用时为"}];
it("uses one structured retry to bind translated prose to local formulas and quantities", async () => {
  const ordinary = JSON.parse(translationMessages(fixed.task!,false)[1].content);
  expect(ordinary.slots).toBeUndefined();
  const messages = translationMessages(fixed.task!,true);
  const job = JSON.parse(messages[1].content);
  expect(job.slots.map((s:{id:number})=>s.id)).toEqual([0,1,2]);
  expect(messages[1].content).not.toMatch(/\$x\$|\$y\$|25 ms/);
  const request = vi.fn().mockResolvedValueOnce("漏掉了标记").mockResolvedValueOnce(JSON.stringify({slots}));
  const result = await translateSegment(fixed,request,signal);
  expect(result.failed).toBeUndefined();
  expect(result.text).toBe("调度器评估$x$和$y$，用时为25 ms.");
  expect(request.mock.calls.map(call=>call[1])).toEqual([false,true]);
});
it.each([
  [slots[1],slots[0],slots[2]], [slots[0],slots[0],slots[2]], slots.slice(0,2),
  [{id:0,text:""},slots[1],slots[2]], [slots[0],{id:1,text:"⟦1⟧"},slots[2]],
  [slots[0],slots[1],{id:2,text:"，用时 999 毫秒"}],
  [{id:0,text:"调度器评估<img>"},slots[1],slots[2]],
  [{id:0,text:"调度器评估"},slots[1],{id:2,text:"，用时\n"}],
].map(bad => ({bad})))("refuses malformed repair slots (%#)", async ({bad})=>{
  const request = vi.fn().mockResolvedValueOnce("不完整").mockResolvedValueOnce(JSON.stringify({slots:bad}));
  const result = await translateSegment(fixed,request,signal);
  expect(result.failed).toBe(true);
  expect(result.text).toBe(fixed.source);
  expect(request).toHaveBeenCalledTimes(2);
});

it("checks meaning again after reassembling the protected markers", async () => {
  const p = planDocument("The score did not increase from 2 to 5.")[0];
  const request = vi.fn().mockResolvedValueOnce("漏译").mockResolvedValueOnce(
    JSON.stringify({slots:[{id:0,text:"分数从"},{id:1,text:"增加到"}]}));
  const result = await translateSegment(p,request,signal);
  expect(result.failed).toBeUndefined();
  expect(result.text).toContain("分数从2增加到5");
  expect(result.review).toBe(true);
  expect(result.issues?.join()).toContain("否定");
});
