import { describe, it, expect } from "vitest";
import { createDocument } from "../src/workspace/store";
import { isContentDirty } from "../src/workspace/dirty-state";
import {
  createTrackedFile,
  hasExternalChange,
  markLocalWrite,
} from "../src/workspace/external-change";

describe("built-in sample documents", () => {
  it("has no unsaved changes right after creation", () => {
    // 欢迎页等内置示例：自带内容，但没有磁盘路径。
    // 若没有基线，关窗时会被当成"未保存的新文档"反复提示。
    const doc = createDocument("欢迎使用 MarkWeave.md", "# 欢迎\n\n内容");
    expect(doc.dirty).toBe(false);
    expect(doc.savedContent).toBe("# 欢迎\n\n内容");
    expect(isContentDirty(doc)).toBe(false);
  });

  it("reports unsaved changes once the user edits it", () => {
    const doc = createDocument("欢迎使用 MarkWeave.md", "# 欢迎");
    doc.content = "# 欢迎\n\n用户新增的内容";
    expect(isContentDirty(doc)).toBe(true);
  });

  it("stays clean after saving", () => {
    const doc = createDocument("note.md", "body", undefined, "/tmp/note.md");
    doc.content = "body edited";
    expect(isContentDirty(doc)).toBe(true);
    // 模拟写盘成功
    doc.savedContent = doc.content;
    doc.dirty = false;
    expect(isContentDirty(doc)).toBe(false);
  });
});

describe("self-write is not an external change", () => {
  it("ignores a stat change that matches the recorded local write", () => {
    const initial = { path: "/a.md", mtime: 1000, size: 10 };
    const tracked = createTrackedFile("d1", initial, 1000);
    const afterWrite = { path: "/a.md", mtime: 2000, size: 20 };
    const marked = markLocalWrite(tracked, afterWrite, 2000);

    // 同一份 stat：无变化
    expect(hasExternalChange(marked, afterWrite, 3000)).toBe(false);
  });

  it("still reports a genuine external edit", () => {
    const initial = { path: "/a.md", mtime: 1000, size: 10 };
    const tracked = createTrackedFile("d1", initial, 1000);
    const own = markLocalWrite(tracked, { path: "/a.md", mtime: 2000, size: 20 }, 2000);
    const external = { path: "/a.md", mtime: 9000, size: 99 };
    // 远超容差窗口，且与本地写入后的状态不符 → 判定为外部修改
    expect(hasExternalChange(own, external, 20000)).toBe(true);
  });
});
