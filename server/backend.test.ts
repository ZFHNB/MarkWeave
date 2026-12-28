import assert from "node:assert/strict";
import { test } from "node:test";
import { createBackend } from "./app.ts";
import { pinnedAddress, publicAddress, publicUrl } from "./public-url.ts";
import { articleMarkdown } from "./article.ts";
import { readPaper } from "./pdf.ts";
import { fixtureZip } from "../tests/fixtures/mineru-zip.ts";

const defaults = {
  token: "test-only-access-credential-123",
  origins: ["app://markweave"],
  key: "stub-upstream", model: "model-a", endpoint: "https://mock.invalid/v1",
};
const headers = { authorization: "Bearer " + defaults.token, origin: defaults.origins[0] };
const url = "/api/translate";
const method = "POST" as const;

test("returns only numeric usage for metered tasks and detects semantic drift in plain translations", async t => {
  const usage = { prompt_tokens: 700, completion_tokens: 64 };
  let calls = 0;
  const app = createBackend({ ...defaults, fetch: async () => {
    const content = ++calls === 2 ? JSON.stringify({translations:[{id:0, text:"结果下降了⟦0⟧。"}]}) : "结果下降了⟦0⟧。";
    return Response.json({ choices: [{ message: {content} }], usage:{...usage, private:"hidden"} });
  } });
  t.after(() => app.close());
  const task = { text: "The results improved by ⟦0⟧.", terms: [], context: "" };
  const res = await app.inject({ method, headers, url, payload: { task } });
  assert.deepEqual(res.json(), { text:"结果下降了⟦0⟧。", usage });
  const group = await app.inject({method, headers, url:url + "/batch", payload:{tasks:[task]}});
  assert.deepEqual(group.json(), { texts:["结果下降了⟦0⟧。"], usage });
  const direct = await app.inject({method, headers, url, payload:{text:"The results improved by 20%."}});
  assert.equal(direct.json().failed, undefined);
  assert.equal(direct.json().text, "结果下降了20%。");
  assert.equal(direct.json().review, true);
  assert.match(direct.json().issues.join(), /方向/);
  assert.equal(calls, 3);
});

test("returns standalone publication identifiers verbatim without a model call", async t => {
  let calls = 0;
  const app = createBackend({ ...defaults, fetch: async () => { calls++; throw Error("offline"); } });
  t.after(() => app.close());
  for (const text of ["USENIX", "ISBN 978-1-939133-47-2", "ISSN: 1234-567X", "DOI 10.1145/321.123"]) {
    const res = await app.inject({ url, method, headers, payload: { text, articleType: "研究论文" } });
    assert.deepEqual(res.json(), { text, review: false });
  }
  assert.equal(calls, 0);
});

test("batches masked paragraphs in one paid call, discards invalid IDs and only returns intact translations", async t => {
  const tasks = ["First.", "Second ⟦0⟧.", "Third."].map(text => ({
    text, context: "材料", articleType: "研究论文", terms: [], path: "private.md",
  }));
  const app = createBackend({ ...defaults, hourlyLimit: 1, fetch: async (_, init) => {
    const { messages } = JSON.parse(String(init?.body));
    assert.doesNotMatch(JSON.stringify(messages), /private/);
    assert.match(messages[0].content, /学术/);
    assert.deepEqual(JSON.parse(messages[1].content).tasks.map((p: any) => p.id), [0, 1, 2]);
    const translations = [{ id: 2, text: "第三。" }, { id: 1, text: "漏掉了标记。" },
      { id: 0, text: "第一。" }, { id: 0, text: "重复。" }];
    return Response.json({ choices: [{ message: { content: JSON.stringify({ translations }) } }] });
  } });
  t.after(() => app.close());
  const route = { url: "/api/translate/batch", method, headers };
  assert.equal((await app.inject({ url: "/api/status", headers })).json().batch, true);
  for (const invalid of [[], [...tasks, null], Array(9).fill(tasks[0]), [tasks[0], { ...tasks[1], context: "金融" }]]) {
    assert.equal((await app.inject({ ...route, payload: { tasks: invalid } })).statusCode, 400);
  }
  const res = await app.inject({ ...route, payload: { tasks } });
  assert.deepEqual(res.json(), { texts: ["", "", "第三。"] });
  assert.equal((await app.inject({ ...route, payload: { tasks } })).statusCode, 429);
});

test("requires authentication, rejects arbitrary origins and enforces per-minute limits", async t => {
  const app = createBackend(defaults);
  t.after(() => app.close());
  assert.equal((await app.inject({ url, method, payload: { text: "Hello" } })).statusCode, 401);
  assert.equal((await app.inject({ url, method, headers: { ...headers, origin: "https://untrusted.invalid" } })).statusCode, 403);
  const preflight = await app.inject({ url, method: "OPTIONS", headers: { origin: "app://markweave" } });
  assert.equal(preflight.statusCode, 204);
  assert.equal(preflight.headers["access-control-allow-origin"], "app://markweave");
  for (let i = 1; i < 30; i++) assert.equal((await app.inject({ url: "/api/status", headers })).statusCode, 200);
  assert.equal((await app.inject({ url: "/api/status", headers })).statusCode, 429);
});

test("translates occurrences independently, retries once and enforces the upstream budget", async t => {
  const calls: string[] = [];
  const app = createBackend({ ...defaults, hourlyLimit: 2, fetch: async (target, init) => {
    assert.equal(target, "https://mock.invalid/v1/chat/completions");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer stub-upstream");
    const body = JSON.parse(String(init?.body));
    calls.push(body.messages[0].content);
    const prompt = JSON.parse(body.messages[1].content);
    assert.deepEqual(prompt.terms.map((term: any) => term.target), ["访问令牌", "输出 token"]);
    assert.equal(body.model, defaults.model);
    assert.equal(body.stream, false);
    assert.ok(!JSON.stringify(body).includes("private"));
    return Response.json({ choices: [{ message: { content: calls.length === 1 ? "遗漏" : "使用⟦0⟧，最多生成 ⟦1⟧ 个⟦2⟧。⟦3⟧" } }] });
  } });
  t.after(() => app.close());
  const payload = { text: "Use an access token to request up to 512 output tokens. `private`", model: "override" };
  const res = await app.inject({ url, method, payload, headers });
  assert.deepEqual(res.json(), { text: "使用访问令牌，最多生成 512 个输出 token。`private`", review: false });
  assert.equal(calls.length, 2);
  assert.equal((await app.inject({ url, method, payload, headers })).statusCode, 429);
});

test("allows multiplier marker IDs only and keeps raw figures out of the prompt", async t => {
  const app = createBackend({ ...defaults, fetch: async (_, init) => {
    const call = JSON.parse(String(init?.body)).messages;
    assert.deepEqual(JSON.parse(call[1].content).multipliers, ["⟦0⟧"]);
    assert.doesNotMatch(call[1].content, /2\.73/);
    assert.match(call[0].content, /加速比/);
    return Response.json({ choices: [{ message: { content: "加速比为⟦0⟧。" } }] });
  } });
  t.after(() => app.close());
  const task = { text: "Speedup is ⟦0⟧.", context: "", terms: [], multipliers: ["⟦0⟧"], quantities: ["⟦0⟧"] };
  for (const multipliers of ["private", ["private"], ["⟦3⟧"], [null], Array(257).fill("⟦0⟧")]) {
    const payload = { task: { ...task, multipliers } };
    assert.equal((await app.inject({ url, method, payload, headers })).statusCode, 400);
    const invalid = { task: { ...task, quantities: multipliers } };
    assert.equal((await app.inject({ url, method, payload: invalid, headers })).statusCode, 400);
  }
  const masked = await app.inject({ url, method, payload: { task }, headers });
  assert.equal(masked.json().text, "加速比为⟦0⟧。");
  const raw = await app.inject({ url, method, payload: { text: "Speedup is 2.73×." }, headers });
  assert.equal(raw.json().text, "加速比为2.73×。");
});

test("keeps article type and domain for masked and plain input, including retries, without exposing client data", async t => {
  const messages: { role: string; content: string }[][] = [];
  const app = createBackend({ ...defaults, fetch: async (_, init) => {
    const body = JSON.parse(String(init?.body));
    messages.push(body.messages);
    return Response.json({ choices: [{ message: { content: "收益率上升了。" } }] });
  } });
  t.after(() => app.close());
  const task = { text: "The yield rose.", terms: [], context: "债券", articleType: "行业报告",
    glossary: ["private"], localHints: ["private"], progress: "private" };
  for (const payload of [task, { task, retry: true }]) {
    const res = await app.inject({ url, method, payload, headers });
    assert.equal(res.statusCode, 200);
    assert.equal(res.json().text, "收益率上升了。");
    const [system, user] = messages.at(-1)!;
    assert.match(system.content, /指标/);
    assert.equal(JSON.parse(user.content).articleType, "行业报告");
    assert.equal(JSON.parse(user.content).context, "债券");
    assert.doesNotMatch(user.content, /private/);
  }
  assert.match(messages[1][0].content, /上次/);
  for (const articleType of [false, {}, "x".repeat(81), "a\nb"]) {
    const bad = { ...task, articleType };
    for (const payload of [bad, { task: bad }]) {
      assert.equal((await app.inject({ url, method, payload, headers })).statusCode, 400);
    }
  }
  assert.equal(messages.length, 2);
});

test("streams chat and does not forward client credentials, URLs or unbounded settings", async t => {
  const app = createBackend({ ...defaults, fetch: async (target, init) => {
    assert.equal(target, "https://mock.invalid/v1/chat/completions");
    assert.deepEqual(JSON.parse(String(init?.body)), {
      model: defaults.model, messages: [{ role: "user", content: "Hi" }], stream: true, max_tokens: 4096,
    });
    return new Response("data: first\n\ndata: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
  } });
  t.after(() => app.close());
  const payload = { messages: [{ role: "user", content: "Hi", name: "private" }], max_tokens: 9999999, url: "https://untrusted.invalid" };
  const res = await app.inject({ url: "/api/chat/completions", method, payload, headers });
  assert.equal(res.body, "data: first\n\ndata: [DONE]\n\n");
  assert.equal(res.headers["cache-control"], "no-store");
});

test("blocks non-public destinations and mixed DNS answers", async () => {
  for (const addr of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "::1", "fc00::2", "::ffff:127.0.0.1"]) {
    assert.equal(publicAddress(addr), false);
  }
  for (const bad of ["file:///D:/note", "https://user@invalid", "http://host:8080/"]) assert.throws(() => publicUrl(bad));
  await assert.rejects(pinnedAddress(publicUrl("http://0x7f000001")));
  await assert.rejects(pinnedAddress(publicUrl("https://example.org"), async () => [{ address: "1.1.1.1" }, { address: "::1" }]));
  assert.equal(await pinnedAddress(publicUrl("https://example.org"), async () => [{ address: "1.1.1.1" }]), "1.1.1.1");
});

test("extracts Markdown without active content, keeps final URL and resolves links", () => {
  const article = articleMarkdown(Buffer.from(`<title>Study</title><article><nav>Nav</nav>
    <p>Sample article with a very important finding. <a href="/details">More details</a>.</p>
    <script>extra()</script><img src="pixel"><a href="javascript:bad()">test</a></article>`), "https://example.org/result");
  assert.match(article.markdown, /https:\/\/example.org\/details/);
  assert.match(article.markdown, /https:\/\/example.org\/result/);
  assert.doesNotMatch(article.markdown, /javascript:|extra\(\)|pixel|Nav/);
});

test("renders a plain MinerU table as separate Markdown cells in the web PDF response", () => {
  const html = "<table><tr><th>Group</th><th>Time (s)</th></tr><tr><td>Short</td><td>11.6</td></tr></table>";
  const zip = fixtureZip([{ name: "full.md", data: "Table 1\r\n" + html + "\r\nEnd.", compress: true }]);
  assert.equal(readPaper(zip), "Table 1\r\n\r\n| Group | Time (s) |\r\n| --- | --- |\r\n| Short | 11.6 |\r\n\r\nEnd.");
});

test("PDF upload is opt-in, uses a generic name, and only a temporary opaque job handle reaches the client", async t => {
  const calls: string[] = [];
  const app = createBackend({ ...defaults, mineruKey: "fake-mineru-token", fetch: async (name, init) => {
    calls.push(String(name));
    if (init?.method === "POST") {
      assert.equal(JSON.parse(String(init.body)).language, "en");
      assert.equal(JSON.parse(String(init.body)).files[0].name, "document.pdf");
      return Response.json({ code: 0, data: { batch_id: "internal", file_urls: ["https://example.org/?signed"] } });
    }
    return Response.json({ code: 0, data: { extract_result: [{ state: "failed", err_msg: "secret" }] } });
  }, transfer: async (value, _, kind, pdf) => {
    assert.equal(value, "https://example.org/?signed");
    assert.equal(kind, "upload");
    assert.equal(pdf?.toString(), "%PDF-sample");
    return { bytes: Buffer.alloc(0), finalUrl: value };
  } });
  t.after(() => app.close());
  const upload = { url: "/api/parse-doc?language=en", method, headers: { ...headers, "content-type": "application/pdf" } };
  assert.equal((await app.inject({ ...upload, payload: Buffer.from("invalid") })).statusCode, 400);
  assert.equal(calls.length, 0);
  const start = await app.inject({ ...upload, payload: Buffer.from("%PDF-sample") });
  assert.equal(start.statusCode, 202);
  assert.doesNotMatch(start.body, /signed|internal|token/);
  const poll = { url: "/api/parse-doc/" + start.json().id, headers };
  const response = await app.inject(poll);
  assert.equal(response.statusCode, 502);
  assert.doesNotMatch(response.body, /signed|internal|token|secret/);
  assert.equal((await app.inject(poll)).statusCode, 404);
});
