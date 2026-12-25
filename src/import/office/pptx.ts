import type { StoredBlock, StoredInline } from "../../editor/format";
import { block, fileBlock, type Haul, joinInline, plain, type TableCell, tableBlock, titleFrom, trimInline } from "../haul";
import type { Source } from "../zip";
import { attr, BOXES, isMono, isOn, kid, kids, NAMED, nearestColor, number, Pack, PIXEL, type Rels, relId, safeLink, shift, toTex } from "./xml";

/** Bunlar her slaytta yinelenir; içerik değildir. */
const FURNITURE = new Set(["dt", "ftr", "sldNum", "hdr"]);
/** Konuşmacı notlarının simgesi; dile bağlı olmasın diye yazı değil. */
const NOTES = "🎤";

interface Sheet {
  root: Element;
  rels: Rels;
}
interface Slide extends Sheet {
  layout?: Sheet;
  master?: Sheet;
  theme: ReadonlyMap<string, string>;
}

export async function readPptx(source: Source, haul: Haul): Promise<void> {
  const pack = await Pack.open(source);
  const { root, rels } = await pack.main("presentation");
  const known = new Map<string, Promise<Sheet | undefined>>();
  const open = (path: string | undefined) => {
    if (!path) return undefined;
    let found = known.get(path);
    if (!found) known.set(path, (found = pack.xml(path).then(async (sheet) => sheet && { root: sheet, rels: await pack.rels(path) })));
    return found;
  };
  const beside = (sheet: Sheet | undefined, type: string) => [...(sheet?.rels.values() ?? [])].find((rel) => rel.type === type)?.target;

  const slides: StoredBlock[][] = [];
  let title = "";
  for (const entry of kids(kid(root, "sldIdLst"))) {
    const target = rels.get(relId(entry))?.target;
    const sheet = target ? await pack.xml(target) : undefined;
    if (!sheet) {
      haul.skip(`${source.path}: ${target?.split("/").at(-1) ?? "?"}`, "missing");
      continue;
    }
    const own = { root: sheet, rels: await pack.rels(target!) };
    const layout = await open(beside(own, "slideLayout"));
    const master = await open(beside(layout, "slideMaster"));
    const theme = await open(beside(master, "theme"));
    const slide: Slide = { ...own, layout, master, theme: new Map([...kids(kid(theme?.root, "themeElements", "clrScheme"))].map((color) => { const [value] = kids(color); return [color.localName, attr(value, "lastClr") ?? attr(value, "val") ?? ""]; })) };
    const reader = new SlideReader(source, haul, pack, slide);
    const { heading, cover, blocks } = reader.read();
    const noted = beside(own, "notesSlide");
    const notes = noted ? reader.notes(await pack.xml(noted)) : [];
    // Yalnız adı olan ilk slayt kapaktır; uygulamanın sunumunda kapağı sayfanın adı doldurur.
    if (!slides.length && !title && cover && heading && !blocks.length && !notes.length) {
      title = plain(heading).replace(/\s+/g, " ").trim();
      continue;
    }
    const all = [
      ...(heading ? [block("heading", heading, { level: cover ? 1 : 2 })] : []),
      ...blocks,
      ...(notes.length ? [block("toggle", NOTES, undefined, notes)] : []),
    ];
    if (all.length) slides.push(all);
  }
  haul.page({ title: title || titleFrom(source.path), blocks: slides.flatMap((slide, i) => (i ? [block("divider"), ...slide] : slide)) });
}

/** Maddenin işareti: yok, simge ya da kaçtan başladığı belli sayı. */
type Bullet = { mark: string } | { from: number } | undefined;

class SlideReader {
  constructor(
    private readonly source: Source,
    private readonly haul: Haul,
    private readonly pack: Pack,
    private readonly slide: Slide,
  ) {}

  read(): { heading?: StoredInline[]; cover: boolean; blocks: StoredBlock[] } {
    let heading: StoredInline[] | undefined;
    let cover = false;
    const blocks: StoredBlock[] = [];
    const visit = (parent: Element | undefined) => {
      for (const shape of kids(parent)) {
        switch (shape.localName) {
          case "grpSp":
            visit(shape);
            break;
          case "sp": {
            const { type } = this.holder(shape);
            if (FURNITURE.has(type ?? "")) break;
            if ((type === "title" || type === "ctrTitle") && !heading) {
              const lines = [...kids(kid(shape, "txBody"))].filter(({ localName }) => localName === "p").map((line) => this.inline(line));
              const content = trimInline(lines.flatMap((line, i): StoredInline[] => (i ? [{ text: "\n" }, ...line] : line)));
              if (content.length) heading = content;
              cover = type === "ctrTitle";
            } else blocks.push(...this.text(shape));
            break;
          }
          case "pic":
            blocks.push(...this.picture(shape));
            break;
          case "graphicFrame":
            blocks.push(...this.frame(shape));
        }
      }
    };
    visit(kid(this.slide.root, "cSld", "spTree"));
    return { heading, cover, blocks };
  }

  notes(root: Element | undefined): StoredBlock[] {
    const body = [...kids(kid(root, "cSld", "spTree"))].find((shape) => this.holder(shape).type === "body");
    return [...kids(kid(body, "txBody"))].flatMap((line) => {
      const content = line.localName === "p" ? trimInline(this.inline(line)) : [];
      return content.length ? [block("text", content)] : [];
    });
  }

  private holder(shape: Element): { type?: string; idx?: string } {
    const [about] = kids(shape);
    const holder = kid(about, "nvPr", "ph");
    return holder ? { type: attr(holder, "type") ?? "obj", idx: attr(holder, "idx") } : {};
  }

  /** Paragrafın biçimini sırasıyla veren yerler: kendisi, kutusu, düzeni ve ana slaytı. */
  private styles(shape: Element): (Element | undefined)[] {
    const { type, idx } = this.holder(shape);
    const own = kid(shape, "txBody", "lstStyle");
    if (!type) return [own];
    const match = (sheet: Sheet | undefined, by: (holder: { type?: string; idx?: string }) => boolean) =>
      kid([...kids(kid(sheet?.root, "cSld", "spTree"))].find((each) => by(this.holder(each))), "txBody", "lstStyle");
    const body = type === "obj" || type === "body";
    const inLayout = match(this.slide.layout, (each) => (idx !== undefined ? each.idx === idx : each.type === type));
    const inMaster = match(this.slide.master, (each) => each.type === (body || type === "subTitle" ? "body" : type));
    return [own, inLayout, inMaster, kid(this.slide.master?.root, "txStyles", body || type === "subTitle" ? "bodyStyle" : "otherStyle")];
  }

  private bullet(props: Element | undefined, styles: (Element | undefined)[], level: number): Bullet {
    for (const place of [props, ...styles.map((style) => kid(style, `lvl${level + 1}pPr`))]) {
      for (const each of kids(place)) {
        if (each.localName === "buNone") return undefined;
        if (each.localName === "buChar") return { mark: attr(each, "char") ?? "•" };
        if (each.localName === "buBlip") return { mark: "•" };
        if (each.localName === "buAutoNum") return { from: number(attr(each, "startAt")) ?? 1 };
      }
    }
    return undefined;
  }

  private text(shape: Element): StoredBlock[] {
    const styles = this.styles(shape);
    const made: StoredBlock[] = [];
    const open: { block: StoredBlock; level: number }[] = [];
    for (const line of kids(kid(shape, "txBody"))) {
      if (line.localName !== "p") continue;
      const props = kid(line, "pPr");
      const level = Math.min(8, number(attr(props, "lvl")) ?? 0);
      const content = trimInline(this.inline(line));
      if (!content.length) continue;
      const bullet = this.bullet(props, styles, level);
      const align = attr(props, "algn");
      const look = { align: align === "ctr" ? "center" : align === "r" ? "right" : undefined };
      const [first] = content;
      const mono = content.every((item) => "text" in item && (item.code || !item.text.trim()));
      let next: StoredBlock;
      if (bullet && "mark" in bullet) next = bullet.mark in BOXES ? block("todo", content, { ...look, done: BOXES[bullet.mark] || undefined }) : block("bullet", content, look);
      else if (bullet) next = block("number", content, look);
      else if (mono) next = block("code", plain(content));
      else if (content.length === 1 && FORMULAS.has(line) && first && "text" in first) next = block("math", undefined, { tex: first.text });
      else next = block("text", content, look);
      while (open.length && (open.at(-1)!.level > level || (open.at(-1)!.level === level && bullet))) open.pop();
      // Maddesiz satır ancak daha içerideyse maddenin altındadır.
      if (!bullet) while (open.length && open.at(-1)!.level >= level) open.pop();
      const home = open.length ? (open.at(-1)!.block.children ??= []) : made;
      const last = home.at(-1);
      if (next.type === "code" && last?.type === "code") {
        last.content = joinInline([...last.content!, { text: "\n" }, ...next.content!]);
        continue;
      }
      if (bullet && "from" in bullet && bullet.from !== 1 && last?.type !== "number") next.props = { ...next.props, start: bullet.from };
      home.push(next);
      if (bullet) open.push({ block: next, level });
    }
    return made;
  }

  private color(parent: Element | undefined, use: "text" | "fill") {
    const [value] = kids(kid(parent, "solidFill") ?? (parent?.localName === "highlight" ? parent : undefined));
    if (!value) return undefined;
    if (value.localName === "prstClr") return NAMED[attr(value, "val") ?? ""];
    const name = attr(value, "val") ?? "";
    // Ana slaytın tx1 ve bg1 dediği renkler temada dk1 ve lt1 diye durur.
    const hex = value.localName === "schemeClr" ? this.slide.theme.get({ tx1: "dk1", bg1: "lt1", tx2: "dk2", bg2: "lt2" }[name] ?? name) : value.localName === "sysClr" ? attr(value, "lastClr") : name;
    const by = (kind: string) => (number(attr(kid(value, kind), "val")) ?? (kind === "lumMod" ? 100_000 : 0)) / 100_000;
    return nearestColor(hex, use, by("lumOff") || by("lumMod") - 1);
  }

  private inline(line: Element): StoredInline[] {
    const made: StoredInline[] = [];
    let formulas = 0;
    for (const part of kids(line)) {
      const { localName } = part;
      if (localName === "br") made.push({ text: "\n" });
      else if (localName === "r" || localName === "fld") {
        const props = kid(part, "rPr");
        const click = kid(props, "hlinkClick");
        const link = attr(click, "action") ? undefined : safeLink(this.slide.rels.get(relId(click))?.target);
        const color = link ? undefined : this.color(props, "text");
        const background = this.color(kid(props, "highlight"), "fill");
        const raised = number(attr(props, "baseline")) ?? 0;
        const text = part.localName === "fld" && attr(part, "type") === "slidenum" ? "" : (kid(part, "t")?.textContent ?? "").replace(/\v|_x000B_/g, "\n");
        made.push({
          text: raised ? shift(text, raised > 0) : text,
          ...(isOn(attr(props, "b") ?? "0") && { bold: true }),
          ...(isOn(attr(props, "i") ?? "0") && { italic: true }),
          ...(!link && isOn(attr(props, "u") ?? "none") && { underline: true }),
          ...(/Strike$/.test(attr(props, "strike") ?? "") && { strike: true }),
          ...(isMono(attr(kid(props, "latin"), "typeface")) && { code: true }),
          ...(color && { color }),
          ...(background && { background }),
          ...(link && { link }),
        });
      } else if (localName === "m") {
        made.push({ text: [...kids(part)].map(toTex).join("").trim() });
        formulas++;
      }
    }
    if (formulas && made.length === formulas) FORMULAS.add(line);
    return joinInline(made);
  }

  private missing(name: string, reason: "missing" | "type" = "missing") {
    this.haul.skip(`${this.source.path}: ${name}`, reason);
  }

  private picture(shape: Element): StoredBlock[] {
    const about = kid(shape, "nvPicPr", "nvPr");
    const media = [...kids(kid(about, "extLst"))].map((each) => kid(each, "media")).find(Boolean);
    const id = relId(media, "embed") || relId(kid(shape, "blipFill", "blip"), "embed") || relId(kid(shape, "blipFill", "blip"), "link");
    const rel = this.slide.rels.get(id);
    const name = rel?.target.split("/").at(-1) || "?";
    const part = rel && !rel.external ? this.pack.part(rel.target) : undefined;
    if (!part) {
      this.missing(name);
      return [];
    }
    const width = Math.round((number(attr(kid(shape, "spPr", "xfrm", "ext"), "cx")) ?? 0) / PIXEL) || undefined;
    return [fileBlock(this.haul.attach(part, name), name, { width })];
  }

  private frame(shape: Element): StoredBlock[] {
    const data = kid(shape, "graphic", "graphicData");
    const table = kid(data, "tbl");
    if (!table) {
      const inside = kid(data, "pic");
      if (inside) return this.picture(inside);
      const [part] = kids(data);
      if (part) this.missing(this.slide.rels.get(relId(part) || relId(part, "dm"))?.target.split("/").at(-1) ?? attr(kid(shape, "nvGraphicFramePr", "cNvPr"), "name") ?? part.localName, "type");
      return [];
    }
    const lines = [...kids(table)].filter(({ localName }) => localName === "tr");
    const looks: Record<string, string>[][] = [];
    const rows = lines.map((line) => {
      const look: Record<string, string>[] = [];
      looks.push(look);
      return [...kids(line)].flatMap((cell): TableCell[] => {
        if (cell.localName !== "tc" || isOn(attr(cell, "hMerge") ?? "0") || isOn(attr(cell, "vMerge") ?? "0")) return [];
        const paragraphs = [...kids(kid(cell, "txBody"))].filter(({ localName }) => localName === "p");
        const content = joinInline(paragraphs.flatMap((each, i): StoredInline[] => (i ? [{ text: "\n" }, ...this.inline(each)] : this.inline(each))));
        const align = attr(kid(paragraphs[0], "pPr"), "algn");
        const background = this.color(kid(cell, "tcPr"), "fill");
        look.push({ ...(align === "ctr" && { align: "center" }), ...(align === "r" && { align: "right" }), ...(background && { background }) });
        const size = (name: string) => Math.max(1, number(attr(cell, name)) ?? 1);
        return [{ content, colspan: size("gridSpan"), rowspan: size("rowSpan") }];
      });
    });
    // Hücresi kalmayan satırı editör kabul etmez; onu örten hücreler kısalır.
    const kept = rows.map((row) => row.length > 0);
    rows.forEach((row, i) => row.forEach((cell) => (cell.rowspan = kept.slice(i, i + cell.rowspan!).filter(Boolean).length)));
    const full = rows.filter((_, i) => kept[i]);
    if (!full.length) return [];
    const headed = isOn(attr(kid(table, "tblPr"), "firstRow") ?? "0");
    const made = tableBlock(full, headed ? 1 : 0);
    looks.filter((_, i) => kept[i]).forEach((line, i) =>
      line.forEach((look, j) => {
        const cell = made.table!.rows[i]![j]!;
        // Başlık satırının kendi zemini vardır.
        const { background, ...rest } = look;
        const all = { ...rest, ...(background && !(headed && i === 0) && { background }) };
        if (Object.keys(all).length) cell.props = { ...cell.props, ...all };
      }),
    );
    if (headed) for (const cell of made.table!.rows[0]!) cell.content = cell.content.map((item) => { if (!("text" in item)) return item; const { bold: _, ...rest } = item; return rest; });
    const widths = [...kids(kid(table, "tblGrid"))].map((each) => Math.round((number(attr(each, "w")) ?? 0) / PIXEL) || null);
    if (widths.length === made.table!.columns.length) made.table!.columns = widths;
    return [made];
  }
}

/** Yalnız formülden oluşan paragraflar. */
const FORMULAS = new WeakSet<Element>();
