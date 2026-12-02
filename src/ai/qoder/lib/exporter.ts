export function insertIntoNoteContent(
  content: string,
  markdown: string,
  kindLabel = "AI 回答",
): string {
  const stamp = new Date().toLocaleString("zh-CN", { hour12: false });
  const block = `\n\n---\n\n## ${kindLabel} · ${stamp}\n\n${markdown.trim()}\n`;
  if (!content.trim()) return `## ${kindLabel} · ${stamp}\n\n${markdown.trim()}\n`;
  return `${content.replace(/\s+$/, "")}${block}`;
}
