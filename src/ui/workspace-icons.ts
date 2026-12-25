import {
  Bold, ChevronsDownUp, ChevronsUpDown, Code, createElement, Files, FileText,
  FolderPlus, Italic, Link2, List, ListOrdered, ListTree, Pencil, Plus, Quote,
  Sparkles, Strikethrough, Trash2, X, Workflow, Type, Palette, HardDrive, Info, Languages,
  BookOpen, Globe, FileScan, type IconNode,
} from "lucide";

const icons = {
  Bold, ChevronsDownUp, ChevronsUpDown, Code, Files, FileText, FolderPlus,
  Italic, Link2, List, ListOrdered, ListTree, Pencil, Plus, Quote, Sparkles,
  Strikethrough, Trash2, X, Workflow, Type, Palette, HardDrive, Info, Languages, BookOpen, Globe, FileScan,
} satisfies Record<string, IconNode>;

export type WorkspaceIcon = keyof typeof icons;

export function workspaceIcon(name: WorkspaceIcon, size = 16): SVGElement {
  return createElement(icons[name], {
    width: size, height: size, "stroke-width": 1.8, "aria-hidden": "true", focusable: "false",
  });
}
