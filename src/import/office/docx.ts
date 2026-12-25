import type { StoredBlock, StoredInline } from "../../editor/format";
import type { TagColor } from "../../store/look";
import type { Json } from "../../store/types";
import { fold } from "../../ui/Menu";
import { block, fileBlock, type Haul, joinInline, type Marks, plain, type TableCell, tableBlock, titleFrom, trimInline } from "../haul";
import type { Source } from "../zip";
import { attr, BOXES, deep, isMono, isOn, kid, kids, NAMED, nearestColor, number, Pack, PIXEL, type Rels, relId, safeLink, shift, toTex } from "./xml";

interface Style {
  name: string;
  based: string;
  paragraph?: Element;
  run?: Element;
}
interface Level {
  format: string;
  text: string;
  start: number;
  left?: number;
}
interface Numbering {
  levels: Level[];
  /** Aynı sayacı paylaşan listelerin ortak adı. */
  counter: string;
}
/** Paragrafın içindeki sıra: yazı, araya giren blok ya da onay kutusu. */
type Piece = { inline: StoredInline } | { block: StoredBlock } | { box: boolean };
interface Field {
  code: string;
  shown: boolean;
  box?: boolean;
}
/** Sonraki maddelerin altına girebileceği açık madde. */
interface Open {
  block: StoredBlock;
  left: number;
  level?: number;
  counter?: string;
}

const STYLES: Record<string, string> = {
  quote: "quote", "intense quote": "quote", "block text": "quote", quotations: "quote", alinti: "quote",
  code: "code", "source code": "code", "html preformatted": "code", "preformatted text": "code", "macro text": "code", kod: "code",
  caption: "caption", "resim yazisi": "caption",
  math: "math", toggle: "toggle", title: "title", "konu basligi": "title",
};
const WINGDINGS: Record<string, string> = { a8: "☐", "6f": "☐", "71": "☐", fe: "☑", fd: "☒", fc: "✓", e0: "→", df: "←", "4a": "🙂", a7: "▪", b7: "•" };
const TOO_DEEP = 40;

const twips = (value: string | undefined) => number(value) ?? undefined;
const pixels = (value: string | undefined) => Math.round((number(value) ?? 0) / PIXEL) || undefined;

export async function readDocx(source: Source, haul: Haul): Promise<void> {
  const pack = await Pack.open(source);
  const { path, root, rels } = await pack.main("document");
  const beside = async (type: string) => {
    const target = [...rels.values()].find((rel) => rel.type === type)?.target;
    return target ? { root: await pack.xml(target), rels: await pack.rels(target) } : undefined;
  };
  const [styles, numbering, footnotes, endnotes] = await Promise.all(["styles", "numbering", "footnotes", "endnotes"].map(beside));
  const reader = new Reader(source, haul, pack, readStyles(styles?.root), numbering?.root);
  const blocks = reader.blocks(kid(root, "body"), rels);
  const notes = reader.notes({ footnote: footnotes, endnote: endnotes });
  while (blocks[0]?.type === "divider") blocks.shift();
  while (blocks.at(-1)?.type === "divider") blocks.pop();
  // Yorumlar ve sayfa kenarındaki yazılar alınmaz; sessizce kaybolmasınlar diye söylenir.
  for (const { type, target } of rels.values()) {
    if (!["comments", "header", "footer"].includes(type)) continue;
    const left = await pack.xml(target).catch(() => undefined);
    if ([...deep(left, "t")].some((text) => text.textContent?.trim())) haul.skip(source.path || path, "part");
  }
  // Belgenin adı sayfanın adı olur; içinde yinelenmez.
  const title = reader.title && blocks[0] === reader.title ? plain(blocks.shift()!.content).replace(/\s+/g, " ").trim() : "";
  haul.page({ title: title || titleFrom(source.path || path), blocks: [...blocks, ...(notes.length ? [block("divider"), ...notes] : [])] });
}

function readStyles(root: Element | undefined): Map<string, Style> {
  const found = new Map<string, Style>();
  for (const style of kids(root)) {
    if (style.localName !== "style") continue;
    found.set(attr(style, "styleId") ?? "", { name: fold(attr(kid(style, "name"), "val") ?? ""), based: attr(kid(style, "basedOn"), "val") ?? "", paragraph: kid(style, "pPr"), run: kid(style, "rPr") });
  }
  return found;
}

class Reader {
  title?: StoredBlock;
  private readonly lists = new Map<string, Numbering>();
  private readonly counts = new Map<string, number[]>();
  private readonly fields: Field[] = [];
  private readonly noted: { type: "footnote" | "endnote"; id: string }[] = [];
  private depth = 0;

  constructor(
    private readonly source: Source,
    private readonly haul: Haul,
    private readonly pack: Pack,
    private readonly styles: ReadonlyMap<string, Style>,
    numbering: Element | undefined,
  ) {
    const all = [...kids(numbering)];
    const shapes = new Map(all.filter(({ localName }) => localName === "abstractNum").map((each) => [attr(each, "abstractNumId") ?? "", each]));
    for (const list of all.filter(({ localName }) => localName === "num")) {
      const shapeId = attr(kid(list, "abstractNumId"), "val") ?? "";
      let shape = shapes.get(shapeId);
      // Liste biçemi asıl tanımı başka bir listede tutar.
      const linked = attr(kid(shape, "numStyleLink"), "val");
      if (linked) shape = all.find((each) => attr(kid(each, "styleLink"), "val") === linked) ?? shape;
      const levels: Level[] = [];
      const read = (level: Element) => {
        const at = number(attr(level, "ilvl")) ?? 0;
        const indent = kid(level, "pPr", "ind");
        levels[at] = {
          format: attr(kid(level, "numFmt"), "val") ?? "decimal",
          text: attr(kid(level, "lvlText"), "val") ?? "",
          start: number(attr(kid(level, "start"), "val")) ?? 1,
          left: twips(attr(indent, "left") ?? attr(indent, "start")),
        };
      };
      for (const level of kids(shape)) if (level.localName === "lvl") read(level);
      const id = attr(list, "numId") ?? "";
      let own = false;
      for (const change of kids(list)) {
        if (change.localName !== "lvlOverride") continue;
        const at = number(attr(change, "ilvl")) ?? 0;
        const level = kid(change, "lvl");
        const start = number(attr(kid(change, "startOverride"), "val"));
        if (level) read(level);
        if (start !== undefined) {
          levels[at] = { ...(levels[at] ?? { format: "decimal", text: "" }), start };
          own = true;
        }
      }
      this.lists.set(id, { levels, counter: own ? `num ${id}` : `shape ${shapeId}` });
    }
  }

  private *chain(id: string | undefined): Generator<Style> {
    const seen = new Set<string>();
    for (let now = id; now && !seen.has(now); ) {
      seen.add(now);
      const style = this.styles.get(now);
      if (!style) return;
      yield style;
      now = style.based;
    }
  }

  private headingLevel(props: Element | undefined, style: Style[]): number | undefined {
    const direct = number(attr(kid(props, "outlineLvl"), "val"));
    if (direct !== undefined) return direct < 9 ? direct + 1 : undefined;
    for (const { name, paragraph } of style) {
      const outline = number(attr(kid(paragraph, "outlineLvl"), "val"));
      if (outline !== undefined) return outline < 9 ? outline + 1 : undefined;
      const named = /^(?:heading|baslik) ?([1-9])$/.exec(name);
      if (named) return Number(named[1]);
    }
    return undefined;
  }

  /** Gövdenin, hücrenin ya da yazı kutusunun blokları. */
  blocks(parent: Element | undefined, rels: Rels): StoredBlock[] {
    const made: StoredBlock[] = [];
    if (++this.depth > TOO_DEEP) {
      this.depth--;
      return made;
    }
    const open: Open[] = [];
    const visit = (from: Element | undefined) => {
      for (const child of kids(from)) {
        const { localName } = child;
        if (localName === "p") this.paragraph(child, rels, made, open);
        else if (localName === "tbl") {
          open.length = 0;
          made.push(...this.table(child, rels));
        } else if (localName === "sdt") {
          const gallery = attr(kid(child, "sdtPr", "docPartObj", "docPartGallery"), "val");
          if (gallery === "Table of Contents") made.push(block("contents"));
          else visit(kid(child, "sdtContent"));
        } else if (localName === "oMathPara" || localName === "oMath") made.push(block("math", undefined, { tex: toTex(child).trim() }));
        else if (["ins", "moveTo", "customXml", "smartTag"].includes(localName)) visit(child);
      }
    };
    visit(parent);
    this.depth--;
    return made;
  }

  private paragraph(element: Element, rels: Rels, made: StoredBlock[], open: Open[]) {
    const props = kid(element, "pPr");
    const styleId = attr(kid(props, "pStyle"), "val");
    const style = [...this.chain(styleId)];
    const heading = this.headingLevel(props, style);
    const kind = style.map(({ name }) => STYLES[name]).find(Boolean);
    if (style.some(({ name }) => /^toc [1-9]$/.test(name))) {
      if (made.at(-1)?.type !== "contents") made.push(block("contents"));
      return;
    }
    const plainStyle = heading !== undefined || kind !== undefined;
    const pieces = this.pieces(element, rels, plainStyle ? [] : style.flatMap(({ run }) => run ?? []));

    const listed = [props, ...style.map(({ paragraph }) => paragraph)].map((each) => kid(each, "numPr")).find(Boolean);
    const numId = attr(kid(listed, "numId"), "val") ?? style.map(({ paragraph }) => attr(kid(paragraph, "numPr", "numId"), "val")).find(Boolean);
    // Başlık biçemleri listenin hangi düzeyinde olduklarını yazmayabilir.
    const depth = Math.min(8, number(attr(kid(listed, "ilvl"), "val")) ?? (heading ? heading - 1 : 0));
    const list = numId && numId !== "0" ? this.lists.get(numId) : undefined;
    const level = list?.levels[depth];
    const indent = [props, ...style.map(({ paragraph }) => paragraph)].map((each) => kid(each, "ind")).map((each) => twips(attr(each, "left") ?? attr(each, "start")));
    // Alıntı gibi biçemler kendiliğinden içeridedir; bu onları üstteki maddenin parçası yapmaz.
    const left = indent[0] ?? (list ? (level?.left ?? indent.find((each) => each !== undefined) ?? (depth + 1) * 360) : 0);

    const texts = pieces.flatMap((piece) => ("inline" in piece ? [piece.inline] : []));
    const box = pieces.find((piece) => "box" in piece || ("inline" in piece && plain([piece.inline]).trim()));
    const empty = !plain(texts).trim() && !box;
    if (empty && !pieces.some((piece) => "block" in piece)) {
      // Boş paragraf Word'de aralık içindir; bizde blokların arası zaten açık. Alt çizgilisi ayraçtır.
      if (attr(kid(props, "pBdr", "bottom"), "val")) {
        open.length = 0;
        made.push(block("divider"));
      } else if (kind === "code" && made.at(-1)?.type === "code") addLine(made.at(-1)!, []);
      return;
    }

    const count = level && level.format !== "bullet" && level.format !== "none" ? this.next(list!, depth) : undefined;
    const align = attr(kid(props, "jc"), "val");
    const fill = this.fill(kid(props, "shd"));
    const look = { align: align === "center" ? "center" : align === "right" || align === "end" ? "right" : undefined, background: fill };

    if (kind === "math" || (kind === undefined && heading === undefined && !list && pieces.length && pieces.every((piece) => "inline" in piece && MATH.has(piece.inline)))) {
      open.length = 0;
      made.push(block("math", undefined, { tex: plain(texts).trim() }));
      return;
    }
    const mono = !list && heading === undefined && kind === undefined && texts.length > 0 && texts.every((item) => "text" in item && (item.code || !item.text.trim()));
    if (kind === "code" || mono) {
      open.length = 0;
      const last = made.at(-1);
      const lines: StoredInline[] = [{ text: plain(texts) }];
      if (last?.type === "code") addLine(last, lines);
      else made.push(block("code", lines));
      return;
    }

    const ticked = tick(box);
    const first = (content: StoredInline[]): { block: StoredBlock; item: boolean } => {
      if (ticked !== undefined) return { block: block("todo", untick(content), { ...look, done: ticked || undefined }), item: true };
      if (heading !== undefined) {
        const label = count === undefined ? "" : this.label(list!, depth);
        return { block: block("heading", label ? joinInline([{ text: `${label} ` }, ...content]) : content, { ...look, level: Math.min(heading, 3) }), item: false };
      }
      if (kind === "title") return { block: block("heading", content, { ...look, level: 1 }), item: false };
      if (kind === "quote" || kind === "toggle") return { block: block(kind, content, look), item: kind === "toggle" };
      if (level && level.format !== "none") {
        const mark = BOXES[level.text];
        if (mark !== undefined) return { block: block("todo", content, { ...look, done: mark || undefined }), item: true };
        return { block: block(count === undefined ? "bullet" : "number", content, look), item: true };
      }
      return { block: block("text", content, look), item: false };
    };

    const place = (next: StoredBlock, item: boolean) => {
      while (open.length) {
        const top = open.at(-1)!;
        const inside = item ? (list && top.counter === list.counter ? top.level! < depth : top.left < left) : left > 0 && left >= top.left;
        if (inside && next.type !== "heading" && next.type !== "divider") break;
        open.pop();
      }
      const home = open.length ? (open.at(-1)!.block.children ??= []) : made;
      if (next.type === "number" && count !== undefined && count !== 1 && home.at(-1)?.type !== "number") next.props = { ...next.props, start: count };
      home.push(next);
      if (item) open.push({ block: next, left, ...(list && { level: depth, counter: list.counter }) });
    };

    let run: StoredInline[] = [];
    let started = false;
    const flush = () => {
      const content = trimInline(run);
      run = [];
      if (!content.length && (started || ticked === undefined)) return;
      const next = started ? { block: block("text", content, look), item: false } : first(content);
      if (!started && kind === "title") this.title ??= next.block;
      if (kind === "caption" && made.at(-1)?.type === "image" && !made.at(-1)!.props!.caption) made.at(-1)!.props!.caption = plain(content);
      else place(next.block, next.item);
      started = true;
    };
    for (const piece of pieces) {
      if ("inline" in piece) run.push(piece.inline);
      else if ("box" in piece) run.push(...(piece === box ? [] : [{ text: piece.box ? "☑" : "☐" }]));
      else {
        flush();
        if (piece.block.type !== "divider") {
          // Maddenin içindeki resim maddenin altında kalır.
          if (open.length && started) (open.at(-1)!.block.children ??= []).push(piece.block);
          else place(piece.block, false);
        } else if (made.at(-1)?.type !== "divider") place(piece.block, false);
      }
    }
    flush();
  }

  private next({ levels, counter }: Numbering, depth: number): number {
    let counts = this.counts.get(counter);
    if (!counts) this.counts.set(counter, (counts = []));
    counts[depth] = (counts[depth] ?? (levels[depth]?.start ?? 1) - 1) + 1;
    counts.length = depth + 1;
    return counts[depth]!;
  }

  /** Numaralı başlıkta görünen sıra: "2.1". */
  private label({ levels, counter }: Numbering, depth: number): string {
    const counts = this.counts.get(counter)!;
    return levels[depth]!.text.replace(/%([1-9])/g, (_, digit: string) => {
      const at = Number(digit) - 1;
      return written(counts[at] ?? levels[at]?.start ?? 1, levels[at]?.format ?? "decimal");
    }).trim();
  }

  private fill(shade: Element | undefined): TagColor | undefined {
    return nearestColor(attr(shade, "fill"), "fill");
  }

  /** Paragrafın içindekiler, sırasıyla. */
  private pieces(element: Element, rels: Rels, base: Element[]): Piece[] {
    const made: Piece[] = [];
    const visit = (from: Element | undefined, link: string | undefined) => {
      for (const child of kids(from)) {
        const { localName } = child;
        if (localName === "r") this.run(child, rels, base, link, made);
        else if (localName === "hyperlink") {
          const anchor = attr(child, "anchor");
          const target = rels.get(relId(child))?.target;
          visit(child, safeLink(target && anchor ? `${target}#${anchor}` : target) ?? link);
        } else if (localName === "fldSimple") visit(child, linkIn(attr(child, "instr") ?? "") ?? link);
        else if (localName === "sdt") {
          const box = kid(child, "sdtPr", "checkbox");
          if (box) made.push({ box: kid(box, "checked") !== undefined && isOn(attr(kid(box, "checked"), "val")) });
          else visit(kid(child, "sdtContent"), link);
        } else if (localName === "oMath" || localName === "oMathPara") {
          const formula = { text: toTex(child).trim() };
          MATH.add(formula);
          if (formula.text) made.push({ inline: formula });
        } else if (["ins", "moveTo", "smartTag", "customXml", "bdo", "dir"].includes(localName)) visit(child, link);
      }
    };
    visit(element, undefined);
    return made;
  }

  private run(element: Element, rels: Rels, base: Element[], outer: string | undefined, made: Piece[]) {
    const own = kid(element, "rPr");
    const layers = [own, ...[...this.chain(attr(kid(own, "rStyle"), "val"))].map(({ run }) => run), ...base];
    const first = (name: string) => layers.map((layer) => kid(layer, name)).find(Boolean);
    const on = (name: string) => { const found = first(name); return !!found && isOn(attr(found, "val")); };
    if (on("vanish")) return;
    const link = outer ?? this.fields.map(({ code, shown }) => (shown ? linkIn(code) : undefined)).findLast(Boolean);
    const font = first("rFonts");
    const highlight = attr(first("highlight"), "val");
    const color = link ? undefined : nearestColor(attr(first("color"), "val"), "text");
    const mono = isMono(attr(font, "ascii") ?? attr(font, "hAnsi"));
    const shade = this.fill(first("shd"));
    // Kod yazısının gri zemini biçimin kendisindendir.
    const background = (highlight && NAMED[highlight]) || (mono && shade === "gray" ? undefined : shade);
    const marks: Marks = {
      ...(on("b") && { bold: true }),
      ...(on("i") && { italic: true }),
      ...(!link && on("u") && first("u") && attr(first("u"), "val") !== undefined && { underline: true }),
      ...((on("strike") || on("dstrike")) && { strike: true }),
      ...(mono && { code: true }),
      ...(color && { color }),
      ...(background && { background }),
      ...(link && { link }),
    };
    const raised = attr(first("vertAlign"), "val");
    const say = (text: string) => {
      const field = this.fields.at(-1);
      if (text && (!field || field.shown)) made.push({ inline: { text: raised === "superscript" || raised === "subscript" ? shift(text, raised === "superscript") : text, ...marks } });
    };
    for (const child of kids(element)) {
      switch (child.localName) {
        case "t":
          say(child.textContent ?? "");
          break;
        case "tab":
        case "ptab":
          say("\t");
          break;
        case "cr":
          say("\n");
          break;
        case "br":
          if (attr(child, "type") === "page") made.push({ block: block("divider") });
          else say("\n");
          break;
        case "noBreakHyphen":
          say("‑");
          break;
        case "sym": {
          const code = (attr(child, "char") ?? "").toLowerCase().replace(/^f0/, "");
          say(/wingdings|symbol/i.test(attr(child, "font") ?? "") ? (WINGDINGS[code] ?? "") : String.fromCodePoint(Number.parseInt(code, 16) || 0x20));
          break;
        }
        case "ruby":
          for (const text of deep(kid(child, "rubyBase"), "t")) say(text.textContent ?? "");
          break;
        case "fldChar": {
          const type = attr(child, "fldCharType");
          const check = kid(child, "ffData", "checkBox");
          if (type === "begin") this.fields.push({ code: "", shown: false, ...(check && { box: isOn(attr(kid(check, "checked") ?? kid(check, "default"), "val") ?? (kid(check, "checked") ? undefined : "0")) }) });
          else if (type === "separate" && this.fields.length) this.fields.at(-1)!.shown = true;
          else if (type === "end") {
            const ended = this.fields.pop();
            if (ended?.box !== undefined) made.push({ box: ended.box });
          }
          break;
        }
        case "instrText":
          if (this.fields.length) this.fields.at(-1)!.code += child.textContent ?? "";
          break;
        case "footnoteReference":
        case "endnoteReference": {
          this.noted.push({ type: child.localName === "footnoteReference" ? "footnote" : "endnote", id: attr(child, "id") ?? "" });
          made.push({ inline: { text: shift(String(this.noted.length), true) } });
          break;
        }
        case "drawing":
        case "pict":
        case "object":
          this.drawing(child, rels, made);
      }
    }
  }

  /** Resimler ve yazı kutularının içindekiler. */
  private drawing(element: Element, rels: Rels, made: Piece[]) {
    const missing = (name: string, reason: "missing" | "type" = "missing") => this.haul.skip(`${this.source.path}: ${name}`, reason);
    const image = (id: string, width: number | undefined) => {
      const rel = rels.get(id);
      const part = rel && !rel.external ? this.pack.part(rel.target) : undefined;
      const name = (rel?.target ?? "").split("/").at(-1) || "?";
      if (part) made.push({ block: fileBlock(this.haul.attach(part, name), name, { width }) });
      else missing(name);
    };
    const visit = (from: Element, width: number | undefined) => {
      for (const child of kids(from)) {
        const { localName } = child;
        if (localName === "inline" || localName === "anchor") visit(child, pixels(attr(kid(child, "extent"), "cx")));
        else if (localName === "pic") {
          const inGroup = pixels(attr(kid(child, "spPr", "xfrm", "ext"), "cx"));
          const blip = kid(child, "blipFill", "blip");
          image(relId(blip, "embed") || relId(blip, "link"), from.localName === "wgp" || from.localName === "grpSp" ? inGroup : (width ?? inGroup));
        } else if (localName === "imagedata") image(relId(child), points(attr(from, "style")));
        else if (localName === "txbxContent") made.push(...this.blocks(child, rels).map((each) => ({ block: each })));
        else if (localName === "rect" && isOn(attr(child, "hr") ?? "0")) made.push({ block: block("divider") });
        else if (localName === "chart" || localName === "relIds") missing(rels.get(relId(child) || relId(child, "dm"))?.target.split("/").at(-1) ?? localName, "type");
        else visit(child, width);
      }
    };
    visit(element, undefined);
  }

  private table(element: Element, rels: Rels): StoredBlock[] {
    const lines = [...rowsIn(element)];
    const props = kid(element, "tblPr");
    const styleName = this.styles.get(attr(kid(props, "tblStyle"), "val") ?? "")?.name ?? "";
    const after: StoredBlock[] = [];
    const rowsOf = lines.map((line) => [...cellsIn(line)]);

    if (styleName === "columns" && lines.length === 1 && rowsOf[0]!.length > 1) {
      return [block("columns", undefined, undefined, rowsOf[0]!.map((cell) => block("column", undefined, undefined, filled(this.blocks(cell, rels)))))];
    }
    // Tek hücreli tablo Word'de kutu çizmek içindir.
    if (lines.length === 1 && rowsOf[0]!.length === 1) {
      const [head, ...rest] = this.blocks(rowsOf[0]![0], rels);
      const background = this.fill(kid(rowsOf[0]![0], "tcPr", "shd"));
      const lead = head?.type === "text" ? head : undefined;
      const [first, ...others] = lead?.content ?? [];
      const icon = first && "text" in first ? /^(\p{Extended_Pictographic}[\p{M}\u200d\ufe0f\p{Extended_Pictographic}\p{Emoji_Modifier}]*)\s+/u.exec(first.text) : null;
      const content = icon ? trimInline([{ ...(first as { text: string }), text: (first as { text: string }).text.slice(icon[0].length) }, ...others]) : lead?.content;
      return head ? [block("callout", content, { background, ...(icon && { icon: JSON.stringify({ emoji: icon[1]! }) }) }, lead ? [...(lead.children ?? []), ...rest] : [head, ...rest])] : [];
    }

    /** Sütunun başladığı yer → aşağı uzayan hücre. */
    let tall = new Map<number, TableCell>();
    const rows: TableCell[][] = [];
    lines.forEach((line, i) => {
      const skipped = number(attr(kid(line, "trPr", "gridBefore"), "val")) ?? 0;
      let col = skipped;
      const row: TableCell[] = Array.from({ length: Math.min(skipped, 60) }, () => ({ content: [] }));
      const next = new Map<number, TableCell>();
      const grown: TableCell[] = [];
      for (const cell of rowsOf[i]!) {
        const cellProps = kid(cell, "tcPr");
        const colspan = Math.max(1, Math.min(60, number(attr(kid(cellProps, "gridSpan"), "val")) ?? 1));
        const merge = kid(cellProps, "vMerge");
        const above = merge && (attr(merge, "val") ?? "continue") === "continue" ? tall.get(col) : undefined;
        if (above) {
          grown.push(above);
          next.set(col, above);
        } else {
          const made: TableCell & { props?: Record<string, Json> } = { content: this.cell(cell, rels, after), ...(colspan > 1 && { colspan }) };
          const align = attr(kid(cell, "p", "pPr", "jc"), "val");
          const background = this.fill(kid(cellProps, "shd"));
          LOOKS.set(made, { ...(align === "center" && { align }), ...((align === "right" || align === "end") && { align: "right" }), ...(background && { background }) });
          row.push(made);
          if (merge) next.set(col, made);
        }
        col += colspan;
      }
      // Bütün hücreleri yukarıdan uzayan satır, editörün kabul etmediği hücresiz satır olurdu.
      if (!row.length) return;
      for (const cell of grown) cell.rowspan = (cell.rowspan ?? 1) + 1;
      tall = next;
      rows.push(row);
    });
    if (!rows.length) return after;
    const look = kid(props, "tblLook");
    const marked = isOn(attr(kid(lines[0], "trPr", "tblHeader"), "val")) && !!kid(lines[0], "trPr", "tblHeader");
    const styled = !!styleName && !/^(table grid|table normal|normal table|tablo kilavuzu)$/.test(styleName) && (attr(look, "firstRow") === "1" || (Number.parseInt(attr(look, "val") ?? "0", 16) & 0x20) > 0);
    const bold = rows.length > 1 && rows[0]!.some(({ content }) => content.length) && rows[0]!.every(({ content }) => content.every((item) => "text" in item && item.bold)) && !rows[1]!.every(({ content }) => content.every((item) => "text" in item && item.bold));
    const made = tableBlock(rows, marked || styled || bold ? 1 : 0);
    dress(made, rows);
    // Başlık satırını editör kendisi kalın ve gri gösterir.
    if (made.table!.headerRows) {
      for (const cell of made.table!.rows[0]!) {
        if (cell.content.every((item) => "text" in item && item.bold)) cell.content = cell.content.map((item) => { const { bold: _, ...rest } = item as Marks & { text: string }; return rest; });
        if (cell.props?.background === "gray") delete cell.props.background;
        if (cell.props && !Object.keys(cell.props).length) delete cell.props;
      }
    }
    const widths = [...kids(kid(element, "tblGrid"))].filter(({ localName }) => localName === "gridCol").map((each) => Math.round((number(attr(each, "w")) ?? 0) / 15));
    if (widths.length === made.table!.columns.length) made.table!.columns = widths.map((width) => width || null);
    return [made, ...after];
  }

  /** Hücrede yalnız yazı durabilir: maddeler işaretiyle, iç tablo satır satır yazılır; resim tablonun altına iner. */
  private cell(element: Element, rels: Rels, after: StoredBlock[]): StoredInline[] {
    const lines: StoredInline[][] = [];
    const visit = (blocks: StoredBlock[], pad: string) => {
      let count = 0;
      for (const each of blocks) {
        const { type, props = {}, content = [], children = [], table } = each;
        count = type === "number" ? (count ? count + 1 : typeof props.start === "number" ? props.start : 1) : 0;
        if (type === "image" || type === "file") after.push(each);
        else if (table) for (const row of table.rows) lines.push(row.filter(({ content }) => content.length).flatMap((cell, i): StoredInline[] => (i ? [{ text: " | " }, ...cell.content] : cell.content)));
        else if (type === "math") lines.push([{ text: String(props.tex ?? "") }]);
        else if (type !== "divider" && type !== "contents") {
          const mark = type === "bullet" ? "• " : type === "number" ? `${count}. ` : type === "todo" ? (props.done ? "☑ " : "☐ ") : "";
          if (content.length) lines.push([...(pad || mark ? [{ text: pad + mark }] : []), ...content]);
        }
        visit(children, type === "column" || type === "columns" || type === "callout" ? pad : `${pad}  `);
      }
    };
    visit(this.blocks(element, rels), "");
    return joinInline(lines.flatMap((line, i): StoredInline[] => (i ? [{ text: "\n" }, ...line] : line)));
  }

  notes(parts: Record<"footnote" | "endnote", { root?: Element; rels: Rels } | undefined>): StoredBlock[] {
    const found = new Map((["footnote", "endnote"] as const).flatMap((type) => [...kids(parts[type]?.root)].map((note) => [`${type} ${attr(note, "id")}`, note] as const)));
    const made: StoredBlock[] = [];
    // Notun içinde başka nota gönderme olamaz; yine de liste okunurken uzarsa o da okunur.
    for (let i = 0; i < this.noted.length && i < 10_000; i++) {
      const { type, id } = this.noted[i]!;
      const note = found.get(`${type} ${id}`);
      const after: StoredBlock[] = [];
      made.push(block("number", note ? trimInline(this.cell(note, parts[type]!.rels, after)) : []), ...after);
    }
    return made;
  }
}

/** Formülden gelen yazılar; tek başına duran formül kendi bloğu olur. */
const MATH = new WeakSet<StoredInline>();
/** `tableBlock` hücrenin görünümünü almaz; tablo kurulunca eklenir. */
const LOOKS = new WeakMap<TableCell, Record<string, Json>>();
function dress(made: StoredBlock, rows: TableCell[][]) {
  rows.forEach((row, i) =>
    row.forEach((cell, j) => {
      const look = LOOKS.get(cell);
      const target = made.table!.rows[i]![j]!;
      if (look && Object.keys(look).length) target.props = { ...target.props, ...look };
    }),
  );
}

function* rowsIn(table: Element): Generator<Element> {
  for (const child of kids(table)) {
    if (child.localName === "tr") {
      if (!kid(child, "trPr", "del")) yield child;
    } else if (["sdt", "sdtContent", "customXml", "ins"].includes(child.localName)) yield* rowsIn(child);
  }
}
function* cellsIn(row: Element): Generator<Element> {
  for (const child of kids(row)) {
    if (child.localName === "tc") yield child;
    else if (["sdt", "sdtContent", "customXml"].includes(child.localName)) yield* cellsIn(child);
  }
}

/** Sütunun içi boş kalamaz. */
const filled = (blocks: StoredBlock[]) => (blocks.length ? blocks : [block("text")]);

function addLine(code: StoredBlock, line: StoredInline[]) {
  code.content = joinInline([...(code.content ?? []), { text: "\n" }, ...line]);
}

const linkIn = (code: string) => safeLink(/^\s*HYPERLINK\s+(?!\\l)"([^"]*)"/i.exec(code)?.[1]);
const points = (style: string | undefined) => {
  const found = /(?:^|;)\s*width:\s*([\d.]+)(pt|in|px)?/i.exec(style ?? "");
  return found ? Math.round(Number(found[1]) * (found[2] === "in" ? 96 : found[2] === "px" ? 1 : 96 / 72)) : undefined;
};

/** Paragrafın başındaki onay kutusu; yoksa `undefined`. */
function tick(first: Piece | undefined): boolean | undefined {
  if (!first || "block" in first) return undefined;
  if ("box" in first) return first.box;
  const text = plain([first.inline]).trimStart();
  const box = Object.keys(BOXES).find((mark) => text.startsWith(mark));
  return box === undefined ? undefined : BOXES[box];
}
function untick(content: StoredInline[]): StoredInline[] {
  const [first, ...rest] = content;
  if (!first || !("text" in first)) return content;
  const box = Object.keys(BOXES).find((mark) => first.text.startsWith(mark));
  return trimInline([{ ...first, text: box ? first.text.slice(box.length) : first.text }, ...rest]);
}

function written(value: number, format: string): string {
  if (format === "lowerLetter" || format === "upperLetter") {
    const letters = String.fromCharCode(97 + ((value - 1) % 26)).repeat(Math.ceil(value / 26));
    return format === "upperLetter" ? letters.toUpperCase() : letters;
  }
  if (format !== "lowerRoman" && format !== "upperRoman") return String(value);
  let text = "";
  let rest = value;
  for (const [size, mark] of [[1000, "m"], [900, "cm"], [500, "d"], [400, "cd"], [100, "c"], [90, "xc"], [50, "l"], [40, "xl"], [10, "x"], [9, "ix"], [5, "v"], [4, "iv"], [1, "i"]] as const) {
    for (; rest >= size; rest -= size) text += mark;
  }
  return format === "upperRoman" ? text.toUpperCase() : text;
}
