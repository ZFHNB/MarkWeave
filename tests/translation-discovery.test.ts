import { expect, it } from "vitest";
import { analyzePaper, planDocument } from "../src/translation/document";

it("infers complementary domains from headings, abstract and keyword lines and collects local definitions", () => {
  const source = "# Efficient GPU communication over multiple NICs with FuseLink\n## Abstract\n" +
    "Machine learning (ML) clusters stack multiple network interface cards (NICs). We introduce FuseLink.\n" +
    "Keywords: deep learning, RDMA, inference\n## Body\nWe call the scheduler Cascade Routing (CR).\n";
  const { fields, terms } = analyzePaper(source);
  expect(fields.map(f => f.name)).toEqual(expect.arrayContaining(["计算机网络", "深度学习", "高性能计算"]));
  expect(terms).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: "FuseLink", target: "FuseLink" }),
    expect.objectContaining({ source: "NICs", definition: "network interface cards" }),
    expect.objectContaining({ source: "Cascade Routing", definition: "CR" }),
  ]));
  expect(analyzePaper("# Notes\nOrdinary prose.").fields).toEqual([]);
});
it("keeps the complete term in explicit definitions, without articles or a trailing 'here'", () => {
  const { terms } = analyzePaper("The term access token here refers to a credential. " +
    "Flow control is defined as the regulation of traffic. We define the active queue as a queue serving requests.");
  expect(terms).toEqual(expect.arrayContaining([
    expect.objectContaining({ source: "access token", definition: "a credential" }),
    expect.objectContaining({ source: "Flow control", definition: "the regulation of traffic" }),
    expect.objectContaining({ source: "active queue", definition: "a queue serving requests" }),
  ]));
  expect(terms.map(t => t.source)).not.toContain("here");
});
it("ranks defined acronyms and network terms above diagram labels, ignoring uppercase mastheads", () => {
  const { terms } = analyzePaper("THE ADVANCED COMPUTING SYSTEMS ASSOCIATION\nOPEN ACCESS\n" +
    "GPU0 D1 NIC2 CPU\nWe measure time-to-the-first-token (TTFT) and inter-server GPU communication.");
  expect(terms.map(t => t.source)).not.toContain("ACCESS");
  expect(terms.map(t => t.source)).not.toContain("SYSTEMS");
  expect(terms).toContainEqual(expect.objectContaining({ source: "TTFT", definition: "time-to-the-first-token" }));
  expect(terms.findIndex(t => t.target === "跨服务器 GPU 通信")).toBeGreaterThanOrEqual(0);
  expect(terms.findIndex(t => t.source === "GPU0")).toBeGreaterThan(terms.findIndex(t => t.target === "跨服务器 GPU 通信"));
});
it("counts and locks an approved acronym without capturing ordinary lowercase words", () => {
  const sentence = "ACCESS supports research. Clients access the network and access services.";
  expect(analyzePaper(sentence).terms).toContainEqual(expect.objectContaining({ source: "ACCESS", count: 1 }));
  const glossary = [{ source: "ACCESS", target: "ACCESS 项目", caseSensitive: true }];
  expect(planDocument(sentence, { glossary })[0].locks.map(l => l.source)).toEqual(["ACCESS"]);
  const csv = [{ source: "access", target: "访问" }];
  expect(planDocument(sentence, { glossary: csv })[0].locks.map(l => l.source)).toEqual(["ACCESS","access","access"]);
});
it("excludes private paths, code, math, front matter and numbered references", () => {
  const md = "---\nsource_file: D:/PrivateGPU.pdf\n---\n~~~js\nPrivateAPI\n~~~\n$SecretGPU$ and Inline.\n## References\n[1] HiddenAPI (GPU).";
  expect(JSON.stringify(analyzePaper(md))).not.toMatch(/Private|Secret|Hidden|GPU/);
});
it("distinguishes model, power, network, shipping and cell contexts without blindly replacing substrings", () => {
  const locks = (s: string, context = "") => planDocument(s, { context }).flatMap(p => p.locks);
  expect(locks("The Transformer is novel.", "深度学习")[0]).toMatchObject({ target: "Transformer", review: false });
  expect(locks("An attention head attends to input tokens.")).toMatchObject([{ target: "注意力头" }, { target: "输入 token" }]);
  expect(locks("A neural Transformer estimates voltage for the transformer in a substation.").map(t=>t.target)).toEqual(["Transformer","变压器"]);
  expect(locks("The port for TCP differs from the port used by ships.").map(t => t.target)).toEqual(["端口", "港口"]);
  expect(locks("A battery cell and a blood cell.").map(t => t.target)).toEqual(["电芯", "细胞"]);
  expect(locks("The port is active.")[0].review).toBe(true);
  expect(locks("The API validates the access token before counting input tokens.").map(t=>t.target)).toEqual(["访问令牌","输入 token"]);
});
it("keeps raw field evidence off requests and accepts an explicitly approved new phrase", () => {
  const source = "# Test\n## Keywords\nPower grid, voltage\n## Findings\nSeveral lines.\nOther results.\nThe transformer is ready.";
  const last = planDocument(source).at(-1)!;
  expect(last.locks[0].target).toBe("变压器");
  expect(JSON.stringify(last.task)).not.toMatch(/voltage|Power grid/);
  expect(planDocument("We propose Cascade Routing.", { glossary: [{source:"Cascade Routing",target:"级联路由"}] })[0].locks[0].target).toBe("级联路由");
});
