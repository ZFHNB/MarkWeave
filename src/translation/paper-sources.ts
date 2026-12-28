// A document can be serialized differently on first display (autolinks,
// escaped stars, tables). Match saved translation progress against the input
// that produced that exact editor state. Never substitute it for user edits.
type DocumentRef = { id: string; filePath?: string };
type SessionDocument = DocumentRef & { content: string; savedContent?: string; dirty: boolean; format?: "mw" };

export class PaperSources {
  private originals = new Map<string, { path?: string; raw: string; firstDisplay: string; rendered: string }>();

  loaded(doc: DocumentRef, raw: string, rendered: string) {
    if (raw === rendered) this.forget(doc.id);
    else this.originals.set(doc.id, { path: doc.filePath, raw, firstDisplay: rendered, rendered });
  }

  // Tab switches may serialize the previous display a second time. Carry
  // the original forward only if the input equals the last exact display.
  redisplayed(doc: DocumentRef, input: string, rendered: string) {
    const original = this.match(doc, input);
    if (original) original.rendered = rendered;
    else this.loaded(doc, input, rendered);
  }

  private match(doc: DocumentRef, current: string) {
    const original = this.originals.get(doc.id);
    if (original && original.path === doc.filePath && original.rendered === current) return original;
  }

  read(doc: DocumentRef, current: string, selected: boolean) {
    return selected ? current : this.match(doc, current)?.raw ?? current;
  }

  // Legacy checkpoints can be keyed to the very first serialization.
  // Later display passes may add another escape, even on an untouched tab.
  firstDisplay(doc: DocumentRef, current: string) {
    return this.match(doc, current)?.firstDisplay;
  }

  // Reopening a clean tab must start from the same Markdown as opening its
  // file. Reuse the existing workspace fields, without storing an extra copy
  // of the paper or changing the live editor's baseline.
  forSession<T extends SessionDocument>(documents: T[]): T[] {
    if (!this.originals.size) return documents;
    return documents.map(doc => {
      if (doc.dirty || !doc.filePath || doc.format === "mw" || doc.savedContent !== doc.content) return doc;
      const raw = this.read(doc, doc.content, false);
      return raw === doc.content ? doc : { ...doc, content: raw, savedContent: raw };
    });
  }

  forget(id: string) {
    this.originals.delete(id);
  }

  retain(docs: DocumentRef[]) {
    if (!this.originals.size) return;
    const open = new Set(docs.map(doc => doc.id));
    for (const id of this.originals.keys()) if (!open.has(id)) this.forget(id);
  }
}
