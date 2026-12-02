import type { Note } from "./model";
import type { NoteRepository } from "./repository";

export class NoteWrites {
  private pending = new Map<string, Note>();
  private timer?: ReturnType<typeof setTimeout>;
  private inFlight?: Promise<void>;
  error = false;
  private readonly repo: NoteRepository;
  private readonly onChange: () => void;

  constructor(repo: NoteRepository, onChange: () => void) {
    this.repo = repo;
    this.onChange = onChange;
  }

  get unsaved(): boolean {
    return this.pending.size > 0 || this.inFlight !== undefined;
  }

  schedule(note: Note): void {
    this.pending.set(note.id, note);
    this.onChange();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 400);
  }

  flush(): Promise<void> {
    clearTimeout(this.timer);
    if (this.inFlight) return this.inFlight;
    const batch = [...this.pending.values()];
    if (!batch.length) return Promise.resolve();
    this.error = false;
    this.inFlight = this.repo.saveMany(batch).then(() => {
      for (const note of batch) {
        if (this.pending.get(note.id) === note) this.pending.delete(note.id);
      }
    }, () => {
      this.error = true;
    }).finally(() => {
      this.inFlight = undefined;
      this.onChange();
      if (!this.error && this.pending.size) void this.flush();
    });
    this.onChange();
    return this.inFlight;
  }

  async remove(id: string): Promise<void> {
    const pending = this.pending.get(id);
    this.pending.delete(id);
    await this.inFlight;
    try {
      await this.repo.remove(id);
      if (!this.unsaved) this.error = false;
      this.onChange();
    } catch (error) {
      if (pending) this.schedule(pending);
      throw error;
    }
  }
}
