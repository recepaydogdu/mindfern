import type { StoredBlock, StoredInline } from "../editor/format";
import { TAG_COLORS } from "../store/look";
import type { Paper } from "./gather";
import type { Pictures } from "./pictures";

export interface HtmlOptions {
  language: string;
  pictures: Pictures;
  /** Resmin sayfadaki adresi; verilmezse resim sayfanın içine gömülür. */
  pictureUrl?: (file: string) => string;
  /** TeX'i sayfada görünecek hâle çevirir. */
  math: (tex: string) => string;
  /** Üstteki sayfaya dönüş gibi, başlığın üstüne konan bağlantı. */
  up?: { href: string; title: string };
}

export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
const SAFE = /^(?:https?:|mailto:|tel:|sms:|ftps?:)/i;
/** Sayfaya konabilecek adres; `javascript:` gibi olanlar yazı olarak kalır. */
const address = (href: string) => (SAFE.test(href) || !/^[^/?#]*:/.test(href) ? href : undefined);

function inline(items: StoredInline[] = []): string {
  return items
    .map((item) => {
      if (!("text" in item)) return "";
      let text = escapeHtml(item.text).replaceAll("\n", "<br>");
      if (item.code) text = `<code>${text}</code>`;
      if (item.underline) text = `<u>${text}</u>`;
      if (item.strike) text = `<s>${text}</s>`;
      if (item.italic) text = `<em>${text}</em>`;
      if (item.bold) text = `<strong>${text}</strong>`;
      const colors = [item.color && `c-${item.color}`, item.background && `b-${item.background}`].filter(Boolean).join(" ");
      if (colors) text = item.background ? `<mark class="${escapeHtml(colors)}">${text}</mark>` : `<span class="${escapeHtml(colors)}">${text}</span>`;
      const href = item.link && address(item.link);
      return href ? `<a href="${escapeHtml(href)}">${text}</a>` : text;
    })
    .join("");
}

/** Sayfayı, başka hiçbir dosyaya gerek duymayan tek bir HTML sayfasına çevirir. */
export function toHtml({ title, blocks }: Paper, { language, pictures, pictureUrl, math, up }: HtmlOptions): string {
  const headings: { id: string; level: number; text: string }[] = [];
  const collect = (list: StoredBlock[]) => {
    for (const { type, props, content, children } of list) {
      if (type === "heading") headings.push({ id: `b${headings.length + 1}`, level: Number(props?.level) || 1, text: inline(content).replace(/<\/?a\b[^>]*>/g, "") });
      if (children) collect(children);
    }
  };
  collect(blocks);
  let heading = 0;
  const write = (list: StoredBlock[]): string => {
    let html = "";
    let open: string | undefined;
    for (const block of list) {
      const { type, props = {}, children = [] } = block;
      const list = type === "number" ? "ol" : type === "bullet" ? "ul" : type === "todo" ? 'ul class="todo"' : undefined;
      if (open && open.split(" ")[0] !== list?.split(" ")[0] || open !== list) {
        if (open) html += `</${open.split(" ")[0]}>`;
        if (list) html += `<${list}${type === "number" && typeof props.start === "number" ? ` start="${props.start}"` : ""}>`;
        open = list;
      }
      html += one(block, props, children);
    }
    return open ? `${html}</${open.split(" ")[0]}>` : html;
  };
  const one = (block: StoredBlock, props: Record<string, unknown>, children: StoredBlock[]): string => {
    const { type } = block;
    const string = (name: string) => (typeof props[name] === "string" ? (props[name] as string) : "");
    const look = [props.color && `c-${string("color")}`, props.background && `b-${string("background")}`, props.align && props.align !== "left" && `a-${string("align")}`].filter(Boolean).join(" ");
    const css = look && ` class="${escapeHtml(look)}"`;
    const text = inline(block.content);
    const inside = children.length ? write(children) : "";
    // Girintili yazı, üstündekinin altında kaldığı belli olsun diye içeriden başlar.
    const under = inside && `<div class="under">${inside}</div>`;
    switch (type) {
      case "heading": {
        const level = Math.min(6, (Number(props.level) || 1) + 1);
        return `<h${level} id="b${++heading}"${css}>${text}</h${level}>${under}`;
      }
      case "bullet":
      case "number":
        return `<li${css}>${text}${inside}</li>`;
      case "todo":
        return `<li${css}><span class="box${props.done ? " done" : ""}" role="img" aria-label="${props.done ? "✓" : "○"}">${props.done ? "✓" : ""}</span><div${props.done ? ' class="struck"' : ""}>${text}</div>${inside}</li>`;
      case "toggle":
        return `<details open${css}><summary>${text}</summary><div class="under">${inside}</div></details>`;
      case "quote":
        return `<blockquote${css}>${text && `<p>${text}</p>`}${inside}</blockquote>`;
      case "callout": {
        let icon = "";
        try {
          icon = (JSON.parse(string("icon") || "{}") as { emoji?: string }).emoji ?? "";
        } catch {
          // Tanınmayan simge gösterilmez.
        }
        return `<aside class="callout ${escapeHtml(look) || "b-gray"}">${icon && `<span class="icon">${escapeHtml(icon)}</span>`}<div>${text && `<p>${text}</p>`}${inside}</div></aside>`;
      }
      case "divider":
        return "<hr>";
      case "code":
        return `<pre><code>${escapeHtml((block.content ?? []).map((item) => ("text" in item ? item.text : "")).join(""))}</code></pre>`;
      case "math":
        return string("tex").trim() && `<div class="math">${math(string("tex"))}</div>`;
      case "contents":
        return headings.length ? `<nav>${headings.map(({ id, level, text: name }) => `<a class="l${level}" href="#${id}">${name}</a>`).join("")}</nav>` : "";
      case "columns":
        return `<div class="columns">${children.map((column) => `<div>${write(column.children ?? [])}</div>`).join("")}</div>`;
      case "table": {
        const { rows, headerRows = 0, headerColumns = 0 } = block.table!;
        const row = (cells: (typeof rows)[number], at: number) =>
          `<tr>${cells
            .map(({ content, props: cell = {} }, col) => {
              const tag = at < headerRows || col < headerColumns ? "th" : "td";
              const own = [typeof cell.align === "string" && cell.align !== "left" && `a-${cell.align}`, typeof cell.color === "string" && `c-${cell.color}`, typeof cell.background === "string" && `b-${cell.background}`].filter(Boolean).join(" ");
              return `<${tag}${own && ` class="${escapeHtml(own)}"`}${Number(cell.colspan) > 1 ? ` colspan="${Number(cell.colspan)}"` : ""}${Number(cell.rowspan) > 1 ? ` rowspan="${Number(cell.rowspan)}"` : ""}>${inline(content)}</${tag}>`;
            })
            .join("")}</tr>`;
        const head = rows.slice(0, headerRows).map(row).join("");
        return `<div class="table"><table>${head && `<thead>${head}</thead>`}<tbody>${rows.slice(headerRows).map((cells, i) => row(cells, i + headerRows)).join("")}</tbody></table></div>`;
      }
      case "image": {
        const picture = pictures.get(string("file"));
        const caption = string("caption");
        if (!picture) return `<p class="lost">${escapeHtml(caption || string("name"))}</p>`;
        const src = pictureUrl?.(string("file")) ?? ("base64" in picture.from ? `data:image/${picture.type};base64,${picture.from.base64}` : "");
        const width = Number(props.width) || picture.width;
        return `<figure><img src="${escapeHtml(src)}" alt="${escapeHtml(caption)}" width="${Math.round(width)}" height="${Math.round((width * picture.height) / picture.width)}">${caption && `<figcaption>${escapeHtml(caption)}</figcaption>`}</figure>`;
      }
      case "video":
      case "audio":
      case "file":
        if (!string("file") && !string("name")) return "";
        return `<p class="file">${escapeHtml(string("name"))}${string("caption") && ` · ${escapeHtml(string("caption"))}`}</p>`;
      case "embed":
      case "bookmark": {
        const url = address(string("url"));
        const label = escapeHtml(string("title") || string("url"));
        return `<p class="file">${url ? `<a href="${escapeHtml(url)}">${label}</a>` : label}${string("description") && `<br><small>${escapeHtml(string("description"))}</small>`}</p>`;
      }
      default:
        return `<p${css}>${text || "<br>"}</p>${under}`;
    }
  };
  const body = write(blocks);
  // Betik çalışmaz, dışarıya hiçbir istek gitmez.
  return `<!doctype html>
<html lang="${escapeHtml(language)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: 'self' file:">
<title>${escapeHtml(title)}</title>
<style>${styles()}</style>
</head>
<body>
<main>
${up ? `<p class="up"><a href="${escapeHtml(up.href)}">← ${escapeHtml(up.title)}</a></p>\n` : ""}<h1>${escapeHtml(title)}</h1>
${body}
</main>
</body>
</html>
`;
}

/** Renkler, hangi görünüm açık olursa olsun beyaz kâğıtlı açık temadan okunur. */
function styles(): string {
  const probe = Object.assign(document.createElement("div"), { hidden: true });
  probe.dataset.mode = "light";
  probe.dataset.paper = "birch";
  document.body.append(probe);
  const look = getComputedStyle(probe);
  const color = (name: string) => look.getPropertyValue(`--${name}`).trim() || "currentColor";
  const [text, soft, line, ink] = ["text", "text-2", "line", "ink"].map(color);
  const tags = TAG_COLORS.map((name) => `.c-${name}{color:${color(`tag-${name}`)}}.b-${name}{background:color-mix(in srgb,${color(`tag-${name}-fill`)} 16%,transparent)}`).join("");
  probe.remove();
  return `*{box-sizing:border-box}body{margin:0;color:${text};font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}main{max-width:760px;margin:0 auto;padding:48px 24px}h1,h2,h3,h4{line-height:1.25;margin:1.4em 0 .4em;break-after:avoid}h1{font-size:2.1em;margin-top:0}h2{font-size:1.6em}h3{font-size:1.3em}h4{font-size:1.1em}p{margin:.5em 0}a{color:${ink}}ul,ol{margin:.4em 0;padding-left:1.6em}li{margin:.2em 0}ul.todo{list-style:none;padding-left:0}ul.todo>li{padding-left:1.7em;position:relative}.box{position:absolute;left:0;top:.28em;width:1.1em;height:1.1em;border:1.5px solid ${soft};border-radius:4px;font-size:.95em;line-height:1;text-align:center}.struck{color:${soft};text-decoration:line-through}.under{padding-left:1.6em}blockquote{margin:.8em 0;padding:.1em 1em;border-left:3px solid ${line}}.callout{display:flex;gap:.7em;margin:.8em 0;padding:.7em 1em;border-radius:8px}.callout>div{flex:1;min-width:0}.callout p:first-child{margin-top:0}.callout p:last-child{margin-bottom:0}hr{border:0;border-top:1px solid ${line};margin:1.6em 0}pre{padding:.9em 1em;border:1px solid ${line};border-radius:8px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.88em}code{font-family:ui-monospace,Menlo,Consolas,monospace}:not(pre)>code{padding:.1em .3em;border:1px solid ${line};border-radius:4px;font-size:.88em}.math{margin:1em 0;text-align:center;overflow-x:auto}nav{margin:1em 0;padding:.7em 1em;border:1px solid ${line};border-radius:8px}nav a{display:block;text-decoration:none}nav .l2{padding-left:1.2em}nav .l3{padding-left:2.4em}.columns{display:flex;gap:24px}.columns>div{flex:1;min-width:0}.table{overflow-x:auto;margin:1em 0}table{border-collapse:collapse;font-size:.94em}th,td{border:1px solid ${line};padding:.35em .6em;text-align:left;vertical-align:top}tr{break-inside:avoid}figure{margin:1em 0;break-inside:avoid}img{max-width:100%;height:auto;border-radius:6px}figcaption,.lost,small,.up{color:${soft};font-size:.9em}.file{padding:.5em .8em;border:1px solid ${line};border-radius:8px}mark{color:inherit;border-radius:3px}details{margin:.4em 0}summary{cursor:default}td.a-center,th.a-center,.a-center{text-align:center}td.a-right,th.a-right,.a-right{text-align:right}.a-justify{text-align:justify}${tags}@media(max-width:560px){.columns{display:block}main{padding:28px 16px}}@media print{body{font-size:11pt}main{max-width:none;padding:0}.table{overflow:visible}table{width:100%}a{text-decoration:none}}`;
}

/** Biçimsiz yazı; e-postanın gövdesi gibi yerler için. */
export function toPlainText({ blocks }: Paper): string {
  const line = (items: StoredInline[] = []) => items.map((item) => ("text" in item ? item.text + (item.link && item.link !== item.text && SAFE.test(item.link) ? ` (${item.link})` : "") : "")).join("");
  const write = (list: StoredBlock[], pad: string): string[] => {
    let number = 0;
    return list.flatMap((block) => {
      const { type, props = {}, content, children = [], table } = block;
      number = type === "number" ? (number ? number + 1 : Number(props.start) || 1) : 0;
      const mark = type === "bullet" || type === "toggle" ? "• " : type === "number" ? `${number}. ` : type === "todo" ? (props.done ? "☑ " : "☐ ") : "";
      const own =
        type === "divider" ? "———" : type === "math" ? String(props.tex ?? "") : type === "table" ? table!.rows.map((row) => row.map((cell) => line(cell.content)).join(" | ")).join("\n") : content ? line(content) : String(props.caption || props.title || props.name || props.url || "");
      const inside = write(children, mark || type === "text" ? `${pad}  ` : pad);
      const text = own.split("\n").map((each) => `${pad}${mark}${each}`).join("\n");
      return [...(own ? [mark ? text : `${text}\n`] : []), ...inside];
    });
  };
  return write(blocks, "").join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
