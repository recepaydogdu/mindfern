import { backend } from "../store/backend";
import { readColor, type TagColor, TAG_COLORS } from "../store/look";
import { errorKind, type Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type Feed, type Happening, happenings, readFeed } from "./ics";

/** Abone olunan takvim. Adresi burada değil, yedeklere girmeyen ayrı bir dosyada durur. */
export interface Subscription {
  id: string;
  name: string;
  color: TagColor;
  on: boolean;
}
export type Trouble = "refused" | "offline";
export interface CalendarState {
  feed?: Feed;
  fetchedAt?: number;
  trouble?: Trouble;
  busy?: boolean;
}
/** Takvimiyle birlikte etkinlik. */
export interface CalendarEvent extends Happening {
  calendar: Subscription;
}

export const CALENDARS = "calendars";
const HOUR = 60 * 60 * 1000;

export const readSubscriptions = (value: Json | undefined): Subscription[] =>
  (Array.isArray(value) ? value : []).flatMap((each) => {
    const { id, name, color, on } = (typeof each === "object" && each && !Array.isArray(each) ? each : {}) as Record<string, unknown>;
    return typeof id === "string" && id ? [{ id, name: typeof name === "string" ? name : "", color: readColor(color), on: on !== false }] : [];
  });

type Io = Pick<typeof backend, "fetchCalendar" | "readCalendar" | "forgetCalendar">;

/** Bağlı takvimlerin bellekteki hâli. */
export class Calendars {
  version = 0;
  private readonly states = new Map<string, CalendarState>();
  private readonly known = new Map<string, CalendarEvent[]>();
  private readonly listeners = new Set<() => void>();
  private stamp = "";

  constructor(
    private readonly space: Workspace,
    private readonly io: Io = backend,
  ) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private changed() {
    this.version++;
    this.known.clear();
    for (const listener of this.listeners) listener();
  }
  private set(id: string, change: CalendarState) {
    this.states.set(id, { ...this.states.get(id), ...change });
    this.changed();
  }

  list = (): Subscription[] => readSubscriptions(this.space.setting(CALENDARS));
  state = (id: string): CalendarState => this.states.get(id) ?? {};
  private save = (list: Subscription[]) => {
    this.space.putSetting(CALENDARS, list as unknown as NonNullable<Json>);
    this.changed();
  };

  /** Saklanan kopyaları okur; internete çıkmaz. */
  async load() {
    await Promise.all(
      this.list().map(async ({ id }) => {
        const saved = await this.io.readCalendar(id).catch(() => null);
        if (saved) this.set(id, { feed: readFeed(saved.text), fetchedAt: saved.fetched_at });
      }),
    );
  }
  /** Saklananları okur, ardından eskiyenleri indirir. */
  async open() {
    await this.load();
    await this.refresh();
  }

  /** Açık takvimleri yeniler; bir saatten yeni olana dokunmaz. */
  async refresh(force?: string) {
    await Promise.all(
      this.list()
        .filter(({ id, on }) => id === force || (force === undefined && on && Date.now() - (this.state(id).fetchedAt ?? 0) >= HOUR))
        .map(({ id }) => this.fetch(id).catch(() => {})),
    );
  }

  private async fetch(id: string, url?: string): Promise<Feed> {
    this.set(id, { busy: true });
    try {
      const { text, fetched_at } = await this.io.fetchCalendar(id, url);
      const feed = readFeed(text);
      this.set(id, { feed, fetchedAt: fetched_at, trouble: undefined, busy: false });
      return feed;
    } catch (error) {
      // Eski etkinlikler ekranda kalır.
      this.set(id, { trouble: errorKind(error) === "invalid" ? "refused" : "offline", busy: false });
      throw error;
    }
  }

  /** Takvimi ekler; indirilemezse eklemez ve hatayı verir. */
  async add(url: string): Promise<Subscription> {
    const id = crypto.randomUUID();
    let feed: Feed;
    try {
      feed = await this.fetch(id, url);
    } catch (error) {
      this.states.delete(id);
      this.changed();
      throw error;
    }
    const list = this.list();
    const uses = (color: TagColor) => list.filter((each) => each.color === color).length;
    const color = TAG_COLORS.slice(1).reduce((best, next) => (uses(next) < uses(best) ? next : best));
    const added = { id, name: feed.name, color, on: true };
    this.save([...list, added]);
    return added;
  }

  change(id: string, change: Partial<Omit<Subscription, "id">>) {
    this.save(this.list().map((each) => (each.id === id ? { ...each, ...change } : each)));
    if (change.on) void this.refresh();
  }

  async remove(id: string) {
    await this.io.forgetCalendar(id);
    this.states.delete(id);
    this.save(this.list().filter((each) => each.id !== id));
  }

  /** Açık takvimlerde bu günler arasında görünen etkinlikler. */
  between(from: string, to: string): CalendarEvent[] {
    // Ayar geri yüklenince ya da değişince eski liste kullanılmaz.
    const stamp = JSON.stringify(this.space.setting(CALENDARS) ?? null);
    if (stamp !== this.stamp) {
      this.stamp = stamp;
      this.known.clear();
    }
    const key = `${from} ${to}`;
    let found = this.known.get(key);
    if (!found) {
      found = this.list()
        .filter(({ on }) => on)
        .flatMap((calendar) => {
          const { feed } = this.state(calendar.id);
          return feed ? happenings(feed, from, to).map((each) => ({ ...each, calendar })) : [];
        })
        .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
      this.known.set(key, found);
    }
    return found;
  }
}
