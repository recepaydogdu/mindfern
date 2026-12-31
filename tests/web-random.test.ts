// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Json } from "../src/store/types";
import { Device, dice, Server } from "./devices";

/*
 * Rastgele deneme: iki cihaz ve birinde açık ikinci bir sekme aynı deftere yazar, taşır, siler, geri alır; bağlantı kopar, yanıtlar yolda kaybolur, sekmeler
 * bir anda kapanır ve internetsiz, cihazdaki kopyayla yeniden açılır. Sonunda iki cihaz da sunucuyla aynı olmalı, hiçbir
 * kayıt iki kez yazılmamalı ve yazılan her sözcük ya yerinde, ya geçmişte, ya da onu gören biri tarafından silinmiş olmalıdır.
 *
 * `SEEDS=1-500 STEPS=300 vitest run tests/web-random` ile çoğaltılır; `SHOW=12` o tohumun olan bitenini de yazar.
 */
const [first, last] = (process.env.SEEDS ?? "1-40").split("-").map(Number) as [number, number];
const STEPS = Number(process.env.STEPS ?? 90);
const MINUTE = 60_000;

const written = (words: string[]): Json => ({ v: 1, blocks: words.map((word, i) => ({ id: `b${i}`, type: "text", content: [{ text: word }] })) });
const wordsOf = (content: Json) => ((content as { blocks: { content: { text: string }[] }[] } | null)?.blocks ?? []).map(({ content }) => content[0]!.text);
const wordsIn = (value: unknown) => JSON.stringify(value)?.match(/[a-z]+\d+x/g) ?? [];

async function play(seed: number) {
  const { chance, below, pick } = dice(seed);
  const lines: string[] = [];
  const say = (line: string) => void lines.push(line);
  const server = new Server();
  const { store } = server;
  let count = 0;
  const made = new Set<string>();
  const settled = new Set<string>();
  const word = (what: string) => {
    const one = `${what}${++count}x`;
    made.add(one);
    return one;
  };
  const [phone, computer] = [new Device("tel", server, say), new Device("bil", server, say)];
  const devices = [phone, computer, new Device("iki", server, say, computer)];
  const start = [{ op: "put", table: "pages", id: "p0", set: { title: word("ad"), position: "a0" } }, { op: "content", id: "p0", content: written([word("soz")]), text: "", links: [], tasks: [] }];
  store.apply(start);
  for (const device of devices) await device.start(), device.wire();

  async function act(device: Device) {
    const { tab } = device;
    if (!tab) return void (await device.start().then((opened) => opened && (say(`${device.name}: açılır ${device.online ? "" : "internetsiz"}`), device.wire())));
    const { space } = tab;
    const live = space.livePages();
    const page = pick(live);
    const roll = below(100);
    if (!page || roll < 12) {
      const [id, title, text] = [`p${seed}-${++count}`, word("ad"), word("soz")];
      say(`${device.name}: yeni ${id} ${title} ${text}`);
      space.putPages([{ id, set: { title, position: "a1", parent: chance(0.4) ? (page?.id ?? null) : null, kind: "page" } }]);
      space.putContent(id, written([text]));
    } else if (roll < 52) {
      const old = await space.content(page.id).then(wordsOf, () => undefined);
      if (!old) return;
      tab.open.add(page.id);
      const gone = chance(0.2) ? pick(old) : undefined;
      if (gone) settled.add(gone);
      const one = word("soz");
      say(`${device.name}: yazar ${page.id} ${one} üstüne ${old}${gone ? ` silinen ${gone}` : ""}`);
      space.putContent(page.id, written([...old.filter((each) => each !== gone), one]));
    } else if (roll < 62) {
      const title = word("ad");
      say(`${device.name}: ad ${page.id} ${page.title} → ${title}`);
      settled.add(page.title);
      space.putPages([{ id: page.id, set: { title } }]);
    } else if (roll < 70) {
      const parent = pick(live.filter(({ id }) => !space.isInside(id, page.id)))?.id ?? null;
      say(`${device.name}: taşır ${page.id} → ${parent}`);
      const back = space.putPages([{ id: page.id, set: { parent } }]);
      if (chance(0.3)) space.putPages(back);
    } else if (roll < 78) {
      say(`${device.name}: çöpe ${page.id}`);
      const back = space.putPages([{ id: page.id, set: { trashed_at: Date.now() } }]);
      if (chance(0.3)) space.putPages(back);
    } else if (roll < 84) {
      const item = pick(space.trash());
      if (item) say(`${device.name}: çöpten ${item.page.id}`), space.putPages([{ id: item.page.id, set: { trashed_at: null } }]);
    } else if (roll < 88) {
      const item = pick(space.trash());
      // Bağlantı yokken kalıcı silme kapalıdır.
      if (!item || tab.outbox.away) return;
      const seen = await space.content(item.page.id).catch(() => undefined);
      if (seen === undefined) return;
      say(`${device.name}: kalıcı siler ${item.page.id} gördüğü ${wordsOf(seen)} sunucuda ${wordsOf(store.content(item.page.id))}`);
      for (const each of [item.page.title, ...wordsOf(seen), ...store.ofPage("versions", item.page.id).flatMap(wordsIn)]) settled.add(each);
      space.erasePages([item.page.id]);
    } else tab.open.delete(page.id);
  }

  for (let step = 0; step < STEPS; step++) {
    const device = pick(devices)!;
    const roll = below(100);
    if (roll < 60) await act(device);
    else if (roll < 68) {
      device.online = !device.online;
      say(`${device.name}: ${device.online ? "bağlandı" : "koptu"}`);
      // Kopan bağlantı her zaman hemen anlaşılmaz.
      if (chance(0.8)) device.wire();
    } else if (roll < 73) say(`${device.name}: yanıtlar ${(device.deaf = !device.deaf) ? "kaybolur" : "gelir"}`);
    else if (roll < 80 && device.tab) {
      say(`${device.name}: sekme kapanır`);
      await device.tab.space.saver.flush();
      if (chance(0.7)) device.tab.outbox.leave();
      if (chance(0.5)) await vi.advanceTimersByTimeAsync(0);
      device.kill();
    } else if (roll < 82) {
      const other = devices.find((each) => each !== device)!;
      // Uzun bir çalışma: öbür cihaz bu arada yüzlerce kayıt yazar.
      if (!other.online || other.deaf || !other.tab) continue;
      say(`${other.name}: uzun çalışma`);
      for (let i = 0; i < 60; i++) {
        other.tab.space.putSetting("uzun", { n: ++count });
        await other.tab.space.saver.flush();
        await other.tab.outbox.send();
      }
    } else {
      const wait = pick([100, 500, 2000, 5000, 20_000, MINUTE, 11 * MINUTE])!;
      await vi.advanceTimersByTimeAsync(wait);
    }
    await vi.advanceTimersByTimeAsync(below(3) * 300);
  }

  // Sonunda herkes bağlanır.
  for (let round = 0; round < 4; round++)
    for (const device of devices) {
      device.online = true;
      device.deaf = false;
      if (!device.tab) await device.start();
      if (!round) device.tab!.socket = false;
      device.wire();
      await device.tab!.space.saver.flush();
      await device.tab!.outbox.send();
      await device.tab!.outbox.sweepLate();
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
    }

  const problems: string[] = [];
  const now = store.snapshot();
  const text = new Set([...wordsIn(now.pages), ...now.pages.flatMap(({ id }) => [...wordsIn(store.content(id)), ...store.ofPage("versions", id).flatMap(wordsIn)])]);
  const lost = [...made].filter((each) => !text.has(each) && !settled.has(each));
  if (lost.length) problems.push(`kaybolan: ${lost}`);
  const twice = [...server.wrote].filter(([, times]) => times > 1);
  if (twice.length) problems.push(`iki kez yazılan kayıt: ${twice.length}`);
  for (const device of devices) {
    if (device.shelf.size) problems.push(`${device.name}: ${device.shelf.size} kayıt gönderilmemiş`);
    if (!["ok", "rejected"].includes(device.tab!.outbox.state)) problems.push(`${device.name}: durum ${device.tab!.outbox.state}`);
    const { space, open } = device.tab!;
    const mine = new Map([...space.livePages(), ...space.trash().flatMap(({ page, inside }) => [page, ...inside])].map((page) => [page.id, page]));
    for (const page of now.pages) {
      const here = mine.get(page.id);
      if (!here || here.title !== page.title || here.parent !== page.parent || (here.trashed_at === null) !== (page.trashed_at === null)) problems.push(`${device.name}: ${page.id} başka ${JSON.stringify([here?.title, page.title, here?.parent, page.parent, here?.trashed_at, page.trashed_at])}`);
      mine.delete(page.id);
      if (open.has(page.id) && here) {
        const [shown, real] = [wordsOf(await space.content(page.id)), wordsOf(store.content(page.id))];
        // Silinip yazısız geri gelen sayfada ekrandaki yazı kalabilir; bir şey yazılınca sunucuya da döner.
        if (real.length && String(shown) !== String(real)) problems.push(`${device.name}: ${page.id} ekranda ${shown}, sunucuda ${real}`);
      }
    }
    if (mine.size) problems.push(`${device.name}: fazladan ${[...mine.keys()]}`);
  }
  return { problems, lines };
}

beforeEach(() => void vi.useFakeTimers({ now: 1_800_000_000_000 }));
afterEach(() => void vi.useRealTimers());
it("iki cihaz, kopan bağlantı, kaybolan yanıt ve kapanan sekmeyle hiçbir yazıyı kaybetmez", { timeout: 600_000 }, async () => {
  const bad: string[] = [];
  for (let seed = first; seed <= last; seed++) {
    vi.setSystemTime(1_800_000_000_000 + seed);
    const { problems, lines } = await play(seed);
    if (problems.length) bad.push(`${seed}: ${problems.slice(0, 4).join(" · ")}${process.env.SHOW === String(seed) ? `\n${lines.join("\n")}` : ""}`);
  }
  expect(bad.join("\n")).toBe("");
});
