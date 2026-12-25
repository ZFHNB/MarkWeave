import type { NodeType, ResolvedPos } from "prosemirror-model";
import type { Command, EditorState } from "prosemirror-state";
import { lift, setBlockType, wrapIn } from "prosemirror-commands";
import { liftListItem, wrapInList } from "prosemirror-schema-list";
import type { MarkWeaveEditor } from "../editor";
import { currentEditorLink, isSupportedEditorLink, setEditorLink, toggleInlineMark } from "../editor/commands/editing";
import { schema } from "../editor/schema";
import type { OriginalPreview, OriginalPreviewContent } from "../workspace/imported-source";
import { promptDialog, toast } from "./components";
import { workspaceIcon, type WorkspaceIcon } from "./workspace-icons";

interface NoteViewOptions {
  controls: HTMLElement;
  preview: HTMLElement;
  getEditor: () => MarkWeaveEditor | null;
  onModeChange: (preview: boolean, focus: boolean) => void;
  onLiterature?: (tab: "translate" | "bilingual" | "pdf" | "clip") => void;
}

function findAncestor(pos: ResolvedPos, type: NodeType): number {
  for (let depth = pos.depth; depth > 0; depth--) {
    if (pos.node(depth).type === type) return depth;
  }
  return 0;
}

function toggleList(type: NodeType): Command {
  const other = type === schema.nodes.bullet_list ? schema.nodes.ordered_list : schema.nodes.bullet_list;
  return (state, dispatch, view) => {
    const { $from, $to } = state.selection;
    if (findAncestor($from, type)) return liftListItem(schema.nodes.list_item)(state, dispatch);
    const depth = findAncestor($from, other);
    if (depth && $to.depth >= depth && $from.start(depth) === $to.start(depth)) {
      dispatch?.(state.tr.setNodeMarkup($from.before(depth), type).scrollIntoView());
      return true;
    }
    return wrapInList(type)(state, dispatch, view);
  };
}

const quote: Command = (state, dispatch, view) =>
  findAncestor(state.selection.$from, schema.nodes.blockquote)
    ? lift(state, dispatch)
    : wrapIn(schema.nodes.blockquote)(state, dispatch, view);

function makeButton(label: string, icon?: WorkspaceIcon): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "mw-note-control";
  if (icon) button.append(workspaceIcon(icon));
  else button.textContent = label;
  button.title = label;
  button.setAttribute("aria-label", label);
  return button;
}

export class NoteView {
  private readonly options: NoteViewOptions;
  private readonly modes = document.createElement("div");
  private readonly noteButton = makeButton("笔记");
  private readonly originalButton = makeButton("原文预览");
  private readonly formats = document.createElement("div");
  private readonly headings = document.createElement("select");
  private readonly formatButtons: {
    button: HTMLButtonElement; command: Command; isActive?: (state: EditorState) => boolean;
  }[] = [];
  private original: OriginalPreview | null = null;
  private key: string | null = null;
  private showingOriginal = false;
  private formattingEnabled = true;
  private revokePreview?: () => void;

  constructor(options: NoteViewOptions) {
    this.options = options;
    const { controls, preview } = options;
    controls.classList.add("mw-note-controls");
    preview.classList.add("mw-original-preview");
    preview.hidden = true;
    preview.setAttribute("aria-label", "原文预览");

    this.modes.className = "mw-note-modes";
    this.modes.setAttribute("role", "group");
    this.modes.setAttribute("aria-label", "笔记视图");
    this.noteButton.addEventListener("click", () => this.showNote());
    this.originalButton.addEventListener("click", () => this.showOriginal());
    this.modes.append(this.noteButton, this.originalButton);

    this.formats.className = "mw-note-formats";
    this.formats.setAttribute("role", "group");
    this.formats.setAttribute("aria-label", "笔记格式");
    const marks = [
      ["strong", "加粗", "Bold"],
      ["em", "斜体", "Italic"],
      ["strike", "删除线", "Strikethrough"],
      ["code", "行内代码", "Code"],
    ] as const;
    for (const [name, label, content] of marks) {
      const mark = schema.marks[name];
      const button = this.addFormat(label, content, toggleInlineMark(name), (state) => {
        const { empty, $from, from, to } = state.selection;
        return empty ? Boolean(mark.isInSet(state.storedMarks ?? $from.marks())) : state.doc.rangeHasMark(from, to, mark);
      });
      button.dataset.noteMark = name;
    }
    const link = makeButton("链接", "Link2");
    link.addEventListener("mousedown", (event) => event.preventDefault());
    link.addEventListener("click", () => void this.editLink());
    this.formatButtons.push({
      button: link,
      command: (state) => state.selection.$from.parent.type.allowsMarkType(schema.marks.link),
      isActive: (state) => Boolean(currentEditorLink(state)),
    });
    this.formats.append(link);

    this.headings.className = "mw-note-heading";
    this.headings.setAttribute("aria-label", "段落或标题级别");
    for (let level = 0; level <= 6; level++) {
      const option = document.createElement("option");
      option.value = String(level);
      option.textContent = level ? `H${level}` : "正文";
      this.headings.append(option);
    }
    this.headings.addEventListener("change", () => {
      const level = Number(this.headings.value);
      const command = level === 0 ? setBlockType(schema.nodes.paragraph) : setBlockType(schema.nodes.heading, { level });
      this.runFormat(command);
    });
    this.formats.append(this.headings);

    this.addFormat("引用", "Quote", quote, (state) => Boolean(findAncestor(state.selection.$from, schema.nodes.blockquote)));
    this.addFormat("项目列表", "List", toggleList(schema.nodes.bullet_list), (state) => Boolean(findAncestor(state.selection.$from, schema.nodes.bullet_list)));
    this.addFormat("编号列表", "ListOrdered", toggleList(schema.nodes.ordered_list), (state) => Boolean(findAncestor(state.selection.$from, schema.nodes.ordered_list)));

    controls.append(this.modes, this.formats);
    const open = options.onLiterature;
    if (open) {
      const actions = document.createElement("div");
      actions.className = "mw-note-literature";
      actions.setAttribute("role", "group");
      actions.setAttribute("aria-label", "文献工具");
      for (const [tab, label, caption, icon] of [
        ["translate", "文献翻译与术语校对", "翻译", "Languages"],
        ["bilingual", "双语 PDF 对照与导出", "双语 PDF 对照与导出", "BookOpen"],
        ["pdf", "PDF 解析", "解析 PDF", "FileScan"],
        ["clip", "网页剪藏", "剪藏", "Globe"],
      ] as const) {
        const button = makeButton(label, icon);
        button.dataset.literature = tab;
        const text = document.createElement("span");
        text.textContent = caption;
        button.append(text);
        // Keep a text selection in the active pane until the dialog captures it.
        button.addEventListener("mousedown", event => event.preventDefault());
        button.addEventListener("click", () => { if (this.key) open(tab); });
        actions.append(button);
      }
      controls.append(actions);
    }
    this.updateControls();
  }

  private addFormat(label: string, icon: WorkspaceIcon, command: Command, isActive: (state: EditorState) => boolean): HTMLButtonElement {
    const button = makeButton(label, icon);
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => this.runFormat(command));
    this.formatButtons.push({ button, command, isActive });
    this.formats.append(button);
    return button;
  }

  private runFormat(command: Command): void {
    const editor = this.options.getEditor();
    if (!editor) return;
    editor.runCommand(command);
    this.refreshFormat(editor.getState());
  }

  private async editLink(): Promise<void> {
    const editor = this.options.getEditor();
    if (!editor) return;
    const key = this.key;
    const current = currentEditorLink(editor.getState());
    const input = await promptDialog("链接地址", current, { title: "编辑链接" });
    if (this.key !== key) return;
    if (input === null) {
      editor.focus();
      return;
    }
    const href = input.trim();
    if (!isSupportedEditorLink(href)) {
      toast("请输入有效的链接地址", "error");
      editor.focus();
      return;
    }
    this.runFormat(setEditorLink(href));
  }

  public refreshFormat(state: EditorState): void {
    if (this.formats.hidden) return;
    for (const { button, command, isActive } of this.formatButtons) {
      button.disabled = !command(state);
      if (isActive) button.setAttribute("aria-pressed", String(isActive(state)));
    }
    const block = state.selection.$from.parent;
    this.headings.disabled = !block.isTextblock || Boolean(block.type.spec.code);
    this.headings.value = block.type === schema.nodes.heading ? String(block.attrs.level) : "0";
  }

  public setFormattingEnabled(enabled: boolean): void {
    this.formattingEnabled = enabled;
    this.updateControls();
  }

  private updateControls(): void {
    this.options.controls.hidden = !this.key || (!this.original && !this.formattingEnabled);
    this.modes.hidden = !this.original;
    this.formats.hidden = this.showingOriginal || !this.formattingEnabled;
    this.noteButton.setAttribute("aria-pressed", String(!this.showingOriginal));
    this.originalButton.setAttribute("aria-pressed", String(this.showingOriginal));
    const state = this.options.getEditor()?.getState();
    if (state) this.refreshFormat(state);
  }

  public setDocument(key: string | null, original: OriginalPreview | null): void {
    if (key === this.key) return;
    this.key = key;
    this.original = original;
    this.showNote(false);
    this.options.preview.replaceChildren();
    this.revokePreview?.();
    this.revokePreview = undefined;
  }

  public isShowingOriginal(): boolean {
    return this.showingOriginal;
  }

  public showNote(focus = true): void {
    const changed = this.showingOriginal;
    this.showingOriginal = false;
    this.options.preview.hidden = true;
    this.updateControls();
    if (changed) this.options.onModeChange(false, focus);
  }

  public showOriginal(): void {
    if (!this.original || this.showingOriginal) return;
    this.showingOriginal = true;
    const preview = this.options.preview;
    preview.hidden = false;
    this.updateControls();
    this.options.onModeChange(true, false);
    if (preview.hasChildNodes()) return;
    const original = this.original;
    const header = document.createElement("header");
    header.className = "mw-original-header";
    const name = document.createElement("span");
    name.textContent = original.name;
    name.title = original.name;
    header.append(name);
    if (original.action) {
      const action = makeButton(original.action.label);
      action.addEventListener("click", original.action.run);
      header.append(action);
    }
    const content = document.createElement("div");
    content.className = "mw-original-body";
    content.append(this.message("正在读取原文件…"));
    preview.replaceChildren(header, content);
    void original.load().then((result) => {
      if (this.original !== original) {
        if (result.kind === "pdf" || result.kind === "image") result.revoke?.();
        return;
      }
      this.renderPreview(content, result);
    }).catch(() => {
      if (this.original === original) content.replaceChildren(this.message("无法读取原文件。"));
    });
  }

  private message(text: string): HTMLParagraphElement {
    const message = document.createElement("p");
    message.className = "mw-original-message";
    message.textContent = text;
    return message;
  }

  private renderPreview(content: HTMLElement, result: OriginalPreviewContent): void {
    if (result.kind === "message") content.replaceChildren(this.message(result.text));
    if (result.kind === "text") {
      const pre = document.createElement("pre");
      pre.textContent = result.text;
      content.replaceChildren(pre);
    }
    if (result.kind === "pdf" || result.kind === "image") {
      this.revokePreview = result.revoke;
      if (result.kind === "pdf") {
        const frame = document.createElement("iframe");
        frame.title = "PDF 原文预览";
        frame.src = result.url;
        content.replaceChildren(frame);
      } else {
        const image = document.createElement("img");
        image.alt = this.original?.name || "原图";
        image.src = result.url;
        image.addEventListener("error", () => content.replaceChildren(this.message("无法显示此图片。")), { once: true });
        content.replaceChildren(image);
      }
    }
  }
}
