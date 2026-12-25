import { describe, expect, it } from "vitest";
import { Commands } from "../src/commands";
import { resolveFields } from "../src/database/compute";
import { DATABASE, readFields, readViews } from "../src/database/model";
import { fromStored, type StoredBlock, UNKNOWN, type EditorBlock } from "../src/editor/format";
import type { Json } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { buildTemplate, LIBRARY } from "../src/templates/library";
import { readIcon } from "../src/ui/icons";
import { readSeed, seedOf, writeSeed } from "../src/templates/seed";

const makeSpace = () => {
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
  return { space, commands: new Commands(space) };
};
const allBlocks = (blocks: EditorBlock[]): EditorBlock[] => blocks.flatMap((block) => [block, ...allBlocks(block.children)]);
const content = (...blocks: object[]) => ({ v: 1, blocks }) as unknown as Json;

describe("hazır şablonlar", () => {
  it.each(LIBRARY.flatMap((template) => [true, false].map((turkish) => [template.id, turkish, template] as const)))("%s (Türkçe: %s) hatasız açılır", async (_, turkish, template) => {
    const { space, commands } = makeSpace();
    const root = commands.plant(buildTemplate(template, turkish));
    expect(space.page(root)).toMatchObject({ parent: null, template: false, kind: "page" });
    const blocks = allBlocks(fromStored(await space.content(root)));
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.some(({ type }) => type === UNKNOWN)).toBe(false);
    const shown = blocks.filter(({ type }) => type === "database").map(({ props }) => props.page);
    const bases = space.children(root);
    expect(bases.map(({ id }) => id)).toEqual(shown);
    for (const base of bases) {
      expect(base.kind).toBe(DATABASE);
      const fields = resolveFields(space, base, "tr");
      expect(fields.filter(({ error }) => error)).toEqual([]);
      const ids = new Set(readFields(base.fields).map(({ id }) => id));
      for (const { by, group, of, sorts, sums } of readViews(base.views)) for (const id of [by, group, of, ...sorts.map(({ field }) => field), ...Object.keys(sums)]) if (id) expect(ids.has(id)).toBe(true);
      for (const row of space.children(base.id)) {
        for (const field of fields) if (field.compute) expect(typeof field.compute(row) === "number" ? Number.isFinite(field.compute(row)) : true).toBe(true);
        if (await space.content(row.id)) expect(allBlocks(fromStored(await space.content(row.id))).some(({ type }) => type === UNKNOWN)).toBe(false);
      }
    }
  });
  it("yüz şablonun iki dili de tamdır, simgeleri ve tabloları düzgündür", () => {
    expect(LIBRARY).toHaveLength(100);
    for (const template of LIBRARY) {
      expect(readIcon({ name: template.icon, color: template.color }), template.id).toMatchObject({ name: template.icon });
      for (const turkish of [true, false]) {
        const { pages } = buildTemplate(template, turkish);
        const text = JSON.stringify(pages);
        expect(text.includes(" ~ "), template.id).toBe(false);
        // İngilizcesinde Türkçe harf kalmışsa çevirisi unutulmuştur.
        if (!turkish) expect(text.match(/[^"]*[ğışĞİŞçÇ][^"]*/)?.[0], template.id).toBeUndefined();
        for (const { content } of pages) {
          for (const { table } of allBlocks(fromStored(content)) as { table?: { columns: unknown[]; rows: unknown[][] } }[]) {
            if (table) expect(table.rows.map((row) => row.length), template.id).toEqual(table.rows.map(() => table.columns.length));
          }
        }
      }
    }
  });
  it("adları ve kimlikleri benzersizdir", () => {
    for (const key of [({ id }: (typeof LIBRARY)[number]) => id, ({ name }: (typeof LIBRARY)[number]) => name[0], ({ name }: (typeof LIBRARY)[number]) => name[1]]) expect(new Set(LIBRARY.map(key)).size).toBe(LIBRARY.length);
  });
});

describe("kendi şablonları", () => {
  async function sample() {
    const { space, commands } = makeSpace();
    const shared = commands.createSynced({ v: 1, blocks: [{ id: "o", type: "text", content: [{ text: "ortak" }] }] });
    const page = commands.createPage({ title: "Plan", props: { day: "2026-12-25" } });
    const child = commands.createPage({ parent: page, title: "Alt" });
    const base = commands.createDatabase({ parent: page, title: "İşler", fields: [{ id: "ek", name: "Ekler", type: "files" }, { id: "kisi", name: "Kim", type: "person", options: [{ id: "a", name: "Ada", color: "red" }] }, { id: "no", name: "Sayı", type: "number" }], views: [] });
    commands.addRow(base, { title: "Satır", values: { no: 5, kisi: ["a"], ek: [{ file: "f".repeat(64), name: "x.pdf" }] } });
    space.putContent(page, content(
      { id: "1", type: "text", content: [{ text: "notlu", note: "n1" }, { page: child }, { text: "git", link: `mindfern://page/${child}` }] },
      { id: "2", type: "synced", props: { page: shared } },
      { id: "3", type: "image", props: { file: "a".repeat(64), name: "ada.png" } },
      { id: "4", type: "database", props: { page: base } },
    ));
    return { space, commands, page, shared, child, base };
  }

  it("şablondan açılan sayfa aslına bağlı kalmaz", async () => {
    const { space, commands, page, shared, child, base } = await sample();
    const template = commands.plant(await seedOf(space, page), { template: true });
    expect(space.templates().map(({ id }) => id)).toEqual([template]);
    expect(space.page(template)!.props).toBeNull();
    expect(space.children(null).map(({ id }) => id)).toEqual([page]);
    expect(space.livePages().some(({ id }) => space.inTemplate(id))).toBe(false);
    const copy = commands.plant(await seedOf(space, template), { title: "Yeni" });
    expect(space.page(copy)).toMatchObject({ title: "Yeni", template: false });
    const text = JSON.stringify(await space.content(copy));
    for (const old of [shared, child, base, page, template, '"note"']) expect(text).not.toContain(old);
    const [first, synced] = (await space.content(copy) as unknown as { blocks: StoredBlock[] }).blocks;
    const inside = space.children(copy);
    expect(JSON.stringify(first)).toContain(inside.find(({ title }) => title === "Alt")!.id);
    expect(await space.content(synced!.props!.page as string)).toMatchObject({ blocks: [{ content: [{ text: "ortak" }] }] });
    expect(space.children(inside.find(({ kind }) => kind === DATABASE)!.id)[0]!.props).toMatchObject({ no: 5 });
    commands.undo();
    expect(space.isLive(copy)).toBe(false);
  });

  it("dosyaya yazılıp geri okunur; ekler ve kişiler konmaz", async () => {
    const { space, commands, page } = await sample();
    const file = writeSeed(await seedOf(space, page));
    for (const secret of ["Ada", "ada.png", "x.pdf", "a".repeat(64), "f".repeat(64)]) expect(file).not.toContain(secret);
    const other = makeSpace();
    const made = other.commands.plant(readSeed(file)!, { template: true });
    expect(other.space.children(made).map(({ title }) => title)).toEqual(["Alt", "İşler"]);
    expect(commands).toBeDefined();
  });

  it("bozuk dosya reddedilir", () => {
    const good = { id: "a", kind: "page", title: "A" };
    const file = (...pages: unknown[]) => readSeed(JSON.stringify({ format: "mindfern-template", v: 1, pages }));
    expect(file(good)).toBeDefined();
    for (const bad of [readSeed("x"), readSeed("null"), readSeed("{}"), file(), file({ ...good, title: 5 }), file({ ...good, parent: "a" }), file(good, { ...good }), file(good, { ...good, id: "b" }), file(good, { ...good, id: "b", parent: "c" }), file({ ...good, content: "yazı" })]) expect(bad).toBeUndefined();
  });
});
