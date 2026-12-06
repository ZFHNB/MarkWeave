import { createRequire } from "node:module";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { originalPathFromMarkdown } from "../src/workspace/imported-source";

const require = createRequire(import.meta.url);
const { buildMineruLocalArgs, extractMineruZip, readLocalMineruOutput, saveMineruOutput } = require("../electron/mineru-output.cjs");
const { saveDocumentFile } = require("../electron/document-save.cjs");

function fixtureZip(entries: { name: string; data: string | Buffer; compress?: boolean }[]): Buffer {
  const local: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name);
    const data = Buffer.from(entry.data);
    const stored = entry.compress ? deflateRawSync(data) : data;
    const method = entry.compress ? 8 : 0;
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(method, 8);
    header.writeUInt32LE(stored.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(name.length, 26);
    local.push(header, name, stored);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(stored.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);
    offset += header.length + name.length + stored.length;
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.reduce((size, chunk) => size + chunk.length, 0), 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, ...directory, eocd]);
}

describe("MinerU import persistence", () => {
  let folder: string;

  beforeEach(async () => { folder = await mkdtemp(path.join(tmpdir(), "markweave-import-test-")); });
  afterEach(async () => { await rm(folder, { recursive: true, force: true }); });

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
