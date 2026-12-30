import { generateNKeysBetween } from "fractional-indexing";
import { BOARD, type Item, SHAPES, SIZES, toStoredBoard } from "../board/model";
import { DATABASE, type Field, FIELD_TYPES, type Filter, isDay, type NumberFormat, type Repeat, type RollupHow, UNDER, type View, VIEW_TYPES } from "../database/model";
import { dayId } from "../editor/dates";
import { type EditorBlock, pageLink, type StoredBlock, type StoredInline, toStored } from "../editor/format";
import { INK, type Paper, type Pen, type Stroke, toStoredInk, WIDTH } from "../ink/model";
import { closeFormula, typedCell } from "../sheet/edit";
import { type Cell, type CellStyle, newSheet, putCells, SHEET, type Sheet, toStoredSheets } from "../sheet/model";
import { colIndex, type Spot } from "../sheet/ref";
import type { Format } from "../sheet/value";
import { MAX_FILE_SIZE, MAX_TEXT } from "../store/backend";
import { TAG_COLORS, type TagColor } from "../store/look";
import type { Json, Note } from "../store/types";
import { SYNCED } from "../store/workspace";
import { type Progress, readStudy } from "../study/cards";
import type { SeedPage } from "../templates/seed";
import { fold } from "../ui/Menu";
import { PAGE_ICONS } from "../ui/icons";
import { dataFile, type Haul, plain } from "./haul";
import { readFormula } from "./office/xlsx";
import { decodeText, type Source } from "./zip";

/**
 * Not uygulaması yedeği: bütün sayfaların tek JSON dosyasında durduğu zip ya da dosyanın kendisi.
 * Adından değil, içindekilerin biçiminden tanınır. Dosya yalnız okunur.
 */
export const APP_BACKUP = /^[^/]+\/backup\.json$/;
const VERSION = 1;
const LARGEST = Math.min(500 * 1024 * 1024, MAX_TEXT);

type Bag = Record<string, unknown>;
const bag = (value: unknown): Bag => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Bag) : {});
const bags = (value: unknown): Bag[] => (Array.isArray(value) ? value.map(bag) : []);
const text = (value: unknown): string => (typeof value === "string" ? value : "");
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
const number = (value: unknown, fallback = 0): number => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

export interface AppBackup {
  app: "notes";
  version: number;
  pages: unknown[];
}
export const isAppBackup = (value: unknown): value is AppBackup => {
  const { app, version, pages } = bag(value);
  return app === "notes" && typeof version === "number" && Array.isArray(pages);
};
/** Dosyanın içindeki yedek; değilse `undefined`. */
export async function appBackupIn(source: Source): Promise<AppBackup | undefined> {
  if (source.size > LARGEST) return undefined;
  try {
    const value: unknown = JSON.parse(decodeText(await source.read()));
    return isAppBackup(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

const COLORS: Record<string, TagColor> = { violet: "purple", yellow: "amber", brown: "orange" };
const colorOf = (value: unknown): TagColor | undefined => COLORS[text(value)] ?? TAG_COLORS.find((name) => name === value);

/** Yedekteki simge adı → bizimki. Çizimler aynı açık lisanslı kitaplıktan. */
const ICONS = new Map<string, string>([
  ...Object.entries(PAGE_ICONS).map(([name, [Icon]]): [string, string] => [(Icon.displayName ?? "").replace(/Icon$/, "").replace(/(?!^)(?=[A-Z])/g, "-").toLowerCase(), name]),
  ["house-line", "home"],
  ["airplane-tilt", "plane"],
  ["music-notes", "music"],
  ["calendar", "calendar"],
]);

const FORMATS: Record<string, NumberFormat> = { comma: "grouped", percent: "percent", TRY: "try", USD: "usd", EUR: "eur", GBP: "gbp", bar: "bar", stars: "stars" };
const CELL_FORMATS: Record<string, Format> = { int: "int", dec2: "two", comma: "group", percent: "percent", TRY: "try", USD: "usd", EUR: "eur", GBP: "gbp", date: "date", text: "text" };
const HOWS: Record<string, RollupHow> = { avg: "average", percentDone: "percent", show: "show", count: "count", sum: "sum", min: "min", max: "max" };
const SUMS: Record<string, string> = { avg: "average", percentChecked: "checkedPercent" };
const PENS: Record<string, Pen> = { ball: "ballpoint", fountain: "fountain", pencil: "pencil", marker: "highlighter" };
const PAPERS: Record<string, Paper> = { plain: "plain", ruled: "lined", grid: "grid", dot: "dots" };
/** El yazısı kâğıtlarının genişliği. */
const PAPER_WIDTH = 820;
const REPEATS: Record<string, Repeat> = { day: { every: 1, unit: "day" }, weekday: { every: 1, unit: "weekday" }, week: { every: 1, unit: "week" }, month: { every: 1, unit: "month" }, year: { every: 1, unit: "year" } };
const BLOCKS: Record<string, string> = { columns: "columnList", toc: "contents", voice: "audio" };
const KNOWN = new Set([
  "paragraph", "heading", "bulletListItem", "numberedListItem", "checkListItem", "toggleListItem", "quote", "callout", "columnList", "column", "divider", "contents", "table", "codeBlock", "math",
  "page", "synced", "database", "ink", "image", "video", "audio", "file", "embed", "bookmark", "button",
]);
const ACTIONS: Record<string, string> = { row: "row", tpl: "template", open: "page", day: "today", url: "web" };

const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** Çizginin noktaları sıkıştırılmış yazıdır: her değer öncekinden farkıyla, beşer bitlik parçalarla durur. */
export function readPoints(packed: string): number[] {
  const points: number[] = [];
  const last = [0, 0, 0];
  let [value, scale] = [0, 1];
  for (const char of packed) {
    const digit = DIGITS.indexOf(char);
    if (digit < 0) return [];
    value += (digit & 31) * scale;
    if (digit > 31) {
      scale *= 32;
      continue;
    }
    const axis = points.length % 3;
    last[axis]! += value % 2 ? -(value + 1) / 2 : value / 2;
    points.push(last[axis]! / (axis === 2 ? 40 : 10));
    [value, scale] = [0, 1];
  }
  return points.slice(0, points.length - (points.length % 3));
}
const pointsOf = ({ pts, q }: Bag): number[] => (Array.isArray(pts) ? pts.map((value) => number(value)).slice(0, pts.length - (pts.length % 3)) : readPoints(text(q)));

export async function readAppBackup(backup: AppBackup, box: string | undefined, sources: readonly Source[], haul: Haul, language: string): Promise<void> {
  const label = (path: string) => (box === undefined ? path : `${box}/${path}`);
  const inside = sources.find(({ path }) => APP_BACKUP.test(path))?.path ?? "backup.json";
  if (backup.version !== VERSION) {
    haul.skip(label(box === undefined ? sources[0]!.path : inside), "version");
    return;
  }
  const { pages: rawPages, comments, settings } = backup as unknown as Bag;
  const all = new Map(bags(rawPages).flatMap((page) => (text(page.id) ? [[text(page.id), page] as const] : [])));
  const nameOf = (page: Bag) => text(page.title).trim() || text(page.id);
  /** Çöpteki sayfanın altındakiler de çöptedir. */
  const trashed = (page: Bag): boolean => {
    const seen = new Set<Bag>();
    for (let each: Bag | undefined = page; each && !seen.has(each); each = all.get(text(each.parent))) {
      if (each.trashed) return true;
      seen.add(each);
    }
    return false;
  };
  const live = [...all.values()].filter((page) => {
    if (!trashed(page)) return true;
    if (page.trashed) haul.skip(nameOf(page), "trashed");
    return false;
  });
  const ids = new Map(live.map((page) => [text(page.id), crypto.randomUUID() as string]));
  const kinds = new Map(live.map((page) => [text(page.id), kindOf(page)]));
  // Eşzamanlı içerik, onu gösteren bloktan anlaşılır; yalnız öyle gösterilen iç sayfalar ayrılır.
  const see = (blocks: Bag[]) => {
    for (const { type, props, children } of blocks) {
      const page = text(bag(props).page);
      if (type === "synced" && kinds.get(page) === "page") kinds.set(page, SYNCED);
      see(bags(children));
    }
  };
  for (const page of live) see(bags(page.content));

  const listed = await readList(sources);
  const used = new Set<Source>();
  const byPath = new Map(sources.map((source) => [source.path, source]));
  /** Ekin aktarma boyunca geçerli kimliği. */
  const fileOf = (ref: unknown, name = ""): string | undefined => {
    const address = text(ref);
    if (address.startsWith("data:")) {
      const found = dataFile(address, haul);
      return found && "file" in found ? found.file : undefined;
    }
    if (!address.startsWith("note-file:")) return undefined;
    const id = address.slice("note-file:".length);
    const own = listed.get(id);
    const source = own && byPath.get(own.path);
    if (!source) {
      haul.skip(name || own?.name || id, "missing");
      return undefined;
    }
    used.add(source);
    if (source.size > MAX_FILE_SIZE) {
      haul.skip(label(source.path), "tooBig", "file");
      return undefined;
    }
    return haul.attach({ ...source, path: label(source.path) }, own.name || name || undefined);
  };
  const iconOf = (value: unknown): Json => {
    const icon = text(value);
    if (icon.startsWith("e:")) return { emoji: icon.slice(2) };
    if (icon.startsWith("i:")) {
      const [, name = "", hue] = icon.split(":");
      return { name: ICONS.get(name) ?? "file", color: colorOf(hue) ?? "gray" };
    }
    const file = icon.startsWith("f:") && fileOf(icon.slice(2));
    if (file) return { file };
    return icon && !/^[a-z]:/.test(icon) ? { emoji: icon } : null;
  };
  const coverOf = (page: Bag): Json => {
    const cover = text(page.cover);
    if (cover.startsWith("g:")) {
      const [, seed, first, second] = cover.split(":");
      return { seed: Number(seed) || 0, first: colorOf(first) ?? "green", second: colorOf(second) ?? "teal" };
    }
    const file = cover.startsWith("f:") && fileOf(cover.slice(2));
    if (file) return { file };
    // İnternetteki kapağın kendisi yedekte yoktur.
    if (cover.startsWith("u:")) haul.skip(`${nameOf(page)}: ${cover.slice(2)}`, "missing");
    return null;
  };

  /** Yedeğin satır içi parçaları editör kitaplığının biçimindedir; bizim dönüştürücümüz okuyabilsin diye adları değişir. */
  const inline = (value: unknown, voices: ReadonlyMap<string, string>): unknown[] => {
    if (typeof value === "string") return value ? [{ type: "text", text: value, styles: {} }] : [];
    return bags(value).flatMap((item): unknown[] => {
      const props = bag(item.props);
      if (item.type === "mention") {
        const page = ids.get(text(props.page));
        return page ? [{ type: "pageLink", props: { page } }] : text(props.title) ? [{ type: "text", text: text(props.title), styles: {} }] : [];
      }
      if (item.type === "date") return isDay(props.date) ? [{ type: "date", props: { date: props.date } }] : text(props.date) ? [{ type: "text", text: text(props.date), styles: {} }] : [];
      if (item.type === "link") {
        const [content, href] = [inline(item.content, voices), linkOf(text(item.href), voices)];
        return href ? [{ type: "link", href, content }] : content;
      }
      if (typeof item.text !== "string") return [];
      const { textColor, backgroundColor, ...styles } = bag(item.styles);
      return [{ type: "text", text: item.text, styles: { ...styles, textColor: colorOf(textColor), backgroundColor: colorOf(backgroundColor) } }];
    });
  };
  const linkOf = (href: string, voices: ReadonlyMap<string, string>): string | undefined => {
    const [, page, block] = /^notes:\/\/page\/([\w-]+)(?:#([\w-]+))?/.exec(href) ?? [];
    if (page) return ids.has(page) ? pageLink(ids.get(page)!, block) : undefined;
    const [, voice, seconds] = /\/ses\/([\w-]+)\?t=(\d+)$/.exec(href) ?? [];
    if (voice) return voices.has(voice) ? `mindfern://time/${voices.get(voice)}/${seconds}` : undefined;
    return href || undefined;
  };

  const readBlocks = (page: Bag): StoredBlock[] => {
    const voices = new Map<string, string>();
    const listen = (blocks: Bag[]) => {
      for (const { id, type, props, children } of blocks) {
        if (type === "voice") voices.set(text(bag(props).url).replace("note-file:", ""), text(id));
        listen(bags(children));
      }
    };
    listen(bags(page.content));
    const lost = (what: string) => haul.skip(`${nameOf(page)}: ${what}`, "missing");
    const read = (raw: Bag): EditorBlock[] => {
      const type = BLOCKS[text(raw.type)] ?? text(raw.type);
      const old = bag(raw.props);
      const children = bags(raw.children).flatMap(read);
      const made = (props: Bag = {}, as = type): EditorBlock[] => [
        { id: text(raw.id) || crypto.randomUUID(), type: as, props: { textColor: colorOf(old.textColor), backgroundColor: colorOf(old.backgroundColor), textAlignment: text(old.textAlignment) || undefined, ...props }, children },
      ];
      const words = () => inline(raw.content, voices);
      const written = (props: Bag = {}, as = type) => made(props, as).map((block) => ({ ...block, content: words() }));
      const line = (content: string) => (content ? made({}, "paragraph").map((block) => ({ ...block, content: [{ type: "text", text: content, styles: {} }] })) : children);
      if (!KNOWN.has(type)) {
        haul.skip(`${nameOf(page)}: ${text(raw.type)}`, "type");
        return typeof raw.content === "string" || Array.isArray(raw.content) ? written({}, "paragraph") : children;
      }
      switch (type) {
        case "heading":
          return written({ level: Math.max(1, Math.min(3, number(old.level, 1))), isToggleable: old.isToggleable === true });
        case "checkListItem":
          return written({ checked: old.checked === true });
        case "numberedListItem":
          return written({ start: typeof old.start === "number" ? old.start : undefined });
        case "callout": {
          const icon = iconOf(old.icon);
          return written({ icon: icon ? JSON.stringify(icon) : "" });
        }
        case "codeBlock":
          return written({ language: text(old.language) });
        case "columnList":
          // Tek sütunluk düzen bizde yoktur; içi olduğu yerde kalır.
          return children.length > 1 ? made() : children.flatMap((column) => column.children);
        case "table": {
          const { rows, columnWidths, headerRows, headerCols } = bag(raw.content);
          const cells = (Array.isArray(rows) ? rows : []).map((row) =>
            (Array.isArray(bag(row).cells) ? (bag(row).cells as unknown[]) : []).map((cell) => {
              const own = Array.isArray(cell) || typeof cell === "string" ? { content: cell } : bag(cell);
              const look = bag((own as Bag).props);
              return {
                type: "tableCell",
                content: inline(own.content, voices),
                props: { colspan: number(look.colspan, 1), rowspan: number(look.rowspan, 1), textColor: colorOf(look.textColor), backgroundColor: colorOf(look.backgroundColor), textAlignment: text(look.textAlignment) || undefined },
              };
            }),
          );
          if (!cells.length) return children;
          const widths = Array.isArray(columnWidths) ? columnWidths.map((width) => (typeof width === "number" ? width : null)) : cells[0]!.map(() => null);
          const content = { type: "tableContent", columnWidths: widths, headerRows: number(headerRows) || undefined, headerCols: number(headerCols) || undefined, rows: cells.map((row) => ({ cells: row })) };
          return made().map((block) => ({ ...block, content }));
        }
        case "math":
          return made({ tex: text(old.tex) });
        case "page":
        case "synced":
        case "database":
        case "ink": {
          const target = ids.get(text(old.page));
          if (!target) {
            const gone = all.get(text(old.page));
            // Çöpteki sayfa zaten söylendi.
            if (!gone) lost(type);
            return children;
          }
          const kind = kinds.get(text(old.page));
          const fits = type === "page" || (type === "synced" ? kind === SYNCED : type === "ink" ? kind === INK : kind === DATABASE);
          return made({ page: target }, fits ? type : "page");
        }
        case "image":
        case "video":
        case "audio":
        case "file": {
          const own = text(old.url);
          const name = text(old.name) || listed.get(own.replace("note-file:", ""))?.name || "";
          const caption = text(old.caption);
          const file = own && fileOf(own, name);
          if (file) return made({ file, name, ...(type !== "audio" && type !== "file" && { caption }), ...(type === "image" && { width: number(old.previewWidth) }) }).concat(caption && (type === "audio" || type === "file") ? [{ id: crypto.randomUUID(), type: "paragraph", props: {}, content: [{ type: "text", text: caption, styles: {} }], children: [] }] : []);
          // İnternetteki resim indirilmez; adresi yer imi olarak kalır.
          if (/^https?:/.test(own)) return made({ url: own, title: caption || name }, "bookmark");
          return line(caption);
        }
        case "embed":
          return made({ url: text(old.url) });
        case "bookmark":
          return made({ url: text(old.url), title: text(old.title), description: text(old.description), file: fileOf(old.image) ?? "" });
        case "button": {
          const action = ACTIONS[text(old.action)] ?? "";
          const target = ids.get(text(old.target));
          return made({
            label: text(old.label), action, backgroundColor: colorOf(old.hue),
            ...(action === "web" ? { url: text(old.target) } : target && (action === "template" || action === "row" || action === "page") ? { page: target } : {}),
          });
        }
        default:
          return Array.isArray(raw.content) || typeof raw.content === "string" ? written() : made();
      }
    };
    return toStored(bags(page.content).flatMap(read)).blocks;
  };

  const boardOf = (page: Bag): Json => {
    const items = bags(page.board).flatMap((raw): Item[] => {
      const id = text(raw.id) || crypto.randomUUID();
      const [x, y, w, h] = [number(raw.x), number(raw.y), number(raw.w), number(raw.h)];
      const color = colorOf(raw.hue);
      const size = SIZES.find((each) => each === raw.size);
      const shared = { id, ...(color && { color }), ...(text(raw.text) && { text: text(raw.text) }) };
      const place = { x, y, w, h };
      switch (raw.kind) {
        case "line":
          return [{ ...shared, type: "arrow", from: text(raw.a) ? { item: text(raw.a) } : { x, y }, to: text(raw.b) ? { item: text(raw.b) } : { x: x + w, y: y + h } }];
        case "pen": {
          const points = pointsOf(raw).flatMap((value, i) => (i % 3 === 0 ? [value / Math.max(1, w)] : i % 3 === 1 ? [value / Math.max(1, h)] : []));
          return points.length ? [{ ...shared, ...place, type: "draw", points, ...(size && { size }) }] : [];
        }
        case "image": {
          const file = fileOf(raw.url);
          return file ? [{ ...shared, ...place, type: "image", file }] : [];
        }
        case "page": {
          const target = ids.get(text(raw.page));
          return target ? [{ ...shared, ...place, type: "page", page: target }] : [];
        }
        default: {
          const type = raw.kind === "box" ? "rect" : raw.kind === "text" ? "text" : SHAPES.find((shape) => shape === raw.kind);
          if (!type) haul.skip(`${nameOf(page)}: ${text(raw.kind)}`, "type");
          return type ? [{ ...shared, ...place, type, ...(size && { size }) }] : [];
        }
      }
    });
    return toStoredBoard(items);
  };

  const inkOf = (page: Bag): Json => {
    const { paper, h } = bag(page.note);
    const scale = WIDTH / PAPER_WIDTH;
    const strokes = bags(page.board).flatMap((raw): Stroke[] => {
      const points = pointsOf(raw).map((value, i) => (i % 3 === 0 ? (value + number(raw.x)) * scale : i % 3 === 1 ? (value + number(raw.y)) * scale : value));
      if (raw.kind !== "pen" || !points.length) {
        haul.skip(`${nameOf(page)}: ${text(raw.kind)}`, "type");
        return [];
      }
      const own = text(raw.c);
      const color: Stroke["color"] = /^#[0-9a-f]{6}$/i.test(own) ? (own as `#${string}`) : (colorOf(raw.hue) ?? "text");
      return [{ id: text(raw.id) || crypto.randomUUID(), pen: PENS[text(raw.nib)] ?? "ballpoint", color, size: Math.round(number(raw.wd, 3) * scale * 10) / 10, points }];
    });
    return toStoredInk({ strokes, paper: PAPERS[text(paper)] ?? "lined", height: Math.round(number(h, 467) * scale) });
  };

  const sheetsOf = (page: Bag): Json => {
    const tabs = bags(page.sheet);
    const names = new Set(tabs.map(({ name }) => text(name).toLocaleLowerCase()));
    const sheets = tabs.map((raw): Sheet => {
      const cells = Object.entries(bag(raw.cells)).flatMap(([at, value]): [Spot, Cell][] => {
        const place = /^([A-Z]{1,3})([1-9]\d{0,5})$/.exec(at);
        if (!place) return [];
        const { v, b, i, s, al, bg, fg, f } = bag(value);
        const align = { l: "left", c: "center", r: "right" }[text(al)] as CellStyle["a"];
        const [fill, color, format] = [colorOf(bg), colorOf(fg), CELL_FORMATS[text(f)]];
        const style: CellStyle = { ...(format && { n: format }), ...(b ? { b: true } : {}), ...(i ? { i: true } : {}), ...(s ? { x: true } : {}), ...(align && { a: align }), ...(color && { color }), ...(fill && { fill }) };
        const own: Cell = Object.keys(style).length ? { s: style } : {};
        const typed = text(v);
        // Formüller dosyada İngilizce durur.
        const cell = /^=./s.test(typed) ? { ...own, f: closeFormula(readFormula(typed.slice(1), names, language) ?? typed) } : typed ? withoutPercent(typedCell(typed, own, language), typed, format) : own;
        return [[{ row: Number(place[2]) - 1, col: colIndex(place[1]!) }, cell]];
      });
      const empty = newSheet(text(raw.name) || nameOf(page));
      return putCells(
        {
          ...empty,
          rows: Math.max(1, number(raw.rows, empty.rows)),
          cols: Math.max(1, number(raw.cols, empty.cols)),
          widths: Object.fromEntries(Object.entries(bag(raw.widths)).flatMap(([col, width]) => (/^\d+$/.test(col) && typeof width === "number" ? [[col, width]] : []))),
          frozen: number(raw.freeze) > 0,
        },
        cells,
      );
    });
    return toStoredSheets(sheets);
  };

  const fieldsOf = (page: Bag): Field[] =>
    bags(page.schema).flatMap((raw): Field[] => {
      const [id, name] = [text(raw.id), text(raw.name)];
      const type = raw.type === "uid" ? "serial" : FIELD_TYPES.find((each) => each === raw.type);
      if (!id || !type) {
        haul.skip(`${nameOf(page)}: ${name || text(raw.type)}`, "type");
        return [];
      }
      return [
        {
          id, name, type,
          ...(Array.isArray(raw.options) && { options: bags(raw.options).map((option) => ({ id: text(option.id), name: text(option.name), color: colorOf(option.hue) ?? "gray", ...(option.stage === "done" && { done: true as const }) })) }),
          ...(FORMATS[text(raw.format)] && { format: FORMATS[text(raw.format)] }),
          ...(type === "relation" && ids.has(text(raw.target)) && { to: ids.get(text(raw.target)) }),
          ...(type === "rollup" && { relation: text(raw.via), target: text(raw.of) || "title", how: HOWS[text(raw.fn)] ?? "show" }),
          ...(type === "formula" && { formula: text(raw.expr) }),
          ...(type === "serial" && { next: Math.max(1, number(page.nextUid, 1)) }),
          // Sütunun asistan isteği.
          ...(text(raw.ai) && { ai: text(raw.ai) }),
        } as Field,
      ];
    });

  const viewsOf = (page: Bag, fields: Field[]): View[] =>
    bags(page.views).flatMap((raw): View[] => {
      const type = VIEW_TYPES.find((each) => each === raw.type);
      const where = `${nameOf(page)}: ${text(raw.name) || text(raw.type)}`;
      if (!type) {
        haul.skip(where, "type");
        return [];
      }
      const [chart, form] = [bag(raw.chart), bag(raw.form)];
      const by = type === "board" ? text(raw.group) : type === "calendar" || type === "timeline" ? text(raw.date) : type === "chart" ? text(chart.by) : "";
      if (text(form.thanks)) haul.skip(where, "form");
      return [
        {
          id: text(raw.id) || crypto.randomUUID().slice(0, 8),
          type,
          name: text(raw.name),
          filters: bags(raw.filters).flatMap((filter): Filter[] => {
            const [field, op] = [text(filter.prop), text(filter.op)];
            const own = { id: text(filter.id) || crypto.randomUUID().slice(0, 8), field };
            if (op === "checked" || op === "unchecked") return [{ ...own, op: "is", value: op === "checked" }];
            if (!field || op === "past" || op === "future") {
              // Bizde geçmişi ve geleceği kendiliğinden izleyen süzgeç yoktur.
              haul.skip(where, "filter");
              return [];
            }
            const numeric = fields.find((each) => each.id === field)?.type === "number";
            const value = Array.isArray(filter.value) ? texts(filter.value).map((each) => ids.get(each) ?? each) : numeric && filter.value !== "" && filter.value !== undefined ? Number(String(filter.value).replace(",", ".")) : (filter.value as Json | undefined);
            return [{ ...own, op, ...(value !== undefined && { value }) }];
          }),
          match: raw.match === "any" ? "any" : "all",
          sorts: bags(raw.sorts).flatMap(({ prop, dir }) => (text(prop) ? [{ field: text(prop), ...(dir === "desc" && { desc: true }) }] : [])),
          hidden: texts(raw.hidden),
          widths: Object.fromEntries(Object.entries(bag(raw.widths)).filter(([, width]) => typeof width === "number")) as Record<string, number>,
          sums: Object.fromEntries(Object.entries(bag(raw.calc)).flatMap(([field, sum]) => (text(sum) && sum !== "none" ? [[field, SUMS[text(sum)] ?? text(sum)]] : []))),
          ...(by && { by }),
          ...((type === "table" || type === "list") && text(raw.split) && { group: text(raw.split) }),
          ...(type === "timeline" && (raw.zoom === "week" || raw.zoom === "quarter") && { scale: raw.zoom }),
          ...(type === "chart" && {
            chart: chart.kind === "donut" ? "ring" : chart.kind === "line" ? "line" : "bar",
            measure: chart.agg === "avg" ? "average" : chart.agg === "sum" ? "sum" : "count",
            ...(text(chart.value) && { of: text(chart.value) }),
          }),
          ...(type === "form" && (text(form.title) || text(form.text)) && { note: [text(form.title), text(form.text)].filter(Boolean).join("\n") }),
          ...(type === "form" && text(form.thanks) && { thanks: text(form.thanks) }),
        },
      ];
    });

  /** Satırın değerleri; günlük sayfanın günü ve alt görevin üstü de buradadır. */
  const valuesOf = (page: Bag): Json => {
    const home = all.get(text(page.parent));
    const old = bag(page.props);
    const values: Record<string, Json> = {};
    for (const { id, type } of home?.kind === DATABASE ? bags(home.schema) : []) {
      const value = old[text(id)];
      if (value === undefined || value === null) continue;
      if (type === "date") {
        const { start, end, repeat, remind } = bag(value);
        const [from, to] = [text(start).slice(0, 16), text(end).slice(0, 16)];
        if (!isDay(from)) continue;
        const again = REPEATS[text(repeat)];
        if (text(repeat) && !again) haul.skip(nameOf(page), "repeat");
        values[text(id)] = { start: from, ...(isDay(to) && { end: to }), ...(again && { repeat: again }), ...(typeof remind === "number" && { remind }) };
      } else if (type === "files") {
        const files = bags(value).flatMap(({ ref, name }) => {
          const file = fileOf(ref, text(name));
          return file ? [{ file, name: text(name) }] : [];
        });
        if (files.length) values[text(id)] = files;
      } else if (type === "relation") {
        const rows = [value].flat().flatMap((row) => ids.get(text(row)) ?? []);
        if (rows.length) values[text(id)] = rows;
      } else if (type === "check") values[text(id)] = value === true;
      else if (typeof value === "object" && !Array.isArray(value)) {
        // Bazı yazılar harf harf dağıtılmış olarak kaydedilmiş.
        const letters = Object.values(value);
        if (letters.every((letter) => typeof letter === "string")) values[text(id)] = letters.join("");
      } else values[text(id)] = value as Json;
    }
    if (isDay(old.day)) values.day = old.day;
    const under = ids.get(text(page.up));
    if (under) values[UNDER] = under;
    return Object.keys(values).length ? values : null;
  };

  // Sıra sayıyla tutulur; bizde her kardeşin yazıdan bir yeri vardır.
  const siblings = new Map<string, Bag[]>();
  for (const page of live) siblings.set(text(page.parent), [...(siblings.get(text(page.parent)) ?? []), page]);
  const places = new Map<string, string>();
  for (const list of siblings.values()) {
    list.sort((a, b) => number(a.order) - number(b.order) || number(a.created) - number(b.created));
    generateNKeysBetween(null, null, list.length).forEach((place, i) => places.set(text(list[i]!.id), place));
  }
  /** Üstleri önce gelsin; kopuk ya da kendi içine dönen dallar en üste çıkar. */
  const ordered: Bag[] = [];
  const placed = new Set<string>();
  const place = (page: Bag) => {
    const stack = [page];
    for (let next = stack.pop(); next; next = stack.pop()) {
      const id = text(next.id);
      if (placed.has(id)) continue;
      placed.add(id);
      ordered.push(next);
      stack.push(...(siblings.get(id) ?? []).toReversed());
    }
  };
  for (const page of siblings.get("") ?? []) place(page);
  for (const page of live) if (!ids.has(text(page.parent))) place(page);
  const loops = new Set(live.filter((page) => !placed.has(text(page.id))).map((page) => text(page.id)));
  for (const page of live) if (loops.has(text(page.id)) && !placed.has(text(page.id))) (place(page), siblings.set(text(page.id), []));

  const made = new Map<string, SeedPage>();
  const study: Record<string, Json> = {};
  for (const page of ordered) {
    const id = text(page.id);
    const kind = kinds.get(id)!;
    const home = text(page.parent);
    const row = kinds.get(home) === DATABASE;
    // Başka bir sayfanın altındaki şablon da şablonlar sayfasında durur.
    const template = page.template === true && kind !== SYNCED;
    const parent = kind === SYNCED || (template && !row) || !made.has(home) ? null : ids.get(home)!;
    const fields = kind === DATABASE ? fieldsOf(page) : undefined;
    const blocks = kind === "page" || kind === SYNCED || kind === DATABASE ? readBlocks(page) : [];
    const seed = haul.page({
      id: ids.get(id)!, kind, parent, position: places.get(id)!, template,
      title: text(page.title),
      icon: iconOf(page.icon),
      cover: coverOf(page),
      props: valuesOf(page),
      fields: (fields as unknown as Json) ?? null,
      views: fields ? (viewsOf(page, fields) as unknown as Json) : null,
      style: { font: ["serif", "mono"].includes(text(page.font)) ? text(page.font) : "sans", small: page.small === true, wide: page.wide === true, ...(page.aside === true && { uncounted: true }) },
      pinned: Boolean(page.pinned),
      locked: page.locked === true,
      created_at: number(page.created, Date.now()),
      edited_at: number(page.edited, Date.now()),
      ...(kind === BOARD ? { content: boardOf(page) } : kind === INK ? { content: inkOf(page) } : kind === SHEET ? { content: sheetsOf(page) } : { blocks }),
    });
    made.set(id, seed);
    const progress = progressIn(page.study, blocks);
    if (Object.keys(progress).length) study[seed.id] = progress as Json;
  }
  Object.assign(haul.study, readStudy(study));

  const noteIds = new Map(bags(comments).map(({ id }) => [text(id), crypto.randomUUID() as string]));
  for (const raw of bags(comments)) {
    const seed = made.get(text(raw.page));
    const own = noteIds.get(text(raw.id));
    if (!seed || !own || (raw.reply && !noteIds.has(text(raw.reply)))) {
      if (!seed && !all.has(text(raw.page))) haul.skip(text(raw.text).slice(0, 80), "missing", "part");
      continue;
    }
    const [blockId, quote] = [text(raw.block), text(raw.quote)];
    const created_at = number(raw.created, Date.now());
    const note: Note = {
      id: own, page: seed.id,
      parent: raw.reply ? noteIds.get(text(raw.reply))! : null,
      anchor: blockId && !raw.reply ? { block: blockId, ...(quote && { quote }) } : null,
      text: text(raw.text),
      created_at,
      resolved_at: raw.done ? created_at : null,
    };
    haul.notes.push(note);
    if (note.anchor && quote) markQuote(seed, note.anchor.block, quote, own);
  }

  const { daily, routines } = bag(settings);
  haul.daily = ids.get(text(bag(daily).parent));
  for (const routine of bags(routines)) haul.skip(text(routine.name) || text(routine.id), "routine");
  if (Object.keys(bag(settings)).length) haul.skip(label(box === undefined ? sources[0]!.path : inside), "settings");
  // Zip'teki okunabilir kopyalar yedeğin aynısıdır; yalnız hiçbir yerde geçmeyen ekler söylenir.
  for (const { path } of listed.values()) {
    const source = byPath.get(path);
    if (source && !used.has(source)) haul.skip(label(path), "unused");
  }
}

const kindOf = (page: Bag): string => {
  if (page.kind === DATABASE) return DATABASE;
  if (page.note && typeof page.note === "object") return INK;
  if (Array.isArray(page.board)) return BOARD;
  return Array.isArray(page.sheet) ? SHEET : "page";
};

async function readList(sources: readonly Source[]): Promise<Map<string, { path: string; name: string }>> {
  // Eklerin listesi yedeğin yanındadır.
  const list = sources.find(({ path }) => APP_BACKUP.test(path))?.path.replace(/backup\.json$/, "files.json");
  const source = sources.find(({ path }) => path === list);
  if (!source) return new Map();
  try {
    return new Map(bags(JSON.parse(decodeText(await source.read()))).map(({ id, path, name }) => [text(id), { path: text(path).normalize("NFC"), name: text(name) }]));
  } catch {
    return new Map();
  }
}

/** Yüzde biçimli hücreye yazılmış 0,12 yedekte %12'dir; bizde yazınca yüzdeye çevrildiği için geri alınır. */
const withoutPercent = (cell: Cell, typed: string, format: Format | undefined): Cell =>
  format === "percent" && typeof cell.v === "number" && !typed.includes("%") ? { ...cell, v: Number((cell.v * 100).toPrecision(15)) } : cell;

/** Kartların basamakları yedekte de aynı aralıkları gösterir. */
function progressIn(value: unknown, blocks: StoredBlock[]): Record<string, Progress> {
  const tables = new Map<string, StoredBlock>();
  const find = (list: StoredBlock[]) => {
    for (const block of list) {
      if (block.table) tables.set(block.id, block);
      find(block.children ?? []);
    }
  };
  find(blocks);
  const found: Record<string, Progress> = {};
  for (const [id, raw] of Object.entries(bag(value))) {
    const { n, due } = bag(raw);
    // Tablodaki kart orada satırın sırasıyla, bizde sorunun yazısıyla tanınır.
    const [, block, row] = /^(.*):(\d+)$/.exec(id) ?? [];
    const table = block && tables.get(block)?.table;
    const front = table && table.rows[Number(row) + (table.headerRows ?? 0)]?.[0];
    const own = table ? front && `${block}:${fold(plain(front.content).trim())}` : id;
    if (own) found[own] = [number(n), text(due) || dayId(new Date())];
  }
  return found;
}

/** Yorumun bağlı olduğu yazıyı, notu gösterecek biçimde işaretler. Yazı değiştiyse not bloğa bağlı kalır. */
function markQuote(page: SeedPage, blockId: string, quote: string, note: string) {
  const mark = (items: StoredInline[]): StoredInline[] | undefined => {
    const from = items.map((item) => ("text" in item ? item.text : "\uFFFC")).join("").indexOf(quote);
    if (from < 0) return undefined;
    const to = from + quote.length;
    let at = 0;
    return items.flatMap((item): StoredInline[] => {
      const start = at;
      if (!("text" in item)) {
        at += 1;
        return [item];
      }
      at += item.text.length;
      const [a, b] = [Math.max(0, from - start), Math.min(item.text.length, to - start)];
      if (a >= b) return [item];
      return [
        { ...item, text: item.text.slice(0, a) },
        { ...item, text: item.text.slice(a, b), note: [item.note, note].filter(Boolean).join(" ") },
        { ...item, text: item.text.slice(b) },
      ].filter((part) => part.text);
    });
  };
  const find = (list: StoredBlock[]): boolean =>
    list.some((block) => {
      if (block.id !== blockId) return find(block.children ?? []);
      const marked = block.content && mark(block.content);
      if (marked) block.content = marked;
      return true;
    });
  find((page.content as unknown as { blocks?: StoredBlock[] } | null)?.blocks ?? []);
}
