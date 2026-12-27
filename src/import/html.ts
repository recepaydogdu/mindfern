import type { StoredBlock, StoredInline } from "../editor/format";
import { languageId, languageName } from "../editor/languages";
import { block, fileBlock, joinInline, type Marks, plain, tableBlock, type TableCell, trimInline } from "./haul";

/** Adresin aktarılan dosyalar içindeki karşılığı. */
export type Target = { page: string; title: string } | { file: string; name: string; size: number };
export interface Links {
  /** Yazının içindeki adres ya da dosya yolu. `null`: dosya bulundu ama alınmadı ve nedeni söylendi. */
  to: (href: string) => Target | null | undefined;
  /** Okunamayan ya da bulunamayan ek. */
  lost: (href: string) => void;
}

const TITLE_LINK = /^(https?|mailto|tel|sms|ftps?):/i;
/** Sayfadaki yazıya konabilecek adres; `javascript:` gibi olanlar atılır. */
export const outside = (href: string) => (TITLE_LINK.test(href) ? href : /^\/\/[^/]/.test(href) ? `https:${href}` : undefined);
export const linkTo = (page: string) => `mindfern://page/${page}`;

/** Sayfada gösterilecek resim ya da ek; internetteki resim kendiliğinden indirilmez, bağlantı olarak kalır. */
export function mediaBlock(href: string, caption: string, links: Links, width?: number): StoredBlock | undefined {
  const target = links.to(href);
  if (target && "file" in target) return fileBlock(target.file, target.name, { caption: caption === target.name ? "" : caption, size: target.size, width });
  const web = outside(href);
  if (web && /^https?:/i.test(web)) return block("bookmark", undefined, { url: web, title: caption });
  if (href && target !== null) links.lost(href);
  return undefined;
}

const BLOCKS = new Set("address article aside blockquote body center dd details dialog div dl dt fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr html li main nav ol p pre section table ul en-note".split(" "));
const DROPPED = new Set("script style noscript template head title meta link iframe object embed canvas svg button select textarea nav".split(" "));
const MEDIA = new Set(["img", "video", "audio", "en-media"]);
const HIGHLIGHT = /-evernote-highlight:\s*true|highlight/i;

const name = (node: Node) => node.nodeName.toLowerCase();
const isElement = (node: Node): node is Element => node.nodeType === 1;
const styleOf = (element: Element) => element.getAttribute("style") ?? "";
/** Kendisi ya da içinde satırı bölen bir öğe var mı? Büyük belgede yinelenmesin diye bir kez hesaplanır. */
const known = new WeakMap<Element, boolean>();
function splits(element: Element): boolean {
  let answer = known.get(element);
  if (answer === undefined) {
    const own = name(element);
    answer = !DROPPED.has(own) && (BLOCKS.has(own) || MEDIA.has(own) || own === "annotation-xml" || [...element.children].some(splits));
    known.set(element, answer);
  }
  return answer;
}

function marksOf(element: Element, marks: Marks): Marks {
  const next: Marks = { ...marks };
  const style = styleOf(element);
  const tag = name(element);
  if (tag === "b" || tag === "strong" || /font-weight:\s*(bold|[6-9]00)/i.test(style)) next.bold = true;
  if (/font-weight:\s*(normal|400)/i.test(style)) delete next.bold;
  if (tag === "i" || tag === "em" || tag === "cite" || /font-style:\s*italic/i.test(style)) next.italic = true;
  if (tag === "u" || tag === "ins" || /text-decoration[^;]*underline/i.test(style)) next.underline = true;
  if (["s", "del", "strike"].includes(tag) || /text-decoration[^;]*line-through/i.test(style)) next.strike = true;
  if (["code", "kbd", "samp", "tt"].includes(tag)) next.code = true;
  if (tag === "mark" || HIGHLIGHT.test(style)) next.background = "amber";
  return next;
}

/** HTML ağacını bloklara çevirir. Betikler, formlar ve sayfa süsleri alınmaz. */
export function readHtml(root: Element, links: Links): StoredBlock[] {
  const inlineOf = (nodes: Iterable<Node>, marks: Marks = {}): StoredInline[] => {
    const items: StoredInline[] = [];
    for (const node of nodes) {
      if (node.nodeType === 3 || node.nodeType === 4) {
        const text = (node.nodeValue ?? "").replace(/[ \t\r\n\f]+/g, " ");
        if (text) items.push({ text, ...marks });
      } else if (isElement(node)) {
        const tag = name(node);
        if (DROPPED.has(tag) || tag === "input" || tag === "en-todo") continue;
        if (tag === "br") items.push({ text: "\n" });
        else if (tag === "en-crypt") items.push({ text: "🔒", ...marks });
        else if (tag === "math") items.push({ text: node.querySelector("annotation")?.textContent ?? node.textContent ?? "", ...marks, code: true });
        else if (tag === "a" && node.getAttribute("href")) {
          const href = node.getAttribute("href")!.trim();
          const target = links.to(href);
          const web = outside(href);
          const inside = trimInline(inlineOf(node.childNodes, marks));
          if (target && "page" in target && plain(inside) === target.title) items.push({ page: target.page });
          else {
            const link = target && "page" in target ? linkTo(target.page) : web;
            items.push(...inlineOf(node.childNodes, link ? { ...marks, link } : marks));
          }
        } else items.push(...inlineOf(node.childNodes, marksOf(node, marks)));
      }
    }
    return items;
  };
  /** Satır sonlarının çevresindeki boşluklar HTML'de görünmez. */
  const tidy = (items: StoredInline[]) => {
    const joined = joinInline(items);
    return trimInline(
      joined.map((item, i) => {
        if (!("text" in item)) return item;
        const before = joined[i - 1];
        let text = item.text.replace(/ *\n */g, "\n").replace(/ {2,}/g, " ");
        if (before && "text" in before && /\s$/.test(before.text)) text = text.replace(/^ +/, "");
        return { ...item, text };
      }),
    );
  };

  const cellsOf = (table: Element): StoredBlock[] => {
    const rows = [...table.querySelectorAll("tr")].filter((row) => row.closest("table") === table);
    const cells = rows.map((row) =>
      [...row.children].filter((cell) => ["td", "th"].includes(name(cell))).map((cell): TableCell => {
        const span = (side: string) => Math.max(1, Math.min(100, Number(cell.getAttribute(side)) || 1));
        const inside = readBlocks(cell.childNodes);
        // Hücrede yalnız yazı durabilir; bloklar satır satır iner.
        const content = inside.flatMap((each, i) => [...(i ? [{ text: "\n" }] : []), ...flat(each)]);
        return { content: trimInline(content), colspan: span("colspan"), rowspan: span("rowspan") };
      }),
    );
    if (!cells.some((row) => row.length)) return [];
    const head = rows.findIndex((row) => name(row.parentElement!) !== "thead" && [...row.children].some((cell) => name(cell) !== "th"));
    return [tableBlock(cells, head === -1 ? (rows.length > 1 ? 1 : 0) : Math.min(head, 1))];
  };
  const flat = (each: StoredBlock): StoredInline[] => [
    ...(each.type === "bullet" || each.type === "number" ? [{ text: "• " }] : each.type === "todo" ? [{ text: each.props?.done ? "☑ " : "☐ " }] : []),
    ...(each.content ?? (typeof each.props?.name === "string" ? [{ text: each.props.name }] : [])),
    ...(each.table?.rows ?? []).flatMap((row, i) => [...(i ? [{ text: "\n" }] : []), ...row.flatMap((cell, at) => [...(at ? [{ text: " · " }] : []), ...cell.content])]),
    ...(each.children ?? []).flatMap((child) => [{ text: "\n" }, ...flat(child)]),
  ];

  /** İçindeki ilk yazı satırı bloğun kendi yazısı, kalanı altındaki bloklar olur. */
  const withFirst = (type: string, inside: StoredBlock[], props?: Record<string, string | number | boolean | undefined>) => {
    const [first, ...rest] = inside;
    return first && first.type === "text" ? block(type, first.content, props, [...(first.children ?? []), ...rest]) : block(type, undefined, props, inside);
  };
  const listOf = (list: Element): StoredBlock[] => {
    const all: StoredBlock[] = [];
    const ordered = name(list) === "ol";
    const start = Number(list.getAttribute("start"));
    for (const item of list.children) {
      if (["ul", "ol"].includes(name(item))) {
        // Bazı programlar alt listeyi maddenin içine değil, yanına yazar.
        const inside = listOf(item);
        const last = all.at(-1);
        if (last) last.children = [...(last.children ?? []), ...inside];
        else all.push(...inside);
        continue;
      }
      if (name(item) !== "li") continue;
      const box = item.querySelector("input[type=checkbox], .checkbox, en-todo");
      const own = box && box.closest("li") === item ? box : undefined;
      const evernote = /--en-checked:\s*(true|false)/.exec(styleOf(item));
      const done = evernote ? evernote[1] === "true" : !!own && (own.hasAttribute("checked") ? own.getAttribute("checked") !== "false" : own.classList.contains("checkbox-on"));
      const inside = readBlocks(item.childNodes);
      if (own || evernote) all.push(withFirst("todo", inside, { done: done || undefined }));
      else if (item.querySelector(":scope > details") && inside.length === 1) all.push(...inside);
      else all.push(withFirst(ordered ? "number" : "bullet", inside, { start: ordered && !all.length && start > 1 ? start : undefined }));
    }
    return all;
  };

  const blockOf = (element: Element): StoredBlock[] => {
    const tag = name(element);
    const style = styleOf(element);
    const level = /^h([1-6])$/.exec(tag);
    if (level) {
      const inside = readBlocks(element.childNodes);
      return inside.map((each) => (each.type === "text" ? { ...each, type: "heading", props: { level: Math.min(3, Number(level[1])) } } : each));
    }
    if (tag === "hr") return [block("divider")];
    if (tag === "ul" || tag === "ol") return listOf(element);
    if (tag === "table") {
      const caption = element.querySelector("caption");
      return [...(caption && caption.closest("table") === element ? readBlocks(caption.childNodes) : []), ...cellsOf(element)];
    }
    if (tag === "pre" || /-en-codeblock:\s*true|--en-codeblock:\s*true/.test(style)) {
      const language = languageId(/lang(?:uage)?-([\w+#-]+)/.exec(`${element.className} ${element.querySelector("code")?.className ?? ""}`)?.[1] ?? "");
      const lines = tag === "pre" ? preText(element) : [...element.childNodes].map((line) => line.textContent ?? "").join("\n");
      return [block("code", lines.replace(/^\n|\n$/g, ""), { language: languageName(language) ? language : undefined })];
    }
    if (tag === "blockquote") return [withFirst("quote", readBlocks(element.childNodes))];
    if (tag === "details") {
      const summary = [...element.children].find((child) => name(child) === "summary");
      const rest = [...element.childNodes].filter((child) => child !== summary);
      return [block("toggle", summary ? tidy(inlineOf(summary.childNodes)) : undefined, undefined, readBlocks(rest))];
    }
    if (tag === "aside" || element.classList.contains("callout")) return [calloutOf(withFirst("callout", readBlocks(element.childNodes)))];
    if (tag === "figure") {
      const caption = plain(tidy(inlineOf(element.querySelector("figcaption")?.childNodes ?? [])));
      const rest = [...element.childNodes].filter((child) => name(child) !== "figcaption");
      const inside = readBlocks(rest);
      const media = inside.find(({ type }) => type === "image" || type === "video");
      if (media && caption) media.props = { ...media.props, caption };
      return media || !caption ? inside : [...inside, block("text", caption)];
    }
    if (tag === "math") return [block("math", undefined, { tex: element.querySelector("annotation")?.textContent ?? element.textContent ?? "" })];
    if (MEDIA.has(tag)) {
      const src = tag === "en-media" ? `en-media:${element.getAttribute("hash") ?? ""}` : (element.getAttribute("src") ?? element.querySelector("source")?.getAttribute("src") ?? "");
      const width = Number.parseInt(element.getAttribute("width") ?? "", 10);
      const made = mediaBlock(src, element.getAttribute("alt") ?? "", links, width >= 40 && width < 5000 ? width : undefined);
      return made ? [made] : [];
    }
    if (tag === "dt") return readBlocks(element.childNodes).map((each) => ({ ...each, content: each.content?.map((item) => ("text" in item ? { ...item, bold: true as const } : item)) }));
    return readBlocks(element.childNodes);
  };

  const readBlocks = (nodes: Iterable<Node>): StoredBlock[] => {
    const all: StoredBlock[] = [];
    let line: Node[] = [];
    const flush = () => {
      const todo = line.find((node) => isElement(node) && (name(node) === "en-todo" || node.querySelector("en-todo"))) as Element | undefined;
      const content = tidy(inlineOf(line));
      if (todo) {
        const box = name(todo) === "en-todo" ? todo : todo.querySelector("en-todo")!;
        all.push(block("todo", content, { done: box.getAttribute("checked") === "true" || undefined }));
      } else if (content.length) all.push(block("text", content));
      line = [];
    };
    for (const node of nodes) {
      if (isElement(node) && DROPPED.has(name(node))) {
        const frame = name(node) === "iframe" && outside(node.getAttribute("src") ?? "");
        if (!frame) continue;
        flush();
        all.push(block("embed", undefined, { url: frame }));
      } else if (isElement(node) && splits(node)) {
        flush();
        // Resim bir bağlantının ya da kalın yazının içinde de durabilir; yazısı kaybolmadan ayrılır.
        all.push(...(BLOCKS.has(name(node)) || MEDIA.has(name(node)) ? blockOf(node) : readBlocks(node.childNodes)));
      } else line.push(node);
    }
    flush();
    return all;
  };
  return readBlocks(root.childNodes);
}

const preText = (element: Element): string =>
  [...element.childNodes].map((node) => (node.nodeType === 3 ? (node.nodeValue ?? "") : isElement(node) ? (name(node) === "br" ? "\n" : preText(node) + (BLOCKS.has(name(node)) ? "\n" : "")) : "")).join("");

const EMOJI = /^\s*(\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic}|\p{Emoji_Modifier})*)\s*/u;
/** Başında emoji olan kutunun simgesi o emoji olur. */
export function calloutOf(made: StoredBlock): StoredBlock {
  const [first, ...rest] = made.content ?? [];
  let source: StoredBlock = made;
  if (!first && made.children?.[0]?.type === "text") {
    const [line, ...others] = made.children;
    source = { ...made, content: line!.content, children: others };
  } else if (first && "text" in first && !rest.length && EMOJI.exec(first.text)?.[0].length === first.text.length && made.children?.[0]?.type === "text") {
    source = { ...made, content: [first, ...(made.children[0].content ?? [])], children: made.children.slice(1) };
  }
  const [head, ...tail] = source.content ?? [];
  const found = head && "text" in head ? EMOJI.exec(head.text) : null;
  const { children, ...own } = source;
  return {
    ...own,
    props: { background: "gray", ...source.props, ...(found && { icon: JSON.stringify({ emoji: found[1] }) }) },
    ...(source.content && { content: found ? trimInline([{ ...(head as { text: string }), text: (head as { text: string }).text.slice(found[0].length) }, ...tail]) : source.content }),
    ...(children?.length && { children }),
  };
}
