import { UnreadableContent } from "../editor/format";
import type { Json } from "./types";
import type { Workspace } from "./workspace";

const KEPT = 6;

/** Son açılan tahtalar ya da hesap tabloları; geri dönünce geri alma geçmişi de durur. */
export abstract class Opened<T> {
  private readonly open = new Map<string, Promise<T>>();
  /** Okunması bitenler. */
  private readonly ready = new Map<string, T>();
  /** Ekranda duran belgeler ve kaç yerde durdukları. */
  private readonly held = new Map<string, number>();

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
    for (const old of [...this.open.keys()].slice(0, -KEPT)) if (!this.held.has(old)) this.open.delete(old);
    return opening;
  }

  /** Başka sekmede yazılan hâli gösterir; kayda girmez. Eski adımlara dönmek o yazıyı silerdi, geri alma sıfırlanır. */
  protected abstract refreshed(opened: T, content: Json): void;
  isOpen = (id: string) => this.open.has(id);
  async refresh(id: string, content: Json) {
    const opened = await this.open.get(id);
    if (opened) this.refreshed(opened, content);
  }

  /** Belge ekranda durduğu sürece önbellekte kalır; iki yerde aynı belge gösterilir. */
  hold(id: string): () => void {
    this.held.set(id, (this.held.get(id) ?? 0) + 1);
    return () => {
      const left = this.held.get(id)! - 1;
      if (left) this.held.set(id, left);
      else this.held.delete(id);
    };
  }

  async replace(id: string, content: Json) {
    await this.replaceIf(id, content, () => true);
  }
  /** `still` yazmanın hemen öncesinde, araya bir şey giremeden sorulur; `false` derse dokunulmaz ve `false` döner. */
  async replaceIf(id: string, content: Json, still: () => boolean): Promise<boolean> {
    const opened = await this.get(id);
    if (!still()) return false;
    this.restore(opened, content);
    return true;
  }

  private async load(id: string): Promise<T> {
    const opened: T = this.make(await this.space.content(id), () => this.space.touchContent(id, () => this.store(opened)));
    this.ready.set(id, opened);
    return opened;
  }
}
export { UnreadableContent };
