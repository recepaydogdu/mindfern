import css from "../../theme/theme.css?raw";
import { HEAD, OFFICE, PACKAGE, xml } from "../../database/sheet";
import type { StoredBlock, StoredTable } from "../../editor/format";
import { TAG_COLORS, type TagColor } from "../../store/look";
import type { Attachment, TextFile } from "../../store/backend";
import type { Package, Pictures } from "../pictures";

export const DRAWING = "http://schemas.openxmlformats.org/drawingml/2006";
export const PIXEL = 9525;

/** Açık temanın etiket renkleri; Office dosyası hep açık zeminde okunur. */
const light = /\n\[data-mode="light"\] \{([^}]*)\}/.exec(css)?.[1] ?? "";
const palette = Object.fromEntries([...light.matchAll(/--tag-([\w-]+): #(\w{6});/g)].map(([, name, hex]) => [name!, hex!.toUpperCase()]));
export const textColor = (color: unknown): string | undefined => palette[String(color)];
/** Zeminlerin beyaz üstüne sürülme payları. */
const WASHES = [0.22, 0.3, 0.12, 0.16];
/** Rengin beyaz üstüne sürülmüş hâli. */
export function wash(color: unknown, by = 0.22): string | undefined {
  const fill = palette[`${String(color)}-fill`];
  return fill && [0, 2, 4].map((at) => Math.round(255 - (255 - Number.parseInt(fill.slice(at, at + 2), 16)) * by).toString(16).padStart(2, "0")).join("").toUpperCase();
}
/** Bu uygulamanın yazdığı rengin adı. */
export function ownColor(hex: string, use: "text" | "fill"): TagColor | undefined {
  const same = hex.toUpperCase();
  return TAG_COLORS.find((color) => (use === "text" ? textColor(color) === same : WASHES.some((by) => wash(color, by) === same)));
}
export const isColor = (value: unknown): value is TagColor => TAG_COLORS.includes(value as TagColor);

/** Dışarıya verilebilecek adres. Bozuk adres dosyayı açılmaz yapardı; o yazı olarak kalır. */
export function linkOf(href: string | undefined): string | undefined {
  try {
    const url = new URL(href ?? "");
    return ["http:", "https:", "mailto:", "tel:"].includes(url.protocol) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export class Rels {
  private readonly lines: string[] = [];
  private readonly known = new Map<string, string>();

  add(type: string, target: string, external = false): string {
    const key = `${type} ${target}`;
    let id = this.known.get(key);
    if (!id) {
      id = `rId${this.lines.length + 1}`;
      this.known.set(key, id);
      this.lines.push(`<Relationship Id="${id}" Type="${OFFICE}/${type}" Target="${xml(target)}"${external ? ' TargetMode="External"' : ""}/>`);
    }
    return id;
  }
  toString() {
    return `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${this.lines.join("")}</Relationships>`;
  }
}

/** Dosyada kullanılan resimler; aynı resim bir kez konur. */
export class Media {
  readonly texts: TextFile[] = [];
  readonly attachments: Attachment[] = [];
  private readonly known = new Map<string, string>();

  constructor(
    private readonly folder: string,
    readonly pictures: Pictures,
  ) {}

  /** Resmin paketteki adı: "image1.png". */
  add(file: string): string {
    let name = this.known.get(file);
    if (!name) {
      const { type, from } = this.pictures.get(file)!;
      name = `image${this.known.size + 1}.${type}`;
      this.known.set(file, name);
      const path = `${this.folder}/${name}`;
      if ("id" in from) this.attachments.push({ path, id: from.id });
      else this.texts.push({ path, text: from.base64, base64: true });
    }
    return name;
  }
}

/** Parçaları içerik türleri ve belge bilgileriyle birlikte paketler. İlk parça belgenin kendisidir. */
export function pack(title: string, parts: { path: string; type: string; text: string }[], rels: Map<string, Rels>, media?: Media): Package {
  const kind = "application/vnd.openxmlformats-officedocument";
  const all = [
    ...parts,
    { path: "docProps/core.xml", type: "application/vnd.openxmlformats-package.core-properties+xml", text: `<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>` },
    { path: "docProps/app.xml", type: `${kind}.extended-properties+xml`, text: `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Mindfern</Application></Properties>` },
  ];
  const types = [
    ...["png", "jpeg", "gif"].map((end) => `<Default Extension="${end}" ContentType="image/${end}"/>`),
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>',
    ...all.map(({ path, type }) => `<Override PartName="/${path}" ContentType="${type.startsWith("application/") ? type : `${kind}.${type}`}"/>`),
  ];
  const root = `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/officeDocument" Target="${parts[0]!.path}"/><Relationship Id="rId2" Type="${PACKAGE}/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${OFFICE}/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  return {
    texts: [
      { path: "[Content_Types].xml", text: `${HEAD}<Types xmlns="${PACKAGE}/content-types">${types.join("")}</Types>` },
      { path: "_rels/.rels", text: root },
      ...all.map(({ path, text }) => ({ path, text: HEAD + text })),
      ...[...rels].map(([path, list]) => ({ path: path.replace(/([^/]+)$/, "_rels/$1.rels"), text: String(list) })),
      ...(media?.texts ?? []),
    ],
    attachments: media?.attachments ?? [],
  };
}

export type TableCell = StoredTable["rows"][number][number];
/** Tablonun bir karesi: hangi hücrenin parçası olduğu ve o hücrenin başladığı yer. */
export interface Slot {
  cell: TableCell;
  row: number;
  col: number;
  colspan: number;
  rowspan: number;
}
/** Uzayan hücreler kapladıkları her kareye yazılmış, bütün satırları eşit genişlikte tablo. */
export function gridOf({ rows, columns }: StoredTable): Slot[][] {
  const grid: Slot[][] = rows.map(() => []);
  rows.forEach((cells, row) => {
    let col = 0;
    for (const cell of cells) {
      while (grid[row]![col]) col++;
      const size = (name: string) => Math.max(1, Math.trunc(Number(cell.props?.[name] ?? 1)) || 1);
      let colspan = 1;
      while (colspan < size("colspan") && !grid[row]![col + colspan]) colspan++;
      const slot: Slot = { cell, row, col, colspan, rowspan: Math.min(size("rowspan"), rows.length - row) };
      for (let y = row; y < row + slot.rowspan; y++) for (let x = col; x < col + colspan; x++) grid[y]![x] = slot;
      col += colspan;
    }
  });
  const width = Math.max(1, columns.length, ...grid.map((line) => line.length));
  grid.forEach((line, row) => {
    for (let col = 0; col < width; col++) line[col] ??= { cell: { content: [] }, row, col, colspan: 1, rowspan: 1 };
  });
  return grid;
}

/** Sütunların toplamı `whole` olan genişlikleri; seçilmemiş olanlar kalan yeri paylaşır. */
export function shareWidths(columns: (number | null)[], count: number, whole: number, unit: number): number[] {
  const wanted = Array.from({ length: count }, (_, i) => (columns[i] ? columns[i]! * unit : undefined));
  const known = wanted.filter((each) => each !== undefined);
  const sum = known.reduce((a, b) => a + b, 0);
  const usual = known.length ? Math.max(whole / count / 2, (whole - sum) / Math.max(1, count - known.length)) : whole / count;
  const all = wanted.map((each) => each ?? usual);
  const total = all.reduce((a, b) => a + b, 0);
  // Editörde sığmayan tablo yana kayar; kâğıtta sayfaya sığacak kadar daralır.
  const scale = total > whole || known.length < count ? whole / total : 1;
  return all.map((each) => Math.max(1, Math.floor(each * scale)));
}

export const textProp = ({ props }: StoredBlock, name: string) => (typeof props?.[name] === "string" ? props[name] : "");
export const levelOf = ({ props }: StoredBlock) => (typeof props?.level === "number" ? props.level : 1);

/** Kutunun emoji simgesi; çizilmiş simgenin yazı karşılığı yoktur. */
export function emojiOf(block: StoredBlock): string {
  try {
    const icon = JSON.parse(textProp(block, "icon") || "null") as { emoji?: unknown } | null;
    return typeof icon?.emoji === "string" ? icon.emoji : "";
  } catch {
    return "";
  }
}

/** Resmin yerini aşmayan, oranı bozulmamış boyutu. */
export function fit(width: number, height: number, mostWidth: number, mostHeight: number) {
  const scale = Math.min(1, mostWidth / width, mostHeight / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
