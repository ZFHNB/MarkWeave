import { createRequire } from "node:module";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fixtureZip } from "./fixtures/mineru-zip";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { originalPathFromMarkdown } from "../src/workspace/imported-source";

const require = createRequire(import.meta.url);
const { buildMineruLocalArgs, extractMineruZip, normalizeMineruTables, readLocalMineruOutput, saveMineruOutput } = require("../electron/mineru-output.cjs");
const { saveDocumentFile, saveTranslation } = require("../electron/document-save.cjs");

describe("MinerU import persistence", () => {
  let folder: string;

  beforeEach(async () => { folder = await mkdtemp(path.join(tmpdir(), "markweave-import-test-")); });
  afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

  it("keeps rows and columns aligned in a two-level header and escapes pipes inside MinerU cells", () => {
    const html = '<table><tr><td rowspan="2">Name</td><td colspan="2">Group | Cause</td></tr>' +
      '<tr><td>Left</td><td>Right</td></tr><tr><td>A</td><td>10%</td><td>15%</td></tr></table>';
    expect(normalizeMineruTables(html)).toBe("| Name | Group \\| Cause |  |\n| --- | --- | --- |\n|  | Left | Right |\n| A | 10% | 15% |");
    for (const invalid of [html.replace('colspan="2"', 'colspan="200000"'), html.replace("Left", "<b>Left</b>"),
      html.replace('rowspan="2"', 'rowspan="5"')]) expect(normalizeMineruTables(invalid)).toBe(invalid);
  });

  it("converts plain MinerU HTML tables into editable Markdown without flattening complex tables or code", async () => {
    const html = "<table><tr><td>Group</td><td>Time (s)</td></tr><tr><td>Long</td><td>20.6</td></tr></table>";
    const merged = html.replace("<td>Group", '<td colspan="2">Group');
    const code = "```html\n" + html + "\n```";
    const original = ["Table 1. Median review time", html, "", merged, "", code].join("\n");
    const output = extractMineruZip(fixtureZip([{ name: "full.md", data: original }]));
    const saved = await saveMineruOutput(output, path.join(folder, "paper.pdf"), path.join(folder, "paper.md"));
    const md = await readFile(saved.path, "utf8");
    expect(md).toContain("Table 1. Median review time\n\n| Group | Time (s) |\n| --- | --- |\n| Long | 20.6 |");
    expect(md).toContain(merged);
    expect(md).toContain(code);
  });

  it("restores a broken table from its unique local crop without altering fenced examples or regular imports", async () => {
    const broken = '<table><tr><td rowspan=1>合计</td><td>单价</td></tr><tr><td>1.892.50</td></tr></table>';
    const plain = broken.replace("1.892.50", "1.89</td><td colspan=1>2.50");
    const row = { type: "table", table_body: broken, img_path: "images/table.jpg", page_idx: 36 };
    const make = (rows: object[]) => extractMineruZip(fixtureZip([
      { name: "full.md", data: [broken, plain, "~~~html", broken, "~~~"].join("\n") },
      { name: "images/table.jpg", data: "table crop" },
      { name: "file_content_list.json", data: JSON.stringify(rows), compress: true },
    ]));
    const result = make([row]);
    const saved = await saveMineruOutput(result, path.join(folder, "source.pdf"), path.join(folder, "translation.md"), { pdfFolder: "mw-test" });
    const md = await readFile(saved.path, "utf8");
    expect(md).toContain("| 1.89 | 2.50 |");
    expect(md).toContain("~~~html\n" + broken);
    const ref = /!\[中文 PDF 第 37 页表格原图\]\((.*?)\)/.exec(md)![1];
    expect(await readFile(path.join(folder, ref), "utf8")).toBe("table crop");
    expect(normalizeMineruTables(broken)).toBe(broken);
    for (const rows of [[row, row], [{ ...row, img_path: "../images/table.jpg" }], [{ ...row, page_idx: -1 }]])
      expect(normalizeMineruTables(broken, make(rows).tables)).toBe(broken);
  });

  it("creates translation siblings exclusively and refuses missing sources, non-documents and arbitrary destinations", async () => {
    const source = path.join(folder, "原稿.markdown");
    const existing = path.join(folder, "原稿-译文.md");
    await writeFile(source, "English");
    await writeFile(existing, "old");
    const content = "# 译稿\r\n\r\n![图](images/plot.png)\r\n";
    const writes = await Promise.all([1, 2].map(() => saveTranslation({ source, content, path: source })));
    expect(writes.map(item => item.path).sort()).toEqual([1, 2].map(n => path.join(folder, "原稿-译文 (" + n + ").md")));
    const copies = await Promise.all([1, 2].map(() => saveTranslation({ source, content, reading: true })));
    expect(copies.map(item => path.basename(item.path)).sort()).toEqual(["原稿-阅读稿 (1).md", "原稿-阅读稿.md"]);
    for (const item of writes) expect(await readFile(item.path, "utf8")).toBe(content);
    expect(await readFile(source, "utf8")).toBe("English");
    expect(await readFile(existing, "utf8")).toBe("old");
    for (const bad of [folder, "relative.md", path.join(folder, "missing.md"), source + ".pdf"]) {
      await expect(saveTranslation({ source: bad, content })).rejects.toThrow();
    }
  });

  it("saves stored and deflated ZIP images against the nested Markdown path and retains source and YAML", async () => {
    const image = Buffer.from("fake PNG bytes");
    const source = path.join(folder, "报告 # 100%.pdf");
    const target = path.join(folder, "报告.md");
    const oldYaml = "description: |\n  first\n\n  second";
    const output = extractMineruZip(fixtureZip([
      { name: "README.md", data: "wrong document" },
      { name: "result/full.md", data: `---\n${oldYaml}\n---\n\n![图](<images/图 # 100%.png>)\n\n![ref][one]\n\n[one]: images/second.png "caption"\n\n<img src="images/second.png">\n\n![丢失](images/missing.png)` },
      { name: "result/images/图 # 100%.png", data: image, compress: true },
      { name: "result/images/second.png", data: "stored bytes" },
      { name: "result/images/../unsafe.png", data: "ignore traversal" },
      { name: "result/images/NUL.png", data: "ignore device name" },
    ]));
    expect([...output.images.keys()]).toEqual(["images/图 # 100%.png", "images/second.png"]);

    await writeFile(target, "existing edits");
    const saved = await saveMineruOutput(output, source, target);
    expect(saved.path).toBe(path.join(folder, "报告-1.md"));
    expect(saved.missingImages).toBe(1);
    expect(await readFile(target, "utf8")).toBe("existing edits");
    const markdown = await readFile(saved.path, "utf8");
    expect(markdown).toContain(oldYaml);
    expect(originalPathFromMarkdown(markdown, saved.path)).toBe(source);
    const uri = /!\[图\]\(<([^>]+)>\)/.exec(markdown)![1];
    expect(uri).toMatch(/^\.markweave-assets\/mineru-[a-zA-Z0-9]{6}\/images\//);
    expect(uri).toContain("%23");
    expect(await readFile(path.join(folder, decodeURIComponent(uri)))).toEqual(image);
    expect(markdown).toMatch(/\[one\]: \.markweave-assets\/[^/]+\/images\/second\.png "caption"/);
    expect(markdown).toMatch(/<img src="\.markweave-assets\/[^/]+\/images\/second\.png">/);

    const movedFolder = path.join(folder, "different folder");
    await mkdir(movedFolder);
    const copied = path.join(movedFolder, "copy.md");
    await saveDocumentFile({ content: markdown, sourceDocumentPath: saved.path }, async () => ({ filePath: copied }), folder);
    expect(await readFile(path.join(movedFolder, decodeURIComponent(uri)))).toEqual(image);
    expect(originalPathFromMarkdown(await readFile(copied, "utf8"), copied)).toBe(source);
  });

  it("collects legacy auto-folder images and persists them before parser output goes away", async () => {
    const outputDirectory = path.join(folder, "output");
    const documentDirectory = path.join(outputDirectory, "paper", "auto");
    await mkdir(path.join(documentDirectory, "images"), { recursive: true });
    await writeFile(path.join(documentDirectory, "paper.md"), "![figure](images/plot.jpg)");
    await writeFile(path.join(documentDirectory, "images", "plot.jpg"), "legacy pixels");
    const output = await readLocalMineruOutput(outputDirectory, "paper");
    const saved = await saveMineruOutput(output, path.join(folder, "paper.pdf"), path.join(folder, "paper.md"));
    await rm(outputDirectory, { recursive: true, force: true });
    const markdown = await readFile(saved.path, "utf8");
    const relative = /!\[figure\]\(([^)]+)\)/.exec(markdown)![1];
    expect(await readFile(path.join(folder, relative), "utf8")).toBe("legacy pixels");
  });

  it("selects the correct command form for the detected local runtime", () => {
    expect(buildMineruLocalArgs("mineru-kit", "4.0.0", "source.pdf", folder, "source"))
      .toEqual(["parse", "source.pdf", "-o", path.join(folder, "mineru.zip"), "--format", "zip"]);
    expect(buildMineruLocalArgs("mineru", "4.0.0", "source.pdf", folder, "source"))
      .toEqual(["parse", "source.pdf", "--pages", "all", "-o", path.join(folder, "source.md")]);
    expect(buildMineruLocalArgs("mineru", "2.7.1", "source.pdf", folder, "source"))
      .toEqual(["-p", "source.pdf", "-o", folder]);
    expect(buildMineruLocalArgs("magic-pdf", "1.3.0", "source.pdf", folder, "source"))
      .toEqual(["-p", "source.pdf", "-o", folder, "-m", "auto"]);
  });
});
