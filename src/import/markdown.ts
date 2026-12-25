import type { StoredBlock, StoredInline } from "../editor/format";
import { languageId, languageName } from "../editor/languages";
import type { TagColor } from "../store/look";
import { block, joinInline, type Marks, plain, tableBlock, trimInline } from "./haul";
import { calloutOf, type Links, linkTo, mediaBlock, outside, readHtml } from "./html";

export interface MarkdownLinks extends Links {
  /** `[[Sayfa adı]]` ya da `![[dosya.png]]`. */
  named?: Links["to"];
}

type Piece = { item: StoredInline; mark?: undefined } | { embed: StoredBlock; mark?: undefined; item?: undefined } | { mark: string; count: number; opens: boolean; closes: boolean; item?: undefined };

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", hellip: "…", mdash: "—", ndash: "–" };
const entity = (found: string, code: string) => {
  if (!code.startsWith("#")) return ENTITIES[code.toLowerCase()] ?? found;
  const point = /^#x/i.test(code) ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
  return point > 0 && point <= 0x10ffff && !(point >= 0xd800 && point < 0xe000) ? String.fromCodePoint(point) : found;
};
const SPACE = /\s|^$/;
const SIGN = /[\p{P}\p{S}]/u;

/** Satır içi işaretleri okur. Resim ve gömülü dosyalar ayrı blok olacağı için araya konur. */
class Line {
  private readonly pieces: Piece[] = [];
  constructor(
    private readonly links: MarkdownLinks,
    private readonly notes: ReadonlyMap<string, string>,
  ) {}

  read(text: string, marks: Marks = {}): Piece[] {
    const { pieces } = this;
    let run = "";
    let tags: Marks = { ...marks };
    const flush = () => {
      if (run) pieces.push({ item: { text: run, ...tags } });
      run = "";
    };
    const nested = (inside: string, more: Marks) => pieces.push(...new Line(this.links, this.notes).read(inside, more));
    for (let at = 0; at < text.length; ) {
      const char = text[at]!;
      const rest = () => text.slice(at);
      if (char === "\\" && /[!-/:-@[-`{-~]/.test(text[at + 1] ?? "")) {
        run += text[at + 1];
        at += 2;
      } else if (char === "`") {
        const ticks = /^`+/.exec(rest())![0];
        let end = at + ticks.length;
        // Kapanışın uzunluğu açılışla aynı olmalı.
        for (; end < text.length; ) {
          end = text.indexOf(ticks, end);
          if (end === -1) break;
          let after = end;
          while (text[after] === "`") after++;
          if (after - end === ticks.length) break;
          end = after;
        }
        if (end === -1 || end >= text.length) {
          run += ticks;
          at += ticks.length;
          continue;
        }
        flush();
        const inside = text.slice(at + ticks.length, end).replace(/\n/g, " ");
        pieces.push({ item: { text: /^ .*[^ ].* $/.test(inside) || /^ `|` $/.test(inside) ? inside.slice(1, -1) : inside, ...tags, code: true } });
        at = end + ticks.length;
      } else if (this.links.named && (text.startsWith("[[", at) || text.startsWith("![[", at))) {
        const found = /^(!?)\[\[([^[\]|\n]*)(?:\|([^[\]\n]*))?\]\]/.exec(rest());
        if (!found) {
          run += char;
          at++;
          continue;
        }
        const [whole, embed, raw = "", shown = ""] = found;
        const [wanted = "", part] = raw.replace(/\\$/, "").split("#");
        const target = this.links.named(wanted.trim());
        flush();
        at += whole.length;
        if (target && "file" in target) {
          const width = Number.parseInt(shown, 10);
          pieces.push({ embed: mediaBlock(wanted.trim(), width ? "" : shown, { to: () => target, lost: () => {} }, width >= 40 ? width : undefined)! });
        } else if (target) {
          const label = shown || (part ? `${wanted} › ${part.replace(/^\^.*/, "")}`.replace(/ › $/, "") : wanted.split("/").at(-1)!);
          pieces.push({ item: !shown && !part ? { page: target.page } : { text: label, ...tags, link: linkTo(target.page) } });
        } else {
          if (embed) this.links.lost(wanted.trim());
          // Başlığa giden bağlantı aynı sayfadadır; yazısı kalır.
          run += shown || wanted || part?.replace(/^\^.*/, "") || "";
        }
      } else if (char === "[" && /^\[\^[^\]\s]+\]/.test(rest())) {
        const foot = /^\[\^([^\]\s]+)\]/.exec(rest())!;
        run += `[${foot[1]}]`;
        at += foot[0].length;
      } else if (char === "[" || (char === "!" && text[at + 1] === "[")) {
        const image = char === "!";
        const found = this.link(text, at + (image ? 1 : 0));
        if (!found) {
          run += image ? "![" : "[";
          at += image ? 2 : 1;
          continue;
        }
        flush();
        at = found.end;
        const { label, href } = found;
        const target = this.links.to(href);
        if (image || (target && "file" in target)) {
          const size = /\|\s*(\d{2,4})(?:x\d+)?$/.exec(label);
          const caption = plain(new Line(this.links, this.notes).read(size ? label.slice(0, size.index) : label).flatMap(({ item }) => (item ? [item] : [])));
          const made = mediaBlock(href, caption, this.links, size ? Number(size[1]) : undefined);
          if (made) pieces.push({ embed: made });
          else if (caption) pieces.push({ item: { text: caption, ...tags } });
        } else if (target) {
          const inside = new Line(this.links, this.notes).read(label, { ...tags, link: linkTo(target.page) });
          const words = plain(inside.flatMap(({ item }) => (item ? [item] : [])));
          if (words === target.title) pieces.push({ item: { page: target.page } });
          else pieces.push(...inside);
        } else {
          const web = outside(href);
          nested(label, web ? { ...tags, link: web } : tags);
        }
      } else if (char === "<") {
        const auto = /^<((?:https?|mailto|tel):[^\s<>]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)>/i.exec(rest());
        const tag = /^<(\/?)([a-z][\w-]*)((?:\s[^<>]*)?)\/?>/i.exec(rest());
        const comment = /^<!--[^]*?-->/.exec(rest());
        if (auto) {
          flush();
          const link = auto[1]!.includes(":") ? auto[1]! : `mailto:${auto[1]}`;
          pieces.push({ item: { text: auto[1]!, ...tags, link } });
          at += auto[0].length;
        } else if (tag) {
          flush();
          const [whole, close, raw = "", more = ""] = tag;
          const kind = raw.toLowerCase();
          if (kind === "br") run += "\n";
          else if (kind === "img" && !close) {
            const element = new DOMParser().parseFromString(`<img ${more}>`, "text/html").querySelector("img")!;
            const width = Number(element.getAttribute("width"));
            const made = mediaBlock(element.getAttribute("src") ?? "", element.alt, this.links, width >= 40 ? width : undefined);
            if (made) pieces.push({ embed: made });
          } else {
            const mark = ({ b: "bold", strong: "bold", i: "italic", em: "italic", u: "underline", ins: "underline", s: "strike", del: "strike", kbd: "code", code: "code", mark: "background" } as Record<string, keyof Marks>)[kind];
            if (mark && close) {
              const { [mark]: _, ...left } = tags;
              tags = left;
            } else if (mark) tags = { ...tags, [mark]: mark === "background" ? "amber" : true };
          }
          at += whole.length;
        } else if (comment) at += comment[0].length;
        else {
          run += char;
          at++;
        }
      } else if (char === "&") {
        const found = /^&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]+);/i.exec(rest());
        run += found ? entity(found[0], found[1]!) : char;
        at += found?.[0].length ?? 1;
      } else if (char === "%" && text[at + 1] === "%" && this.links.named) {
        const end = text.indexOf("%%", at + 2);
        at = end === -1 ? text.length : end + 2;
      } else if (char === "$" && /^\$[^\s$](?:[^$\n]*[^\s$\\])?\$(?!\d)/.test(rest())) {
        // Satır içi formülün karşılığı yok; işaretleri bozulmadan yazı olarak kalır.
        const found = /^\$[^$\n]+\$/.exec(rest())![0];
        flush();
        pieces.push({ item: { text: found, ...tags, code: true } });
        at += found.length;
      } else if (/[*_~=]/.test(char)) {
        let count = 1;
        while (text[at + count] === char) count++;
        const before = [...text.slice(Math.max(0, at - 2), at)].at(-1) ?? "";
        const after = [...text.slice(at + count, at + count + 2)][0] ?? "";
        const left = !SPACE.test(after) && (!SIGN.test(after) || SPACE.test(before) || SIGN.test(before));
        const right = !SPACE.test(before) && (!SIGN.test(before) || SPACE.test(after) || SIGN.test(after));
        const known = char === "~" ? count <= 2 : char === "=" ? count === 2 : true;
        if (!known || (!left && !right)) run += char.repeat(count);
        else {
          flush();
          pieces.push({ mark: char, count, opens: char === "_" ? left && (!right || SIGN.test(before)) : left, closes: char === "_" ? right && (!left || SIGN.test(after)) : right });
        }
        at += count;
      } else if (char === "h" && !tags.link && !/[\p{L}\p{N}]/u.test(text[at - 1] ?? "") && /^https?:\/\/[^\s<>]/.test(rest())) {
        let address = /^https?:\/\/[^\s<>`]+/.exec(rest())![0].replace(/[?!.,:;*_~'"]+$/, "");
        while (address.endsWith(")") && address.split(")").length > address.split("(").length) address = address.slice(0, -1);
        flush();
        pieces.push({ item: { text: address, ...tags, link: address } });
        at += address.length;
      } else {
        run += char;
        at++;
      }
    }
    flush();
    return emphasize(pieces);
  }

  /** `[yazı](adres "başlık")` ya da `[yazı][ad]`. */
  private link(text: string, at: number): { label: string; href: string; end: number } | undefined {
    let deep = 0;
    let close = at;
    for (; close < text.length; close++) {
      const char = text[close];
      if (char === "\\") close++;
      else if (char === "[") deep++;
      else if (char === "]" && --deep === 0) break;
      // Kapanmayan köşeli ayraçlar uzun yazıda her seferinde sona kadar aranmasın.
      if (close - at > 4000) return undefined;
    }
    if (close >= text.length) return undefined;
    const label = text.slice(at + 1, close);
    const rest = text.slice(close + 1);
    const direct = /^\(\s*(?:<([^<>\n]*)>|((?:[^\s()\\]|\\.|\((?:[^\s()\\]|\\.)*\))*))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/.exec(rest) ?? /^\(([^()\n]+\.\w{2,5})\)/.exec(rest);
    if (direct) return { label, href: (direct[1] ?? direct[2] ?? "").replace(/\\([!-/:-@[-`{-~])/g, "$1"), end: close + 1 + direct[0].length };
    const named = /^\[([^\]]*)\]/.exec(rest);
    const href = this.notes.get((named?.[1] || label).trim().toLowerCase());
    return href === undefined ? undefined : { label, href, end: close + 1 + (named?.[0].length ?? 0) };
  }
}

/** Açılan ve kapanan işaretleri eşler; eşi olmayan yazı olarak kalır. */
function emphasize(pieces: Piece[]): Piece[] {
  const add = (from: number, to: number, marks: Marks) => {
    for (let i = from; i < to; i++) {
      const piece = pieces[i]!;
      if (piece.item && "text" in piece.item) piece.item = { ...piece.item, ...marks };
    }
  };
  const open: number[] = [];
  for (let at = 0; at < pieces.length; at++) {
    const closer = pieces[at]!;
    if (closer.mark === undefined) continue;
    while (closer.closes && closer.count) {
      const found = open.findLastIndex((i) => {
        const opener = pieces[i] as Extract<Piece, { mark: string }>;
        if (opener.mark !== closer.mark || !opener.count) return false;
        if (closer.mark === "~" || closer.mark === "=") return opener.count === closer.count;
        return !((opener.closes || closer.opens) && (opener.count + closer.count) % 3 === 0 && (opener.count % 3 || closer.count % 3));
      });
      if (found === -1) break;
      const opener = pieces[open[found]!] as Extract<Piece, { mark: string }>;
      const used = closer.mark === "~" || closer.mark === "=" ? closer.count : Math.min(2, opener.count, closer.count);
      add(open[found]! + 1, at, closer.mark === "~" ? { strike: true } : closer.mark === "=" ? { background: "amber" } : used === 2 ? { bold: true } : { italic: true });
      opener.count -= used;
      closer.count -= used;
      open.length = opener.count ? found + 1 : found;
    }
    if (closer.opens && closer.count) open.push(at);
  }
  return pieces.map((piece) => (piece.mark === undefined ? piece : { item: { text: piece.mark.repeat(piece.count) } }));
}

const FENCE = /^( {0,3})(`{3,}|~{3,})\s*([^`]*)$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const TABLE_LINE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const HTML_START = /^ {0,3}<(details|table|div|aside|figure|p|ul|ol|blockquote|section|iframe|video|audio|pre|h[1-6]|center)\b/i;
/** Obsidian'ın vurgu kutusu türleri. */
const CALLOUTS: Record<string, [emoji: string, color: TagColor]> = {
  note: ["📝", "blue"], info: ["ℹ️", "blue"], todo: ["☑️", "blue"], abstract: ["📋", "blue"], summary: ["📋", "blue"], tldr: ["📋", "blue"],
  tip: ["💡", "green"], hint: ["💡", "green"], important: ["🔥", "purple"], success: ["✅", "green"], check: ["✅", "green"], done: ["✅", "green"],
  question: ["❓", "amber"], help: ["❓", "amber"], faq: ["❓", "amber"], warning: ["⚠️", "orange"], caution: ["⚠️", "orange"], attention: ["⚠️", "orange"],
  failure: ["❌", "red"], fail: ["❌", "red"], missing: ["❌", "red"], danger: ["⚡", "red"], error: ["⚡", "red"], bug: ["🐞", "red"], example: ["🧪", "purple"], quote: ["💬", "gray"], cite: ["💬", "gray"],
};

const starts = (line: string) => !line.trim() || HEADING.test(line) || FENCE.test(line) || RULE.test(line) || /^ {0,3}>/.test(line) || ITEM.test(line) || HTML_START.test(line) || /^\s*\$\$/.test(line);

const indentOf = (line: string) => /^\s*/.exec(line)![0].replace(/\t/g, "    ").length;
/** Satırın başından `count` sütunluk boşluk siler. */
function outdent(line: string, count: number): string {
  let at = 0;
  let width = 0;
  while (at < line.length && width < count && /\s/.test(line[at]!)) width += line[at++] === "\t" ? 4 - (width % 4) : 1;
  return " ".repeat(Math.max(0, width - count)) + line.slice(at);
}

function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = "";
  let code = false;
  const text = line.trim().replace(/^\|/, "");
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    if (char === "\\" && text[at + 1] === "|") cell += text[++at];
    else if (char === "|" && !code) {
      cells.push(cell);
      cell = "";
    } else {
      if (char === "`") code = !code;
      cell += char;
    }
  }
  if (cell.trim() || !cells.length) cells.push(cell);
  return cells.map((each) => each.trim());
}

/** Markdown yazısını bloklara çevirir. */
/** Yalnız satır içi işaretler; satır başındaki `-` ya da `#` liste ve başlık sayılmaz. */
export const readInline = (text: string, links: MarkdownLinks): StoredInline[] => joinInline(new Line(links, new Map()).read(text).flatMap(({ item }) => (item ? [item] : [])));

export function readMarkdown(source: string, links: MarkdownLinks): { blocks: StoredBlock[]; front: [string, string][] } {
  const lines = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n");
  const front: [string, string][] = [];
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((line, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(line));
    if (end > 0 && lines.slice(1, end).every((line) => !line.trim() || /^\s|^-\s|^#|^[^\s:][^:]*:(\s|$)/.test(line))) {
      readFront(lines.slice(1, end), front);
      lines.splice(0, end + 1);
    }
  }
  // Bağlantı adresleri ve dipnotlar yazının neresinde olursa olsun önce toplanır.
  const notes = new Map<string, string>();
  const feet: [string, string][] = [];
  const kept: string[] = [];
  let fence = "";
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    const mark = FENCE.exec(line)?.[2];
    if (fence ? mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().replace(/^[`~]+/, "") : mark) fence = fence ? "" : mark!;
    const foot = !fence && /^ {0,3}\[\^([^\]\s]+)\]:\s?(.*)$/.exec(line);
    const address = !fence && /^ {0,3}\[([^\]^][^\]]*)\]:\s*(?:<([^<>]*)>|(\S+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*$/.exec(line);
    if (foot) {
      let text = foot[2]!;
      while (/^( {2,}|\t)\S/.test(lines[at + 1] ?? "")) text += ` ${lines[++at]!.trim()}`;
      feet.push([foot[1]!, text]);
    } else if (address) notes.set(address[1]!.trim().toLowerCase(), address[2] ?? address[3]!);
    else kept.push(line);
  }
  const inline = (text: string) => new Line(links, notes).read(text);
  /** Yazıyı, içindeki resimlerde bölerek bloklara çevirir. */
  const write = (text: string, type = "text", props?: Parameters<typeof block>[2], always = false): StoredBlock[] => {
    const all: StoredBlock[] = [];
    let items: StoredInline[] = [];
    const flush = () => {
      const content = trimInline(items);
      if (content.length || (always && !all.length)) all.push(block(all.some((each) => each.type === type) ? "text" : type, content, all.some((each) => each.type === type) ? undefined : props));
      items = [];
    };
    for (const piece of inline(text)) {
      if ("embed" in piece) {
        if (items.length || type === "text") flush();
        all.push(piece.embed);
      } else if (piece.item) items.push(piece.item);
    }
    flush();
    return all;
  };
  /** Paragrafın satırları birleşir; iki boşluk, ters bölü ya da Obsidian'da her satır sonu yeni satırdır. */
  const joinLines = (part: string[]) =>
    part
      .map((line, i) => {
        const hard = i < part.length - 1 && (links.named || / {2,}$|\\$/.test(line));
        return line.trim().replace(hard ? /\\$/ : /$^/, "") + (i === part.length - 1 ? "" : hard ? "\n" : " ");
      })
      .join("");
  const strip = (text: string) => (links.named ? text.replace(/\s\^[\w-]+\s*$/, "") : text);
  const read = (part: string[]): StoredBlock[] => {
    const all: StoredBlock[] = [];
    let at = 0;
    while (at < part.length) {
      const line = part[at]!;
      if (!line.trim()) {
        at++;
        continue;
      }
      const code = FENCE.exec(line);
      if (code) {
        const [, pad = "", mark = "", about = ""] = code;
        const body: string[] = [];
        at++;
        while (at < part.length && !(new RegExp(`^ {0,3}\\${mark[0]}{${mark.length},}\\s*$`).test(part[at]!))) body.push(outdent(part[at++]!, pad.length));
        at++;
        const language = languageId(about.trim().split(/[\s{]/)[0] ?? "");
        if (language === "math" || language === "latex-math") all.push(block("math", undefined, { tex: body.join("\n") }));
        else all.push(block("code", body.join("\n"), { language: languageName(language) ? language : undefined }));
        continue;
      }
      const heading = HEADING.exec(line);
      if (heading) {
        all.push(...write(strip(heading[2] ?? ""), "heading", { level: Math.min(3, heading[1]!.length) }));
        at++;
        continue;
      }
      if (/^\s*\$\$/.test(line)) {
        const single = /^\s*\$\$(.+?)\$\$\s*$/.exec(line);
        const body = [single?.[1] ?? line.replace(/^\s*\$\$/, "")];
        at++;
        if (!single) {
          while (at < part.length && !part[at]!.includes("$$")) body.push(part[at++]!);
          if (at < part.length) body.push(part[at++]!.replace(/\$\$[^]*$/, ""));
        }
        all.push(block("math", undefined, { tex: body.join("\n").trim() }));
        continue;
      }
      if (RULE.test(line)) {
        all.push(block("divider"));
        at++;
        continue;
      }
      if (/^ {0,3}>/.test(line)) {
        const inside: string[] = [];
        while (at < part.length && (/^ {0,3}>/.test(part[at]!) || (inside.at(-1)?.trim() && !starts(part[at]!)))) inside.push(part[at++]!.replace(/^ {0,3}> ?/, ""));
        const kind = /^\s*\[!([\w-]+)[^\]]*\]([+-]?)\s*(.*)$/.exec(inside[0]!);
        if (kind) {
          const [icon, color] = CALLOUTS[kind[1]!.toLowerCase()] ?? CALLOUTS.note!;
          const [title] = write(kind[3] || kind[1]![0]!.toLocaleUpperCase("en") + kind[1]!.slice(1).toLowerCase());
          all.push(block(kind[2] === "-" ? "toggle" : "callout", (title?.content ?? []).map((item) => ("text" in item ? { ...item, bold: true as const } : item)), kind[2] === "-" ? undefined : { icon: JSON.stringify({ emoji: icon }), background: color }, read(inside.slice(1))));
        } else {
          const [first, ...rest] = read(inside);
          all.push(first?.type === "text" ? block("quote", first.content, undefined, rest) : block("quote", undefined, undefined, first ? [first, ...rest] : []));
        }
        continue;
      }
      if (ITEM.test(line)) {
        at = listAt(part, at, all);
        continue;
      }
      if (line.includes("|") && TABLE_LINE.test(part[at + 1] ?? "") && (part[at + 1]!.includes("|") || part[at + 1]!.includes("-")) && splitRow(line).length === splitRow(part[at + 1]!).length) {
        const rows = [splitRow(line)];
        for (at += 2; at < part.length && part[at]!.trim() && part[at]!.includes("|"); at++) rows.push(splitRow(part[at]!).slice(0, rows[0]!.length));
        // Başlığı boş yazılmış tablo, başlıksız tablodur.
        const headed = rows[0]!.some(Boolean);
        all.push(tableBlock((headed ? rows : rows.slice(1)).map((cells) => cells.map((text) => ({ content: trimInline(inline(text).flatMap((piece) => ("embed" in piece ? [{ text: String(piece.embed.props?.caption ?? piece.embed.props?.name ?? "") }] : piece.item ? [piece.item] : []))) }))), headed ? 1 : 0));
        continue;
      }
      const html = HTML_START.exec(line);
      if (html) {
        // Etiket kapanana kadar; kapanmıyorsa boş satıra kadar okunur.
        const close = new RegExp(`</${html[1]}\\s*>`, "gi");
        const opener = new RegExp(`<${html[1]}\\b`, "gi");
        const body: string[] = [];
        let deep = 0;
        let end = at;
        for (; end < part.length; end++) {
          body.push(part[end]!);
          deep += (part[end]!.match(opener)?.length ?? 0) - (part[end]!.match(close)?.length ?? 0);
          if (deep <= 0) break;
        }
        if (deep > 0) {
          body.length = 0;
          for (end = at; end < part.length && part[end]!.trim(); end++) body.push(part[end]!);
        }
        at = end + 1;
        all.push(...readTagged(html[1]!.toLowerCase(), body.join("\n")));
        continue;
      }
      if (/^( {4}|\t)/.test(line) && (at === 0 || !part[at - 1]!.trim())) {
        const body: string[] = [];
        while (at < part.length && (/^( {4}|\t)/.test(part[at]!) || !part[at]!.trim())) body.push(outdent(part[at++]!, 4));
        all.push(block("code", body.join("\n").replace(/\s+$/, "")));
        continue;
      }
      const text = [line];
      at++;
      let level = 0;
      while (at < part.length && (!starts(part[at]!) || /^ {0,3}-+\s*$/.test(part[at]!))) {
        const under = /^ {0,3}(=+|-+)\s*$/.exec(part[at]!);
        if (under) {
          level = under[1]![0] === "=" ? 1 : 2;
          at++;
          break;
        }
        // Tablo, yazının hemen altında da başlayabilir.
        if (part[at]!.includes("|") && TABLE_LINE.test(part[at + 1] ?? "")) break;
        text.push(part[at++]!);
      }
      const joined = strip(joinLines(text));
      all.push(...(level ? write(joined, "heading", { level }) : write(joined)));
    }
    return all;
  };
  /** Ardışık liste maddelerini okur; daha içerideki satırlar maddenin altına girer. */
  function listAt(part: string[], from: number, all: StoredBlock[]): number {
    const base = indentOf(part[from]!);
    let at = from;
    let first = true;
    while (at < part.length) {
      const found = ITEM.exec(part[at]!);
      if (!found || indentOf(part[at]!) > base + 3 || indentOf(part[at]!) < base || RULE.test(part[at]!)) break;
      const [head, , mark = ""] = found;
      const width = found[3]!.length > 4 || !found[3] ? base + mark.length + 1 : indentOf(part[at]!) + mark.length + found[3]!.replace(/\t/g, "    ").length;
      const text = [part[at]!.slice(head.length)];
      const inside: string[] = [];
      at++;
      while (at < part.length && !starts(part[at]!)) text.push(part[at++]!);
      while (at < part.length) {
        const line = part[at]!;
        if (!line.trim()) {
          // Boş satırdan sonra daha içeride yazı varsa madde sürüyordur.
          const next = part.findIndex((each, i) => i > at && each.trim());
          if (next === -1 || indentOf(part[next]!) < Math.min(width, base + 2)) break;
        } else if (indentOf(line) < Math.min(width, base + 2)) break;
        inside.push(outdent(line, Math.min(width, Math.max(base + 2, indentOf(line) >= width ? width : base + 2))));
        at++;
      }
      const ordered = /\d/.test(mark);
      const box = /^\[([ xX/-])\](?:\s+|$)/.exec(text[0]!);
      if (box) text[0] = text[0]!.slice(box[0].length);
      const start = ordered && first ? Number.parseInt(mark, 10) : 1;
      const [own, ...rest] = write(strip(joinLines(text)), box ? "todo" : ordered ? "number" : "bullet", box ? { done: /x/i.test(box[1]!) || undefined } : { start: start > 1 ? start : undefined }, true);
      const children = [...rest, ...read(inside)];
      all.push(children.length ? { ...own!, children: [...(own!.children ?? []), ...children] } : own!);
      first = false;
      // Aynı listenin maddeleri arasında boş satır olabilir.
      let next = at;
      while (next < part.length && !part[next]!.trim()) next++;
      const after = ITEM.exec(part[next] ?? "");
      if (next > at && after && indentOf(part[next]!) >= base && indentOf(part[next]!) <= base + 3 && /\d/.test(after[2]!) === ordered) at = next;
    }
    return at;
  }
  /** Markdown'ın içindeki HTML. Kutu ve açılır başlığın içi yine Markdown olabilir. */
  const readTagged = (tag: string, text: string): StoredBlock[] => {
    if (tag === "details") {
      const inside = text.replace(/^\s*<details[^>]*>/i, "").replace(/<\/details\s*>\s*$/i, "");
      const summary = /^\s*<summary[^>]*>([^]*?)<\/summary\s*>/i.exec(inside);
      const [head] = write((summary?.[1] ?? "").trim());
      return [block("toggle", head?.content, undefined, read(inside.slice(summary?.[0].length ?? 0).split("\n")))];
    }
    if (tag === "aside") {
      const [first, ...rest] = read(text.replace(/^\s*<aside[^>]*>/i, "").replace(/<\/aside\s*>\s*$/i, "").split("\n"));
      return [calloutOf(first?.type === "text" ? block("callout", first.content, undefined, rest) : block("callout", undefined, undefined, first ? [first, ...rest] : []))];
    }
    return readHtml(new DOMParser().parseFromString(text, "text/html").body, links);
  };
  const blocks = read(kept);
  if (feet.length) {
    blocks.push(block("divider"), ...feet.map(([mark, text]) => block("text", trimInline([{ text: `[${mark}] ` }, ...inline(text).flatMap(({ item }) => (item ? [item] : []))]))));
  }
  return { blocks, front };
}

/** Dosyanın başındaki `ad: değer` satırları. */
function readFront(lines: string[], front: [string, string][]) {
  const clean = (value: string) => value.trim().replace(/^(["'])(.*)\1$/, "$2");
  for (const line of lines) {
    const pair = /^([^\s:#][^:]*):\s*(.*)$/.exec(line);
    const item = /^\s*-\s+(.*)$/.exec(line);
    const last = front.at(-1);
    if (pair) front.push([pair[1]!.trim(), clean(pair[2]!.replace(/^\[(.*)\]$/, (_, inside: string) => inside.split(",").map(clean).join(", ")))]);
    else if (item && last) last[1] = [last[1], clean(item[1]!)].filter(Boolean).join(", ");
    else if (line.trim() && last && !line.trim().startsWith("#")) last[1] = `${last[1].replace(/^[|>][+-]?$/, "")} ${line.trim()}`.trim();
  }
}

/** Boş satırlarla ayrılmış düz yazı; satır sonları korunur. */
export const readText = (source: string): StoredBlock[] =>
  source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split(/\n[ \t]*\n+/).flatMap((part) => (part.trim() ? [block("text", part.replace(/^\n+|\s+$/g, ""))] : []));

