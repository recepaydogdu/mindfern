import { relink, type StoredContent } from "../editor/format";
import { resolveFields, rowsOf } from "../database/compute";
import { DATABASE, type Field, hasOptions, isDone, newId, type Option, readFields, readViews, UNDER, type Value, valueOf, type View } from "../database/model";
import { nextTurn, uncheck } from "../database/repeat";
import { parseValue, textOf } from "../database/values";
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { isSample, samplesOf, withoutSample } from "../samples/mark";
import { starterOf, withoutStarter } from "../samples/starter";
import type { Json, Page, PagePatch } from "../store/types";
import { type PageStyle, readStyle } from "../store/look";
import { SYNCED, type Workspace } from "../store/workspace";
import { fold } from "../ui/Menu";
import { type Cards, examStep, withoutExam } from "../study/exam";
import { type Seed, type SeedPage, swapIds } from "../templates/seed";

type Changes = Parameters<Workspace["putPages"]>[0];
/** Sayfalarda değil, ayarlarda duran bir işin geri alınması. */
type Aside = { undo: () => void; redo: () => void };
type Step = { undo: Changes; redo: Changes; aside?: Aside; key?: string; time: number };

/** Yalnız bu işi geri alır; sonradan yapılanlara dokunmaz. */
export type Revert = () => boolean;

const HISTORY_LIMIT = 200;
const DAY = 24 * 60 * 60 * 1000;
/** Aynı başlığa art arda yazılanlar tek adımda geri alınır. */
const MERGE_WINDOW = 1000;

/**
 * Bütün değişikliklerin geçtiği tek yer. Düğmeler, kısayollar, asistan ve MCP
 * aynı işleri çağırır.
 */
export class Commands {
  private undone: Step[] = [];
  private done: Step[] = [];

  private grouping = false;

  constructor(private readonly space: Workspace) {}

  /** `id` yalnız hep aynı kimliği taşıması gereken yer için verilir. */
  createPage(options: { id?: string; parent?: string | null; title?: string; kind?: string; index?: number; icon?: Json; cover?: Json; style?: Json; props?: Json } = {}): string {
    const { id = crypto.randomUUID(), parent = null, title = "", kind = "page", index, icon = null, cover = null, style = null, props = null } = options;
    if (parent !== null) this.requireLive(parent);
    const now = Date.now();
    const position = this.space.positionAt(parent, index ?? this.space.children(parent).length);
    this.run([{ id, set: { kind, title, icon, cover, style, props, parent, position, created_at: now, edited_at: now, trashed_at: null } }]);
    return id;
  }

  createDatabase(options: { id?: string; parent?: string | null; title?: string; icon?: Json; fields: Field[]; views: View[] }): string {
    const { fields, views, icon = null, ...page } = options;
    const id = this.createPage({ ...page, kind: DATABASE });
    const set = { icon, fields: fields as unknown as Json, views: views as unknown as Json };
    this.space.putPages([{ id, set }]);
    // Geri alınıp yinelenince alanları da gelsin.
    Object.assign(this.done.at(-1)!.redo[0]!.set, set);
    return id;
  }

  /** `id` verilirse satırın kimliği o olur. `template` verilirse görünüşü, değerleri ve yazısı ondan gelir; `under` alt görev yapar. */
  addRow(
    database: string,
    options: { id?: string; title?: string; values?: Record<string, Value>; index?: number; template?: string; under?: string } = {},
  ): string {
    const page = this.requireDatabase(database);
    const { id = crypto.randomUUID(), title, values = {}, index = this.space.children(database).length, template, under } = options;
    const from = template === undefined ? undefined : this.requireLive(template);
    if (under !== undefined && this.requireLive(under).parent !== database) throw new Error("Üst görev bu veritabanında değil");
    const { serials, change } = this.number(page, 1);
    const props = { ...(from?.props as object | undefined), ...values, ...serials(0), ...(under && { [UNDER]: under }) };
    const look = from && { icon: from.icon, cover: from.cover, style: from.style };
    this.run([this.newRow(id, database, title ?? "", this.space.positionAt(database, index), props, look), ...change]);
    if (from) this.copyContent(from.id, id);
    return id;
  }

  /** Birçok satırı, gerekiyorsa yeni alanlarla birlikte tek adımda ekler. */
  addRows(database: string, rows: { title: string; values: Record<string, Value> }[], fields?: Field[]): Revert {
    const page = this.requireDatabase(database);
    const { serials, change } = this.number(fields ? { ...page, fields: fields as unknown as Json } : page, rows.length);
    let position = this.space.positionAt(database, this.space.children(database).length);
    const added = rows.map(({ title, values }, i) => {
      if (i) position = generateKeyBetween(position, null);
      return this.newRow(crypto.randomUUID(), database, title, position, { ...values, ...serials(i) });
    });
    const shape = fields && !change.length ? [{ id: database, set: { fields: fields as unknown as Json } }] : change;
    return this.run([...shape, ...added]);
  }

  private newRow(id: string, parent: string, title: string, position: string, props: object, look: Partial<Page> = {}): Changes[number] {
    const now = Date.now();
    const kept = Object.keys(props).length ? withoutExam(props as Json) : null;
    return { id, set: { kind: "page", title, parent, position, ...look, props: kept, created_at: now, edited_at: now, trashed_at: null } };
  }

  /** Kendiliğinden artan kimliklerden `count` tane ayırır. Silinen satırın sayısı yeniden verilmez. */
  private number(database: Page, count: number) {
    const fields = readFields(database.fields);
    const counters = fields.filter(({ type }) => type === "serial");
    const serials = (at: number) => Object.fromEntries(counters.map(({ id, next = 1 }) => [id, next + at]));
    const moved = fields.map((field) => (field.type === "serial" ? { ...field, next: (field.next ?? 1) + count } : field));
    const change: Changes = counters.length ? [{ id: database.id, set: { fields: moved as unknown as Json } }] : [];
    return { serials, change };
  }

  private copyContent(from: string, to: string, change: (content: StoredContent) => StoredContent = (content) => content) {
    void this.space.content(from).then((content) => {
      if (content && this.space.isLive(to)) this.space.putContent(to, change(structuredClone(content) as unknown as StoredContent) as unknown as Json);
    });
  }

  /** Yeni satırların başlangıç hâli olan, satırlar arasında görünmeyen sayfa. */
  addTemplate(database: string, title: string): string {
    this.requireDatabase(database);
    const id = crypto.randomUUID();
    const position = this.space.positionAt(database, this.space.children(database).length);
    this.run([this.newRow(id, database, title, position, {}, { template: true })]);
    return id;
  }

  /** Alt görevi üstündeki satırdan ayırır. */
  detachRow(row: string) {
    const { [UNDER]: _, ...props } = (this.requireRow(row).props ?? {}) as Record<string, Json>;
    this.run([{ id: row, set: { props } }]);
  }

  /** Alan ekler. İlişkide öbür veritabanına da karşılığı, kimlikte eldeki satırlara sayıları eklenir. */
  addField(database: string, field: Field): Revert {
    const page = this.requireDatabase(database);
    const fields = [...readFields(page.fields), field];
    const put = (id: string, all: Field[]) => ({ id, set: { fields: all as unknown as Json } });
    if (field.type === "relation" && field.to) {
      const back: Field = { id: newId(), name: page.title || field.name, type: "relation", to: database, mirror: field.id };
      if (field.to === database) return this.run([put(database, [...fields, { ...back, name: `${field.name} ↩` }])]);
      const target = this.requireDatabase(field.to);
      return this.run([put(database, fields), put(field.to, [...readFields(target.fields), back])]);
    }
    if (field.type !== "serial") return this.run([put(database, fields)]);
    const rows = [...rowsOf(this.space, database)].sort((a, b) => a.created_at - b.created_at);
    fields[fields.length - 1] = { ...field, next: rows.length + 1 };
    const numbered = rows.map((row, i) => ({ id: row.id, set: { props: { ...(row.props as object), [field.id]: i + 1 } as Json } }));
    return this.run([put(database, fields), ...numbered]);
  }

  /** Alanı siler; ilişkiyse öbür veritabanındaki karşılığı da gider. */
  removeField(database: string, field: string): Revert {
    const fields = readFields(this.requireDatabase(database).fields);
    const left = fields.filter(({ id, mirror, to }) => id !== field && !(mirror === field && to === database));
    return this.run([{ id: database, set: { fields: left as unknown as Json } }, ...this.dropMirror(database, field)]);
  }

  private dropMirror(database: string, field: string): Changes {
    const old = readFields(this.space.page(database)!.fields).find(({ id }) => id === field);
    const target = old?.type === "relation" && !old.mirror && old.to && old.to !== database ? this.space.page(old.to) : undefined;
    if (!target) return [];
    const left = readFields(target.fields).filter(({ mirror, to }) => !(mirror === field && to === database));
    return [{ id: target.id, set: { fields: left as unknown as Json } }];
  }

  /**
   * Satırın bir değerini değiştirir; `undefined` boşaltır. İstenirse satırın yeri de aynı adımda değişir.
   * Tekrarlayan iş bitince bir sonraki satır da oluşur ve kimliği döner.
   */
  setValue(row: string, field: string, value: Value | undefined, index?: number): string | undefined {
    const page = this.requireRow(row);
    const home = page.parent === null ? undefined : this.space.page(page.parent);
    const fields = home?.kind === DATABASE ? readFields(home.fields) : [];
    const shape = fields.find(({ id }) => id === field);
    if (shape?.type === "relation" && shape.mirror) return void this.setMirror(row, shape, (value as string[] | undefined) ?? []);
    const { [field]: _, ...others } = (page.props ?? {}) as Record<string, Json>;
    const props = value === undefined || value === false ? others : { ...others, [field]: value as Json };
    return this.writeRow(row, page, home, fields, props, index);
  }

  /** Satırın yeni değerlerini yazar; tekrarlayan iş bununla bittiyse sıradakini de açar. */
  private writeRow(row: string, page: Page, home: Page | undefined, fields: Field[], props: Record<string, Json>, index?: number): string | undefined {
    const place = index === undefined ? {} : { position: this.space.positionAt(page.parent, index, row) };
    const change = { id: row, set: { props, edited_at: Date.now(), ...place } };
    const after = { ...page, props };
    const [was, is] = [isDone(page, fields), isDone(after, fields)];
    if (was !== is) this.space.logDone(is ? 1 : -1);
    const turn = home && was === false && is ? nextTurn(after, fields, new Date()) : undefined;
    if (!turn) return void this.run([change]);
    // Tekrar yeni satıra geçer; bitmiş işin kutusu yeniden işaretlenirse ikinci bir satır oluşmaz.
    change.set.props = turn.done as typeof props;
    const id = crypto.randomUUID();
    const { serials, change: counted } = this.number(home!, 1);
    const place_ = this.space.children(home!.id).findIndex((each) => each.id === row) + 1;
    const look = { icon: page.icon, cover: page.cover, style: page.style };
    const next = this.newRow(id, home!.id, page.title, this.space.positionAt(home!.id, place_), { ...(turn.next as object), ...serials(0) }, look);
    this.run([change, next, ...counted]);
    this.copyContent(row, id, uncheck);
    return id;
  }

  /** İşi bitirir ya da yeniden açar. Tekrarlayan iş bitince sıradaki satırın kimliği döner. */
  setDone(row: string, done: boolean): string | undefined {
    const home = this.requireRow(row).parent;
    const fields = readFields(this.requireDatabase(home!).fields);
    const status = fields.find(({ type }) => type === "status");
    if (status) return this.setValue(row, status.id, status.options!.find((option) => !!option.done === done)?.id);
    const check = fields.find(({ type }) => type === "check");
    return check && this.setValue(row, check.id, done);
  }

  /** Birkaç satırın değerlerini tek adımda değiştirir. */
  setRows(rows: { id: string; values: Record<string, Value> }[]): Revert {
    return this.run(
      rows.map(({ id, values }) => ({ id, set: { props: { ...(this.requireRow(id).props as object | null), ...values } as Json, edited_at: Date.now() } })),
    );
  }

  /** Birkaç değeri tek adımda değiştirir; `undefined` olanlar boşalır. */
  setValues(row: string, values: Record<string, Value | undefined>, index?: number): string | undefined {
    const entries = Object.entries(values);
    if (entries.length === 1) return this.setValue(row, entries[0]![0], entries[0]![1], index);
    const page = this.requireRow(row);
    const props = { ...(page.props as Record<string, Json> | null) };
    for (const [field, value] of entries) {
      if (value === undefined || value === false) delete props[field];
      else props[field] = value as Json;
    }
    const home = this.space.page(page.parent!);
    return this.writeRow(row, page, home, home?.kind === DATABASE ? readFields(home.fields) : [], props, index);
  }

  /** Karşı taraftan değiştirilen bağ, saklandığı satırlarda değişir. */
  private setMirror(row: string, { to, mirror }: Field, ids: string[]) {
    this.requireDatabase(to!);
    const changes: Changes = [];
    for (const other of rowsOf(this.space, to!)) {
      const props = (other.props ?? {}) as Record<string, Json>;
      const linked = (Array.isArray(props[mirror!]) ? props[mirror!] : []) as string[];
      if (linked.includes(row) === ids.includes(other.id)) continue;
      const next = linked.includes(row) ? linked.filter((id) => id !== row) : [...linked, row];
      const { [mirror!]: _, ...others } = props;
      changes.push({ id: other.id, set: { props: next.length ? { ...others, [mirror!]: next } : others, edited_at: Date.now() } });
    }
    if (changes.length) this.run(changes);
  }

  /** `key` verilirse art arda gelen değişiklikler tek adımda geri alınır. */
  setFields(database: string, change: (fields: Field[]) => Field[], key?: string): Revert {
    const page = this.requireDatabase(database);
    const fields = change(readFields(page.fields)) as unknown as Json;
    return this.run([{ id: database, set: { fields } }], key && `${key}:${database}`);
  }

  setView(database: string, view: string, change: Partial<View>, key?: string): Revert {
    return this.setViews(
      database,
      (views) => views.map((old) => (old.id === view ? { ...old, ...change } : old)),
      key && `${key}:${view}`,
    );
  }

  setViews(database: string, change: (views: View[]) => View[], key?: string): Revert {
    const views = change(readViews(this.requireDatabase(database).views)) as unknown as Json;
    return this.run([{ id: database, set: { views } }], key);
  }

  /**
   * Alanın türünü değiştirir ve satırlardaki değerleri yeni türe çevirir.
   * Kaç değerin çevrilemediğini de döndürür; hepsi tek adımda geri alınır.
   * `states`, alan duruma çevrilirken kullanılacak öntanımlı durumlardır.
   */
  changeType(database: string, field: string, type: string, language: string, states: Option[] = []): { lost: number; revert: Revert } {
    const page = this.requireDatabase(database);
    const fields = readFields(page.fields);
    const raw = fields.find(({ id }) => id === field);
    if (!raw || raw.type === type) return { lost: 0, revert: () => false };
    // Hesaplanan alan başka türe dönünce o anki sonuçları yazılır.
    const old = resolveFields(this.space, page, language).find(({ id }) => id === field)!;
    const { id: _id, name, options = [] } = raw;
    const rest = { id: _id, name };
    const keeps = hasOptions(raw);
    const added = keeps ? [...options] : [];
    if (type === "status" && !added.some(({ done }) => done)) {
      if (!added.length) added.push(...states);
      else {
        // Eldeki seçenekler kalır ama biri "bitti" sayılmalı; yoksa ilerleme ve tekrar çalışmaz.
        const ready = states.find(({ done }) => done);
        const same = ready ? added.findIndex(({ name }) => fold(name) === fold(ready.name)) : -1;
        if (same >= 0) added[same] = { ...added[same]!, done: true };
        else if (ready) added.push(ready);
      }
    }
    const next: Field = { ...rest, type, options: added };
    let lost = 0;
    const changes: Changes = [];
    for (const row of this.space.children(database)) {
      const { [field]: raw, ...others } = (row.props ?? {}) as Record<string, Json>;
      const known = valueOf(row, old);
      const written = textOf(row, old, language);
      const value = parseValue(written, next, language, added);
      if (written && value === undefined && old.type !== "created" && old.type !== "edited") lost++;
      if (raw === undefined && value === undefined) continue;
      // Onay kutusunun boşu da bir değerdir; ekrandaki gibi kalır.
      if (known === false && value === undefined && raw === undefined) continue;
      changes.push({ id: row.id, set: { props: value === undefined ? others : { ...others, [field]: value as Json } } });
    }
    if (!hasOptions(next)) delete next.options;
    const all = fields.map((each) => (each.id === field ? next : each)) as unknown as Json;
    return { lost, revert: this.run([{ id: database, set: { fields: all } }, ...changes, ...this.dropMirror(database, field)]) };
  }

  /** Eşzamanlı içeriği saklar. Yazının parçasıdır; geri alması da editördedir. */
  createSynced(content: StoredContent): string {
    const id = crypto.randomUUID();
    const now = Date.now();
    this.space.putPages([{ id, set: { kind: SYNCED, created_at: now, edited_at: now } }]);
    this.space.putContent(id, content as unknown as Json);
    return id;
  }

  /** Şablonu yeni sayfalar olarak açar; hepsi yeni kimlik alır, şablona bağlı kalmaz. */
  plant({ pages }: Seed, options: { parent?: string | null; index?: number; title?: string; template?: boolean; set?: Partial<Page> } = {}): string {
    const { parent = null, index, title, template = false, set } = options;
    if (parent !== null) this.requireLive(parent);
    const ids = new Map(pages.map((page) => [page.id, crypto.randomUUID() as string]));
    const now = Date.now();
    const [root] = pages as [Seed["pages"][number]];
    this.run(
      pages.map(({ id, content: _, ...page }) => ({
        id: ids.get(id)!,
        set: {
          ...page,
          props: swapIds(page.props, ids),
          fields: swapIds(page.fields, ids),
          views: swapIds(page.views, ids),
          parent: page.parent && ids.get(page.parent)!,
          created_at: page.created_at ?? now,
          edited_at: page.edited_at ?? now,
          trashed_at: null,
          ...(id === root.id && { parent, template, title: title ?? page.title, position: this.space.positionAt(parent, index ?? this.space.children(parent).length), ...set }),
        },
      })),
    );
    for (const { id, content } of pages) if (content) this.space.putContent(ids.get(id)!, swapIds(content, ids));
    return ids.get(root.id)!;
  }

  /** Başka uygulamadan gelen sayfaları kenar çubuğunun sonuna, tek adımda geri alınacak biçimde ekler. */
  bring(pages: readonly SeedPage[]): { roots: string[]; ids: ReadonlyMap<string, string>; undo: Revert } {
    const ids = new Map(pages.map((page) => [page.id, crypto.randomUUID() as string]));
    const now = Date.now();
    const top = pages.filter(({ parent }) => parent === null);
    const last = this.space.children(null).at(-1)?.position ?? null;
    const places = generateNKeysBetween(last, null, top.length);
    let at = 0;
    const undo = this.run(
      pages.map(({ id, content: _, ...page }) => ({
        id: ids.get(id)!,
        set: {
          ...page,
          props: swapIds(page.props, ids),
          fields: swapIds(page.fields, ids),
          views: swapIds(page.views, ids),
          parent: page.parent && ids.get(page.parent)!,
          created_at: page.created_at ?? now,
          edited_at: page.edited_at ?? now,
          trashed_at: null,
          ...(page.parent === null && { position: places[at++]! }),
        },
      })),
    );
    for (const { id, content } of pages) if (content) this.space.putContent(ids.get(id)!, swapIds(content, ids));
    // İçeriği yazmak sayfayı az önce düzenlenmiş gösterirdi; eski tarihi geri konur.
    this.space.putPages(pages.flatMap(({ id, content, edited_at }) => (content && edited_at !== undefined ? [{ id: ids.get(id)!, set: { edited_at } }] : [])));
    // Şablonlar ve eşzamanlı içerikler kenar çubuğunda görünmez.
    const roots = top.filter(({ kind, template }) => kind !== SYNCED && !template).map(({ id }) => ids.get(id)!);
    return { roots, ids, undo };
  }

  /** Sayfayı alt sayfalarıyla kopyalar; aralarındaki bağlantılar kopyaları gösterir. */
  async duplicatePage(id: string, name: (title: string) => string): Promise<string> {
    const source = this.requireLive(id);
    const pages = [source, ...this.space.below(id)];
    const contents = await Promise.all(pages.map((page) => this.space.content(page.id)));
    this.requireLive(id);
    const ids = new Map(pages.map((page) => [page.id, crypto.randomUUID() as string]));
    const now = Date.now();
    const place = this.space.children(source.parent).findIndex((page) => page.id === id) + 1;
    // Satırın kopyası kendi kimlik sayısını alır.
    const home = source.parent === null ? undefined : this.space.page(source.parent);
    const { serials, change } = home?.kind === DATABASE && !source.template ? this.number(home, 1) : { serials: () => ({}), change: [] };
    this.run([
      ...change,
      ...pages.map(({ id: old, ...page }) => ({
        id: ids.get(old)!,
        set: {
          ...page,
          ...copiedData(pages[0]!, old, page, ids),
          style: withoutSample(page.style),
          pinned: false,
          locked: false,
          created_at: now,
          edited_at: now,
          ...(old === id
            ? {
                title: name(page.title),
                position: this.space.positionAt(source.parent, place),
                ...(change.length && { props: { ...(withoutExam(page.props) as object), ...serials(0) } as Json }),
              }
            : { parent: ids.get(page.parent!)! }),
        },
      })),
    ]);
    pages.forEach((page, i) => {
      if (contents[i]) this.space.putContent(ids.get(page.id)!, relink(contents[i]!, ids));
    });
    return ids.get(id)!;
  }

  renamePage(id: string, title: string) {
    if (this.requireOpen(id).title === title) return;
    this.run([{ id, set: { title, edited_at: Date.now() } }], `title:${id}`);
  }

  setIcon(id: string, icon: Json) {
    this.requireOpen(id);
    this.run([{ id, set: { icon } }]);
  }

  setCover(id: string, cover: Json) {
    this.requireOpen(id);
    this.run([{ id, set: { cover } }]);
  }

  setStyle(id: string, change: Partial<PageStyle>) {
    const style = { ...readStyle(this.requireOpen(id).style), ...change };
    this.run([{ id, set: { style } }]);
  }

  setPinned(id: string, pinned: boolean) {
    this.requireLive(id);
    this.run([{ id, set: { pinned } }]);
  }

  /** Kilitli sayfanın adı, görünümü ve içeriği değişmez; yeri değişebilir. */
  setLocked(id: string, locked: boolean) {
    this.requireLive(id);
    this.run([{ id, set: { locked } }]);
  }

  /** Sınav gününü koyar, değiştirir ya da (gün verilmezse) kaldırır. `cards`: okunmuş kartlar, günlere hemen dağılır. Yazıya dokunmaz; kilitli sayfada da çalışır. */
  setExam(id: string, today: string, day?: string, cards: Cards = {}): Revert {
    this.requireLive(id);
    return this.aside(examStep(this.space, id, today, day, cards));
  }

  movePage(id: string, parent: string | null, index: number): Revert {
    this.requireLive(id);
    if (parent !== null) {
      this.requireLive(parent);
      if (this.space.isInside(parent, id)) throw new Error("Sayfa kendi içine taşınamaz");
    }
    return this.run([{ id, set: { parent, position: this.space.positionAt(parent, index, id) } }]);
  }

  /** Sayfayı bütün alt sayfalarıyla çöpe atar. */
  trashPage(id: string): Revert {
    const pages = [this.requireLive(id), ...this.space.below(id)];
    // Birlikte atılanlar aynı ana sahiptir; daha önce atılmış bir alt sayfa onlara karışmamalı.
    const newest = this.space.trash()[0]?.page.trashed_at ?? 0;
    const trashed_at = Math.max(Date.now(), newest + 1);
    return this.run(pages.map((page) => ({ id: page.id, set: { trashed_at } })));
  }

  /** Örnekten kalan satırları çöpe atar, değişmemiş örnek adı siler. Sayfanın yazısı ayrıca temizlenir. */
  clearSamples(id: string): Revert {
    const page = this.requireOpen(id);
    const untouched = isSample(page);
    const trashed_at = Math.max(Date.now(), (this.space.trash()[0]?.page.trashed_at ?? 0) + 1);
    const rows = page.kind === DATABASE ? this.space.children(id).filter(isSample) : [];
    const named = page.title !== "" && page.title === samplesOf(page)?.title;
    const changes: Changes = [...rows.map((row) => ({ id: row.id, set: { trashed_at } })), ...(named ? [{ id, set: { title: "" } }] : [])];
    const revert = changes.length ? this.run(changes) : () => true;
    return () => {
      if (!revert()) return false;
      if (untouched) this.space.markSample(id);
      return true;
    };
  }

  /** Örnek artık kullanıcının kendi sayfasıdır; her yerde sayılır. */
  keepSamples(id: string): Revert {
    const pages = [this.requireLive(id), ...this.space.children(id).filter(isSample)];
    return this.run(pages.map((page) => ({ id: page.id, set: { style: withoutSample(page.style) } })));
  }

  /**
   * Dokunulmamış başlangıç satırlarını aynı anla çöpe atar; `kept` içindekiler artık örnek sayılmaz. Dönen iş, çöpte duranları ve
   * işaretleri geri getirir: arada geri alınmış, yeniden atılmış ya da kalıcı silinmiş olana dokunmaz; `except` içindekiler
   * işaretsiz kalır. Boş kalan görünüm `null` değil `{}` yazılır: eşitleme iki yanı ancak alan alan birleştirebilir.
   */
  clearStarters(rows: readonly string[], kept: readonly string[]): (except?: ReadonlySet<string>) => void {
    const { space } = this;
    const trashed_at = Math.max(Date.now(), (space.trash()[0]?.page.trashed_at ?? 0) + 1);
    const marks = kept.map((id) => [id, starterOf(this.requireLive(id))!] as const);
    const changes: Changes = [...rows.map((id) => ({ id: this.requireOpen(id).id, set: { trashed_at } })), ...kept.map((id) => ({ id, set: { style: withoutStarter(space.page(id)!.style) ?? {} } }))];
    if (changes.length) this.run(changes);
    return (except) => {
      const back: Changes = [
        ...rows.filter((id) => {
          const page = space.page(id);
          return page?.trashed_at === trashed_at && (page.parent === null || space.isLive(page.parent));
        }).map((id) => ({ id, set: { trashed_at: null } })),
        ...marks.filter(([id]) => !except?.has(id) && space.isLive(id) && !starterOf(space.page(id))).map(([id, starter]) => ({ id, set: { style: { ...(space.page(id)!.style as object | null), starter } as unknown as Json } })),
      ];
      if (back.length) this.run(back);
    };
  }

  /** Birlikte atılanları geri getirir. Üst sayfası artık yoksa en üst düzeyin sonuna koyar. */
  restorePage(id: string) {
    const item = this.space.trash().find(({ page, inside }) => page.id === id || inside.some((p) => p.id === id));
    if (!item) throw new Error("Sayfa çöpte değil");
    const { page, inside } = item;
    const home = page.parent === null || this.space.isLive(page.parent);
    const place = home ? {} : { parent: null, position: this.space.positionAt(null, this.space.children(null).length) };
    this.run([
      { id: page.id, set: { trashed_at: null, ...place } },
      ...inside.map((p) => ({ id: p.id, set: { trashed_at: null } })),
    ]);
  }

  /** Çöptekileri kalıcı siler. Kimlik verilmezse çöpün tamamı boşalır. */
  eraseTrash(id?: string) {
    const items = this.space.trash().filter(({ page }) => id === undefined || page.id === id);
    this.erase(items.flatMap(({ page, inside }) => [page.id, ...inside.map((p) => p.id)]));
  }

  /** Verilen günden uzun süredir çöpte duranlar. */
  expired(days: number) {
    if (!days) return [];
    const limit = Date.now() - days * DAY;
    return this.space.trash().filter(({ page }) => page.trashed_at! < limit);
  }

  eraseExpired(days: number) {
    this.erase(this.expired(days).flatMap(({ page, inside }) => [page.id, ...inside.map((p) => p.id)]));
  }

  undo(): boolean {
    return this.replay(this.done, this.undone, "undo");
  }

  redo(): boolean {
    return this.replay(this.undone, this.done, "redo");
  }

  private erase(ids: string[]) {
    if (!ids.length) return;
    this.space.erasePages(ids);
    // Silinen sayfa geri alma sırasında boş bir sayfa olarak dirilmesin.
    const gone = new Set(ids);
    const clean = (steps: Step[]) =>
      steps
        .map((step) => ({
          ...step,
          undo: step.undo.filter(({ id }) => !gone.has(id)),
          redo: step.redo.filter(({ id }) => !gone.has(id)),
        }))
        .filter((step) => step.redo.length || step.aside);
    this.done = clean(this.done);
    this.undone = clean(this.undone);
  }

  /** Sayfanın kaydını tek adımda değiştirir. */
  change(id: string, set: PagePatch): Revert {
    this.requireOpen(id);
    return this.run([{ id, set }]);
  }

  /** İçinde yapılan bütün değişiklikler tek adımda geri alınır. */
  group<T>(work: () => T): { result: T; revert: Revert } {
    const { done: before, grouping } = this;
    this.done = [];
    this.grouping = true;
    try {
      const result = work();
      const steps = this.done;
      this.done = before;
      this.grouping = grouping;
      if (!steps.length) return { result, revert: () => false };
      return { result, revert: this.keep(steps.toReversed().flatMap(({ undo }) => undo), steps.flatMap(({ redo }) => redo)) };
    } catch (error) {
      // Yarım kalan iş bırakılmaz.
      for (const { undo } of this.done.toReversed()) this.space.putPages(undo);
      this.done = before;
      this.grouping = grouping;
      throw error;
    }
  }

  /** Sayfalara dokunmayan bir işi yapar ve sayfalarınkiyle aynı geçmişe koyar. Aynı `key` ile art arda gelenler tek adımdır. `group` içinde kullanılmaz. */
  aside(work: Aside, key?: string): Revert {
    work.redo();
    return this.keep([], [], key, work);
  }

  private run(changes: Changes, key?: string): Revert {
    // Simgesi, görünümü ya da yeri değişen başlangıç örneğine de dokunulmuştur; depo bunu düzenlenme anından anlar.
    const redo = changes.map((change) => {
      const { id, set } = change;
      const starts = !("edited_at" in set) && !("trashed_at" in set) && starterOf(this.space.page(id));
      return starts && !("style" in set && withoutStarter(set.style!) === set.style) ? { id, set: { ...set, edited_at: Date.now() } } : change;
    });
    return this.keep(this.space.putPages(redo), redo, key);
  }

  private keep(undo: Changes, redo: Changes, key?: string, aside?: Aside): Revert {
    const time = Date.now();
    const last = this.done.at(-1);
    this.undone = [];
    if (key && last?.key === key && time - last.time < MERGE_WINDOW) {
      last.redo = redo;
      if (last.aside && aside) last.aside = { undo: last.aside.undo, redo: aside.redo };
      last.time = time;
      return () => false;
    }
    const step: Step = { undo, redo, aside, key, time };
    this.done.push(step);
    // Gruptaki adımlar sonunda bir tanedir; sınır onlara uygulanmaz.
    if (!this.grouping && this.done.length > HISTORY_LIMIT) this.done.shift();
    let used = false;
    return () => {
      if (used) return false;
      used = true;
      if (this.done.at(-1) === step) return this.undo();
      if (!this.done.includes(step) || !this.canApply(undo)) return false;
      if (aside) this.aside({ undo: aside.redo, redo: aside.undo });
      else this.run(undo);
      return true;
    };
  }

  private replay(from: Step[], to: Step[], side: "undo" | "redo"): boolean {
    const step = from.pop();
    if (!step) return false;
    if (step.aside) step.aside[side]();
    else this.space.putPages(step[side]);
    to.push({ ...step, key: undefined });
    return true;
  }

  /** Araya başka değişiklikler girdiyse eski yerine dönmek ağacı bozabilir. */
  private canApply(changes: Changes) {
    return changes.every(({ id, set }) => !set.parent || !this.space.isInside(set.parent, id));
  }

  private requireLive(id: string) {
    const page = this.require(id);
    if (page.trashed_at !== null) throw new Error("Sayfa çöpte");
    return page;
  }

  private requireDatabase(id: string): Page {
    const page = this.requireOpen(id);
    if (page.kind !== DATABASE) throw new Error("Sayfa bir veritabanı değil");
    return page;
  }

  private requireRow(id: string): Page {
    const page = this.requireOpen(id);
    if (page.parent !== null) this.requireDatabase(page.parent);
    return page;
  }

  private requireOpen(id: string) {
    const page = this.requireLive(id);
    if (page.locked) throw new Error("Sayfa kilitli");
    return page;
  }

  private require(id: string) {
    const page = this.space.page(id);
    if (!page) throw new Error("Sayfa bulunamadı");
    return page;
  }
}

/**
 * Kopyalanan veritabanının kendi içindeki bağları kopyaları gösterir. Başka veritabanından okunan
 * ilişki, bağlar aslına ait olduğu için kopyaya geçmez.
 */
function copiedData(root: Page, id: string, page: Omit<Page, "id">, ids: ReadonlyMap<string, string>): Pick<Page, "props" | "fields"> {
  const { fields } = page;
  const props = withoutExam(page.props);
  if (page.kind === DATABASE) {
    const kept = readFields(fields)
      .filter(({ mirror, to }) => !mirror || to === id)
      .map((field) => (field.to && ids.has(field.to) ? { ...field, to: ids.get(field.to)! } : field));
    return { props, fields: kept as unknown as Json };
  }
  if (id === root.id || !props) return { props, fields };
  const relinked = Object.entries(props).map(([key, value]) => {
    if (key === UNDER) return [key, ids.get(value as string) ?? value];
    return [key, Array.isArray(value) ? value.map((each) => (typeof each === "string" ? (ids.get(each) ?? each) : each)) : value];
  });
  return { props: Object.fromEntries(relinked) as Json, fields };
}
