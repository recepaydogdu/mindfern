import type { Json, Space, SpaceList } from "../../src/store/types";
import { invalid, isRecord, isText, type Sql, StoreError, tooDeep } from "./sql";

/*
 * Hesabın çalışma alanları ve bütün alanlarda aynı olan ayarlar. `src-tauri/src/store/spaces.rs` ile aynı kurallar;
 * orada her alan bir klasördür, burada ayrı bir veritabanı.
 */
export const FIRST = "ilk";
const KEPT_FOR = 30 * 24 * 60 * 60 * 1000;
const LONGEST_NAME = 60;
const LONGEST_ICON = 20_000;

/** Listede olmayan ayar yalnız kendi alanında geçerlidir. */
const SHARED = new Set([
  "language", "clock", "week", "mode", "look", "mascots", "zoom", "shortcuts", "spellcheck", "profile", "mail", "notices", "speechLanguage", "assistant", "assistantWide",
  "assistantUsage", "ink", "prompter", "wordCount", "sidebar", "sidebarWidth", "sidebarView", "sidebarHidden", "opening", "newPage", "rowsOpen", "backup",
  "welcomed", "samples", "updates", "seenVersion", "peekWidth", "panelWidth", "sideWidth",
]);
export const sharedOf = (settings: Record<string, Json>) => Object.fromEntries(Object.entries(settings).filter(([id]) => SHARED.has(id)));

export const isSpaceId = (id: unknown): id is string => isText(id) && /^[a-z0-9-]{1,40}$/.test(id);

function nameOf(name: unknown): string {
  const text = isText(name) ? name.trim() : "";
  if (!text || [...text].length > LONGEST_NAME) throw invalid("alanın adı boş ya da çok uzun");
  return text;
}
function iconOf(icon: unknown): Json {
  if (tooDeep(icon) || JSON.stringify(icon ?? null).length > LONGEST_ICON) throw invalid("simge çok büyük");
  return (icon ?? null) as Json;
}

export class Spaces {
  constructor(
    private readonly sql: Sql,
    private readonly now: () => number = Date.now,
  ) {
    sql.run("CREATE TABLE IF NOT EXISTS kept (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID");
  }

  private read<T>(key: string): T | undefined {
    const row = this.sql.run("SELECT value FROM kept WHERE key = ?", key)[0];
    return row && (JSON.parse(row.value as string) as T);
  }
  private write(key: string, value: unknown) {
    this.sql.run("INSERT OR REPLACE INTO kept VALUES (?, ?)", key, JSON.stringify(value));
  }

  list(): SpaceList {
    return this.read<SpaceList>("spaces") ?? { open: FIRST, list: [{ id: FIRST, name: "", icon: null, first: true }], deleted: [] };
  }
  private change_(work: (state: SpaceList) => void): SpaceList {
    const state = this.list();
    work(state);
    this.write("spaces", state);
    return state;
  }
  private at(list: Space[], id: unknown): Space {
    const space = list.find((each) => each.id === id);
    if (!space) throw invalid("böyle bir alan yok");
    return space;
  }

  /** Açılacak alan: istenen duruyorsa o, yoksa son açılan. */
  where(wanted?: unknown): string {
    const { open, list } = this.list();
    return list.some(({ id }) => id === wanted) ? (wanted as string) : open;
  }

  /** Yedeğe girecek adı ve simgesi; adı verilmemişse yoktur. Kapatılmış hesap silinmiş alanlarını da indirir. */
  about(id: unknown): Pick<Space, "name" | "icon"> | undefined {
    const { list, deleted } = this.list();
    const space = [...list, ...deleted].find((each) => each.id === id);
    return space?.name ? { name: space.name, icon: space.icon } : undefined;
  }

  private made({ list, deleted }: SpaceList, id: unknown, name: unknown, icon: unknown): Space {
    const wanted = nameOf(name);
    if (!isSpaceId(id) || [...list, ...deleted].some((space) => space.id === id)) throw invalid("alanın kimliği uygun değil");
    return { id, name: wanted, icon: iconOf(icon), first: false };
  }
  add(id: unknown, name: unknown, icon: unknown): SpaceList {
    return this.change_((state) => void state.list.push(this.made(state, id, name, icon)));
  }

  /** Defteri doldurulan, daha listeye girmemiş alanlar. Sunucu arada kapanırsa defterleri bununla bulunup silinir. */
  unfinished = () => this.read<string[]>("unfinished") ?? [];
  begin(id: unknown, name: unknown, icon: unknown): string {
    const space = this.made(this.list(), id, name, icon);
    this.write("unfinished", [...new Set([...this.unfinished(), space.id])]);
    return space.id;
  }
  finish(id: string) {
    const left = this.unfinished().filter((each) => each !== id);
    if (left.length) this.write("unfinished", left);
    else this.sql.run("DELETE FROM kept WHERE key = 'unfinished'");
  }
  change(id: unknown, change: { name?: unknown; icon?: unknown }): SpaceList {
    return this.change_(({ list }) => {
      const space = this.at(list, id);
      if (change.name != null) space.name = nameOf(change.name);
      if (change.icon != null) space.icon = iconOf(change.icon);
    });
  }
  open(id: unknown): SpaceList {
    return this.change_((state) => void (state.open = this.at(state.list, id).id));
  }

  /** Alanı silinenlerin arasına koyar. Açık alan silinemez; önce başka birine geçilir. */
  delete(id: unknown): SpaceList {
    return this.change_((state) => {
      const space = this.at(state.list, id);
      if (state.open === id || state.list.length < 2) throw invalid("açık alan silinemez");
      state.list = state.list.filter((each) => each !== space);
      state.deleted.push({ ...space, first: false, deleted_at: this.now() });
    });
  }
  restore(id: unknown): SpaceList {
    return this.change_((state) => {
      const { deleted_at: _, ...space } = this.at(state.deleted, id);
      state.deleted = state.deleted.filter((each) => each.id !== id);
      state.list.push(space);
    });
  }
  /** Silinmiş alanı listeden kaldırır; notlarını çağıran siler. */
  erase(id: unknown): SpaceList {
    return this.change_((state) => {
      const space = this.at(state.deleted, id);
      state.deleted = state.deleted.filter((each) => each !== space);
    });
  }
  /** Süresi dolan silinmiş alanlar. */
  expired = () =>
    this.list()
      .deleted.filter(({ deleted_at }) => deleted_at !== undefined && this.now() - deleted_at > KEPT_FOR)
      .map(({ id }) => id);

  /** Bütün alanlarda aynı olan ayarlar; daha hiç yazılmadıysa boştur. */
  shared = () => this.read<Record<string, Json>>("shared") ?? null;
  share(values: unknown) {
    if (!isRecord(values)) throw invalid("ayarlar okunamadı");
    const old = this.shared();
    const next = { ...old, ...sharedOf(values as Record<string, Json>) };
    if (!old || JSON.stringify(old) !== JSON.stringify(next)) this.write("shared", next);
  }
}

/** Alanın ayarlarının üstüne ortak olanları koyar. */
export const withShared = (settings: Record<string, Json>, shared: Record<string, Json>) => ({ ...Object.fromEntries(Object.entries(settings).filter(([id]) => !SHARED.has(id))), ...shared });

export const gone = () => new StoreError("missing", "bu alan artık yok");
