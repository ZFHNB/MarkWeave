import { JSDOM, VirtualConsole } from "jsdom";
import { Readability } from "@mozilla/readability";
import TurndownService from "turndown";
import { publicUrl, ServiceError } from "./public-url.ts";

export function articleMarkdown(bytes: Buffer, finalUrl: string) {
  // No scripts, cookies, external resources or page diagnostics.
  const dom = new JSDOM(bytes, { url: finalUrl, virtualConsole: new VirtualConsole() });
  try {
    const doc = dom.window.document;
    doc.querySelectorAll("base,script,style,form,iframe,object,embed,video,audio,source,img,picture,svg,noscript,nav,footer,aside")
      .forEach(node => node.remove());
    for (const link of doc.querySelectorAll("a[href]")) {
      try {
        const href = publicUrl(new URL(link.getAttribute("href")!, finalUrl).href);
        link.setAttribute("href", href.href);
      } catch {
        link.replaceWith(...link.childNodes);
      }
    }
    const parsed = new Readability(doc, { charThreshold: 40, maxElemsToParse: 25000 }).parse();
    if (!parsed?.content || !parsed.textContent?.trim()) throw new ServiceError(422, "未找到可剪藏的网页正文");
    const title = (parsed.title || new URL(finalUrl).hostname).replace(/[\r\n]+/g, " ").trim().slice(0, 240);
    const converter = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced" });
    const content = converter.turndown(parsed.content).trim();
    if (!content || content.length > 500_000) throw new ServiceError(422, "网页正文为空或过长");
    const markdown = `# ${converter.escape(title)}\n\n[来源](<${finalUrl}>)\n\n${content}\n`;
    return { title, markdown, finalUrl };
  } finally {
    dom.window.close();
  }
}
