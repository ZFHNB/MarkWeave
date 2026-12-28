import type { EditTarget } from "./edit";

export interface CorrectionHost {
  target: (file: string) => EditTarget | undefined;
  jump: (start: number, text: string) => void;
}

export function action(parent: HTMLElement, label: string, run: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "ty-btn";
  button.textContent = label;
  button.onclick = run;
  parent.append(button);
  return button;
}

export function uniqueOffset(md: string, text: string) {
  const start = text ? md.indexOf(text) : -1;
  return start !== -1 && md.indexOf(text, start + 1) === -1 ? start : -1;
}

// Only patch the exact text in the same editor revision. Rich text that spans
// marks, math or a table boundary can still be selected for manual editing.
export function correctionTools(row: HTMLElement, target: EditTarget, host: CorrectionHost,
    start: number, before: string, close: () => void, nearby = false) {
  const tools = document.createElement("div");
  tools.className = "mw-correction";
  row.append(tools);
  const message = document.createElement("small");
  message.setAttribute("role", "status");
  const current = () => {
    if (target.current() && target.markdown.startsWith(before, start)) return true;
    message.textContent = "译文已变更，请重新打开疑点核对。";
    return false;
  };
  action(tools, nearby ? "定位附近正文" : "定位修改", () => {
    if (!current()) return;
    close();
    host.jump(start, before);
  });
  if (!nearby) {
    const edit = action(tools, "直接修改", () => {
      if (!current()) return;
      edit.hidden = true;
      const input = document.createElement("textarea");
      input.setAttribute("aria-label", "修订译文");
      input.rows = 4;
      input.value = before;
      tools.append(input);
      const submit = action(tools, "应用到译文", () => {
        if (!current()) return;
        const after = input.value;
        if (!after.trim() || after === before || /[\r\n]/.test(after)) {
          message.textContent = "请输入修改后的单段文字。";
          return;
        }
        if (!target.apply({ start, before, after })) {
          message.textContent = "这段文字含有复杂格式，请用「定位修改」在原位置编辑。";
          return;
        }
        close();
      });
      submit.classList.add("ty-btn-primary");
      action(tools, "放弃修改", () => {
        edit.hidden = false;
        while (edit.nextSibling) edit.nextSibling.remove();
        message.textContent = "";
      });
      message.textContent = "仅修改当前 Markdown，可撤销。PDF 保持原样。";
      input.focus();
      input.select();
    });
  }
  row.append(message);
}
