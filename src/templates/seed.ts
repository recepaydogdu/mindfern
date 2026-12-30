import { type StoredContent, readPageLink, pageLink } from "../editor/format";
import { DATABASE, readFields } from "../database/model";
import { isFileId } from "../store/look";
import { withoutSample } from "../samples/mark";
import type { Json, Page } from "../store/types";
import { SYNCED, type Workspace } from "../store/workspace";
import { withoutExam } from "../study/exam";

/** Şablonun bir sayfası. Kimliği yalnız şablonun içinde geçerlidir; açılırken yenisini alır. */
export type SeedPage = Pick<Page, "id" | "kind" | "title" | "icon" | "cover" | "parent" | "position" | "props" | "fields" | "views" | "style" | "template"> & Partial<Pick<Page, "created_at" | "edited_at" | "pinned" | "locked">> & { content: Json };
/** Kendi sayfaları, veritabanları ve yazılarıyla taşınabilen şablon. İlk sayfa şablonun kendisidir. */
export interface Seed {
  pages: SeedPage[];
}

const isObject = (value: unknown): value is Record<string, Json> => typeof value === "object" && value !== null && !Array.isArray(value);
const visit = (value: Json, see: (item: Record<string, Json>) => void): void => {
  if (Array.isArray(value)) return value.forEach((item) => visit(item, see));
  if (!isObject(value)) return;
  see(value);
  Object.values(value).forEach((item) => visit(item, see));
};

/** Kimlikleri ve sayfa bağlantılarını her yerde yenileriyle değiştirir. */
export function swapIds(value: Json, ids: ReadonlyMap<string, string>): Json {
  if (typeof value === "string") {
    const linked = value.startsWith("mindfern:") ? readPageLink(value) : undefined;
    return ids.get(value) ?? (linked && ids.has(linked.page) ? pageLink(ids.get(linked.page)!, linked.block) : value);
  }
  if (Array.isArray(value)) return value.map((item) => swapIds(item, ids));
  if (!isObject(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, swapIds(item, ids)]));
}

/** Kenar notları sayfaya aittir; şablona geçmez. */
const withoutNotes = (value: Json): Json => {
  if (Array.isArray(value)) return value.map(withoutNotes);
  if (!isObject(value)) return value;
  const { note, ...rest } = value;
  return Object.fromEntries(Object.entries(typeof value.text === "string" ? rest : value).map(([name, item]) => [name, withoutNotes(item)]));
};

/** Sayfayı içindekilerle birlikte şablona çevirir. Eşzamanlı bloklar da kopyalanır; şablon aslına bağlı kalmaz. */
export async function seedOf(space: Workspace, id: string, below = space.below(id)): Promise<Seed> {
  const root = space.page(id);
  if (!root) throw new Error("Sayfa bulunamadı");
  const pages = [root, ...below];
  const known = new Set(pages.map((page) => page.id));
  const made: SeedPage[] = [];
  for (let i = 0; i < pages.length; i++) {
    const { kind, title, icon, cover, parent, position, props, fields, views, style, template } = pages[i]!;
    const content = await space.content(pages[i]!.id);
    if (content) {
      visit(content, ({ type, props }) => {
        const shared = type === SYNCED && isObject(props) && typeof props.page === "string" ? space.page(props.page) : undefined;
        if (!shared || known.has(shared.id)) return;
        known.add(shared.id);
        pages.push(shared);
      });
    }
    const top = i === 0;
    made.push({
      id: pages[i]!.id, kind, title, icon, cover, position, views, style: withoutSample(style),
      parent: top || kind === SYNCED ? null : parent,
      // Günlük sayfanın günü ya da satırın değerleri şablona ait değildir.
      props: top ? null : withoutExam(props),
      fields: kind === DATABASE ? (readFields(fields).filter(({ mirror, to }) => !mirror || (to && known.has(to))) as unknown as Json) : fields,
      template: !top && template,
      content: content && withoutNotes(content),
    });
  }
  return { pages: made };
}

/** Yeni sayfaların ve günlük sayfanın başladığı şablonlar, ayarlarda. */
export const PAGE_TEMPLATE = "pageTemplate";
export const DAILY_TEMPLATE = "dailyTemplate";
/** Ayarda seçilen şablon; silindiyse `undefined`. */
export function ownTemplate(space: Workspace, setting: string): string | undefined {
  const id = space.setting(setting);
  return typeof id === "string" && space.templates().some((page) => page.id === id) ? id : undefined;
}

const FORMAT = "mindfern-template";
const MOST_PAGES = 5000;
const FILES = new Set(["image", "video", "audio", "file"]);

/** Dosyaya yazılacak hâli. Ekler ve kişiler konmaz. */
export function writeSeed({ pages }: Seed): string {
  const clean = (value: Json): Json => {
    if (Array.isArray(value)) return value.filter((item) => !(isObject(item) && FILES.has(item.type as string) && isObject(item.props) && isFileId(item.props.file))).map(clean);
    return isObject(value) ? Object.fromEntries(Object.entries(value).map(([name, item]) => [name, clean(item)])) : value;
  };
  const noFile = (value: Json) => (isObject(value) && "file" in value ? null : value);
  const people = new Set<string>();
  const shared = pages.map((page) => {
    if (page.kind !== DATABASE) return page;
    const fields = readFields(page.fields).map((field) => {
      if (field.type === "person" || field.type === "files") people.add(field.id);
      return field.type === "person" ? { ...field, options: [] } : field;
    });
    return { ...page, fields: fields as unknown as Json };
  });
  return JSON.stringify({
    format: FORMAT,
    v: 1,
    pages: shared.map((page) => ({
      ...page,
      icon: noFile(page.icon),
      cover: noFile(page.cover),
      props: isObject(page.props) ? Object.fromEntries(Object.entries(page.props).filter(([field]) => !people.has(field))) : page.props,
      content: clean(page.content),
    })),
  });
}

/** Şablon dosyasını okur; tanınmayan ya da bozuk dosyada `undefined`. */
export function readSeed(source: string): Seed | undefined {
  let file: unknown;
  try {
    file = JSON.parse(source);
  } catch {
    return undefined;
  }
  const { format, v, pages } = (file ?? {}) as Record<string, unknown>;
  if (format !== FORMAT || v !== 1 || !Array.isArray(pages) || !pages.length || pages.length > MOST_PAGES) return undefined;
  const ids = new Set<string>();
  const read: SeedPage[] = [];
  for (const raw of pages as Json[]) {
    if (!isObject(raw)) return undefined;
    const { id, kind, title, position, parent = null, content = null } = raw;
    if (typeof id !== "string" || !id || ids.has(id) || typeof kind !== "string" || typeof title !== "string") return undefined;
    // Üst sayfa hep daha önce gelir; böylece ağaçta döngü oluşamaz.
    if (parent !== null && (typeof parent !== "string" || !ids.has(parent))) return undefined;
    if (read.length ? parent === null && kind !== SYNCED : parent !== null || kind === SYNCED) return undefined;
    if (content !== null && !isObject(content)) return undefined;
    ids.add(id);
    read.push({
      id, kind, title, parent, content,
      position: typeof position === "string" && /^[A-Za-z][0-9A-Za-z]*$/.test(position) ? position : "a0",
      icon: raw.icon ?? null, cover: raw.cover ?? null, props: raw.props ?? null, fields: raw.fields ?? null, views: raw.views ?? null, style: raw.style ?? null,
      template: raw.template === true,
    });
  }
  return { pages: read };
}

export const hasBlocks = (content: Json): content is Json & StoredContent => isObject(content) && Array.isArray(content.blocks);
