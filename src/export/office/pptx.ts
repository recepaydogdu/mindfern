import { OFFICE, xml } from "../../database/sheet";
import type { StoredBlock, StoredInline } from "../../editor/format";
import { slidesOf } from "../../present/slides";
import type { Package, Pictures } from "../pictures";
import type { Paper } from "../gather";
import { DRAWING, emojiOf, fit, gridOf, isColor, levelOf, linkOf, Media, pack, Rels, shareWidths, type Slot, textColor, textProp, wash } from "./parts";

const SHOW = "http://schemas.openxmlformats.org/presentationml/2006/main";
/** Ölçüler nokta (pt) cinsinden; slayt 16:9'dur. */
const POINT = 12_700;
const WIDE = 960;
const HIGH = 540;
const EDGE = 48;
const TITLE = { x: EDGE, y: 28, width: WIDE - 2 * EDGE, height: 72 };
const COVER = { x: 80, y: 150, width: WIDE - 160, height: 240 };
const BODY_END = HIGH - 32;
const STEP = 22;
const LINE = 1.22;
/** Slayt önce bu oranlarla küçülerek sığmaya çalışır; olmazsa devam slaytına taşar. */
const SCALES = [1, 0.92, 0.84, 0.76];
const CARRIED = 0.88;
const CELL = { x: 7, y: 4 };
const GAP = 20;
const PAD = 12;
/** Bundan derin kutular ayrı çizilmez, art arda yazılır. */
const DEEPEST = 3;

type Run = Extract<StoredInline, { text: string }>;
interface Text {
  kind: "text";
  runs: Run[];
  size: number;
  indent: number;
  level: number;
  before: number;
  mark?: string;
  count?: number;
  align?: unknown;
  color?: unknown;
  font?: "mono" | "math";
  heading?: true;
}
interface Table {
  kind: "table";
  rows: Slot[][];
  widths: (number | null)[];
  header: number;
}
interface Image {
  kind: "image";
  file: string;
  width: number;
  height: number;
  about: string;
  align?: unknown;
}
/** Yan yana sütunlar; tek sütunlu ve zeminliyse kutudur. */
interface Group {
  kind: "group";
  columns: Item[][];
  fill?: string;
}
type Item = Text | Table | Image | Group;
interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
/** Slaytın yazılırken biriken bağlantıları ve şekil sırası. */
interface Slide {
  rels: Rels;
  shapes: number;
  /** Gövde yer tutucusu bir kez kullanılır. */
  filled: boolean;
}
type Shape = (slide: Slide) => string;

/** Harfin yaklaşık genişliği. Ölçü bilerek geniştir: yazı tipi değişse de satır kutudan taşmasın. */
function charWidth(char: string, mono: boolean): number {
  if (char.codePointAt(0)! > 0x2e7f) return 1.05;
  if (mono) return 0.6;
  if (/[ iıjl.,;:'|!()[\]ftrI]/.test(char)) return 0.33;
  if (/[mwMW@%]/.test(char)) return 0.9;
  return /[\p{Lu}&]/u.test(char) ? 0.71 : 0.55;
}

/** Sarılmış yazıda her satırın başladığı yer. */
function wrap({ runs, font }: Pick<Text, "runs" | "font">, width: number, size: number): number[] {
  const starts = [0];
  let at = 0;
  let used = 0;
  let word = 0;
  let wordAt = 0;
  for (const run of runs) {
    const mono = font === "mono" || !!run.code;
    for (const char of run.text) {
      const wide = charWidth(char, mono) * size * (run.bold ? 1.07 : 1);
      if (char === "\n") {
        starts.push(at + 1);
        used = 0;
        word = 0;
        wordAt = at + 1;
      } else if (char === " ") {
        used += wide;
        word = 0;
        wordAt = at + 1;
      } else {
        used += wide;
        word += wide;
        if (used > width) {
          // Satıra sığmayan tek kelime ortasından bölünür.
          if (wordAt > starts.at(-1)! && word <= width) {
            starts.push(wordAt);
            used = word;
          } else if (at > starts.at(-1)!) {
            starts.push(at);
            used = wide;
            word = wide;
            wordAt = at;
          }
        }
      }
      at += char.length;
    }
  }
  return starts;
}

function cut(runs: Run[], at: number): [Run[], Run[]] {
  const [before, after]: [Run[], Run[]] = [[], []];
  let seen = 0;
  for (const run of runs) {
    const here = Math.max(0, Math.min(run.text.length, at - seen));
    if (here) before.push({ ...run, text: run.text.slice(0, here) });
    if (here < run.text.length) after.push({ ...run, text: run.text.slice(here) });
    seen += run.text.length;
  }
  const last = before.at(-1);
  if (last) before[before.length - 1] = { ...last, text: last.text.replace(/\s$/, "") };
  return [before, after];
}

const runsOf = (items: StoredInline[] = []) => items.filter((item): item is Run => "text" in item).map((run) => ({ ...run, text: run.text.replaceAll("\t", "    ") }));

/** Blokları sırayla dizilecek parçalara açar. */
function itemsOf(blocks: StoredBlock[], level: number, pictures: Pictures, nested = 0): Item[] {
  let count = 0;
  return blocks.flatMap((block): Item[] => {
    const { type, props = {}, content, children = [] } = block;
    const { align, color } = props;
    count = type === "number" ? (count ? count + 1 : Math.max(1, Math.trunc(typeof props.start === "number" ? props.start : 1))) : 0;
    const text = (runs: Run[], more: Partial<Text> = {}): Text => ({ kind: "text", runs, size: 20, indent: level * STEP, level, before: 8, align, color, ...more });
    const below = () => itemsOf(children, level + 1, pictures, nested);
    const item = { indent: (level + 1) * STEP, before: 5 };
    const group = (columns: Item[][], fill?: string): Item[] => (nested < DEEPEST ? [{ kind: "group", columns, ...(fill && { fill }) }] : columns.flat());
    const runs = runsOf(content);
    switch (type) {
      case "divider":
      case "contents":
        return [];
      case "heading":
        return [text(runs, { size: levelOf(block) <= 2 ? 24 : 22, before: 14, heading: true }), ...below()];
      case "bullet":
        return [text(runs, { ...item, mark: ["•", "◦", "▪"][level % 3] }), ...below()];
      case "toggle":
        return [text(runs, { ...item, mark: "▸" }), ...below()];
      case "todo":
        return [text(runs, { ...item, mark: props.done ? "☑" : "☐" }), ...below()];
      case "number":
        return [text(runs, { ...item, count }), ...below()];
      case "quote":
        return [text(runs.map((run) => ({ ...run, italic: true })), { indent: (level + 1) * STEP, color: color ?? "gray" }), ...below()];
      case "code":
        return group([[text(runs, { size: 14, indent: 0, level: 0, font: "mono" })]], wash("gray", 0.12));
      case "math":
        return [text([{ text: textProp(block, "tex") }], { font: "math", align: "center" })];
      case "callout": {
        const emoji = emojiOf(block);
        const inside = [...(emoji ? [{ text: `${emoji} ` }] : []), ...runs];
        return group([[...(inside.length ? [text(inside, { indent: 0, level: 0 })] : []), ...itemsOf(children, 0, pictures, nested + 1)]], wash(isColor(props.background) ? props.background : "gray", 0.14));
      }
      case "columns":
        return group(children.map((column) => itemsOf(column.children ?? [], 0, pictures, nested + 1)));
      case "table":
        return block.table?.rows.length ? [{ kind: "table", rows: gridOf(block.table), widths: block.table.columns, header: block.table.headerRows ? 1 : 0 }] : [];
      case "image": {
        const file = textProp(block, "file");
        const picture = pictures.get(file);
        const caption = textProp(block, "caption");
        const label = caption ? [text([{ text: caption }], { size: 14, before: 4, color: "gray" })] : [];
        if (!picture) return caption ? label : [text([{ text: textProp(block, "name") }])];
        const wide = Number(props.width) || picture.width;
        return [{ kind: "image", file, width: wide * 0.75, height: (picture.height * wide * 0.75) / picture.width, about: caption || textProp(block, "name"), align }, ...label];
      }
      case "video":
      case "audio":
      case "file":
        if (!textProp(block, "file") && !textProp(block, "name")) return [];
        return [text([{ text: [textProp(block, "name"), textProp(block, "caption")].filter(Boolean).join(" · ") }])];
      case "embed":
      case "bookmark": {
        const url = textProp(block, "url");
        return [text([{ text: textProp(block, "title") || url, link: url }])];
      }
      default:
        return [text(runs), ...below()];
    }
  });
}

/** Tablonun satırlarından bir bölüm; bölünen uzun hücre iki yanda da hücre olarak kalır. */
function rowsBetween(rows: Slot[][], from: number, to: number, shift = 0): Slot[][] {
  const made = new Map<Slot, Slot>();
  return rows.slice(from, to).map((line, i) =>
    line.map((slot) => {
      let next = made.get(slot);
      if (!next) {
        const row = from + i;
        next = { ...slot, cell: slot.row === row ? slot.cell : { ...slot.cell, content: [] }, row: i + shift, rowspan: Math.min(slot.row + slot.rowspan, to) - row };
        made.set(slot, next);
      }
      return next;
    }),
  );
}

export function toPptx(paper: Paper, pictures: Pictures, language: string): Package {
  const media = new Media("ppt/media", pictures);
  const lang = language === "tr" ? "tr-TR" : "en-US";
  const emu = (points: number) => Math.round(points * POINT);
  const frame = ({ x, y, width, height }: Box, tag = "a") => `<${tag}:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></${tag}:xfrm>`;
  const solid = (hex: string | undefined) => (hex ? `<a:solidFill><a:srgbClr val="${hex}"/></a:solidFill>` : "");

  const runXml = (run: Run, size: number, { color, font, heading }: Partial<Text>, slide: Slide) => {
    const link = linkOf(run.link);
    const under = wash(run.background, 0.3);
    const face = font === "mono" || run.code ? '<a:latin typeface="Courier New"/><a:cs typeface="Courier New"/>' : font === "math" ? '<a:latin typeface="Cambria Math"/>' : "";
    // Bağlantının rengi temadan gelir.
    const inside = `${link ? "" : solid(textColor(run.color ?? color))}${under ? `<a:highlight><a:srgbClr val="${under}"/></a:highlight>` : ""}${face}${link ? `<a:hlinkClick r:id="${slide.rels.add("hyperlink", link, true)}"/>` : ""}`;
    const props = (tag: string) => `<a:${tag} lang="${lang}" sz="${Math.round(size * 100)}"${run.bold || heading ? ' b="1"' : ""}${run.italic ? ' i="1"' : ""}${run.underline ? ' u="sng"' : ""}${run.strike ? ' strike="sngStrike"' : ""}>${inside}</a:${tag}>`;
    return run.text.split("\n").map((line, i) => (i ? `<a:br>${props("rPr")}</a:br>` : "") + (line && `<a:r>${props("rPr")}<a:t>${xml(line)}</a:t></a:r>`)).join("");
  };
  const alignOf = (align: unknown) => (align === "center" ? ' algn="ctr"' : align === "right" ? ' algn="r"' : align === "justify" ? ' algn="just"' : "");

  const textXml = (texts: Text[], scale: number, slide: Slide) => {
    /** Düzeylere göre süren numaralama: PowerPoint aynı başlangıçlı ardışık satırları kendisi sayar. */
    const counting: ({ start: number; next: number } | undefined)[] = [];
    return texts
      .map((text, i) => {
        const { level, indent, mark, count, before } = text;
        counting.length = Math.min(counting.length, level + 1);
        if (count === undefined) counting[level] = undefined;
        else if (counting[level]?.next === count) counting[level]!.next++;
        else counting[level] = { start: count, next: count + 1 };
        const listed = mark !== undefined || count !== undefined;
        const bullet = mark !== undefined ? `<a:buFont typeface="${/[☐☑▸]/.test(mark) ? "Segoe UI Symbol" : "Arial"}"/><a:buChar char="${mark}"/>` : count !== undefined ? `<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod" startAt="${Math.min(32_767, counting[level]!.start)}"/>` : "<a:buNone/>";
        const size = text.size * scale;
        const props = `<a:pPr${listed && level < 9 ? "" : ` marL="${emu(indent * scale)}" indent="0"`} lvl="${Math.min(8, level)}"${alignOf(text.align)}><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="${i ? Math.round(before * scale * 100) : 0}"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft>${bullet}</a:pPr>`;
        return `<a:p>${props}${text.runs.map((run) => runXml(run, size, text, slide)).join("")}<a:endParaRPr lang="${lang}" sz="${Math.round(size * 100)}"/></a:p>`;
      })
      .join("");
  };

  const textBox = (box: Box, texts: Text[], scale: number): Shape => (slide) => {
    const id = ++slide.shapes;
    const holder = !slide.filled;
    // Maddelerin girintisi kutunun düzeylerinde durur; paragrafta durunca Hızlı Bakış işaretleri dışarı taşırır.
    const levels = Array.from({ length: 9 }, (_, i) => `<a:lvl${i + 1}pPr marL="${emu((i + 1) * STEP * scale)}" indent="${-emu(STEP * scale)}"/>`).join("");
    slide.filled = true;
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${holder ? "İçerik" : "Yazı"} ${id}"/><p:cNvSpPr${holder ? '><a:spLocks noGrp="1"/></p:cNvSpPr>' : ' txBox="1"/>'}<p:nvPr>${holder ? '<p:ph idx="1"/>' : ""}</p:nvPr></p:nvSpPr><p:spPr>${frame(box)}${holder ? "" : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>'}</p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="t"><a:normAutofit/></a:bodyPr><a:lstStyle>${levels}</a:lstStyle>${textXml(texts, scale, slide)}</p:txBody></p:sp>`;
  };

  const tableSize = (widest: number) => (widest > 8 ? 11 : widest > 5 ? 13 : 15);
  /** Hücrenin yazısı, en çok kaç satır tuttuğu hesaplanırken kullanılan ölçülerle. */
  const measure = (rows: Slot[][], widths: number[], size: number, header: number) => {
    const heights = rows.map(() => size * LINE + 2 * CELL.y);
    const need = (slot: Slot) => {
      const inner = widths.slice(slot.col, slot.col + slot.colspan).reduce((a, b) => a + b, 0) - 2 * CELL.x;
      const runs = runsOf(slot.cell.content).map((run) => (slot.row < header ? { ...run, bold: true as const } : run));
      return wrap({ runs }, Math.max(size, inner), size).length * size * LINE + 2 * CELL.y;
    };
    for (const slot of new Set(rows.flat())) {
      const last = slot.row + slot.rowspan - 1;
      const now = heights.slice(slot.row, last + 1).reduce((a, b) => a + b, 0);
      heights[last]! += Math.max(0, need(slot) - now);
    }
    return heights;
  };

  const tableBox = (box: Box, rows: Slot[][], widths: number[], heights: number[], size: number, header: number): Shape => (slide) => {
    const id = ++slide.shapes;
    const edge = wash("gray", 0.45);
    const lines = ["lnL", "lnR", "lnT", "lnB"].map((side) => `<a:${side} w="6350">${solid(edge) || "<a:noFill/>"}</a:${side}>`).join("");
    const body = rows.map((line, row) => {
      const cells = line.map((slot, col) => {
        const { cell, colspan, rowspan } = slot;
        const first = slot.row === row && slot.col === col;
        const { align, background, color } = cell.props ?? {};
        const fill = solid(wash(background) ?? (row < header ? wash("gray", 0.16) : undefined)) || "<a:noFill/>";
        const span = `${colspan > 1 && slot.col === col ? ` gridSpan="${colspan}"` : ""}${rowspan > 1 && slot.row === row ? ` rowSpan="${rowspan}"` : ""}${slot.col !== col ? ' hMerge="1"' : ""}${slot.row !== row ? ' vMerge="1"' : ""}`;
        const runs = first ? runsOf(cell.content).map((run) => runXml(row < header ? { ...run, bold: true } : run, size, { color }, slide)).join("") : "";
        return `<a:tc${span}><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr${alignOf(align)}/>${runs}<a:endParaRPr lang="${lang}" sz="${size * 100}"/></a:p></a:txBody><a:tcPr marL="${emu(CELL.x)}" marR="${emu(CELL.x)}" marT="${emu(CELL.y)}" marB="${emu(CELL.y)}">${lines}${fill}</a:tcPr></a:tc>`;
      });
      return `<a:tr h="${emu(heights[row]!)}">${cells.join("")}</a:tr>`;
    });
    return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Tablo ${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${frame(box, "p")}<a:graphic><a:graphicData uri="${DRAWING}/table"><a:tbl><a:tblPr${header ? ' firstRow="1"' : ""}/><a:tblGrid>${widths.map((width) => `<a:gridCol w="${emu(width)}"/>`).join("")}</a:tblGrid>${body.join("")}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  };

  const imageBox = (box: Box, { file, about }: Image): Shape => (slide) => {
    const id = ++slide.shapes;
    return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="Resim ${id}" descr="${xml(about)}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${slide.rels.add("image", `../media/${media.add(file)}`)}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${frame(box)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  };

  /** Parçaları kutuya yukarıdan aşağıya dizer; sığmayanları geri verir. Boş kutuya hep bir şey konur. */
  const place = (items: Item[], box: Box, scale: number): { shapes: Shape[]; height: number; rest: Item[] } => {
    const shapes: Shape[] = [];
    const { x, y, width } = box;
    let texts: Text[] = [];
    let start = 0;
    let at = 0;
    const flush = () => {
      if (texts.length) shapes.push(textBox({ x, y: y + start, width, height: at - start }, texts, scale));
      texts = [];
    };
    const stop = (rest: Item[]) => {
      flush();
      return { shapes, height: at, rest };
    };
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!;
      const after = items.slice(i + 1);
      const space = at && item.kind !== "text" ? 10 : 0;
      const room = box.height - at - space;
      if (item.kind === "text") {
        // Kutunun ya da resmin ardından gelen yazı ona yapışmasın.
        if (!texts.length) start = at += at ? Math.min(room, 8) : 0;
        const size = item.size * scale;
        const line = size * LINE;
        const before = texts.length ? item.before * scale : 0;
        const lines = wrap(item.heading ? { ...item, runs: item.runs.map((run) => ({ ...run, bold: true })) } : item, Math.max(size, width - item.indent * scale), size);
        const left = box.height - at;
        const next = items[i + 1];
        // Ara başlık, altındaki yazıdan kopup slaytın sonunda kalmaz.
        const tail = item.heading && next?.kind === "text" && at > 0 ? 2 * next.size * scale * LINE : 0;
        if (before + lines.length * line + tail <= left + 0.01) {
          texts.push(item);
          at += before + lines.length * line;
          continue;
        }
        const most = Math.floor((left - before) / line);
        if (at === 0 || (most >= 2 && lines.length - most >= 2)) {
          const [head, tailRuns] = cut(item.runs, lines[Math.max(1, most)] ?? Infinity);
          texts.push({ ...item, runs: head });
          at += before + Math.max(1, most) * line;
          return stop(tailRuns.length ? [{ ...item, runs: tailRuns, mark: undefined, count: undefined }, ...after] : after);
        }
        return stop([item, ...after]);
      }
      flush();
      if (item.kind === "image") {
        const whole = fit(item.width, item.height, width, box.height * (after.length ? 0.62 : 1));
        const size = fit(whole.width, whole.height, width, Math.max(1, room));
        if (at && size.height < whole.height * 0.6) return stop([item, ...after]);
        const side = item.align === "center" ? (width - size.width) / 2 : item.align === "right" ? width - size.width : 0;
        shapes.push(imageBox({ x: x + side, y: y + at + space, ...size }, item));
        at += space + size.height;
      } else if (item.kind === "table") {
        const { rows } = item;
        const count = rows[0]!.length;
        const size = Math.max(8, Math.round(tableSize(count) * scale));
        const widths = shareWidths(item.widths, count, width, 0.75);
        const heights = measure(rows, widths, size, item.header);
        const header = item.header && heights[0]! < box.height * 0.4 ? item.header : 0;
        let end = 0;
        let used = 0;
        while (end < rows.length && used + heights[end]! <= room + 0.01) used += heights[end++]!;
        const put = (part: Slot[][], sizes: number[]) => {
          const height = sizes.reduce((a, b) => a + b, 0);
          shapes.push(tableBox({ x, y: y + at + space, width: widths.reduce((a, b) => a + b, 0), height }, part, widths, sizes, size, item.header));
          at += space + height;
        };
        if (end === rows.length) {
          put(rows, heights);
          continue;
        }
        if (end <= header && at) return stop([item, ...after]);
        const again = rowsBetween(rows, 0, header);
        const rest = (from: number) => ({ ...item, header, rows: [...again, ...rowsBetween(rows, from, rows.length, header)] });
        if (end > header) {
          const part = rowsBetween(rows, 0, end);
          put(part, measure(part, widths, size, item.header));
          return stop([rest(end), ...after]);
        }
        // Tek başına slayttan uzun satır: her hücrenin sığan satırları burada, gerisi devamında.
        const fits = Math.max(1, Math.floor((room - (header ? heights[0]! : 0) - 2 * CELL.y) / (size * LINE)));
        const [top, below] = [rowsBetween(rows, 0, header + 1), rest(header)];
        const cutCell = (slot: Slot, side: 0 | 1) => {
          const runs = runsOf(slot.cell.content);
          const inner = widths.slice(slot.col, slot.col + slot.colspan).reduce((a, b) => a + b, 0) - 2 * CELL.x;
          const lines = wrap({ runs: runs.map((run) => (item.header > header ? { ...run, bold: true as const } : run)) }, Math.max(size, inner), size);
          slot.cell = { ...slot.cell, content: cut(runs, lines[fits] ?? Infinity)[side] };
        };
        for (const slot of new Set(top[header])) cutCell(slot, 0);
        for (const slot of new Set(below.rows[header])) cutCell(slot, 1);
        put(top, measure(top, widths, size, item.header));
        return stop([below, ...after]);
      } else {
        const pad = item.fill ? PAD * scale : 0;
        const each = Math.max(40, (width - GAP * (item.columns.length - 1)) / item.columns.length);
        const placed = item.columns.map((column, n) => place(column, { x: x + n * (each + GAP) + pad, y: y + at + space + pad, width: Math.max(30, each - 2 * pad), height: Math.max(20, room - 2 * pad) }, scale));
        const unfinished = placed.some(({ rest }) => rest.length);
        if (unfinished && at) return stop([item, ...after]);
        const height = Math.max(0, ...placed.map((part) => part.height)) + 2 * pad;
        if (item.fill) {
          const [ground, fill] = [{ x, y: y + at + space, width, height }, item.fill];
          shapes.push((slide) => `<p:sp><p:nvSpPr><p:cNvPr id="${++slide.shapes}" name="Kutu ${slide.shapes}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${frame(ground)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${solid(fill)}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>`);
        }
        shapes.push(...placed.flatMap((part) => part.shapes));
        at += space + height;
        if (unfinished) return stop([{ ...item, columns: placed.map(({ rest }) => rest) }, ...after]);
      }
    }
    return stop([]);
  };

  const slides: { xml: string; rels: Rels }[] = [];
  const add = (layout: number, title: { runs: Run[]; box: Box; size: number } | undefined, shapes: Shape[]) => {
    const slide: Slide = { rels: new Rels(), shapes: 1, filled: false };
    slide.rels.add("slideLayout", `../slideLayouts/slideLayout${layout}.xml`);
    const heading = title
      ? `<p:sp><p:nvSpPr><p:cNvPr id="${++slide.shapes}" name="Başlık"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${layout === 1 ? "ctrTitle" : "title"}"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p>${title.runs.map((run) => runXml(run, title.size, { heading: true }, slide)).join("")}<a:endParaRPr lang="${lang}" sz="${title.size * 100}"/></a:p></p:txBody></p:sp>`
      : "";
    const body = shapes.map((shape) => shape(slide)).join("");
    slides.push({ rels: slide.rels, xml: `<p:sld ${SPACES}><p:cSld>${TREE}${heading}${body}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>` });
  };
  /** Başlık kutusuna sığan en büyük yazı; hiçbiri sığmıyorsa `undefined`. */
  const titleSize = (runs: Run[], box: Box, sizes: number[]) => {
    const bold = runs.map((run) => ({ ...run, bold: true as const }));
    return sizes.find((size) => wrap({ runs: bold }, box.width, size).length * size * LINE <= box.height);
  };

  const cover: Run[] = [{ text: paper.title }];
  const coverSize = titleSize(cover, COVER, [44, 36, 28, 22, 16, 12]) ?? 12;
  add(1, { runs: cover, box: COVER, size: coverSize }, []);
  for (const blocks of slidesOf(paper.blocks)) {
    const [first, ...others] = blocks;
    const heading = first?.type === "heading" && first.content?.length ? runsOf(first.content) : undefined;
    const content = itemsOf([...(first?.children ?? []), ...others], 0, pictures);
    const alone = !!heading && !content.length;
    const box = alone ? COVER : TITLE;
    const size = heading && titleSize(heading, box, alone ? [40, 32, 24, 18, 14] : [32, 28, 24, 20, 16, 13]);
    const items = size ? content : itemsOf(blocks, 0, pictures);
    if (alone && size) {
      add(1, { runs: heading, box, size }, []);
      continue;
    }
    const top = size ? TITLE.y + TITLE.height + 14 : 40;
    const body: Box = { x: EDGE, y: top, width: WIDE - 2 * EDGE, height: BODY_END - top };
    let placed = place(items, body, 1);
    for (const scale of SCALES.slice(1)) {
      if (!placed.rest.length) break;
      placed = place(items, body, scale);
    }
    if (placed.rest.length) placed = place(items, body, CARRIED);
    const title = size ? { runs: heading!, box, size } : undefined;
    add(2, title, placed.shapes);
    const more: Run = { text: language === "tr" ? " (devam)" : " (continued)" };
    while (placed.rest.length) {
      placed = place(placed.rest, body, CARRIED);
      const runs = [...(heading ?? []), more];
      add(2, title && { runs, box, size: titleSize(runs, box, [title.size, 28, 24, 20, 16, 13, 11].filter((each) => each <= title.size)) ?? 11 }, placed.shapes);
    }
  }
  return wrapUp(paper.title, slides, media, lang);
}

const SPACES = `xmlns:a="${DRAWING}/main" xmlns:r="${OFFICE}" xmlns:p="${SHOW}"`;
const TREE = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';

/** Slaytları, PowerPoint'in beklediği ana slayt, düzen ve tema parçalarıyla paketler. */
function wrapUp(title: string, slides: { xml: string; rels: Rels }[], media: Media, lang: string): Package {
  const kind = "presentationml";
  const emu = (points: number) => Math.round(points * POINT);
  const holder = (id: number, name: string, ph: string, { x, y, width, height }: Box, body: string, levels = "") =>
    `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(width)}" cy="${emu(height)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody>${body}<a:lstStyle>${levels}</a:lstStyle><a:p><a:r><a:rPr lang="${lang}"/><a:t>${name}</a:t></a:r></a:p></p:txBody></p:sp>`;
  const body: Box = { x: EDGE, y: TITLE.y + TITLE.height + 14, width: WIDE - 2 * EDGE, height: BODY_END - TITLE.y - TITLE.height - 14 };
  const flat = (anchor: string) => `<a:bodyPr vert="horz" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${anchor}"><a:normAutofit/></a:bodyPr>`;
  const layout = (type: string, name: string, holders: string) =>
    `<p:sldLayout ${SPACES} type="${type}" preserve="1"><p:cSld name="${name}">${TREE}${holders}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  const text = (color: string) => `<a:solidFill><a:schemeClr val="${color}"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/>`;
  const levels = (style: (level: number) => string) => Array.from({ length: 9 }, (_, i) => style(i)).join("");
  const master = `<p:sldMaster ${SPACES}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>${TREE}${holder(2, "Başlık", 'type="title"', TITLE, flat("b"))}${holder(3, "İçerik", 'type="body" idx="1"', body, flat("t"))}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="0"/></a:spcBef><a:buNone/><a:defRPr sz="3200" b="1">${text("tx1")}</a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${levels((i) => `<a:lvl${i + 1}pPr marL="${emu((i + 1) * STEP)}" indent="${-emu(STEP)}" algn="l"><a:spcBef><a:spcPts val="500"/></a:spcBef><a:buFont typeface="Arial"/><a:buChar char="•"/><a:defRPr sz="2000">${text("tx1")}</a:defRPr></a:lvl${i + 1}pPr>`)}</p:bodyStyle><p:otherStyle>${levels((i) => `<a:lvl${i + 1}pPr marL="0" algn="l"><a:defRPr sz="1800">${text("tx1")}</a:defRPr></a:lvl${i + 1}pPr>`)}</p:otherStyle></p:txStyles></p:sldMaster>`;
  const color = (name: string, hex: string | undefined) => `<a:${name}>${hex ? `<a:srgbClr val="${hex}"/>` : '<a:sysClr val="windowText"/>'}</a:${name}>`;
  const scheme = [
    '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>',
    color("dk2", textColor("gray")),
    color("lt2", wash("gray", 0.12)),
    ...["green", "teal", "blue", "purple", "orange", "amber"].map((name, i) => color(`accent${i + 1}`, textColor(name))),
    color("hlink", textColor("blue")),
    color("folHlink", textColor("purple")),
  ].join("");
  const fonts = ["majorFont", "minorFont"].map((name) => `<a:${name}><a:latin typeface="Arial"/><a:ea typeface=""/><a:cs typeface=""/></a:${name}>`).join("");
  const three = (item: string) => item.repeat(3);
  const own = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const theme = `<a:theme xmlns:a="${DRAWING}/main" name="Mindfern"><a:themeElements><a:clrScheme name="Mindfern">${scheme}</a:clrScheme><a:fontScheme name="Mindfern">${fonts}</a:fontScheme><a:fmtScheme name="Mindfern"><a:fillStyleLst>${three(own)}</a:fillStyleLst><a:lnStyleLst>${three(`<a:ln w="9525">${own}</a:ln>`)}</a:lnStyleLst><a:effectStyleLst>${three("<a:effectStyle><a:effectLst/></a:effectStyle>")}</a:effectStyleLst><a:bgFillStyleLst>${three(own)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

  const rels = new Rels();
  const masterId = rels.add("slideMaster", "slideMasters/slideMaster1.xml");
  const list = slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="${rels.add("slide", `slides/slide${i + 1}.xml`)}"/>`).join("");
  for (const [type, target] of [["presProps", "presProps.xml"], ["viewProps", "viewProps.xml"], ["theme", "theme/theme1.xml"], ["tableStyles", "tableStyles.xml"]] as const) rels.add(type, target);
  const link = (...targets: [string, string][]) => { const made = new Rels(); for (const [type, target] of targets) made.add(type, target); return made; };
  return pack(
    title,
    [
      { path: "ppt/presentation.xml", type: `${kind}.presentation.main+xml`, text: `<p:presentation ${SPACES}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="${masterId}"/></p:sldMasterIdLst><p:sldIdLst>${list}</p:sldIdLst><p:sldSz cx="${WIDE * POINT}" cy="${HIGH * POINT}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>` },
      { path: "ppt/presProps.xml", type: `${kind}.presProps+xml`, text: `<p:presentationPr ${SPACES}/>` },
      { path: "ppt/viewProps.xml", type: `${kind}.viewProps+xml`, text: `<p:viewPr ${SPACES}/>` },
      { path: "ppt/tableStyles.xml", type: `${kind}.tableStyles+xml`, text: `<a:tblStyleLst xmlns:a="${DRAWING}/main" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>` },
      { path: "ppt/theme/theme1.xml", type: "theme+xml", text: theme },
      { path: "ppt/slideMasters/slideMaster1.xml", type: `${kind}.slideMaster+xml`, text: master },
      { path: "ppt/slideLayouts/slideLayout1.xml", type: `${kind}.slideLayout+xml`, text: layout("title", "Kapak", holder(2, "Başlık", 'type="ctrTitle"', COVER, flat("ctr"), '<a:lvl1pPr algn="ctr"><a:defRPr sz="4400" b="1"/></a:lvl1pPr>')) },
      { path: "ppt/slideLayouts/slideLayout2.xml", type: `${kind}.slideLayout+xml`, text: layout("obj", "Başlık ve içerik", holder(2, "Başlık", 'type="title"', TITLE, flat("b")) + holder(3, "İçerik", 'idx="1"', body, flat("t"))) },
      ...slides.map(({ xml: text }, i) => ({ path: `ppt/slides/slide${i + 1}.xml`, type: `${kind}.slide+xml`, text })),
    ],
    new Map([
      ["ppt/presentation.xml", rels],
      ["ppt/slideMasters/slideMaster1.xml", link(["slideLayout", "../slideLayouts/slideLayout1.xml"], ["slideLayout", "../slideLayouts/slideLayout2.xml"], ["theme", "../theme/theme1.xml"])],
      ...[1, 2].map((i) => [`ppt/slideLayouts/slideLayout${i}.xml`, link(["slideMaster", "../slideMasters/slideMaster1.xml"])] as const),
      ...slides.map((slide, i) => [`ppt/slides/slide${i + 1}.xml`, slide.rels] as const),
    ]),
    media,
  );
}
