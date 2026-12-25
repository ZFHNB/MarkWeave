// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { extractClipboardHtmlImages } from "../src/editor/plugins/images";

describe("clipboard HTML image extraction", () => {
  it("pulls data: URLs out of <img src>", () => {
    const html = '<meta charset="utf-8"><img src="data:image/png;base64,AAAA">';
    expect(extractClipboardHtmlImages(html)).toEqual(["data:image/png;base64,AAAA"]);
  });

  it("accepts http(s), file:// and absolute Windows paths", () => {
    const html = [
      '<img src="https://example.com/a.png">',
      "<img src='file:///C:/pics/b.jpg'>",
      '<img src="C:\\pics\\c.png">',
    ].join("");
    expect(extractClipboardHtmlImages(html)).toEqual([
      "https://example.com/a.png",
      "file:///C:/pics/b.jpg",
      "C:\\pics\\c.png",
    ]);
  });

  it("ignores relative paths that cannot be resolved from the clipboard", () => {
    const html = '<img src="./local.png"><img src="/root.png"><img src="data:text/plain;base64,AA">';
    expect(extractClipboardHtmlImages(html)).toEqual([]);
  });

  it("de-duplicates repeated sources and preserves order", () => {
    const html = '<img src="https://a/1.png"><img src="https://a/1.png"><img src="https://a/2.png">';
    expect(extractClipboardHtmlImages(html)).toEqual(["https://a/1.png", "https://a/2.png"]);
  });

  it("tolerates attributes around src and unquoted values", () => {
    const html = '<IMG alt="x" SRC="https://a/b.png" width="10">';
    expect(extractClipboardHtmlImages(html)).toEqual(["https://a/b.png"]);
  });

  it("returns an empty array for empty or non-string input", () => {
    expect(extractClipboardHtmlImages("")).toEqual([]);
    expect(extractClipboardHtmlImages(undefined as unknown as string)).toEqual([]);
  });
});
