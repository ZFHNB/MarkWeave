import { expect, it, vi } from "vitest";
import { planDocument } from "../src/translation/document";
import { batchTexts, translateSegment, validTranslation } from "../src/translation/protocol";
import { checkMeaning } from "../src/translation/quality";

const segment = (source: string) => planDocument(source).find(p => p.task)!;
it.each([
  ["The method did not improve accuracy and it increased latency.", "该方法提高了准确率。", "否定"],
  ["The results improved by 20% after optimization.", "优化后结果下降了⟦0⟧。", "方向"],
  ["The method reduces latency but increases throughput.", "该方法降低了延迟。", "漏译"],
  ["Throughput dropped by 10% and latency rose by 15%.", "吞吐量提升了⟦0⟧，延迟降低了⟦1⟧。", "方向"],
  ["The measurements are correlated with traffic.", "测量值导致流量变化。", "因果"],
  ["Queue congestion causes packet loss.", "队列拥塞与⟦0⟧有关。", "因果"],
  ["The method works only when the cache is warm.", "该方法有效。", "限定条件"],
  ["The update may reduce contention.", "更新必然减少争用。", "不确定"],
  ["We evaluated throughput. We compared latency. We reported fairness.", "我们测量了吞吐量。", "漏译"],
])("flags a possible change in meaning without discarding intact text for %s", (source, output, reason) => {
  const task = segment(source).task!;
  expect(checkMeaning(task.text, output).join()).toContain(reason);
  expect(validTranslation(task, output)).toBe(true);
  expect(batchTexts([task], JSON.stringify({ translations: [{ id: 0, text: output }] }))).toEqual([output]);
});
it.each([
  ["The method did not improve accuracy and it increased latency.", "该方法未提高准确率，反而增加了延迟。"],
  ["The optimization not only reduces latency but also improves accuracy.", "优化既降低时延，也提高准确率。"],
  ["The network reduces latency by 2×.", "网络的加速比为⟦0⟧。"],
  ["Throughput dropped by 10% and latency rose by 15%.", "吞吐量下降了⟦0⟧，时延上升了⟦1⟧。"],
  ["We find a correlation, not causation.", "我们发现了相关性，并无因果关系。"],
  ["The method works only when the cache is warm.", "仅当缓存预热后，该方法才有效。"],
  ["The effect may be due to traffic.", "这一影响可能源于流量。"],
  ["Accuracy improved without increasing latency.", "在未增加时延的情况下，准确率提高了。"],
  ["We improve communication, but bandwidth remains lower than the baseline.", "我们提升了通信效率，但带宽仍低于基线。"],
  ["Ring all reduce synchronizes GPUs using increasingly fast links.", "环形全归约利用速度不断提升的链路同步 GPU。"],
  ["Reduce-scatter operations use faster interconnects.", "归约分散操作使用带宽更高的互连。"],
])("keeps correct alternative for %s", (source, output) => {
  expect(validTranslation(segment(source).task!, output)).toBe(true);
});
it("still rejects a semantic warning if the reply also loses a protected term", () => {
  const task = segment("Queue congestion causes packet loss.").task!;
  const text = "队列拥塞与网络有关。";
  expect(checkMeaning(task.text, text).join()).toContain("因果");
  expect(validTranslation(task, text)).toBe(false);
  expect(batchTexts([task], JSON.stringify({ translations: [{ id: 0, text }] }))).toEqual([""]);
  expect(batchTexts([task], JSON.stringify({ translations: [{ id: 0, text: "队列拥塞与丢包有关。" }] })))
    .toEqual(["队列拥塞与⟦0⟧有关。"]);
});

it("checks cause and effect even when every noun is protected and only one verb remains", () => {
  const active = segment("Packet loss causes congestion control.").task!;
  const passive = segment("Packet loss is caused by congestion control.").task!;
  expect(checkMeaning(active.text, "⟦0⟧由⟦1⟧引起。").join()).toContain("因果方向");
  expect(checkMeaning(passive.text, "⟦0⟧导致了⟦1⟧。").join()).toContain("因果方向");
  expect(validTranslation(active, "⟦0⟧引发⟦1⟧。")).toBe(true);
  expect(validTranslation(passive, "⟦0⟧由⟦1⟧引起。")).toBe(true);
});
it("keeps a readable translation with a warning without a paid retry", async () => {
  const request = vi.fn(async () => "优化后结果下降了⟦0⟧。");
  const part = segment("The results improved by 20% after optimization.");
  const result = await translateSegment(part, request, new AbortController().signal);
  expect(request).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({ review: true, text: "优化后结果下降了20%。" });
  expect(result.failed).toBeUndefined();
  expect(result.suggestion).toBeUndefined();
  expect(result.issues?.join()).toContain("方向");
});
