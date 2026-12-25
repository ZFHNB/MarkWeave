import type { Task } from "./document.ts";
import { marker } from "./validation.ts";

// The normal first pass can change word order. For the single retry of a
// marker-heavy fragment, let the model translate just the prose. The client
// retains the actual skeleton, including literal-only separators.
export function retrySlots(task: Task) {
  const chunks = task.text.split(marker);
  if (chunks.length < 3 || chunks.length > 33) return;
  const slots = chunks.map((text,id) => ({id,text})).filter(row => /[a-z]/i.test(row.text));
  if (slots.length) return slots;
}

export const slotInstruction = [
  "上次译文未通过检查。结合整句 text 翻译 slots 中各项英文，保留每项的意思，按原顺序输出。",
  "数字、术语、公式等标记由程序在原位补回。每项只写该处的中文，不要写标记或它代表的值，不得把一个数值的说明移到另一个数值旁。",
  "可改用短句，例如 X better than Y in Z of the time 可写成“性能提升了 X，比较对象为 Y，耗时仅为其 Z”。",
  "保留否定、方向、条件、因果和不确定性。相邻标记间若只有冠词，可将该项译为空字符串。",
  '只返回 JSON {"slots":[{"id":0,"text":"译文"}]}。逐个沿用给出的 id，包括不连续的 id，不能增删、合并或调换。'
].join("");

// Never infer a missing index or concatenate arbitrary model JSON. A provider
// may ignore the requested format and return regular masked prose, which still
// has to pass the same marker and meaning checks as the first response.
export function parseRetry(task: Task, raw: string): string | undefined {
  if (!/^[\[{]/.test(raw)) return raw;
  const slots = retrySlots(task);
  if (!slots || raw.length > task.text.length * 6 + 2048) return;
  let rows;
  try { rows = JSON.parse(raw)?.slots; } catch { return; }
  if (!Array.isArray(rows) || rows.length !== slots.length) return;
  const gaps = task.text.split(marker);
  const ids = task.text.match(marker) ?? [];
  for (const [i,slot] of slots.entries()) {
    const row = rows[i];
    if (row?.id !== slot.id || typeof row.text !== "string" || /[⟦⟧\r\n]/.test(row.text)) return;
    const value = row.text.trim();
    if (!value && !/^\s*(?:a|an|the)\s*$/i.test(slot.text)) return;
    const words = slot.text.match(/[a-z]+/gi) ?? [];
    if (words.length >= 3 && !/\p{Script=Han}/u.test(value)) return;
    if ((value.match(/\d+/g) ?? []).join() !== (slot.text.match(/\d+/g) ?? []).join()) return;
    gaps[slot.id] = value;
  }
  return gaps.map((s,i) => s + (ids[i] ?? "")).join("").trim();
}
