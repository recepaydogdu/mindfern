import type { Commands } from "../commands";
import type { StoredBlock, StoredContent } from "../editor/format";
import { fileName, type Fixed, toMarkdown } from "../export/markdown";
import { plain } from "../import/haul";
import { type MarkdownLinks, readMarkdown } from "../import/markdown";
import type { FileInfo, Json, Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { fold } from "../ui/Menu";

export interface Entry {
  path: string;
  changed: number;
  size: number;
}
/** Diskin aynaya açılan işleri; testte bellekteki bir klasör kullanılır. */
export interface Disk {
  load: () => Promise<Json>;
  save: (state: Json) => Promise<void>;
  list: (folder: string) => Promise<Entry[]>;
  read: (folder: string, path: string) => Promise<string>;
  file: (folder: string, path: string) => Promise<Uint8Array<ArrayBuffer>>;
  write: (folder: string, path: string, text: string) => Promise<Entry>;
  attach: (folder: string, path: string, id: string) => Promise<void>;
  /** Çöp Sepeti'ne atar; atamazsa `false`. */
  remove: (folder: string, path: string) => Promise<boolean>;
  addFile: (file: File) => Promise<FileInfo>;
}

/** Sayfanın son eşitlemedeki hâli. */
interface Known {
  path: string;
  /** Sayfanın o andaki Markdown'ının ve dosyanın özeti. İkisi ayrıdır: dışarıda yazılan dosya bizim biçimimizde olmayabilir. */
  page: string;
  file: string;
  edited: number;
  changed: number;
  size: number;
}
interface State {
  v: 1;
  folder: string;
  pages: Record<string, Known>;
  /** Ek kimliği → klasördeki yeri. */
  files: Record<string, string>;
}
export interface Report {
  written: number;
  taken: number;
  added: number;
  trashed: number;
  conflicts: string[];
}
/** Klasör yok ya da dosyaların çoğu birden kaybolmuş; hiçbir şeye dokunulmadan durulur. */
export class MirrorStopped extends Error {
  constructor(readonly why: "folder" | "missing") {
    super(why);
  }
}

export interface MirrorNames {
  untitled: string;
  files: string;
  name: string;
  language: string;
  /** İki tarafta birden değişen sayfanın klasördeki hâline verilen ad. */
  conflict: (title: string) => string;
}

const digest = (text: string) => {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length.toString(36)}-${(b >>> 0).toString(36)}${(a >>> 0).toString(36)}`;
};
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));
const stemOf = (path: string) => path.replace(/\.md$/i, "");
const nameOf = (stem: string) => stem.slice(stem.lastIndexOf("/") + 1);
const withoutIds = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(withoutIds) : typeof value === "object" && value ? Object.fromEntries(Object.entries(value).filter(([key]) => key !== "id" && key !== "start").map(([key, item]) => [key, withoutIds(item)])) : value;
const keyOf = (block: StoredBlock) => JSON.stringify(withoutIds(block));

/**
 * Dışarıda değiştirilen yazıyı sayfaya işler. Değişmeyen bloklar olduğu gibi kalır; böylece
 * Markdown'da karşılığı olmayan renk, kenar notu, veritabanı gibi şeyler kaybolmaz.
 */
export function mergeBlocks(original: readonly StoredBlock[], keys: readonly string[][], incoming: StoredBlock[]): StoredBlock[] {
  const wanted = incoming.map(keyOf);
  const merged: StoredBlock[] = [];
  let [from, at] = [0, 0];
  /** İki değişmeyen yerin arası: aynı türden aynı sayıda blok varsa yalnız yazıları değişmiştir. */
  const between = (toOriginal: number, toIncoming: number) => {
    const next = incoming.slice(at, toIncoming);
    const old = original.slice(from, toOriginal).map((block, i) => ({ block, silent: !keys[from + i]!.length }));
    const written = old.filter(({ silent }) => !silent);
    const paired = written.length === next.length && written.every(({ block }, i) => block.type === next[i]!.type);
    if (!paired) return void merged.push(...next, ...old.flatMap(({ block, silent }) => (silent ? [block] : [])));
    let turn = 0;
    for (const { block, silent } of old) {
      // Boş satır gibi Markdown'da görünmeyen blok yerinde kalır.
      if (silent) {
        merged.push(block);
        continue;
      }
      const fresh = next[turn++]!;
      const { done: _, level: __, ...props } = block.props ?? {};
      const all = { ...props, ...fresh.props };
      merged.push({ ...fresh, id: block.id, ...(Object.keys(all).length && { props: all }) });
    }
  };
  for (let i = 0; i < original.length; i++) {
    const own = keys[i]!;
    if (!own.length) continue;
    let found = at;
    while (found + own.length <= wanted.length && !own.every((key, k) => wanted[found + k] === key)) found++;
    if (found + own.length > wanted.length) continue;
    // Çok ileride rastlanan benzer satır, aradakilerin hepsini silinmiş saydırmasın.
    const later = original.slice(i + 1).some((_, k) => keys[i + 1 + k]!.length && keys[i + 1 + k]!.every((key, n) => wanted[at + n] === key));
    if (found > at && later) continue;
    between(i, found);
    merged.push(original[i]!);
    from = i + 1;
    at = found + own.length;
  }
  between(original.length, incoming.length);
  return merged;
}

export class Mirror {
  private state: State | undefined;
  private running: Promise<Report> | undefined;
  /** Uygulama açıldıktan sonraki ilk eşitlemede her sayfa yeniden yazılıp karşılaştırılır. */
  private fresh = true;

  constructor(
    private readonly space: Workspace,
    private readonly commands: Commands,
    private readonly disk: Disk,
    /** İçeriği değiştirir; açık editör de yenilenir. */
    private readonly replace: (id: string, content: Json) => Promise<void>,
    private readonly names: () => MirrorNames,
  ) {}

  async open(): Promise<string | undefined> {
    const found = (await this.disk.load()) as unknown as State | null;
    this.state = found?.v === 1 && typeof found.folder === "string" ? found : undefined;
    return this.state?.folder;
  }
  get folder() {
    return this.state?.folder;
  }
  async start(folder: string) {
    this.state = { v: 1, folder, pages: {}, files: {} };
    this.fresh = true;
    await this.save();
  }
  /** Eşitlemeyi bırakır; iki taraftaki notlar da kalır. */
  async stop() {
    await this.running?.catch(() => {});
    this.state = undefined;
    await this.disk.save(null);
  }
  /** Kaybolan dosyaları silinmiş saymadan yeniden yazar. */
  async rewrite(): Promise<Report> {
    await this.running?.catch(() => {});
    if (this.state) this.state.pages = {};
    this.fresh = true;
    return this.sync();
  }
  sync(): Promise<Report> {
    this.running ??= this.work()
      .finally(async () => {
        // Yarıda kalsa da açılan sayfaların hangi dosyadan geldiği unutulmaz; yoksa ikinci kez alınırlardı.
        if (this.state) await this.save();
      })
      .finally(() => (this.running = undefined));
    return this.running;
  }
  private save() {
    return this.disk.save(this.state as unknown as Json);
  }

  /** Her sayfanın klasördeki yeri. Bilinen yer, ad ve üst sayfa değişmedikçe değişmez. */
  private places(state: State, taken: ReadonlySet<string>): Map<string, string> {
    const { untitled, files } = this.names();
    const paths = new Map<string, string>();
    const used = new Set([files.toLowerCase()]);
    const visit = (parent: string | null, folder: string) => {
      const pages = this.space.children(parent);
      const base = (page: Page) => folder + fileName(page.title, untitled);
      const waiting: Page[] = [];
      for (const page of pages) {
        const old = state.pages[page.id] && stemOf(state.pages[page.id]!.path);
        const fits = old?.startsWith(base(page)) && /^( \d+)?$/.test(old.slice(base(page).length)) && !used.has(old.toLowerCase());
        if (fits) {
          used.add(old!.toLowerCase());
          paths.set(page.id, old!);
        } else waiting.push(page);
      }
      for (const page of waiting) {
        for (let n = 1; ; n++) {
          const stem = `${base(page)}${n > 1 ? ` ${n}` : ""}`;
          // Klasörde kimin olduğu bilinmeyen dosyanın üstüne yazılmaz.
          if (used.has(stem.toLowerCase()) || taken.has(stem.toLowerCase())) continue;
          used.add(stem.toLowerCase());
          paths.set(page.id, stem);
          break;
        }
      }
      for (const page of pages) visit(page.id, `${paths.get(page.id)!}/`);
    };
    visit(null, "");
    return paths;
  }

  private linksFor(state: State, path: string, missed: Map<string, string>): MarkdownLinks {
    const byPath = new Map(Object.entries(state.pages).map(([id, known]) => [known.path.toLowerCase(), id]));
    const byFile = new Map(Object.entries(state.files).map(([id, place]) => [place.toLowerCase(), { id, name: nameOf(place) }]));
    const full = (href: string) => {
      const parts = folderOf(path).split("/").filter(Boolean);
      let clean = href.split(/[?#]/)[0]!;
      try {
        clean = decodeURIComponent(clean);
      } catch {
        // Yüzdeli yazılmamış adres olduğu gibi aranır.
      }
      for (const part of clean.normalize("NFC").split("/")) {
        if (part === "..") parts.pop();
        else if (part && part !== ".") parts.push(part);
      }
      return parts.join("/");
    };
    return {
      to: (href) => {
        if (/^[a-z][\w+.-]*:/i.test(href) || href.startsWith("#")) return undefined;
        const at = full(href);
        const page = byPath.get(at.toLowerCase());
        if (page && this.space.page(page)) return { page, title: this.space.page(page)!.title || this.names().untitled };
        const file = byFile.get(at.toLowerCase());
        if (file) return { file: file.id, name: file.name, size: 0 };
        if (/\.(png|jpe?g|gif|webp|svg|heic|pdf|mp4|mov|mp3|m4a|wav)$/i.test(at)) missed.set(at, nameOf(at));
        return undefined;
      },
      lost: () => {},
    };
  }

  /** Dosyayı okur; klasöre yeni konmuş resim ve ekleri saklar. */
  private async take(state: State, path: string, text: string): Promise<{ title?: string; blocks: StoredBlock[] }> {
    const missed = new Map<string, string>();
    let { blocks } = readMarkdown(text, this.linksFor(state, path, missed));
    for (const [at, name] of missed) {
      try {
        const { id } = await this.disk.addFile(new File([await this.disk.file(state.folder, at)], name));
        state.files[id] ??= at;
      } catch (error) {
        console.error("Klasördeki ek alınamadı", error);
      }
    }
    if (missed.size) blocks = readMarkdown(text, this.linksFor(state, path, new Map())).blocks;
    const [first, ...rest] = blocks;
    if (first?.type !== "heading" || first.props?.level !== 1) return { blocks };
    // Yazarken sayfanın adı en büyük başlık olur, öbürleri bir düzey iner.
    return { title: plain(first.content), blocks: rest.map((block) => (block.type === "heading" ? { ...block, props: { ...block.props, level: Math.max(1, Number(block.props?.level) - 1) } } : block)) };
  }

  private async work(): Promise<Report> {
    const { state, space, commands, disk } = this;
    const report: Report = { written: 0, taken: 0, added: 0, trashed: 0, conflicts: [] };
    if (!state) return report;
    const names = this.names();
    const { folder } = state;
    await space.saver.flush();
    let listed: Entry[];
    try {
      listed = await disk.list(folder);
    } catch (error) {
      console.error("Ayna klasörü okunamadı", error);
      throw new MirrorStopped("folder");
    }
    const entries = new Map(listed.filter(({ path }) => !path.toLowerCase().startsWith(`${names.files.toLowerCase()}/`)).map((entry) => [entry.path.toLowerCase(), entry]));
    const owned = new Set(Object.values(state.pages).map(({ path }) => path.toLowerCase()));
    const texts = new Map<string, string>();
    const read = async (path: string) => {
      const known = texts.get(path);
      if (known !== undefined) return known;
      const text = await disk.read(folder, path);
      texts.set(path, text);
      return text;
    };
    const strangers = new Map([...entries.values()].filter(({ path }) => !owned.has(path.toLowerCase())).map((entry) => [entry.path, entry]));

    // Dışarıda adı ya da yeri değişen dosya, kaybolan bir dosyayla aynı yazıyı taşır.
    const missing = Object.entries(state.pages).filter(([id, { path }]) => space.isLive(id) && !entries.has(path.toLowerCase()));
    const bySum = new Map<string, string>();
    if (missing.length) for (const path of strangers.keys()) bySum.set(digest(await read(path)), path);
    const gone: string[] = [];
    for (const [id, known] of missing) {
      const now = bySum.get(known.file);
      if (!now) {
        gone.push(id);
        continue;
      }
      bySum.delete(known.file);
      strangers.delete(now);
      const [before, after] = [stemOf(known.path), stemOf(now)];
      if (nameOf(before) !== nameOf(after)) commands.renamePage(id, nameOf(after));
      if (folderOf(before) !== folderOf(after)) {
        const parent = folderOf(after) ? this.pageAt(state, folderOf(after)) : null;
        const inside = parent && space.isInside(parent, id);
        if (parent !== undefined && !inside) commands.movePage(id, parent, space.children(parent).length);
      }
      Object.assign(known, { path: now, ...pick(entries.get(now.toLowerCase())!) });
    }
    const alive = Object.keys(state.pages).filter((id) => space.isLive(id)).length;
    if (gone.length >= 2 && gone.length > alive / 2) throw new MirrorStopped("missing");

    // Önce klasörde değişenler sayfalara işlenir, sonra sayfalar klasöre yazılır.
    const changedFiles = new Map<string, string>();
    for (const [id, known] of Object.entries(state.pages)) {
      const entry = entries.get(known.path.toLowerCase());
      if (!entry || (entry.changed === known.changed && entry.size === known.size)) continue;
      const text = await read(entry.path);
      if (digest(text) !== known.file) changedFiles.set(id, text);
      else Object.assign(known, pick(entry));
    }
    const stamp = (page: Page) => (page.kind === "database" ? space.children(page.id).reduce((latest, row) => Math.max(latest, row.edited_at), page.edited_at) : page.edited_at);
    const strangerStems = new Set([...strangers.keys()].map((path) => stemOf(path).toLowerCase()));
    const render = async (pages: readonly Page[], paths: ReadonlyMap<string, string>) => {
      const fixed: Fixed = { paths, files: new Map(Object.entries(state.files)), parts: new Map() };
      const { texts: made } = await toMarkdown(space, pages, names, fixed);
      for (const [id, path] of fixed.files) state.files[id] ??= path;
      return { made: new Map(made.map(({ path, text }) => [path, text])), parts: fixed.parts };
    };

    // Ayna yeniden kurulduğunda, klasörde zaten duran aynı not ikinci kez alınmaz.
    if (strangers.size) {
      const ideal = this.places(state, new Set());
      const twins = space.livePages().filter(({ id }) => !state.pages[id] && ideal.has(id) && strangerStems.has(ideal.get(id)!.toLowerCase()));
      const { made } = twins.length ? await render(twins, ideal) : { made: new Map<string, string>() };
      for (const { id } of twins) {
        const path = `${ideal.get(id)!}.md`;
        const text = strangers.has(path) ? await read(path) : undefined;
        if (text === undefined || made.get(path) !== text) continue;
        state.pages[id] = { path, page: digest(text), file: digest(text), edited: 0, ...pick(strangers.get(path)!) };
        strangers.delete(path);
        strangerStems.delete(ideal.get(id)!.toLowerCase());
      }
    }

    // Silinen sayfanın değişmemiş dosyası çöpe gider; değişmişse yeni sayfa olarak geri gelir.
    for (const [id, known] of Object.entries(state.pages)) {
      if (space.isLive(id)) continue;
      const entry = entries.get(known.path.toLowerCase());
      if (entry && !changedFiles.has(id)) {
        if (!(await disk.remove(folder, entry.path))) continue;
      } else if (entry) strangers.set(entry.path, entry);
      delete state.pages[id];
    }

    let paths = this.places(state, strangerStems);
    const isPageChanged = async (id: string) => {
      const page = space.page(id)!;
      const known = state.pages[id]!;
      if (stamp(page) === known.edited) return false;
      const { made } = await render([page], new Map(paths).set(id, stemOf(known.path)));
      return digest(made.get(`${stemOf(known.path)}.md`) ?? "") !== known.page;
    };
    for (const id of gone) {
      // Uygulamada değişmiş sayfa silinmez, dosyası yeniden yazılır.
      if (!(await isPageChanged(id))) {
        if (space.isLive(id)) {
          commands.trashPage(id);
          report.trashed++;
        }
      }
      delete state.pages[id];
    }
    for (const [id, text] of changedFiles) {
      if (!space.isLive(id) || !state.pages[id]) continue;
      const page = space.page(id)!;
      const known = state.pages[id]!;
      const entry = entries.get(known.path.toLowerCase())!;
      const conflict = page.kind !== "page" || page.locked || (await isPageChanged(id));
      const { title, blocks } = await this.take(state, entry.path, text);
      if (conflict) {
        const name = names.conflict(page.title || names.untitled);
        const parent = space.parentOf(page);
        const home = parent !== null && space.page(parent)!.kind === "database" ? null : parent;
        const copy = commands.createPage({ parent: home, title: name });
        if (blocks.length) space.putContent(copy, { v: 1, blocks } as unknown as Json);
        report.conflicts.push(name);
        // Dosya bilinen sayılmaz; aşağıda uygulamadaki hâli yazılır.
        Object.assign(known, { page: "", file: digest(text), ...pick(entry) });
        continue;
      }
      const { parts } = await render([page], paths);
      const content = (await space.content(id)) as unknown as StoredContent | null;
      const links = this.linksFor(state, entry.path, new Map());
      const keys = (parts.get(id) ?? []).map((part) => (part ? readMarkdown(part, links).blocks.map((block) => (block.type === "heading" ? { ...block, props: { ...block.props, level: Math.max(1, Number(block.props?.level) - 1) } } : block)).map(keyOf) : []));
      const merged = mergeBlocks(content?.blocks ?? [], keys, blocks);
      if (title && fold(title) !== fold(page.title || names.untitled)) commands.renamePage(id, title);
      await space.keepVersion(id);
      await this.replace(id, { v: 1, blocks: merged } as unknown as Json);
      Object.assign(known, { file: digest(text), ...pick(entry), page: "?" });
      report.taken++;
    }
    await space.saver.flush();

    // Klasöre konan yeni dosyalar; üst klasörler önce.
    paths = this.places(state, strangerStems);
    for (const { path } of [...strangers.values()].sort((a, b) => a.path.length - b.path.length)) {
      const text = await read(path);
      const parent = this.folderPage(state, folderOf(path));
      const id = commands.createPage({ parent, title: nameOf(stemOf(path)) });
      state.pages[id] = { path, page: "?", file: digest(text), edited: 0, ...pick(entries.get(path.toLowerCase())!) };
      report.added++;
    }
    // Yeni sayfaların birbirine bağlantıları bulunsun diye yazıları hepsi açıldıktan sonra okunur.
    for (const { path } of strangers.values()) {
      const id = Object.keys(state.pages).find((key) => state.pages[key]!.path === path && state.pages[key]!.page === "?");
      if (!id) continue;
      const { title, blocks } = await this.take(state, path, await read(path));
      const heading: StoredBlock[] = title && fold(title) !== fold(space.page(id)!.title) ? [{ id: crypto.randomUUID().slice(0, 8), type: "heading", props: { level: 1 }, content: [{ text: title }] }] : [];
      const all = [...heading, ...blocks];
      if (all.length) space.putContent(id, { v: 1, blocks: all } as unknown as Json);
    }

    paths = this.places(state, new Set());
    const live = space.livePages().filter(({ id }) => paths.has(id));
    // Bir sayfanın yeri değişince ona bağlantı veren dosyalar da değişir.
    const moved = live.some(({ id }) => !state.pages[id] || stemOf(state.pages[id]!.path) !== paths.get(id));
    const wanted = this.fresh || moved ? live : live.filter((page) => state.pages[page.id]!.edited !== stamp(page) || ["", "?"].includes(state.pages[page.id]!.page));
    const before = new Set(Object.keys(state.files));
    const { made } = await render(wanted, paths);
    for (const [id, path] of Object.entries(state.files)) {
      if (this.fresh || !before.has(id)) await disk.attach(folder, path, id).catch((error) => console.error("Ek aynaya yazılamadı", error));
    }
    const leaving: string[] = [];
    for (const page of wanted) {
      const path = `${paths.get(page.id)!}.md`;
      const text = made.get(path)!;
      made.delete(path);
      const known = state.pages[page.id];
      const sum = digest(text);
      const edited = stamp(page);
      const inPlace = known?.path === path;
      // Dışarıda yazılmış dosyanın biçimi, sayfa değişmedikçe bozulmaz.
      if (known && inPlace && (known.page === sum || known.page === "?")) {
        Object.assign(known, { page: sum, edited });
        continue;
      }
      const entry = await disk.write(folder, path, text);
      if (known && !inPlace && known.path.toLowerCase() !== path.toLowerCase()) leaving.push(known.path);
      state.pages[page.id] = { path, page: sum, file: sum, edited, ...pick(entry) };
      report.written++;
    }
    // Çizimlerin resimleri.
    for (const [path, text] of made) if (this.fresh || moved || !path.endsWith(".md")) await disk.write(folder, path, text);
    const now = new Set(Object.values(state.pages).map(({ path }) => path.toLowerCase()));
    for (const path of leaving) if (!now.has(path.toLowerCase())) await disk.remove(folder, path);
    this.fresh = false;
    return report;
  }

  private pageAt(state: State, stem: string): string | undefined {
    return Object.keys(state.pages).find((id) => stemOf(state.pages[id]!.path).toLowerCase() === stem.toLowerCase() && this.space.isLive(id));
  }
  /** Klasörün sayfası; yoksa açılır. */
  private folderPage(state: State, folder: string): string | null {
    if (!folder) return null;
    const known = this.pageAt(state, folder);
    if (known) return known;
    const parent = this.folderPage(state, folderOf(folder));
    const id = this.commands.createPage({ parent, title: nameOf(folder) });
    // Dosyası henüz yok; sonda yazılır.
    state.pages[id] = { path: `${folder}.md`, page: "", file: "", edited: 0, changed: 0, size: 0 };
    return id;
  }
}

const pick = ({ changed, size }: Entry) => ({ changed, size });
