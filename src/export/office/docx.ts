import { OFFICE, xml } from "../../database/sheet";
import type { StoredBlock, StoredInline } from "../../editor/format";
import type { Package, Pictures } from "../pictures";
import type { Paper } from "../gather";
import { DRAWING, emojiOf, fit, gridOf, isColor, levelOf, linkOf, Media, pack, PIXEL, Rels, shareWidths, textColor, textProp, wash } from "./parts";

const WORD = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
/** A4 ve kenar boşlukları, noktanın yirmide biri. */
const PAGE = { width: 11_906, height: 16_838, edge: 1304 };
const FULL = PAGE.width - 2 * PAGE.edge;
const STEP = 360;
const TALLEST = 13_000;
const MARKS = ["•", "◦", "▪"];

export function toDocx(paper: Paper, pictures: Pictures, language: string): Package {
  const rels = new Rels();
  for (const part of ["styles", "numbering", "settings"]) rels.add(part, `${part}.xml`);
  const media = new Media("word/media", pictures);
  /** Numaralı listelerin düzeyi ve ilk sayısı; her birinin kendi sayacı olur. */
  const lists: { level: number; start: number }[] = [];
  let drawn = 0;

  const run = (text: string, props = "") =>
    text
      .split(/([\n\t])/)
      .map((part) => (part === "\n" ? "<w:br/>" : part === "\t" ? "<w:tab/>" : part && `<w:t xml:space="preserve">${xml(part)}</w:t>`))
      .join("")
      .replace(/^(?=.)/s, `<w:r>${props && `<w:rPr>${props}</w:rPr>`}`)
      .replace(/(?<=.)$/s, "</w:r>");

  const inline = (items: StoredInline[] = [], color?: unknown) =>
    items
      .map((item) => {
        if (!("text" in item)) return "";
        const link = linkOf(item.link);
        const tint = textColor(item.color ?? color);
        const under = wash(item.background, 0.3);
        // Sıra şemadaki sıradır; değişirse Word dosyayı onarmak ister.
        const props = [
          item.code ? '<w:rStyle w:val="CodeText"/>' : link ? '<w:rStyle w:val="Hyperlink"/>' : "",
          item.bold ? "<w:b/><w:bCs/>" : "",
          item.italic ? "<w:i/><w:iCs/>" : "",
          item.strike ? "<w:strike/>" : "",
          tint ? `<w:color w:val="${tint}"/>` : "",
          item.underline ? '<w:u w:val="single"/>' : "",
          under ? `<w:shd w:val="clear" w:color="auto" w:fill="${under}"/>` : "",
        ].join("");
        return link && item.text ? `<w:hyperlink r:id="${rels.add("hyperlink", link, true)}">${run(item.text, props)}</w:hyperlink>` : run(item.text, props);
      })
      .join("");

  interface Shape {
    style?: string;
    list?: { id: number; level: number };
    /** Soldan uzaklığı ve ilk satırın geri çekilmesi. */
    left?: number;
    hang?: number;
    align?: unknown;
    fill?: string;
    border?: string;
    tab?: boolean;
  }
  const paragraph = (inside: string, { style, list, left, hang, align, fill, border, tab }: Shape = {}) => {
    const props = [
      style ? `<w:pStyle w:val="${style}"/>` : "",
      list ? `<w:numPr><w:ilvl w:val="${list.level}"/><w:numId w:val="${list.id}"/></w:numPr>` : "",
      border ?? "",
      fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : "",
      tab ? `<w:tabs><w:tab w:val="left" w:pos="${left}"/></w:tabs>` : "",
      left || hang ? `<w:ind w:left="${left ?? 0}"${hang ? ` w:hanging="${hang}"` : ""}/>` : "",
      align === "center" || align === "right" ? `<w:jc w:val="${align}"/>` : align === "justify" ? '<w:jc w:val="both"/>' : "",
    ].join("");
    return `<w:p>${props && `<w:pPr>${props}</w:pPr>`}${inside}</w:p>`;
  };
  /** Tablodan sonra paragraf gelmezse art arda gelen iki tablo birleşir, hücre de bozuk sayılır. */
  const gap = '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>';

  const box = (look: string, widths: number[], left: number, rows: string, borders = "") =>
    `<w:tbl><w:tblPr><w:tblStyle w:val="${look}"/><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${left ? `<w:tblInd w:w="${left}" w:type="dxa"/>` : ""}${borders}<w:tblLayout w:type="fixed"/>`
    + `<w:tblLook w:val="PLACE"/></w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join("")}</w:tblGrid>${rows}</w:tbl>${gap}`;
  const plainBox = (look: string, widths: number[], left: number, cells: { inside: string; fill?: string }[]) =>
    box(look, widths, left, `<w:tr>${cells.map(({ inside, fill }, i) => `<w:tc><w:tcPr><w:tcW w:w="${widths[i]}" w:type="dxa"/>${fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : ""}</w:tcPr>${inside}</w:tc>`).join("")}</w:tr>`).replace("PLACE", "0000");

  const table = (block: StoredBlock, left: number, room: number) => {
    const { columns, headerRows = 0, headerColumns = 0 } = block.table!;
    const grid = gridOf(block.table!);
    const widths = shareWidths(columns, grid[0]?.length ?? 1, room - left, 15);
    const rows = grid.map((line, row) => {
      const cells = line.map((slot, col) => {
        if (slot.col !== col) return "";
        const { cell, colspan, rowspan } = slot;
        const { align, background, color } = cell.props ?? {};
        const head = row < headerRows || col < headerColumns;
        const fill = wash(background) ?? (head ? wash("gray", 0.12) : undefined);
        const props = [
          `<w:tcW w:w="${widths.slice(col, col + colspan).reduce((a, b) => a + b, 0)}" w:type="dxa"/>`,
          colspan > 1 ? `<w:gridSpan w:val="${colspan}"/>` : "",
          rowspan > 1 ? `<w:vMerge w:val="${slot.row === row ? "restart" : "continue"}"/>` : "",
          fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill}"/>` : "",
        ].join("");
        return `<w:tc><w:tcPr>${props}</w:tcPr>${paragraph(slot.row === row ? inline(head ? cell.content.map((item) => ({ ...item, bold: true })) : cell.content, color) : "", { style: "TableText", align })}</w:tc>`;
      });
      return `<w:tr><w:trPr><w:cantSplit/>${row < headerRows ? "<w:tblHeader/>" : ""}</w:trPr>${cells.join("")}</w:tr>`;
    });
    const look = (headerRows ? 0x20 : 0) + (headerColumns ? 0x80 : 0) + 0x600;
    return box("MindfernTable", widths, left, rows.join(""), EDGES).replace("PLACE", look.toString(16).padStart(4, "0").toUpperCase());
  };

  const image = (block: StoredBlock, left: number, room: number) => {
    const file = textProp(block, "file");
    const picture = pictures.get(file);
    const caption = textProp(block, "caption");
    const name = textProp(block, "name");
    if (!picture) return paragraph(run(caption || name), { left });
    const wanted = Number(block.props?.width) || picture.width;
    const size = fit(wanted, (picture.height * wanted) / picture.width, (room - left) / 15, TALLEST / 15);
    const [cx, cy] = [size.width * PIXEL, size.height * PIXEL];
    const id = ++drawn;
    const about = `id="${id}" name="${xml(name) || `Resim ${id}`}" descr="${xml(caption || name)}"`;
    const drawing = `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr ${about}/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="${DRAWING}/picture"><pic:pic><pic:nvPicPr><pic:cNvPr ${about}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rels.add("image", `media/${media.add(file)}`)}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    const align = block.props?.align;
    return paragraph(drawing, { left, align }) + (caption ? paragraph(run(caption), { style: "Caption", left, align }) : "");
  };

  /** `depth` iç içe kaçıncı düzeyde olduğu, `room` hücrenin ya da sayfanın genişliğidir. */
  const write = (blocks: StoredBlock[], depth: number, room: number): string => {
    let list = 0;
    return blocks
      .map((block) => {
        const { type, props = {}, content, children = [] } = block;
        const left = Math.min(depth * STEP, room / 2);
        const level = Math.min(depth, 8);
        const { align, color } = props;
        const fill = isColor(props.background) ? wash(props.background) : undefined;
        const below = () => (children.length ? write(children, depth + 1, room) : "");
        const item = { left: left + STEP, hang: STEP, align, fill };
        if (type !== "number") list = 0;
        switch (type) {
          case "divider":
            return paragraph("", { border: '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="auto"/></w:pBdr>', left });
          case "contents":
            return "";
          case "heading":
            return paragraph(inline(content, color), { style: `Heading${Math.max(1, Math.min(6, levelOf(block)))}`, left, align, fill }) + below();
          case "bullet":
            return paragraph(inline(content, color), { style: "ListParagraph", list: { id: 1, level }, ...item }) + below();
          case "toggle":
            return paragraph(inline(content, color), { style: "Toggle", list: { id: 2, level }, ...item }) + below();
          case "number": {
            if (!list) {
              const start = Math.max(0, Math.trunc(typeof props.start === "number" ? props.start : 1));
              lists.push({ level, start });
              list = lists.length + 2;
            }
            return paragraph(inline(content, color), { style: "ListParagraph", list: { id: list, level }, ...item }) + below();
          }
          case "todo": {
            const mark = props.done ? "☒" : "☐";
            const check = `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${props.done ? 1 : 0}"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hAnsi="MS Gothic" w:hint="eastAsia"/></w:rPr><w:t>${mark}</w:t></w:r></w:sdtContent></w:sdt><w:r><w:tab/></w:r>`;
            return paragraph(check + inline(content, color), { style: "ListParagraph", tab: true, ...item }) + below();
          }
          case "quote":
            return paragraph(inline(content, color), { style: "Quote", left: left + STEP / 2, align, fill }) + below();
          case "code":
            return paragraph(run((content ?? []).map((each) => ("text" in each ? each.text : "")).join("")), { style: "Code", left });
          case "math":
            return textProp(block, "tex") && paragraph(run(textProp(block, "tex")), { style: "Math", left });
          case "table":
            return block.table?.rows.length ? table(block, left, room) : "";
          case "callout": {
            const emoji = emojiOf(block);
            const inside = (emoji || content?.length ? paragraph(run(emoji && `${emoji} `) + inline(content, color), { align }) : "") + write(children, 0, room - left - 300);
            return plainBox("Callout", [room - left], left, [{ inside: inside || paragraph(""), fill: wash(isColor(props.background) ? props.background : "gray", 0.14) }]);
          }
          case "columns": {
            const each = Math.floor((room - left) / Math.max(1, children.length));
            return children.length ? plainBox("Columns", children.map(() => each), left, children.map((column) => ({ inside: write(column.children ?? [], 0, each - 220) || paragraph("") }))) : "";
          }
          case "image":
            return image(block, left, room);
          case "video":
          case "audio":
          case "file":
            if (!textProp(block, "file") && !textProp(block, "name")) return "";
            return paragraph(run([textProp(block, "name"), textProp(block, "caption")].filter(Boolean).join(" · ")), { left });
          case "embed":
          case "bookmark": {
            const url = textProp(block, "url");
            const about = textProp(block, "description");
            return paragraph(inline([{ text: textProp(block, "title") || url, link: url }, ...(about ? [{ text: `\n${about}` }] : [])]), { left });
          }
          default:
            return paragraph(inline(content, color), { left, align, fill }) + below();
        }
      })
      .join("");
  };

  const body = paragraph(run(paper.title), { style: "Title" }) + write(paper.blocks, 0, FULL);
  const spaces = `xmlns:w="${WORD}" xmlns:r="${OFFICE}"`;
  const document = `<w:document ${spaces} xmlns:wp="${DRAWING}/wordprocessingDrawing" xmlns:a="${DRAWING}/main" xmlns:pic="${DRAWING}/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" mc:Ignorable="w14"><w:body>${body}<w:sectPr><w:pgSz w:w="${PAGE.width}" w:h="${PAGE.height}"/><w:pgMar w:top="${PAGE.edge}" w:right="${PAGE.edge}" w:bottom="${PAGE.edge}" w:left="${PAGE.edge}" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const kind = "wordprocessingml";
  return pack(
    paper.title,
    [
      { path: "word/document.xml", type: `${kind}.document.main+xml`, text: document },
      { path: "word/styles.xml", type: `${kind}.styles+xml`, text: styles(language) },
      { path: "word/numbering.xml", type: `${kind}.numbering+xml`, text: numbering(lists, spaces) },
      { path: "word/settings.xml", type: `${kind}.settings+xml`, text: `<w:settings ${spaces}><w:defaultTabStop w:val="${STEP * 2}"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>` },
    ],
    new Map([["word/document.xml", rels]]),
    media,
  );
}

function numbering(lists: { level: number; start: number }[], spaces: string): string {
  const shape = (id: number, format: (level: number) => string, text: (level: number) => string, first = { level: 0, start: 1 }) =>
    `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="hybridMultilevel"/>${Array.from({ length: 9 }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="${i === first.level ? first.start : 1}"/><w:numFmt w:val="${format(i)}"/><w:lvlText w:val="${text(i)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * STEP}" w:hanging="${STEP}"/></w:pPr></w:lvl>`).join("")}</w:abstractNum>`;
  return `<w:numbering ${spaces}>${shape(0, () => "bullet", (level) => MARKS[level % 3]!)}${shape(1, () => "bullet", () => "▸")}${lists.map((list, i) => shape(i + 2, (level) => ["decimal", "lowerLetter", "lowerRoman"][level % 3]!, (level) => `%${level + 1}.`, list)).join("")}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>${lists.map((_, i) => `<w:num w:numId="${i + 3}"><w:abstractNumId w:val="${i + 2}"/></w:num>`).join("")}</w:numbering>`;
}

/** Kenarlıklar ve başlığın görünümü biçemde değil tablonun kendisinde durur; biçemi okumayan programlar da gösterir. */
const EDGES = `<w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map((side) => border(side, 4)).join("")}</w:tblBorders>`;
function border(side: string, size: number, space = 0) {
  return `<w:${side} w:val="single" w:sz="${size}" w:space="${space}" w:color="${wash("gray", 0.45) ?? "auto"}"/>`;
}

function styles(language: string): string {
  const gray = textColor("gray");
  const blue = textColor("blue");
  const colored = (color: string | undefined) => (color ? `<w:color w:val="${color}"/>` : "");
  const shade = `<w:shd w:val="clear" w:color="auto" w:fill="${wash("gray", 0.12) ?? "auto"}"/>`;
  const mono = '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>';
  const size = (points: number) => `<w:sz w:val="${points * 2}"/><w:szCs w:val="${points * 2}"/>`;
  const style = (type: string, id: string, name: string, { based = "", next = "", paragraph = "", run = "", more = "", quick = true } = {}) =>
    `<w:style w:type="${type}"${name === "Normal" || name === "Normal Table" ? ' w:default="1"' : ""} w:styleId="${id}"><w:name w:val="${name}"/>${based && `<w:basedOn w:val="${based}"/>`}${next && `<w:next w:val="${next}"/>`}${quick && type !== "table" ? "<w:qFormat/>" : ""}${paragraph && `<w:pPr>${paragraph}</w:pPr>`}${run && `<w:rPr>${run}</w:rPr>`}${more}</w:style>`;
  const under = { based: "Normal" };
  const headings = [20, 16, 13, 12, 11, 11].map((points, i) =>
    style("paragraph", `Heading${i + 1}`, `heading ${i + 1}`, { ...under, next: "Normal", paragraph: `<w:keepNext/><w:keepLines/><w:spacing w:before="${[360, 300, 240, 200, 200, 200][i]}" w:after="80"/><w:outlineLvl w:val="${i}"/>`, run: `<w:b/><w:bCs/>${size(points)}` }),
  );
  const margins = (x: number, y: number) => `<w:tblCellMar><w:top w:w="${y}" w:type="dxa"/><w:left w:w="${x}" w:type="dxa"/><w:bottom w:w="${y}" w:type="dxa"/><w:right w:w="${x}" w:type="dxa"/></w:tblCellMar>`;
  return `<w:styles xmlns:w="${WORD}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="Arial" w:hAnsi="Arial" w:cs="Arial"/>${size(10.5)}<w:lang w:val="${language === "tr" ? "tr-TR" : "en-US"}"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${[
    // textutil ve Hızlı Bakış belge geneli yazı tipini okumaz.
    style("paragraph", "Normal", "Normal", { run: `<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>${size(10.5)}` }),
    style("paragraph", "Title", "Title", { ...under, next: "Normal", paragraph: '<w:keepNext/><w:spacing w:before="0" w:after="240"/>', run: `<w:b/><w:bCs/>${size(28)}` }),
    ...headings,
    style("paragraph", "ListParagraph", "List Paragraph", { ...under, paragraph: '<w:spacing w:after="60"/>' }),
    style("paragraph", "Toggle", "Toggle", { ...under, paragraph: '<w:spacing w:after="60"/>', run: "<w:b/><w:bCs/>" }),
    style("paragraph", "Quote", "Quote", { ...under, paragraph: `<w:pBdr>${border("left", 18, 10)}</w:pBdr>`, run: `<w:i/><w:iCs/>${colored(gray)}` }),
    style("paragraph", "Code", "Code", { ...under, paragraph: `${shade}<w:spacing w:line="240" w:lineRule="auto"/>`, run: `${mono}<w:noProof/>${size(9.5)}` }),
    style("paragraph", "Math", "Math", { ...under, paragraph: '<w:jc w:val="center"/>', run: '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/><w:noProof/>' }),
    style("paragraph", "Caption", "caption", { ...under, run: `${colored(gray)}${size(9)}` }),
    style("paragraph", "TableText", "Table Text", { ...under, paragraph: '<w:spacing w:after="0" w:line="252" w:lineRule="auto"/>', quick: false }),
    style("character", "CodeText", "Code Text", { run: `${mono}${shade}` }),
    style("character", "Hyperlink", "Hyperlink", { run: `${colored(blue)}<w:u w:val="single"/>`, quick: false }),
    style("table", "TableNormal", "Normal Table", { more: `<w:tblPr><w:tblInd w:w="0" w:type="dxa"/>${margins(108, 0)}</w:tblPr>` }),
    style("table", "MindfernTable", "Mindfern Table", { based: "TableNormal", more: `<w:tblPr>${margins(108, 50)}</w:tblPr>` }),
    style("table", "Callout", "Callout", { based: "TableNormal", more: `<w:tblPr>${margins(150, 100)}</w:tblPr>` }),
    style("table", "Columns", "Columns", { based: "TableNormal", more: `<w:tblPr>${margins(110, 0)}</w:tblPr>` }),
  ].join("")}</w:styles>`;
}
