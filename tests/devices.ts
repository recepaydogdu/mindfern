import { DatabaseSync } from "node:sqlite";
import { Store } from "../server/src/store";
import { arrive } from "../src/store/arrive";
import { Outbox, type Shelf } from "../src/store/outbox";
import { type Changes, inOrder, type Parcel } from "../src/store/sync";
import type { Json, Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { sqlOf } from "./sqlite";

/** Aynı tohumla hep aynı gelen zar. */
export function dice(seed: number) {
  let state = (seed * 0x9e3779b1) >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { chance: (p: number) => next() < p, below: (n: number) => Math.floor(next() * n), pick: <T>(all: readonly T[]): T | undefined => all[Math.floor(next() * all.length)] };
}

/** Sunucudaki defter ve ona bağlı cihazlar. */
export class Server {
  readonly store = new Store(sqlOf(new DatabaseSync(":memory:")));
  readonly devices: Device[] = [];
  /** Yazılan kayıtlar; aynısı ikinci kez yazılırsa burada görünür. */
  readonly wrote = new Map<string, number>();
  constructor() {
    const { writing } = this.store;
    this.store.writing = (work, batch, ...rest) => {
      const done = writing.call(this.store, work, batch, ...rest);
      if (batch) this.wrote.set(batch.id, (this.wrote.get(batch.id) ?? 0) + 1);
      return done as never;
    };
  }
}

/** Geride kalmış sekme, öbürünün yazdığı daha yeni kopyanın üstüne yazmaz (`copy.ts`). */
const newer = (old: ReturnType<Outbox["base"]> | undefined, next: ReturnType<Outbox["base"]>) => (old && old.rev > next.rev ? old : next);
type Tab = { name: string; outbox: Outbox; space: Workspace; open: Set<string>; socket: boolean };
/** İnternetsiz de yazabilen, kapanıp yeniden açılabilen cihaz. */
export class Device {
  readonly shelf: Map<string, Parcel>;
  /** Cihazdaki kopya. */
  readonly copy: { base?: ReturnType<Outbox["base"]>; contents: Map<string, { content: Json; rev: number }> };
  online = true;
  /** İstek ulaşır, yanıtı kaybolur. */
  deaf = false;
  tab: Tab | undefined;
  private count = 0;
  private readonly closed = new Set<string>();
  constructor(
    readonly name: string,
    readonly server: Server,
    readonly log: (line: string) => void,
    /** Aynı tarayıcıdaki öbür sekme: saklama yeri ortaktır. */
    twin?: Device,
  ) {
    this.shelf = twin?.shelf ?? new Map();
    this.copy = twin?.copy ?? { contents: new Map() };
    server.devices.push(this);
  }
  private async reach(name: string) {
    // Kapanmış sekmenin süren işi hiç bitmez.
    if (this.closed.has(name)) await new Promise(() => {});
    if (!this.online) throw { kind: "offline", message: "bağlantı yok" };
  }
  /** Sunucuya ulaşılamıyorsa cihazdaki kopyayla açılır. */
  async start(): Promise<boolean> {
    const name = `${this.name}${++this.count}`;
    const { shelf, server } = this;
    const { store } = server;
    const kept: Shelf = {
      put: async (parcels, gone = []) => {
        if (this.closed.has(name)) return;
        for (const parcel of parcels) shelf.set(parcel.id, structuredClone(parcel));
        for (const id of gone) shelf.delete(id);
      },
      putNow: (parcels, gone = []) => {
        for (const parcel of parcels) shelf.set(parcel.id, structuredClone(parcel));
        for (const id of gone) shelf.delete(id);
        return true;
      },
      drop: (ids) => ids.forEach((id) => shelf.delete(id)),
      left: async () => [...shelf.values()].filter(({ tab }) => !server.devices.some((each) => each.shelf === shelf && each.tab?.name === tab)).sort(inOrder),
    };
    const outbox: Outbox = new Outbox(
      name,
      {
        send: async (_, body) => {
          await this.reach(name);
          const { answer, others } = structuredClone(store.receive(structuredClone(body), true, false, this.name));
          if (others) for (const { tab, online } of server.devices) if (online && tab?.socket && tab.outbox !== outbox) tab.outbox.hear(others as Changes);
          if (this.deaf) throw { kind: "offline", message: "yanıt gelmedi" };
          return answer;
        },
        changes: async (_, since) => (await this.reach(name), structuredClone(store.changes(since))),
        content: async (_, id) => {
          await this.reach(name);
          const found = structuredClone(store.contentAt(id));
          this.keep(id, found);
          return found;
        },
      },
      kept,
    );
    outbox.onWritten = async (contents) => contents.forEach(({ id, content, rev }) => this.keep(id, { content, rev }));
    outbox.enter("ben");
    let found = this.copy.base;
    if (this.online) {
      await outbox.sweep().catch(() => {});
      found = structuredClone(store.snapshot());
    }
    if (!found) return false;
    outbox.start({ ...found, space: "ilk" });
    if (!this.online) outbox.leaveLine(1);
    const snapshot = await outbox.adopt({ ...structuredClone(found), space: "ilk" });
    outbox.onBase = () => void (this.copy.base = newer(this.copy.base, structuredClone(outbox.base())));
    outbox.onBase();
    const space: Workspace = new Workspace(snapshot, {
      apply: async (ops: Op[]) => outbox.add(ops),
      content: async (id) => {
        const waiting = outbox.contentOf(id);
        if (waiting) return waiting.content;
        const copied = this.copy.contents.get(id);
        if (!this.online && !copied) throw { kind: "offline", message: "kopyası yok" };
        const { content, rev } = structuredClone(this.online ? store.contentAt(id) : copied!);
        if (this.online) this.keep(id, { content, rev });
        outbox.readContent(id, rev, !this.online);
        return content;
      },
    });
    const tab: Tab = { name, outbox, space, open: new Set(), socket: false };
    outbox.follow({
      drain: () => space.saver.flush(),
      take: (news) => (void arrive(news, { space, notes: { take: () => {} }, opened: [{ isOpen: (id) => tab.open.has(id), refresh: () => {} }], sync: outbox })),
      tell: () => {},
    });
    this.tab = tab;
    return true;
  }
  private keep(id: string, { content, rev }: { content: Json; rev: number }) {
    if ((this.copy.contents.get(id)?.rev ?? 0) <= rev) this.copy.contents.set(id, structuredClone({ content, rev }));
  }
  /** Canlı bağlantı kurulur ya da kopar. */
  wire() {
    const { tab } = this;
    if (!tab || tab.socket === this.online) return;
    tab.socket = this.online;
    if (this.online) tab.outbox.wake(this.server.store.rev());
    else tab.outbox.leaveLine(Date.now());
  }
  kill() {
    this.closed.add(this.tab!.name);
    this.tab = undefined;
  }
}
