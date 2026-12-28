// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { blankDraft, prepareReview, readDraft, remember, resultFor } from "../src/translation/review";
import { runTranslation, translationReport, translationOutput } from "../src/translation/job";
import { createTranslationStatus } from "../src/translation/background";
import { splitRequests } from "../src/translation/fragments";
import { readingPairs } from "../src/translation/edit";
import type { Task } from "../src/translation/document";

afterEach(() => localStorage.clear());

it("recovers a legacy negative answer but keeps reversed conclusions and altered quantities pending", () => {
  const review = prepareReview("If they answer No, they must explain.\n\nWe did not increase the cost.\n\nWe tested 24 devices.", {}, []);
  const draft = blankDraft();
  const candidates = ["若回答“否”，则须说明。", "我们提高了成本。", "我们测试了42台设备。"];
  review.entries.forEach((entry, i) => {
    draft.progress[entry.key] = remember(entry, {
      text: entry.part.source, failed: true, review: true, suggestion: candidates[i],
    });
  });
  const copy = translationReport(review, draft.progress);
  expect(copy.fallback).toEqual([2, 3]);
  expect(copy.content).toContain(candidates[0] + "\n\nWe did not increase the cost.\n\nWe tested 24 devices.");
  expect(translationOutput(review, draft.progress)).toBeUndefined();
  draft.progress[review.entries[0].key].interrupted = true;
  expect(translationReport(review, draft.progress).content).toBeUndefined();
});

it("repairs sentences independently, limits terms by sentence and validates the recombined paragraph", async () => {
  const review = prepareReview("We used 24 devices. We did not use 6 workers.",{},[]);
  const draft = blankDraft();
  const request = vi.fn(async (task:Task) => {
    if (!task.repair) return "遗漏数值。";
    return task.text.includes("devices") ? "我们使用了⟦0⟧台设备。" : "我们没有使用⟦1⟧名工人。";
  });
  await runTranslation({review,draft,request,autoRepair:true,signal:new AbortController().signal,onProgress:vi.fn()});
  expect(request.mock.calls).toHaveLength(4);
  expect(request.mock.calls.slice(2).map(([t])=>t.quantities)).toEqual([["⟦0⟧"],["⟦1⟧"]]);
  expect(translationOutput(review,draft.progress)).toBe("我们使用了24台设备。 我们没有使用6名工人。");
  expect(translationReport(review,draft.progress).fallback).toEqual([]);
});

it("keeps failed candidates, interrupted jobs and entirely untranslated results out of the reading copy", () => {
  const review = prepareReview("First example.\n\nAnother result.",{},[]);
  const draft=blankDraft();
  const [first,last]=review.entries;
  draft.progress[first.key]=remember(first,{text:first.part.source,failed:true,review:true});
  draft.progress[last.key]=remember(last,{text:last.part.source,failed:true,review:true,suggestion:"未经核实的结论。"});
  expect(translationReport(review, draft.progress).content).toBeUndefined();
  draft.progress[first.key]=remember(first,{text:"确认的内容。",review:false,manual:true});
  const copy=translationReport(review, draft.progress);
  expect(copy.fallback).toEqual([2]);
  expect(copy.content).toContain("确认的内容。\n\nAnother result.");
  expect(copy.content).not.toContain("未经核实");
  draft.progress[last.key].interrupted=true;
  expect(translationReport(review, draft.progress).content).toBeUndefined();
  expect(translationOutput(review,draft.progress)).toBeUndefined();
});

it("keeps accepted fragments and refuses cached fragments from another source at the same offset", () => {
  const source = "The environment is initialized for every trial. ".repeat(26).trim();
  const review = prepareReview(source,{},[]);
  const draft=blankDraft(), e=review.entries[0];
  const [first,second]=splitRequests(e.part)!;
  draft.progress[e.key]=remember(e,{text:source,failed:true,review:true,fragments:{
    [first.start]:{source:first.source,text:"成功翻译的前半段。",review:false},
    [second.start]:{source:"stale",text:"错位译文。",review:false},
  }});
  const copy=translationReport(review, draft.progress);
  expect(copy.content).toContain("成功翻译的前半段。");
  expect(copy.content).toContain(second.source);
  expect(copy.content).not.toContain("错位译文");
});

it("opens one annotated result after a semantic warning, without resending manual edits", async () => {
  const review=prepareReview("Important result.\n\nWe did not increase the cost.",{},[]);
  const draft=blankDraft(), [first,last]=review.entries;
  draft.progress[first.key]=remember(first,{text:"重要结果。",manual:true,review:false});
  const request=vi.fn(async (_task:Task)=>"我们提高了成本。");
  const root=document.createElement("div");
  const status=createTranslationStatus(root);
  const save=vi.fn().mockResolvedValue({path:"D:/p-译文.md"});
  const open=vi.fn().mockResolvedValue(true);
  status.start({id:"p",title:"p",source:"D:/p.md"},{review,draft,storageKey:"test",request:Promise.resolve(request)},save,open);
  await vi.waitFor(()=>expect(open).toHaveBeenCalledOnce());
  expect(request).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0][0].reading).toBeUndefined();
  expect(save.mock.calls[0][0].content).toBe("重要结果。\n\n我们提高了成本。");
  expect(root.textContent).toContain("查看疑点");
  expect(root.textContent).toContain("关闭");
  const stored = readDraft("test");
  expect(resultFor(last, stored.progress)?.failed).toBeUndefined();
  expect(resultFor(last, stored.progress)?.issues?.join()).toContain("否定");
  expect(translationOutput(review, draft.progress)).toBe(save.mock.calls[0][0].content);
  expect(readingPairs(save.mock.calls[0][0].content,"p","D:/p-译文.md")).toEqual([
    {original:"Important result.",text:"重要结果。"}, {original:last.part.source,text:"我们提高了成本。"}
  ]);
  const buttons = root.querySelectorAll("button");
  buttons[0].click();
  const modal = document.querySelector(".mw-lit-notices")!;
  expect(modal.textContent).toContain("否定");
  expect(modal.textContent).toContain(last.part.source);
  expect(modal.textContent).toContain("我们提高了成本。");
  document.querySelector<HTMLButtonElement>(".ty-modal-close")!.click();
  buttons[1].click();
  expect(root.hidden).toBe(true);
  expect(readDraft("test")).toEqual(stored);
});

it("handles the 441 of 451 resume case offline without pretending that all 451 passed", async () => {
  const review=prepareReview(Array.from({length:451},(_,i)=>"Example result "+i+".").join("\n\n"),{},[]);
  expect(review.entries).toHaveLength(451);
  const draft=blankDraft();
  review.entries.forEach((entry,i)=>{
    draft.progress[entry.key]=remember(entry,i<441 ? {text:"结果 "+i+"。",review:false} :
      {text:entry.part.source,review:true,failed:true,rejected:"bad"});
  });
  const save=vi.fn().mockResolvedValue({path:"D:/demo-译文.md"});
  const open=vi.fn().mockResolvedValue(true);
  const status=createTranslationStatus(document.createElement("div"));
  status.start({id:"demo",title:"demo.md"},{review,draft,storageKey:"test",request:null},save,open);
  await vi.waitFor(()=>expect(open).toHaveBeenCalledOnce());
  const output=save.mock.calls[0][0].content;
  expect(output.match(/结果 \d+。/g)).toHaveLength(441);
  expect(output.match(/Example result \d+\./g)).toHaveLength(10);
  expect(output).not.toContain("bad");
  expect(save.mock.calls[0][0].reading).toBeUndefined();
  expect(translationReport(review, draft.progress)).toMatchObject({
    total: 451, done: 441, translated: 441, advised: 0, kept: 10, pending: 0,
  });
  expect(translationOutput(review,draft.progress)).toBeUndefined();
});

it("treats a plausible semantic false positive as a notice and checkpoints it during an interrupted table", async () => {
  const source = "<tr><td>No participants withdrew from the study.</td><td>We used 20 samples.</td></tr>";
  const review = prepareReview(source, {}, []);
  const [entry] = review.entries;
  const draft = blankDraft();
  const request = vi.fn().mockResolvedValueOnce("所有参与者都完成了研究。").mockRejectedValueOnce(Error("offline"));
  await expect(runTranslation({ review, draft, request, signal: new AbortController().signal, autoRepair: true,
    onProgress: vi.fn() })).rejects.toThrow("offline");
  expect(translationReport(review, draft.progress)).toMatchObject({ content: undefined, pending: 1, fallback: [] });
  const pause = resultFor(entry, draft.progress)!;
  expect(Object.values(pause.fragments!)[0].issues?.join()).toContain("否定");
  const resume = vi.fn().mockResolvedValue("我们用了⟦0⟧个样本。");
  await runTranslation({ review, draft, request: resume, signal: new AbortController().signal, onProgress: vi.fn() });
  expect(resume).toHaveBeenCalledOnce();
  const report = translationReport(review, draft.progress);
  expect(report.content).toBe("<tr><td>所有参与者都完成了研究。</td><td>我们用了20个样本。</td></tr>");
  expect(report).toMatchObject({ advised: 1, pending: 0, fallback: [] });
  expect(report.notices[0].reason).toContain("片段 1/2");
  expect(report.notices[0].reason).toContain("否定");
});

it("checks semantics after batch assembly and short repairs, and never resends a flagged paragraph on resume", async () => {
  const review = prepareReview("We did not increase the cost.\n\nThe results improved by 20%.", {}, []);
  const draft = blankDraft();
  const request = Object.assign(vi.fn(async (task: Task) => task.repair ? "结果下降了⟦0⟧。" : "遗漏了数值。"),
    { batch: vi.fn(async () => ["我们提高了成本。", ""]) });
  const run = () => runTranslation({ review, draft, request, signal: new AbortController().signal,
    autoRepair: true, onProgress: vi.fn() });
  await run();
  await run();
  expect(request.batch).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(([task]) => task.text.startsWith("The results"))).toBe(true);
  const report = translationReport(review, draft.progress);
  expect(report).toMatchObject({ done: 2, advised: 2, fallback: [], pending: 0, content: "我们提高了成本。\n\n结果下降了20%。" });
  expect(report.notices.map(n => n.reason).join(" ")).toMatch(/否定.*方向/);
});

it("only recovers a legacy semantic suggestion with matching warning evidence", () => {
  const review = prepareReview("We did not increase the cost.", {}, []);
  const [entry] = review.entries;
  const old = remember(entry, { text: entry.part.source, review: true, failed: true, suggestion: "我们提高了成本。",
    issues: ["原文含否定或排除条件，译文可能改变了结论"] });
  expect(resultFor(entry, { [entry.key]: old })).toMatchObject({ recovered: true, review: true, text: old.suggestion, issues: old.issues });
  for (const change of [{ issues: ["未知来源"] }, { interrupted: true as const }, { rejected: "另一份记录" },
    { fragments: {} }, { suggestion: "我们提高了2倍成本。" }]) {
    expect(resultFor(entry, { [entry.key]: { ...old, ...change } })?.failed).toBe(true);
  }
});

it("recovers one spelled-out term, never a lost quantity, formula, repeated term or uncertain reply", async () => {
  const source = "Report the standard deviation.";
  const review = prepareReview(source, {}, []);
  const [entry] = review.entries;
  const old = remember(entry, { text: source, review: true, failed: true,
    rejected: "报告标准差。", issues: ["保护标记数量不符，原文 1 个，译文 0 个"] });
  expect(resultFor(entry, { [entry.key]: old })).toMatchObject({ recovered: true, text: "报告标准差。" });
  const request = vi.fn().mockResolvedValue("报告标准差。");
  const draft = blankDraft();
  await runTranslation({ review, draft, request, signal: new AbortController().signal, onProgress: vi.fn() });
  expect(request).toHaveBeenCalledOnce();
  for (const rejected of ["报告标准差和标准差。", "报告2次标准差。", "报告标准差。<script>", "报告⟦2⟧标准差。"]) {
    expect(resultFor(entry, { [entry.key]: { ...old, rejected } })?.failed).toBe(true);
  }
  for (const body of ["We used 20 samples.", "We evaluated $x$.", "We followed [5].", "Report the standard deviation of $x$."]) {
    const [other] = prepareReview(body, {}, []).entries;
    const saved = remember(other, { text: body, review: true, failed: true, rejected: old.rejected, issues: old.issues });
    expect(resultFor(other, { [other.key]: saved })?.failed).toBe(true);
  }
});

it("reuses only exact cached prose for tables of algorithm names, and keeps ambiguous labels reviewable", async () => {
  const source = "<table><tr><td>Score</td><td>Res-HetGAT-10 Res-HetGAT-11</td><td>Gen-Random 3 Gen-EDF 3</td></tr></table>";
  const review = prepareReview(source, {}, []);
  const [entry] = review.entries;
  const offset = source.indexOf("Score");
  const old = remember(entry, { text: source, review: true, failed: true,
    rejected: "片段 2/3　bad\n\n片段 3/3　bad",
    fragments: { [offset]: { source: "Score", text: "得分", review: false } },
    issues: ["片段 2/3　未检测到中文译文", "片段 3/3　未检测到中文译文"] });
  expect(resultFor(entry, { [entry.key]: old })).toMatchObject({ recovered: true, text: source.replace("Score", "得分") });
  old.fragments![offset].source = "A changed cell";
  expect(resultFor(entry, { [entry.key]: old })?.failed).toBe(true);
  const override = prepareReview(source, { glossary: [{ source: "Res-HetGAT", target: "残差网络" }] }, []);
  expect(splitRequests(override.entries[0].part)?.some(p => p.source.includes("Res-HetGAT"))).toBe(true);

  const damaged = "<tr><td>RSmallF</td><td>eward ↑easible (%)</td></tr>";
  const mixed = prepareReview(damaged + "\n\nThis is the complete original sentence in English.", {}, []);
  const draft = blankDraft();
  const second = mixed.entries[1];
  draft.progress[second.key] = remember(second, { manual: true, text: second.part.source, review: false });
  const request = vi.fn();
  await runTranslation({ review: mixed, draft, request, signal: new AbortController().signal, onProgress: vi.fn() });
  const report = translationReport(mixed, draft.progress);
  expect(request).not.toHaveBeenCalled();
  expect(report.tables).toBe(1);
  expect(report.retained).toHaveLength(1);
  expect(report.fallback).toEqual([]);
  expect(report.content).toContain(damaged);
});
