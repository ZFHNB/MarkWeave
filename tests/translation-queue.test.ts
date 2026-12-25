import { afterEach, expect, it, vi } from "vitest";
import { createMeter, emptyTotals, validRates } from "../src/translation/meter";
import { loadPaper, paperProgress, runQueue } from "../src/translation/queue";
import { readChatResponse } from "../src/ai/assistant";
import { translator } from "../src/translation/client";

const rates = { input: 2, output: 8, limit: 0.05 };
const files = [
  { name: "A.md", markdown: "First sentence.\n\nAnother example.", id: "file-a" },
  { name: "B.md", markdown: "Last paragraph.", id:"file-b" },
];
afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

it("reserves concurrent calls before sending, bills reported usage and bounds an unknown response", async () => {
  const state = emptyTotals();
  const measure = createMeter(rates, state, vi.fn());
  let finish!: (s: string) => void;
  const first = measure([], async record => {
    record({prompt_tokens: 100, completion_tokens: 250});
    return new Promise<string>(ok => finish = ok);
  });
  const send = vi.fn(async () => "response");
  await expect(measure([], send)).rejects.toThrow("预算");
  expect(send).not.toHaveBeenCalled();
  finish("ok"); await first;
  expect(state.cost).toBeCloseTo(0.0022, 8);
  expect(state.reserved).toBeCloseTo(state.cost, 8);
  await measure([], send);
  expect(state.estimated).toBe(1);
  expect(state.reserved).toBeGreaterThan(0.03);
  await expect(measure([], send)).rejects.toThrow("预算");
  expect(state.calls).toBe(2);
  expect(validRates({ ...rates, input: 0 })).toBe(false);
  expect(validRates({ ...rates, limit: NaN })).toBe(false);
});

it("does not count an unsent request if persisting its reservation fails", async () => {
  const state = emptyTotals();
  const send = vi.fn(async () => "response");
  const measure = createMeter(rates, state, () => { throw Error("storage unavailable"); });
  await expect(measure([], send)).rejects.toThrow("storage unavailable");
  expect(send).not.toHaveBeenCalled();
  expect(state).toEqual(emptyTotals());
});

it("does not forget an interrupted or malformed upstream bill", async () => {
  const state = emptyTotals();
  const measure = createMeter(rates, state, vi.fn());
  await expect(measure([], async record => {
    record({prompt_tokens:-1, completion_tokens:7}); throw new Error("lost");
  })).rejects.toThrow("lost");
  expect(state.reserved).toBeGreaterThan(0.03);
  expect(state.estimated).toBe(1);
});

it("persists successful paragraphs across files and resumes only missing segments", async () => {
  const report = vi.fn();
  const request = vi.fn().mockResolvedValueOnce("第一句。").mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce("末段。");
  await runQueue(files, request, new AbortController().signal, report);
  expect(paperProgress(loadPaper(files[0]))).toMatchObject({done:1,total:2,output:undefined});
  expect(paperProgress(loadPaper(files[1])).output).toBe("末段。");
  request.mockResolvedValue("另一个例子。");
  await runQueue(files, request, new AbortController().signal, report);
  expect(request).toHaveBeenCalledTimes(4);
  expect(paperProgress(loadPaper(files[0])).output).toBe("第一句。\n\n另一个例子。");
});

it("stops subsequent files when budget is depleted, counts retries and never sends a path", async () => {
  const state = emptyTotals();
  const mock = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ text: "bad" }));
  const request = await translator({url:"http://localhost:8787",token:"fixture"}, createMeter(rates,state,vi.fn()));
  await expect(runQueue(files, request, new AbortController().signal, vi.fn())).rejects.toThrow("预算");
  expect(mock).toHaveBeenCalledTimes(1);
  expect(String(mock.mock.calls[0][1]?.body)).not.toContain("A.md");
  expect(state.calls).toBe(1);
});

it("counts batch usage once and accepts a final stream usage frame with no choices", async () => {
  const state = emptyTotals();
  const usage = { prompt_tokens: 354, completion_tokens: 89 };
  vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ texts:["一。","二。"],usage }));
  const request = await translator({url:"http://localhost:8787",token:"fixture",batch:true},createMeter(rates,state,vi.fn()));
  await runQueue([files[0]],request,new AbortController().signal,vi.fn());
  expect(state).toMatchObject({ calls:1, input:354, output:89, estimated:0 });
  const chunks = [{choices:[{delta:{content:"译文"},finish_reason:"stop"}]}, { choices:[],usage }];
  const response = new Response(chunks.map(c=>"data: "+JSON.stringify(c)+"\n\n").join("")+"data: [DONE]\n\n");
  const report = vi.fn();
  let text = "";
  for await (const value of readChatResponse(response,true,report)) text += value;
  expect(text).toBe("译文");
  expect(report).toHaveBeenCalledWith(usage);
});
