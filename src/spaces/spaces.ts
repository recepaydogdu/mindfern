import { Calendars } from "../calendar/calendars";
import { Commands } from "../commands";
import { waitingTodos } from "../home/agenda";
import type { Translate } from "../i18n";
import { ACCESS, readAccess, writeAccess } from "../mcp/access";
import { abilities } from "../shell/abilities";
import { addressOf } from "../shell/address";
import type { Look } from "../theme/look";
import type { Mode } from "../theme/mode";
import { backend, type Restored } from "../store/backend";
import type { Json, Op, OpenTask, Space, SpaceList } from "../store/types";
import { Workspace } from "../store/workspace";
import { copyLook, kindValue, SPACE_KIND, type SpaceKind, takeOldLook } from "./own";

/** Şu an açık olmayan alanın, hatırlatmalar ve erişim ayarı için okunmuş hâli. */
export interface Closed {
  id: string;
  notes: Workspace;
  commands: Commands;
  calendars: Calendars;
  tasks: OpenTask[];
}

type Io = typeof backend.spaces;
/** Daha hiçbir ayarı olmayan alan. */
const NEW: Pick<Workspace, "setting"> = { setting: () => undefined };
/** Alan açıldı ama içi yazılamadı. */
export const UNFILLED = "unfilled";
/** Alan değişirken yeni rengin beklenebileceği süre (ms). */
const LONGEST_LOOK = 300;

export const spaceName = ({ name }: Pick<Space, "name">, t: Translate) => name || t("spaces.first");

/** Çalışma alanlarının listesi. Notları birbirinden ayrı durur; yalnız biri açıktır. */
export class Spaces {
  version = 0;
  /** Kapalı alanlar okunana kadar boştur. */
  closed: Closed[] | undefined;
  private readonly listeners = new Set<() => void>();

  constructor(
    private state: SpaceList,
    readonly io: Io = backend.spaces,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private changed() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  get list(): readonly Space[] {
    return this.state.list;
  }
  get deleted(): readonly Space[] {
    return this.state.deleted;
  }
  get open(): Space {
    return this.state.list.find(({ id }) => id === this.state.open)!;
  }
  find = (id: string) => this.state.list.find((space) => space.id === id);
  /** Birden çok alan varken ekranda ve bildirimde alanın adı da yazılır. */
  get many() {
    return this.state.list.length > 1;
  }

  private async take(change: Promise<SpaceList>) {
    this.state = await change;
    await this.readClosed();
  }

  /** Başka cihazda açılan, adı değişen ya da silinen alanlar. Bu sekmede açık olan alan değişmez. */
  async refresh() {
    const before = JSON.stringify([this.state.list, this.state.deleted]);
    const fresh = await this.io.list();
    if (JSON.stringify([this.state.list, this.state.deleted]) !== before || !fresh.list.some(({ id }) => id === this.state.open)) return;
    if (JSON.stringify([fresh.list, fresh.deleted]) === before) return;
    this.state = { ...fresh, open: this.state.open };
    this.changed();
    await this.readClosed();
  }
  /**
   * Türü ve hazır sayfalarıyla alan açar; ikisi tek işte yazılır, uygulama arada kapanırsa alan hiç görünmez. Yeniden denemede aynı
   * `id` ve aynı `ops` kullanılır: açılmış alan ikinci kez açılmaz, yazılmış sayfa ikinci kez gelmez. Sayfaları birlikte yazmayan
   * eski sunucuda sayfalar ayrıca yazılır; yazılamazsa alan silinmez, `unfilled` hatası verilir.
   */
  async addFilled({ id, name, icon, seen, choice, ops }: { id: string; name: string; icon: Json; seen: boolean; choice: SpaceKind; ops: readonly Op[] }) {
    const all: Op[] = [{ op: "put", table: "settings", id: SPACE_KIND, set: { value: kindValue(choice) } }, ...(seen ? [{ op: "put", table: "settings", id: ACCESS, set: { value: { ...readAccess(NEW), on: true } as unknown as Json } } as const] : []), ...ops];
    if (!this.find(id)) {
      try {
        const { filled, ...list } = await this.io.add(id, name, icon, all);
        await this.take(Promise.resolve(list));
        if (filled) return;
      } catch (error) {
        // Yanıt yolda kaybolmuş, alan açılmış olabilir.
        const list = await this.io.list().catch(() => undefined);
        if (!list?.list.some((space) => space.id === id)) throw error;
        await this.take(Promise.resolve({ ...list, open: this.state.open }));
      }
    } else if (this.find(id)!.name !== name || JSON.stringify(this.find(id)!.icon) !== JSON.stringify(icon)) await this.change(id, { name, icon });
    try {
      await this.io.apply(id, all);
      await this.readClosed();
    } catch (error) {
      console.error("Yeni alanın sayfaları yazılamadı", error);
      throw { kind: UNFILLED, message: "alan açıldı, sayfaları yazılamadı" };
    }
  }
  change = (id: string, change: { name?: string; icon?: Json }) => this.take(this.io.change(id, change));
  delete = (id: string) => this.take(this.io.delete(id));
  restore = (id: string) => this.take(this.io.restore(id));
  erase = (id?: string) => this.take(this.io.erase(id));

  /** Kapalı alanları açmadan okur. Okunamayan alan öbürlerini durdurmaz. */
  async readClosed() {
    const others = this.state.list.filter(({ id }) => id !== this.state.open);
    const read = others.map(async ({ id }): Promise<Closed | undefined> => {
      try {
        const { tasks, ...snapshot } = await this.io.look(id);
        const notes = new Workspace(snapshot, {
          apply: (ops) => this.io.apply(id, ops),
          content: () => Promise.reject(new Error("bu alan açık değil")),
        });
        const calendars = new Calendars(notes, {
          readCalendar: (calendar) => backend.readCalendar(calendar, id),
          fetchCalendar: () => Promise.reject(new Error("bu alan açık değil")),
          forgetCalendar: () => Promise.reject(new Error("bu alan açık değil")),
        });
        await calendars.load();
        return { id, notes, commands: new Commands(notes), calendars, tasks };
      } catch (error) {
        console.error("Kapalı alan okunamadı", error);
        return undefined;
      }
    });
    this.closed = (await Promise.all(read)).filter((each) => each !== undefined);
    this.changed();
  }

  /** Kapalı alanın ayarları, şimdiki hâliyle: rengi başka sekmede ya da cihazda değişmiş olabilir. Okunamaz ya da gecikirse eldeki. */
  async settingsOf(id: string): Promise<Pick<Workspace, "setting">> {
    const known = this.closed?.find((each) => each.id === id)?.notes ?? { setting: () => undefined };
    const fresh = this.io.look(id).then(
      ({ settings }) => ({ setting: (name: string) => settings[name] }),
      () => known,
    );
    return Promise.race([fresh, new Promise<typeof known>((done) => setTimeout(() => done(known), LONGEST_LOOK))]);
  }

  /** Bağlı uygulamalar bu alanı, açık olduğunda görebilir mi? Okunamayan alan için bilinmez. */
  isSeen(id: string, openNotes: Workspace): boolean | undefined {
    if (!abilities.apps) return undefined;
    const notes = id === this.state.open ? openNotes : this.closed?.find((each) => each.id === id)?.notes;
    return notes && readAccess(notes).on;
  }
  /** Kapalı alanın iznini değiştirir. */
  async setSeen(id: string, on: boolean) {
    const notes = this.closed?.find((each) => each.id === id)?.notes;
    if (!notes) throw new Error("alan okunamadı");
    writeAccess(notes, { ...readAccess(notes), on });
    if (!(await notes.saver.flush())) throw new Error("izin yazılamadı");
    this.changed();
  }
  /** Açık alanın görünümünü öbürlerine de koyar. `missed`: okunamayan ya da yazılamayan alan var. */
  async copyLook(look: Look): Promise<{ undo: () => Promise<unknown>; missed: boolean }> {
    const closed = this.closed ?? [];
    const undo = closed.map(({ notes }) => copyLook(notes, look));
    const write = async () => (await Promise.all(closed.map(({ notes }) => notes.saver.flush()))).every(Boolean);
    const written = await write();
    return {
      undo: () => {
        for (const run of undo) run();
        return write();
      },
      missed: !written || closed.length < this.state.list.length - 1,
    };
  }
}

const LONGEST_NAME = 60;
/** Yedek başkasından gelmiş olabilir; daha uzun simgeyi sunucu da almaz (`server/src/spaces.ts`). */
const LONGEST_ICON = 20_000;
/** Kullanılmamış alana gelen yedeğin adını, simgesini ve eski görünümünü de koyar. Kişinin verdiği ad ve seçtiği simge kalır. */
export async function takeBack(space: Workspace, spaces: Pick<Spaces, "open" | "list" | "change"> | undefined, old: NonNullable<Restored["space"]>) {
  takeOldLook(space, old);
  if (!(await space.saver.flush())) throw new Error("yedekteki görünüm yazılamadı");
  const name = typeof old.name === "string" ? [...old.name.trim()].slice(0, LONGEST_NAME).join("") : "";
  if (!spaces || !name || spaces.open.name || spaces.list.some((each) => each.name === name)) return;
  const icon = spaces.open.icon == null && old.icon != null && JSON.stringify(old.icon).length <= LONGEST_ICON;
  await spaces.change(spaces.open.id, { name, ...(icon && { icon: old.icon }) });
}

/** Kapalı alanda sabah özetine girecek yapılacaklar. */
export const todosOf = ({ notes, tasks }: Closed, t: Translate) => waitingTodos(notes, tasks, t("page.untitled"));

/** Alan değişince arayüz baştan yüklenir; varılınca yapılacaklar oturumda taşınır. */
const ARRIVE = "arrive";
export interface Arrival {
  /** Yeni alan okunurken durmasın diye taşınan görünüm. */
  look?: Json;
  mode?: Mode;
  /** Açılacak sayfa. */
  page?: string;
  /** Gösterilecek kısa bildirim. */
  say?: string;
  /** Alan yeni kuruldu, ilk kez açılıyor. */
  fresh?: boolean;
}
/** Örnek defter yenilenmez: yazılanlar sekmenin belleğindedir. Orada yenilemenin yerine bu çağrılır (`App.tsx`). */
let turn: (() => void) | undefined;
export const onLeave = (go: typeof turn) => void (turn = go);

export function leaveFor(next: Arrival, space: string) {
  if (turn) {
    arrival = next;
    return turn();
  }
  sessionStorage.setItem(ARRIVE, JSON.stringify(next));
  if (abilities.address) location.assign(addressOf(space, next.page ?? null, true));
  else location.reload();
}
/** Sayfa yüklenirken bir kez okunur; yalnız örnekte alan değişince yenilenir. */
export let arrival: Arrival | undefined = (() => {
  try {
    const text = sessionStorage.getItem(ARRIVE);
    sessionStorage.removeItem(ARRIVE);
    return text ? (JSON.parse(text) as Arrival) : undefined;
  } catch {
    return undefined;
  }
})();
