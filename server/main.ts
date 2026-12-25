import { createBackend } from "./app.ts";

const env = process.env;
const hourlyLimit = Number(env.MW_HOURLY_LIMIT ?? 240);
if (!Number.isSafeInteger(hourlyLimit) || hourlyLimit <= 0) throw new Error("MW_HOURLY_LIMIT 应为正整数");
const backend = createBackend({
  token: env.MW_ACCESS_TOKEN ?? "",
  origins: (env.MW_ORIGINS ?? "app://markweave,http://localhost:5173,http://127.0.0.1:5173").split(",").map(o => o.trim()),
  endpoint: env.MW_MODEL_BASE_URL, model: env.MW_MODEL_NAME, key: env.MW_MODEL_KEY,
  mineruKey: env.MINERU_TOKEN, hourlyLimit,
});
const address = await backend.listen({ host: "127.0.0.1", port: Number(env.MW_PORT ?? 8787) });
console.log("MarkWeave 服务已启动", address);
