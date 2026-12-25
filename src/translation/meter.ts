export interface Usage { prompt_tokens: number; completion_tokens: number }
export interface Rates { input: number; output: number; limit: number }
export interface Totals { calls: number; input: number; output: number; estimated: number; cost: number; reserved: number }
export const emptyTotals = (): Totals => ({ calls: 0, input: 0, output: 0, estimated: 0, cost: 0, reserved: 0 });

export function readUsage(data: unknown): Usage | undefined {
  const usage = data as Usage | undefined;
  if (!usage || !Number.isSafeInteger(usage.prompt_tokens) || usage.prompt_tokens < 0 ||
      !Number.isSafeInteger(usage.completion_tokens) || usage.completion_tokens < 0) return;
  return { prompt_tokens: usage.prompt_tokens, completion_tokens: usage.completion_tokens };
}
export class BudgetError extends Error {}
export const maxCompletion = 4096;
const bytes = (s: string) => new TextEncoder().encode(s).length;
export function validRates({ input, output, limit }: Rates) {
  return [input, output, limit].every(n => Number.isFinite(n) && n >= 0 && n <= 1e9)
    && (!limit || (input > 0 && output > 0));
}

// Reserve before the network call (also for retries). Unknown or interrupted
// requests retain their reservation: even an aborted call may be billable.
export function createMeter(rates: Rates, state: Totals, changed: () => void) {
  if (!validRates(rates)) throw new BudgetError("请填写有效单价和预算。启用预算时两种单价都必须大于零。");
  const cost = (input: number, output: number) => (input * rates.input + output * rates.output) / 1e6;
  return async function measure<T extends string | string[]>(messages: unknown, invoke: (record: (data: unknown) => void) => Promise<T>) {
    const size = bytes(JSON.stringify(messages));
    const reservation = cost(size + 256, maxCompletion);
    if (rates.limit && state.reserved + reservation > rates.limit + 1e-12) {
      throw new BudgetError("剩余预算不足以预留下一次调用，已暂停。调高预算后可续译。");
    }
    const before = { ...state };
    state.calls++;
    state.reserved += reservation;
    state.estimated++;
    try { changed(); }
    catch (error) {
      // A failed reservation prevents dispatch. Keep the ledger unchanged.
      Object.assign(state, before);
      throw error;
    }
    let usage: Usage | undefined;
    let result: T | undefined;
    try {
      result = await invoke(data => { usage = readUsage(data) ?? usage; });
      return result;
    } finally {
      const input = usage?.prompt_tokens ?? Math.ceil(size / 3);
      const output = usage?.completion_tokens ?? (result ? Math.ceil(bytes(String(result)) / 2) : 0);
      const amount = cost(input, output);
      state.input += input;
      state.output += output;
      state.cost += amount;
      if (usage) {
        state.estimated--;
        state.reserved = Math.max(0, state.reserved - reservation) + amount;
      } else if (amount > reservation) state.reserved += amount - reservation;
      changed();
    }
  };
}
export type Meter = ReturnType<typeof createMeter>;
