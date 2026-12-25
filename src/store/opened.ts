import { UnreadableContent } from "../editor/format";
import type { Json } from "./types";
import type { Workspace } from "./workspace";

const KEPT = 6;

/** Son açılan tahtalar ya da hesap tabloları; geri dönünce geri alma geçmişi de durur. */
export abstract class Opened<T> {
  private readonly open = new Map<string, Promise<T>>();
  /** Okunması bitenler. */
  private readonly ready = new Map<string, T>();
  /** Yanda açık duran sayfa. */
  kept?: string;

  constructor(private readonly space: Workspace) {}

  /** Kayıttaki içerikten açık belgeyi kurar; tanınmayan içerikte `UnreadableContent` fırlatır. */
  protected abstract make(content: Json, changed: () => void): T;
  protected abstract store(opened: T): Json;
  /** Geçmişteki bir hâli geri getirir; geri alınabilir. */
  protected abstract restore(opened: T, content: Json): void;

  /** Ekrandaki belge. */
  now = (id: string): T | undefined => (this.open.has(id) ? this.ready.get(id) : undefined);

  get(id: string): Promise<T> {
    const opening = this.open.get(id) ?? this.load(id);
    this.open.delete(id);
    this.open.set(id, opening);
    opening.catch(() => this.open.delete(id));
    for (const old of [...this.open.keys()].slice(0, -KEPT)) if (old !== this.kept) this.open.delete(old);
    return opening;
  }

  async replace(id: string, content: Json) {
    this.restore(await this.get(id), content);
  }

  private async load(id: string): Promise<T> {
    const opened: T = this.make(await this.space.content(id), () => this.space.touchContent(id, () => this.store(opened)));
    this.ready.set(id, opened);
    return opened;
  }
}
export { UnreadableContent };
