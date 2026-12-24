import {
  CaretCircleRight,
  CheckSquare,
  Columns,
  Lightbulb,
  HandTap,
  ListDashes,
  MathOperations,
  Code,
  FilePlus,
  LinkSimple,
  ListBullets,
  ListNumbers,
  type Icon,
  Minus,
  Quotes,
  Table,
  TextHOne,
  TextHThree,
  TextHTwo,
  TextT,
} from "@phosphor-icons/react";
import type { MessageKey } from "../i18n";
import type { Editor, EditorBlockOf } from "./schema";

export interface BlockKind {
  id: string;
  label: MessageKey;
  Icon: Icon;
  /** Satır başında yazınca aynı bloğu yapan kısaltma. */
  hint?: string;
  /** Menüde aranınca bulunacak başka adlar. */
  words: string;
  type: string;
  props?: Record<string, unknown>;
}

/** Birbirine dönüştürülebilen metin blokları. */
export const TEXT_KINDS: BlockKind[] = [
  { id: "text", label: "block.text", Icon: TextT, words: "paragraf metin yazı paragraph text", type: "paragraph" },
  { id: "h1", label: "block.h1", Icon: TextHOne, hint: "#", words: "başlık heading title h1", type: "heading", props: { level: 1 } },
  { id: "h2", label: "block.h2", Icon: TextHTwo, hint: "##", words: "başlık heading title h2", type: "heading", props: { level: 2 } },
  { id: "h3", label: "block.h3", Icon: TextHThree, hint: "###", words: "başlık heading title h3", type: "heading", props: { level: 3 } },
  { id: "todo", label: "block.todo", Icon: CheckSquare, hint: "[]", words: "görev iş kutu onay todo task check", type: "checkListItem" },
  { id: "bullet", label: "block.bullet", Icon: ListBullets, hint: "-", words: "liste madde işaret bullet list", type: "bulletListItem" },
  { id: "number", label: "block.number", Icon: ListNumbers, hint: "1.", words: "liste sıra numara number list ordered", type: "numberedListItem" },
  { id: "toggle", label: "block.toggle", Icon: CaretCircleRight, words: "açılır kapanır gizle toggle collapse", type: "toggleListItem" },
  { id: "quote", label: "block.quote", Icon: Quotes, hint: "\"", words: "alıntı söz quote", type: "quote" },
  { id: "callout", label: "block.callout", Icon: Lightbulb, words: "vurgu kutu not uyarı bilgi callout note box", type: "callout" },
  { id: "code", label: "block.code", Icon: Code, hint: "```", words: "kod yazılım code", type: "codeBlock" },
];
export const OTHER_KINDS: BlockKind[] = [
  { id: "divider", label: "block.divider", Icon: Minus, hint: "---", words: "ayraç çizgi divider line", type: "divider" },
];
export const RICH_KINDS: BlockKind[] = [
  { id: "table", label: "block.table", Icon: Table, words: "tablo satır sütun table grid", type: "table" },
  { id: "columns2", label: "block.columns2", Icon: Columns, words: "iki sütun yan yana kolon columns two 2", type: "columnList", props: { count: 2 } },
  { id: "columns3", label: "block.columns3", Icon: Columns, words: "üç sütun yan yana kolon columns three 3", type: "columnList", props: { count: 3 } },
  { id: "math", label: "block.math", Icon: MathOperations, words: "matematik denklem formül latex math equation", type: "math" },
  { id: "button", label: "block.button", Icon: HandTap, words: "düğme buton eylem satır ekle button action", type: "button" },
  { id: "contents", label: "block.toc", Icon: ListDashes, words: "içindekiler başlıklar table of contents toc", type: "contents" },
];
export const PAGE_KINDS = {
  page: { label: "block.page", Icon: FilePlus, words: "alt sayfa yeni page subpage new" },
  link: { label: "block.link", Icon: LinkSimple, words: "bağlantı bağla sayfa link mention", hint: "[[" },
} as const satisfies Record<string, Pick<BlockKind, "label" | "Icon" | "words" | "hint">>;

export const kindOf = (block: { type: string; props: Record<string, unknown> }) =>
  TEXT_KINDS.find(({ type, props }) => type === block.type && (!props?.level || props.level === block.props.level));

type Partial = Parameters<Editor["insertBlocks"]>[0][number];

/** Boş satırdaysa onu çevirir, değilse altına ekler. İmleç yazılacak yere geçer. */
export function putBlock(editor: Editor, block: Partial, at = editor.getTextCursorPosition().block): EditorBlockOf {
  const empty = Array.isArray(at.content) && at.content.length === 0 && at.type !== "codeBlock";
  const placed = (empty ? editor.updateBlock(at, block) : editor.insertBlocks([block], at, "after")[0]) as EditorBlockOf;
  const column = placed.type === "columnList" ? (placed.children[0]?.children[0] as EditorBlockOf | undefined) : undefined;
  if (column) editor.setTextCursorPosition(column, "start");
  else if (!placed.content) {
    const next = editor.getNextBlock(placed) ?? editor.insertBlocks([{ type: "paragraph" }], placed, "after")[0]!;
    editor.setTextCursorPosition(next, "start");
  } else {
    editor.setTextCursorPosition(placed, "start");
  }
  return placed;
}

const EMPTY_TABLE = {
  type: "tableContent" as const,
  headerRows: 1,
  rows: Array.from({ length: 3 }, () => ({ cells: ["", "", ""] })),
};
export function newBlock({ type, props }: BlockKind): Partial {
  if (type === "table") return { type, content: EMPTY_TABLE } as Partial;
  if (type === "columnList") {
    const column = { type: "column", children: [{ type: "paragraph" }] };
    return { type, children: Array.from({ length: props!.count as number }, () => column) } as Partial;
  }
  return { type, props } as Partial;
}

/** Tutamaçla üstünde durulan blok; o blok seçimin içindeyse bütün seçim. */
export function targetBlocks(editor: Editor, id: string): EditorBlockOf[] {
  const selected = editor.getSelection()?.blocks ?? [];
  if (selected.some((block) => block.id === id)) return selected as EditorBlockOf[];
  const block = editor.getBlock(id);
  return block ? [block as EditorBlockOf] : [];
}

export function convertBlocks(editor: Editor, blocks: EditorBlockOf[], { type, props }: BlockKind) {
  editor.transact(() => {
    for (const block of blocks) {
      if (kindOf(block)) editor.updateBlock(block, { type, props } as Partial);
    }
  });
}

export const fresh = ({ id: _, children, ...block }: EditorBlockOf): Partial =>
  ({ ...block, children: (children as EditorBlockOf[]).map(fresh) }) as Partial;

export function duplicateBlocks(editor: Editor, blocks: EditorBlockOf[]) {
  // Alt sayfa bloğu çoğalınca ikisi de aynı sayfayı gösterir; yeni sayfa açılmaz.
  editor.insertBlocks(blocks.map(fresh), blocks.at(-1)!, "after");
}

export function colorBlocks(editor: Editor, blocks: EditorBlockOf[], change: { textColor?: string; backgroundColor?: string }) {
  editor.transact(() => {
    for (const block of blocks) if ("textColor" in block.props) editor.updateBlock(block, { props: change } as Partial);
  });
}

const isEmptyText = (block: EditorBlockOf) =>
  block.type === "paragraph" && (block.content as unknown[]).length === 0 && block.children.length === 0;

/** Yazının altındaki boşluğa tıklanınca: son satır boşsa oraya, değilse yeni satıra geçer. */
export function writeBelow(editor: Editor) {
  const last = editor.document.at(-1)!;
  const line = isEmptyText(last) ? last : editor.insertBlocks([{ type: "paragraph" }], last, "after")[0]!;
  editor.setTextCursorPosition(line, "start");
  editor.focus();
}

/** Başlıktan yazıya geçiş. İlk blokta yazı yoksa üstüne boş satır açar. */
export function writeAtTop(editor: Editor) {
  const first = editor.document[0]!;
  const line = first.content || !editor.isEditable ? first : editor.insertBlocks([{ type: "paragraph" }], first, "before")[0]!;
  editor.focus();
  editor.setTextCursorPosition(line, "start");
}

/** İmleci verilen bloğun altındaki satıra koyar; orada yazı yoksa yeni satır açar. */
export function writeAfter(editor: Editor, id: string) {
  const next = editor.getNextBlock(id);
  const line = next?.content ? next : editor.insertBlocks([{ type: "paragraph" }], id, "after")[0]!;
  editor.setTextCursorPosition(line, "start");
}
