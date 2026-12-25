import { CheckSquare, Square } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import type { StoredBlock, StoredInline } from "../editor/format";

interface Props {
  blocks: readonly StoredBlock[];
  titleOf: (page: string) => string;
  onPage: (page: string) => void;
  onUrl: (url: string) => void;
}

/** Asistanın yazısı. HTML olarak değil, bloklardan çizilir; içindeki kod çalışmaz. */
export function Formatted({ blocks, ...links }: Props) {
  const inline = (items: readonly StoredInline[] = []) => items.map((item, i) => <Inline key={i} item={item} {...links} />);
  const inside = (children: readonly StoredBlock[] | undefined) => (children?.length ? <Formatted blocks={children} {...links} /> : null);
  const out: ReactNode[] = [];
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    const { type, content, children, table } = block;
    if (type === "bullet" || type === "number" || type === "todo") {
      const from = i;
      while (blocks[i + 1]?.type === type) i++;
      const rows = blocks.slice(from, i + 1).map((row) => (
        <li key={row.id}>
          {type === "todo" && (row.props?.done ? <CheckSquare weight="fill" role="img" aria-label="✓" /> : <Square aria-hidden />)}
          {inline(row.content)}
          {inside(row.children)}
        </li>
      ));
      out.push(type === "number" ? <ol key={block.id}>{rows}</ol> : <ul key={block.id} data-kind={type}>{rows}</ul>);
    } else if (type === "heading") out.push(<h4 key={block.id}>{inline(content)}</h4>);
    else if (type === "quote") out.push(<blockquote key={block.id}>{inline(content)}</blockquote>);
    else if (type === "code") out.push(<pre key={block.id} tabIndex={0}>{(content ?? []).map((item) => ("text" in item ? item.text : "")).join("")}</pre>);
    else if (type === "divider") out.push(<hr key={block.id} />);
    else if (type === "table" && table)
      out.push(
        <div key={block.id} className="formatted-table" tabIndex={0} role="group">
          <table>
            <tbody>
              {table.rows.map((cells, row) => (
                <tr key={row}>{cells.map((cell, col) => (row < (table.headerRows ?? 0) ? <th key={col}>{inline(cell.content)}</th> : <td key={col}>{inline(cell.content)}</td>))}</tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    else if (content?.length || children?.length)
      out.push(
        <div key={block.id}>
          <p>{inline(content)}</p>
          {inside(children)}
        </div>,
      );
  }
  return <>{out}</>;
}

function Inline({ item, titleOf, onPage, onUrl }: { item: StoredInline } & Omit<Props, "blocks">) {
  if ("page" in item)
    return (
      <button type="button" className="formatted-link" onClick={() => onPage(item.page)}>
        {titleOf(item.page)}
      </button>
    );
  if ("date" in item) return <>{item.date}</>;
  let out: ReactNode = item.text;
  if (item.code) out = <code>{out}</code>;
  if (item.bold) out = <strong>{out}</strong>;
  if (item.italic) out = <em>{out}</em>;
  if (item.strike) out = <s>{out}</s>;
  const { link } = item;
  if (!link) return <>{out}</>;
  return (
    <button type="button" className="formatted-link" title={link} onClick={() => onUrl(link)}>
      {out}
    </button>
  );
}
