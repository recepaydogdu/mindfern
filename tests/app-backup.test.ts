// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { readFields, readViews } from "../src/database/model";
import type { StoredBlock } from "../src/editor/format";
import { bring } from "../src/import/bring";
import type { Haul } from "../src/import/haul";
import { readPoints } from "../src/import/appBackup";
import { saveHaul } from "../src/import/save";
import type { Source } from "../src/import/zip";
import { backend } from "../src/store/backend";
import type { Op } from "../src/store/types";
import { Workspace } from "../src/store/workspace";

// Baştan uydurulmuş küçük bir yedek.
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const pack = (points: number[]) => {
  const last = [0, 0, 0];
  return points
    .map((value, i) => {
      const now = Math.round(value * (i % 3 === 2 ? 40 : 10));
      const step = now - last[i % 3]!;
      last[i % 3] = now;
      let rest = step < 0 ? -step * 2 - 1 : step * 2;
      let out = "";
      for (; rest > 31; rest = Math.floor(rest / 32)) out += DIGITS[32 + (rest & 31)];
      return out + DIGITS[rest];
    })
    .join("");
};
type Raw = Record<string, unknown>;
let order = 0;
const page = (id: string, title: string, more: Raw = {}): Raw => ({ id, kind: "page", title, icon: "", cover: "", parent: null, order: ++order, content: [], props: {}, pinned: null, trashed: null, locked: false, template: false, font: "sans", small: false, wide: false, created: 1000, edited: 2000, ...more });
const block = (type: string, content?: unknown, props: Raw = {}, children: Raw[] = [], id = `${type}-${++order}`): Raw => ({ id, type, props, ...(content !== undefined && { content }), children });
const said = (text: string, styles: Raw = {}) => ({ type: "text", text, styles });
const cell = (text: string) => ({ type: "tableCell", content: [said(text)], props: { colspan: 1, rowspan: 1 } });

const PAGES = [
  page("ev", "Ev", {
    icon: "i:house-line:violet", cover: "g:7:violet:amber", pinned: 5, aside: true, font: "serif",
    content: [
      block("paragraph", [said("koyu", { bold: true, textColor: "yellow" }), said(" ve "), { type: "mention", props: { page: "alt", title: "Alt" } }, { type: "mention", props: { page: "yok", title: "Eski ad" } }], { textColor: "default" }, [], "p1"),
      block("paragraph", [{ type: "link", href: "notes://page/alt", content: [said("git")] }, { type: "date", props: { date: "2026-12-25" } }]),
      block("columns", undefined, {}, [block("column", undefined, {}, [block("paragraph", "sol")]), block("column", undefined, {}, [block("paragraph", "sağ")])]),
      block("voice", undefined, { url: "note-file:ses1", secs: 5 }, [], "v1"),
      block("bulletListItem", [{ type: "link", href: "https://example.invalid/ses/ses1?t=4", content: [said("0:04")] }]),
      block("image", undefined, { url: "note-file:kayip", name: "kayıp.png" }),
      block("image", undefined, { url: "https://example.invalid/r.png", name: "ağdan" }),
      block("synced", undefined, { page: "ortak" }),
      block("button", undefined, { label: "Aç", hue: "teal", action: "open", target: "alt" }),
      block("table", { type: "tableContent", columnWidths: [null, null], headerRows: 1, rows: [{ cells: [cell("Soru"), cell("Yanıt")] }, { cells: [cell("Dog"), cell("köpek")] }] }, {}, [], "t1"),
      block("yeniTür", [said("bilinmeyen")]),
    ],
    study: { "t1:0": { n: 2, due: "2026-12-30" }, p1: { n: 1, due: "2026-12-26", miss: 1 } },
  }),
  page("ortak", "Ortak", { parent: "ev", inline: true, content: [block("paragraph", "paylaşılan")] }),
  page("alt", "Alt", { parent: "ev", order: -5 }),
  page("gun", "Bugün", { props: { day: "2026-12-25" } }),
  page("cop", "Çöpteki", { trashed: 9 }),
  page("copalt", "Çöpün altı", { parent: "cop" }),
  page("sablon", "Şablon", { parent: "alt", template: true }),
  page("db", "İşler", {
    kind: "database", nextUid: 8,
    schema: [
      { id: "d", name: "Durum", type: "status", options: [{ id: "a", name: "Açık", hue: "gray", stage: "todo" }, { id: "b", name: "Bitti", hue: "violet", stage: "done" }] },
      { id: "t", name: "Tarih", type: "date" },
      { id: "n", name: "Tutar", type: "number", format: "TRY" },
      { id: "r", name: "Bağ", type: "relation", target: "db" },
      { id: "o", name: "Özet", type: "rollup", via: "r", of: "n", fn: "avg" },
      { id: "u", name: "No", type: "uid" },
      { id: "f", name: "Dosya", type: "files" },
      { id: "z", name: "Yazı", type: "text" },
      { id: "x", name: "Yeni", type: "bilinmez" },
    ],
    views: [
      { id: "v1", name: "Pano", type: "board", filters: [{ id: "f1", prop: "d", op: "isNot", value: ["b"] }, { id: "f2", prop: "t", op: "future" }], match: "any", sorts: [{ prop: "n", dir: "desc" }], hidden: ["z"], order: [], widths: { title: 90 }, calc: { n: "avg" }, group: "d" },
      { id: "v2", name: "Halka", type: "chart", filters: [], match: "all", sorts: [], hidden: [], order: [], widths: {}, calc: {}, chart: { kind: "donut", by: "d", agg: "sum", value: "n" } },
    ],
  }),
  page("s1", "Bir", { parent: "db", props: { d: "b", t: { start: "2026-12-27T09:30", time: true, repeat: "week", remind: 60 }, n: 12.5, u: 7, f: [{ ref: "note-file:res1", name: "r.png" }], z: { 0: "A", 1: "y" } } }),
  page("s2", "İki", { parent: "db", up: "s1", props: { r: ["s1", "cop"], t: { start: "2026-12-28", repeat: "weekday" } } }),
  page("tahta", "Tahta", {
    board: [
      { id: "k1", kind: "note", hue: "amber", x: 0, y: 0, w: 100, h: 50, text: "Not", size: "l" },
      { id: "k2", kind: "box", hue: "ink", x: 200, y: 0, w: 100, h: 50, text: "" },
      { id: "ok", kind: "line", hue: "ink", a: "k1", b: "k2", x: 0, y: 0, w: 0, h: 0, text: "yol" },
      { id: "k3", kind: "image", url: "note-file:res1", x: 0, y: 90, w: 40, h: 40 },
      { id: "k4", kind: "pen", hue: "ink", x: 10, y: 10, w: 20, h: 10, pts: [0, 0, 0.5, 20, 10, 0.5] },
    ],
  }),
  page("el", "El yazısı", { note: { paper: "ruled" }, board: [{ id: "c1", kind: "pen", nib: "marker", hue: "blue", wd: 20, x: 82, y: 41, w: 82, h: 0, q: pack([0, 0, 0.5, 82, 0, 1]) }] }),
  page("hesap", "Hesap", { sheet: [{ id: "h", name: "Sayfa 1", rows: 60, cols: 12, freeze: 1, widths: { 0: 90 }, cells: { A1: { v: "1,5" }, A2: { v: "0.12", f: "percent" }, A3: { v: '=IF(A1>1.5,"a","b")', b: 1, bg: "violet", al: "r" }, A4: { v: "=OLMAYAN(1)" } } }] }),
];
const backup = (more: Raw = {}) => ({
  app: "notes", version: 1, at: 1, pages: PAGES,
  comments: [
    { id: "y1", page: "ev", block: "p1", quote: "oyu", text: "Bak", created: 50, done: true, reply: null },
    { id: "y2", page: "ev", block: null, quote: "", text: "Yanıt", created: 60, done: false, reply: "y1" },
  ],
  settings: { theme: "dark", daily: { parent: "alt" }, routines: [{ id: "g", name: "Sabah özeti" }] },
  ...more,
});
const bytes = (value: unknown) => new TextEncoder().encode(typeof value === "string" ? value : JSON.stringify(value));
const source = (path: string, content: unknown): Source => ({ path, size: bytes(content).length, read: async () => bytes(content) });
const LIST = [{ id: "ses1", path: "files/ses.webm", name: "Ses.webm" }, { id: "res1", path: "files/r.png", name: "r.png" }, { id: "bos1", path: "files/bos.png", name: "bos.png" }];
const folder = (more?: Raw) => [source("Yedek/notlar/backup.json", backup(more)), source("Yedek/notlar/files.json", LIST), source("Yedek/files/ses.webm", "ses"), source("Yedek/files/r.png", "resim"), source("Yedek/files/bos.png", "x"), source("Yedek/Ev.md", "# Ev")];
const read = (sources: Source[]) => bring(sources, { language: "tr", words: { tags: "E", from: "K", untitled: "A", archive: "Ar", more: "{count} not daha" } });
const titled = (haul: Haul, title: string) => haul.pages.find((each) => each.title === title)!;
const blocksOf = (value: unknown) => (value as { blocks: StoredBlock[] }).blocks;
const skipped = (haul: Haul) => haul.skipped.map(({ path, reason }) => `${path}: ${reason}`).sort();

afterEach(() => vi.restoreAllMocks());

describe("uygulama yedeği", () => {
  it("sıkıştırılmış çizgiyi çözer", () => {
    const points = [0, 0, 0.5, 123.4, -9.9, 1, 40, 300.1, 0.25];
    expect(readPoints(pack(points))).toEqual(points);
    expect(readPoints("!")).toEqual([]);
  });

  it("sayfaları ağacı, görünümü ve blokları ile okur; alınamayan her şeyi söyler", async () => {
    const haul = await read(folder());
    const [home, under, shared] = [titled(haul, "Ev"), titled(haul, "Alt"), titled(haul, "Ortak")];
    expect(haul.pages).toHaveLength(PAGES.length - 2);
    expect(home).toMatchObject({ parent: null, icon: { name: "home", color: "purple" }, cover: { seed: 7, first: "purple", second: "amber" }, pinned: true, style: { font: "serif", uncounted: true }, created_at: 1000, edited_at: 2000 });
    expect(under.parent).toBe(home.id);
    expect(shared).toMatchObject({ kind: "synced", parent: null });
    expect(titled(haul, "Şablon")).toMatchObject({ template: true, parent: null });
    const blocks = blocksOf(home.content);
    expect(blocks.map(({ type }) => type)).toEqual(["text", "text", "columns", "audio", "bullet", "bookmark", "synced", "button", "table", "text"]);
    expect(blocks[0]!.content).toEqual([
      { text: "k", bold: true, color: "amber" },
      { text: "oyu", bold: true, color: "amber", note: haul.notes[0]!.id },
      { text: " ve " }, { page: under.id }, { text: "Eski ad" },
    ]);
    expect(blocks[1]!.content).toEqual([{ text: "git", link: `mindfern://page/${under.id}` }, { date: "2026-12-25" }]);
    expect(blocks[4]!.content).toEqual([{ text: "0:04", link: "mindfern://time/v1/4" }]);
    expect(blocks[6]!.props).toEqual({ page: shared.id });
    expect(blocks[7]!.props).toEqual({ label: "Aç", action: "page", page: under.id, background: "teal" });
    expect(haul.study).toEqual({ [home.id]: { "t1:dog": [2, "2026-12-30"], p1: [1, "2026-12-26"] } });
    expect([...haul.files.values()].map(({ name }) => name).sort()).toEqual(["Ses.webm", "r.png"]);
    expect(skipped(haul)).toEqual([
      "Ev: yeniTür: type", "Yedek/notlar/backup.json: settings", "Sabah özeti: routine", "Yedek/files/bos.png: unused", "kayıp.png: missing", "Çöpteki: trashed", "İşler: Pano: filter", "İşler: Yeni: type",
    ].sort());
  });

  it("veritabanını, tahtayı, el yazısını ve hesap tablosunu çevirir", async () => {
    const haul = await read(folder());
    const db = titled(haul, "İşler");
    const [one, two] = [titled(haul, "Bir"), titled(haul, "İki")];
    const fields = readFields(db.fields);
    expect(fields.map(({ type }) => type)).toEqual(["status", "date", "number", "relation", "rollup", "serial", "files", "text"]);
    expect(fields[0]!.options![1]).toEqual({ id: "b", name: "Bitti", color: "purple", done: true });
    expect(fields[3]!.to).toBe(db.id);
    expect(fields[4]).toMatchObject({ relation: "r", target: "n", how: "average" });
    expect(fields[5]!.next).toBe(8);
    const [board, chart] = readViews(db.views);
    expect(board).toMatchObject({ by: "d", match: "any", filters: [{ field: "d", op: "isNot", value: ["b"] }], sorts: [{ field: "n", desc: true }], hidden: ["z"], widths: { title: 90 }, sums: { n: "average" } });
    expect(chart).toMatchObject({ chart: "ring", by: "d", measure: "sum", of: "n" });
    expect(one.props).toMatchObject({ d: "b", t: { start: "2026-12-27T09:30", repeat: { every: 1, unit: "week" }, remind: 60 }, n: 12.5, u: 7, z: "Ay" });
    expect(two.props).toEqual({ under: one.id, r: [one.id], t: { start: "2026-12-28", repeat: { every: 1, unit: "weekday" } } });

    const { items } = titled(haul, "Tahta").content as unknown as { items: Record<string, unknown>[] };
    expect(items.map(({ type }) => type)).toEqual(["note", "rect", "arrow", "image", "draw"]);
    expect(items[2]).toEqual({ id: "ok", type: "arrow", text: "yol", from: { item: "k1" }, to: { item: "k2" } });
    expect(items[4]!.points).toEqual([0, 0, 1, 1]);

    const ink = titled(haul, "El yazısı").content as unknown as { paper: string; strokes: { points: number[] }[] };
    expect(ink).toMatchObject({ paper: "lined", strokes: [{ pen: "highlighter", color: "blue", size: 19.4 }] });
    expect(ink.strokes[0]!.points).toEqual([79.4, 39.7, 0.5, 158.8, 39.7, 1]);

    const [tab] = (titled(haul, "Hesap").content as unknown as { sheets: { frozen: boolean; cells: unknown }[] }).sheets;
    expect(tab).toMatchObject({ frozen: true, cells: { A1: { v: 1.5 }, A2: { v: 0.12, s: { n: "percent" } }, A3: { f: '=EĞER(A1>1,5;"a";"b")', s: { b: true, fill: "purple", a: "right" } }, A4: { f: "=OLMAYAN(1)" } } });
  });

  it("tek dosyalık yedekte ekler söylenir; başka json ve yeni sürüm alınmaz", async () => {
    const haul = await read([source("yedek.json", backup())]);
    expect(haul.pages).toHaveLength(PAGES.length - 2);
    expect(haul.files.size).toBe(0);
    expect(haul.skipped.filter(({ reason }) => reason === "missing").map(({ path }) => path).sort()).toEqual(["kayıp.png", "r.png", "res1", "ses1"]);
    expect(skipped(await read([source("ayar.json", { a: 1 })]))).toEqual(["ayar.json: type"]);
    expect(skipped(await read([source("yeni.json", backup({ version: 2 }))]))).toEqual(["yeni.json: version"]);
  });

  it("kaydedince ekler, yorumlar, kartlar ve günlük sayfa yerine geçer; seçilen dosya değişmez", async () => {
    const ops: Op[] = [];
    const old = { id: "eski", kind: "page", title: "Benim günüm", icon: null, cover: null, parent: null, position: "a0", props: { day: "2026-12-25" }, fields: null, views: null, style: null, pinned: false, locked: false, template: false, created_at: 1, edited_at: 1, trashed_at: null };
    const space = new Workspace({ pages: [old], settings: {} } as never, { apply: async (some) => void ops.push(...some), content: async () => null });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(backend, "addFile").mockImplementation(async (file) => {
      if (file.name === "Ses.webm") throw new Error("disk dolu");
      return { id: "f".repeat(64), name: file.name, mime: "", size: file.size };
    });
    const sources = folder();
    const before = JSON.stringify(backup());
    const brought = await saveHaul(await read(sources), space, new Commands(space));
    await space.saver.flush();
    const named = (title: string) => [...space.livePages(), ...space.templates()].find((each) => each.title === title)!;
    expect(brought).toMatchObject({ pages: PAGES.length - 2, files: 1, notes: 2 });
    expect(brought.roots.map((id) => space.page(id)!.title)).toEqual(["Ev", "Bugün", "İşler", "Tahta", "El yazısı", "Hesap"]);
    expect(named("Bugün").props).toEqual({});
    expect(named("Bir").props).toMatchObject({ f: [{ file: "f".repeat(64), name: "r.png" }] });
    const home = named("Ev").id;
    expect(space.page(home)!.edited_at).toBe(2000);
    const written = ops.filter((op) => "id" in op && op.id === home);
    expect(written.at(-1)).toMatchObject({ op: "put", set: { edited_at: 2000 } });
    const notes = ops.flatMap((op) => (op.op === "put" && op.table === "comments" ? [op] : []));
    expect(notes.map(({ set }) => set)).toMatchObject([{ page: home, parent: null, anchor: { block: "p1", quote: "oyu" }, resolved_at: 50 }, { page: home, parent: notes[0]!.id, anchor: null, resolved_at: null }]);
    expect(space.setting("study")).toMatchObject({ [home]: { p1: [1, "2026-12-26"] } });
    expect(space.setting("dailyParent")).toBe(named("Alt").id);
    expect(blocksOf(await space.content(home)).some(({ type }) => type === "audio")).toBe(false);
    expect(brought.skipped).toContainEqual({ path: "Yedek/files/ses.webm", reason: "broken", what: "file" });
    expect(new TextDecoder().decode(await sources[0]!.read())).toBe(before);
    brought.undo();
    expect(space.livePages().map(({ title }) => title)).toEqual(["Benim günüm"]);
  });
});
