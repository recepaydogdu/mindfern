import { isArrow, isBoard, isBox, readItems } from "../board/model";
import { resolveFields, rowsOf } from "../database/compute";
import { DATABASE, type Field, valueOf } from "../database/model";
import { textOf } from "../database/values";
import { readPageLink, type StoredBlock, type StoredContent, type StoredInline } from "../editor/format";
import { toSvg } from "../ink/draw";
import { bottomOf, isInk, readInk } from "../ink/model";
import { clockTag, hourStyle } from "../i18n/region";
import { Calc, usedSize } from "../sheet/calc";
import { isSheets, readSheets, type Sheet } from "../sheet/model";
import { show } from "../sheet/value";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { printed } from "./markdown";

/**
 * Sayfanın kâğıda ya da başka programa verilecek sade hâli. Eşzamanlı bloklar açılmış, veritabanı ve
 * hesap tabloları `table` bloğu, çizimler `image` bloğu olmuştur; yazıların içinde yalnız `text` parçaları kalır.
 */
export interface Paper {
  title: string;
  blocks: StoredBlock[];
  /** `image` bloğunun `file` adı → SVG yazısı. Öbür adlar saklanan dosyalarındır. */
  drawings: ReadonlyMap<string, string>;
}
export interface PaperNames {
  untitled: string;
  /** Veritabanı tablosunda satır adlarının başlığı. */
  name: string;
  language: string;
  /** Yazının içindeki tarihin görünen hâli. */
  date: (value: string) => string;
  /** Birlikte verilen öbür sayfanın adresi; verilmezse sayfa bağlantıları düz yazı olur. */
  page?: (id: string) => string | undefined;
}

/** Kâğıtta "bugün" anlamsızdır; tarih hep açık yazılır. */
export const longDate = (value: string, language: string) => {
  const timed = value.includes("T");
  return new Date(timed ? value : `${value}T12:00`).toLocaleString(clockTag(language), { day: "numeric", month: "long", year: "numeric", ...(timed && { hour: hourStyle(clockTag(language)), minute: "2-digit" }) });
};

const cell = (text: string, more: Partial<Extract<StoredInline, { text: string }>> = {}) => ({ content: text ? [{ text, ...more }] : [] });

function sheetBlocks(sheets: Sheet[], language: string, id: string): StoredBlock[] {
  const calc = new Calc(sheets, language);
  return sheets.flatMap((sheet, at) => {
    const { rows, cols } = usedSize(sheet);
    if (!rows) return [];
    const table: StoredBlock = {
      id: `${id}-t${at}`,
      type: "table",
      table: {
        columns: Array.from({ length: cols }, (_, col) => sheet.widths[col] ?? null),
        ...(sheet.frozen && { headerRows: 1 }),
        rows: Array.from({ length: rows }, (_, row) =>
          Array.from({ length: cols }, (_, col) => {
            const style = sheet.cells.get(row)?.get(col)?.s;
            const { content } = cell(show(calc.value(sheet, row, col), calc.format(sheet, row, col), language), {
              ...(style?.b && { bold: true }),
              ...(style?.i && { italic: true }),
              ...(style?.x && { strike: true }),
              ...(style?.color && { color: style.color }),
            });
            const align = style?.a ?? (typeof calc.value(sheet, row, col) === "number" ? "right" : undefined);
            return { content, ...((align || style?.fill) && { props: { ...(align && align !== "left" && { align }), ...(style?.fill && { background: style.fill }) } }) };
          }),
        ),
      },
    };
    return sheets.length > 1 ? [{ id: `${id}-h${at}`, type: "heading", props: { level: 2 }, content: [{ text: sheet.name }] }, table] : [table];
  });
}

function rowsBlock(rows: readonly Page[], fields: Field[], { name, untitled, language, page }: PaperNames, id: string): StoredBlock {
  const value = (row: Page, field: Field) =>
    field.type === "files" ? ((valueOf(row, field) ?? []) as { name: string }[]).map((file) => file.name).join(", ") : textOf(row, field, language);
  return {
    id,
    type: "table",
    table: {
      columns: [null, ...fields.map(() => null)],
      headerRows: 1,
      rows: [[name, ...fields.map((field) => field.name)].map((text) => cell(text)), ...rows.map((row) => [cell(row.title || untitled, page?.(row.id) ? { link: page(row.id)! } : {}), ...fields.map((field) => cell(value(row, field)))])],
    },
  };
}

/** Sayfanın içeriğini okuyup sadeleştirir. */
export async function gather(space: Workspace, page: Page, names: PaperNames): Promise<Paper> {
  const { untitled, language } = names;
  const drawings = new Map<string, string>();
  const titleOf = (id: string) => space.page(id)?.title || untitled;
  const pageText = (id: string): Extract<StoredInline, { text: string }> => {
    const link = names.page?.(id);
    return { text: titleOf(id), ...(link && { link }) };
  };
  const inline = (items: StoredInline[] = []): StoredInline[] =>
    items.flatMap((item): StoredInline[] => {
      if ("page" in item) return [pageText(item.page)];
      if ("date" in item) return [{ text: names.date(item.date) }];
      const { note: _, link, ...rest } = item;
      // Uygulamanın içini gösteren adres dışarıda hiçbir yere gitmez.
      const inside = link === undefined ? undefined : readPageLink(link);
      const address = inside ? names.page?.(inside.page) : link;
      return [{ ...rest, ...(address !== undefined && { link: address }) }];
    });
  const spread = async (blocks: StoredBlock[], open: readonly string[]): Promise<StoredBlock[]> => {
    const all: StoredBlock[] = [];
    for (const block of blocks) {
      const { props = {}, type } = block;
      const id = typeof props.page === "string" ? props.page : "";
      if (type === "synced") {
        if (!open.includes(id)) all.push(...(await blocksOf(id, [...open, id])));
      } else if (type === "ink") all.push(...(await blocksOf(id, [...open, id])));
      else if (type === "database" && space.page(id)) all.push({ id: `${block.id}-h`, type: "heading", props: { level: 3 }, content: [{ text: titleOf(id) }] }, rowsBlock(rowsOf(space, id), resolveFields(space, space.page(id)!, language), names, block.id));
      else if (type === "page" || type === "database") all.push({ id: block.id, type: "text", content: [pageText(id)] });
      else if (type === "button") {
        const label = typeof props.label === "string" ? props.label : "";
        const link = props.action === "web" && typeof props.url === "string" ? props.url : undefined;
        if (label || link) all.push({ id: block.id, type: "text", content: [{ text: label || link!, ...(link && { link }) }] });
      } else {
        all.push({
          ...block,
          ...(block.content && { content: inline(block.content) }),
          ...(block.table && { table: { ...block.table, rows: block.table.rows.map((row) => row.map((each) => ({ ...each, content: inline(each.content) }))) } }),
          ...(block.children && { children: await spread(block.children, open) }),
        });
      }
    }
    return all;
  };
  const blocksOf = async (id: string, open: readonly string[]): Promise<StoredBlock[]> => {
    const content = await space.content(id);
    if (isInk(content)) {
      const { strokes } = readInk(content);
      if (!strokes.length) return [];
      const file = `drawing-${id}`;
      drawings.set(file, toSvg(strokes, Math.max(100, bottomOf(strokes) + 20), printed));
      return [{ id: `${id}-ink`, type: "image", props: { file, name: `${titleOf(id)}.svg` } }];
    }
    if (isSheets(content)) return sheetBlocks(readSheets(content.sheets, untitled), language, id);
    if (isBoard(content)) {
      const items = readItems(content.items);
      const boxes = new Map(items.filter(isBox).map((box) => [box.id, box.type === "page" ? titleOf(box.page!) : (box.text ?? "").trim()]));
      const bullet = (key: string, text: string): StoredBlock => ({ id: key, type: "bullet", content: [{ text }] });
      return [
        ...items.filter(isBox).flatMap((box): StoredBlock[] => (box.type === "image" ? [{ id: box.id, type: "image", props: { file: box.file!, name: "" } }] : boxes.get(box.id) ? [bullet(box.id, boxes.get(box.id)!)] : [])),
        ...items.filter(isArrow).flatMap(({ id: key, from, to, text }) => ("item" in from && "item" in to ? [bullet(key, `${boxes.get(from.item) || "…"} → ${boxes.get(to.item) || "…"}${text ? `: ${text}` : ""}`)] : [])),
      ];
    }
    return spread((content as unknown as StoredContent | null)?.blocks ?? [], open);
  };
  const home = page.parent === null ? undefined : space.page(page.parent);
  const about =
    home?.kind === DATABASE
      ? resolveFields(space, home, language).flatMap((field): StoredBlock[] => {
          const text = field.type === "files" ? "" : textOf(page, field, language);
          return text ? [{ id: `about-${field.id}`, type: "text", content: [{ text: `${field.name}: `, bold: true }, { text }] }] : [];
        })
      : [];
  const rows = page.kind === DATABASE ? [rowsBlock(rowsOf(space, page.id), resolveFields(space, page, language), names, "rows")] : [];
  return { title: titleOf(page.id), blocks: [...about, ...rows, ...(await blocksOf(page.id, [page.id]))], drawings };
}
