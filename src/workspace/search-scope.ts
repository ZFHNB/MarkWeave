import { chunkDocument, type DocumentScope, type SearchDocument } from "../search/passages";
import type { FlatFile } from "./file-tree";
import type { MarkWeaveDesktopAPI } from "../platform/desktop";

const FILE_BYTES = 1024 * 1024;
const CORPUS_CHARS = 8 * 1024 * 1024;
const MAX_INDEXED_FILES = 400;
const BATCH_SIZE = 6;
const pathKey = (path: string) => path.replace(/\\/g, "/");

interface Entry {
  file: FlatFile;
  document?: SearchDocument | null;
}

export class WorkspaceSearchIndex {
  private root: string | null = null;
  private entries = new Map<string, Entry>();
  private paths = new Set<string>();
  private removedPaths = new Set<string>();
  private revision = 0;
  private task?: { revision: number; promise: Promise<void> };
  private readonly readFile: MarkWeaveDesktopAPI["readFile"];

  constructor(readFile: MarkWeaveDesktopAPI["readFile"]) {
    this.readFile = readFile;
  }

  update(root: string | null, files: FlatFile[], changedPaths: readonly string[] = []): boolean {
    const sameRoot = root === this.root;
    const paths = new Set(files.map((file) => pathKey(file.path)));
    const membershipChanged = paths.size !== this.paths.size || [...paths].some((path) => !this.paths.has(path));
    if (!sameRoot) this.removedPaths.clear();
    else for (const previous of this.paths) if (!paths.has(previous)) this.removedPaths.add(previous);
    for (const path of paths) this.removedPaths.delete(path);
    this.paths = paths;

    const changed = new Set(changedPaths.map(pathKey));
    const next = new Map<string, Entry>();
    let reused = 0;
    for (const file of files) {
      if ((file.size ?? 0) > FILE_BYTES) continue;
      if (next.size >= MAX_INDEXED_FILES) break;
      const key = pathKey(file.path);
      const old = sameRoot ? this.entries.get(key) : undefined;
      if (old && !changed.has(key) &&
          old.file.path === file.path && old.file.relativePath === file.relativePath &&
          old.file.size === file.size && old.file.mtime === file.mtime) {
        next.set(key, old);
        reused++;
      } else {
        next.set(key, { file });
      }
    }
    const updated = !sameRoot || membershipChanged || reused !== this.entries.size || reused !== next.size;
    this.root = root;
    if (!updated) return false;
    this.entries = next;
    this.revision++;
    // Start asynchronously so opening a folder can render before text is indexed.
    void this.ensureIndex();
    return true;
  }

  wasRemoved(path: string): boolean {
    return this.removedPaths.has(pathKey(path));
  }

  recordSave(path: string, content: string): void {
    const key = pathKey(path);
    const entry = this.entries.get(key);
    if (!entry || content.length > FILE_BYTES) return;
    const document = { id: path, path, title: entry.file.relativePath, content };
    this.entries.set(key, { ...entry, document });
  }

  async scope(getOpenDocuments: () => SearchDocument[], signal: AbortSignal): Promise<DocumentScope> {
    let revision: number;
    do {
      signal.throwIfAborted();
      revision = this.revision;
      await this.ensureIndex();
      signal.throwIfAborted();
    } while (revision !== this.revision);

    const documents: SearchDocument[] = [];
    const opened = new Set<string>();
    let remaining = CORPUS_CHARS;
    let skipped = 0;
    const add = (document: SearchDocument) => {
      if (document.content.length > remaining) {
        skipped++;
        return;
      }
      documents.push(document);
      remaining -= document.content.length;
    };

    for (const document of getOpenDocuments()) {
      const key = document.path ? pathKey(document.path) : null;
      if (key && this.removedPaths.has(key)) continue;
      if (key) opened.add(key);
      const disk = key ? this.entries.get(key)?.document : null;
      add(document.dirty === false && disk ? { ...document, content: disk.content } : document);
    }
    for (const key of this.paths) {
      if (opened.has(key)) continue;
      const document = this.entries.get(key)?.document;
      if (document) add(document);
      else skipped++;
    }
    return { documents, skipped };
  }

  private ensureIndex(): Promise<void> {
    if (this.task?.revision === this.revision) return this.task.promise;
    const revision = this.revision;
    const promise = this.populate(revision);
    this.task = { revision, promise };
    return promise;
  }

  private async populate(revision: number): Promise<void> {
    const readFile = this.readFile;
    if (!readFile) return;
    const pending = [...this.entries.values()].filter((entry) => entry.document === undefined);
    if (!pending.length) return;

    // Let the previous batch finish before starting reads for a newer folder list.
    if (this.task) await this.task.promise;
    if (revision !== this.revision) return;
    let remaining = CORPUS_CHARS - [...this.entries.values()].reduce((sum, entry) => sum + (entry.document?.content.length ?? 0), 0);
    for (let start = 0; start < pending.length && remaining > 0; start += BATCH_SIZE) {
      const batch = pending.slice(start, start + BATCH_SIZE);
      const contents = await Promise.all(batch.map(({ file }) => readFile(file.path, FILE_BYTES).catch(() => null)));
      if (revision !== this.revision) return;
      for (const [index, entry] of batch.entries()) {
        const content = contents[index]?.content;
        if (content === undefined || content.includes("\0")) {
          entry.document = null;
          continue;
        }
        if (content.length > remaining) continue;
        const file = entry.file;
        entry.document = {
          id: file.path,
          title: file.relativePath,
          path: file.path,
          updatedAt: file.mtime,
          content,
        };
        chunkDocument(entry.document);
        remaining -= content.length;
      }
    }
  }
}
