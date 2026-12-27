import type { Note, NoteAnchor } from "../store/types";
import type { Workspace } from "../store/workspace";

export interface Thread {
  note: Note;
  replies: Note[];
}

/** Sayfaların kenar notları. Bir sayfanınkiler ilk istendiğinde okunur, sonra bellekte durur. */
export class Notes {
  version = 0;
  /** Üstüne gelinen ya da tıklanan not. */
  active?: string;
  private readonly lists = new Map<string, Note[]>();
  private readonly loading = new Map<string, Promise<void>>();
  /** Okuma sürerken başka yerden gelenler; okunan ondan eski olabilir. */
  private readonly early = new Map<string, { changed: Note[]; erased: string[] }>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly space: Workspace,
    private readonly read: (page: string) => Promise<Note[]>,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  open(page: string): Promise<void> {
    const known = this.loading.get(page);
    if (known) return known;
    const early: { changed: Note[]; erased: string[] } = { changed: [], erased: [] };
    this.early.set(page, early);
    const loading = this.read(page).then(
      (found) => {
        // Okuma sürerken yazılanlar kaybolmasın.
        const written = this.lists.get(page) ?? [];
        const ids = new Set(written.map(({ id }) => id));
        this.lists.set(page, [...found.filter(({ id }) => !ids.has(id)), ...written]);
        this.early.delete(page);
        this.take(early.changed, early.erased);
      },
      (error) => {
        this.loading.delete(page);
        this.early.delete(page);
        throw error;
      },
    );
    this.loading.set(page, loading);
    return loading;
  }

  isOpen = (page: string) => this.lists.has(page);

  /** Eskiden yeniye notlar ve yanıtları. */
  threads(page: string): Thread[] {
    const all = [...(this.lists.get(page) ?? [])].sort((a, b) => a.created_at - b.created_at);
    return all.filter(({ parent }) => parent === null).map((note) => ({ note, replies: all.filter(({ parent }) => parent === note.id) }));
  }

  unresolved = (page: string) => this.threads(page).filter(({ note }) => note.resolved_at === null);

  add(page: string, text: string, { anchor = null, parent = null, id = crypto.randomUUID() }: { anchor?: NoteAnchor | null; parent?: string | null; id?: string } = {}): string {
    this.put([{ id, page, parent, anchor, text, created_at: Date.now(), resolved_at: null }]);
    return id;
  }

  resolve(page: string, id: string, done: boolean) {
    const note = this.lists.get(page)?.find((each) => each.id === id);
    if (note) this.put([{ ...note, resolved_at: done ? Date.now() : null }]);
  }

  /** Notu yanıtlarıyla siler; dönen işlev geri getirir. */
  remove(page: string, id: string): () => void {
    const list = this.lists.get(page) ?? [];
    const gone = list.filter((note) => note.id === id || note.parent === id);
    this.lists.set(page, list.filter((note) => !gone.includes(note)));
    this.space.saver.push([{ op: "erase", table: "comments", ids: gone.map((note) => note.id) }]);
    this.notify();
    return () => this.put(gone);
  }

  /** Başka sekmede yazılan ve silinen notlar; okunmamış sayfanınki zaten okunurken gelir. */
  take(changed: Note[], erased: string[], whole: readonly string[] = []) {
    for (const page of whole) if (this.lists.has(page)) this.lists.set(page, []);
    for (const [page, early] of this.early) {
      const fresh = changed.filter((note) => note.page === page);
      early.changed = [...early.changed.filter(({ id }) => !erased.includes(id) && !fresh.some((note) => note.id === id)), ...fresh];
      early.erased = [...early.erased.filter((id) => !fresh.some((note) => note.id === id)), ...erased];
    }
    const gone = new Set(erased);
    for (const [page, list] of this.lists) {
      const fresh = changed.filter((note) => note.page === page);
      const replaced = new Set(fresh.map(({ id }) => id));
      if (fresh.length || list.some(({ id }) => gone.has(id))) this.lists.set(page, [...list.filter(({ id }) => !gone.has(id) && !replaced.has(id)), ...fresh]);
    }
    this.notify();
  }

  setActive(id: string | undefined) {
    if (this.active === id) return;
    this.active = id;
    this.notify();
  }

  private put(notes: Note[]) {
    for (const note of notes) {
      const list = this.lists.get(note.page) ?? [];
      this.lists.set(note.page, [...list.filter(({ id }) => id !== note.id), note]);
    }
    this.space.saver.push(notes.map(({ id, ...set }) => ({ op: "put", table: "comments", id, set })));
    this.notify();
  }

  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }
}
