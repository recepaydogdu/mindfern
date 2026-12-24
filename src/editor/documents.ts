import { BlockNoteEditor, createExtension } from "@blocknote/core";
import { SyntaxHighlightingExtension } from "@blocknote/core/extensions";
import { Fragment, type Mark, type Node, Slice } from "@tiptap/pm/model";
import { NodeSelection, Plugin, Selection, TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import * as locales from "@blocknote/core/locales";
import { translate, type Language } from "../i18n";
import { putBlock } from "./blocks";
import { TAG_COLORS } from "../store/look";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type EditorBlock, fromStored, toStored } from "./format";
import { FindExtension } from "./find";
import { createHighlighter } from "./languages";
import { type Editor, schema } from "./schema";

const COLOR_NAMES = new Set<unknown>(["default", ...TAG_COLORS]);
const isColorName = (name: string) => name === "textColor" || name === "backgroundColor";

/** Web'den yapıştırılan özel renkler alınmaz; koyu kâğıtta okunmaz olurdu. */
function plainColors(node: Node): Node {
  const marks = node.marks.filter(
    (mark: Mark) => !isColorName(mark.type.name) || COLOR_NAMES.has(mark.attrs.stringValue ?? mark.attrs.value),
  );
  if (node.isText) return node.mark(marks);
  const attrs = Object.fromEntries(
    Object.entries(node.attrs).map(([name, value]) => [name, isColorName(name) && !COLOR_NAMES.has(value) ? "default" : value]),
  );
  return node.type.create(attrs, plainFragment(node.content), marks);
}
const plainFragment = (content: Fragment) => Fragment.fromArray(content.content.map(plainColors));

const PastedColors = createExtension({
  key: "pastedColors",
  prosemirrorPlugins: [
    new Plugin({
      props: { transformPasted: (slice) => new Slice(plainFragment(slice.content), slice.openStart, slice.openEnd) },
    }),
  ],
});

/** Bir pencereyi kapatan Esc, seçili bloğun yerine harf gibi yazılmasın. */
const NoControlKeys = createExtension({
  key: "noControlKeys",
  prosemirrorPlugins: [
    new Plugin({ props: { handleKeyPress: (_, { charCode }) => charCode === 27 } }),
  ],
});

/** Birden çok blok bütün olarak seçilince tarayıcı bir şey boyamaz; bloklar burada işaretlenir. */
const PickedBlocks = createExtension({
  key: "pickedBlocks",
  prosemirrorPlugins: [
    new Plugin({
      props: {
        decorations({ doc, selection }) {
          const drawn =
            selection instanceof TextSelection || selection instanceof NodeSelection || selection instanceof CellSelection;
          if (drawn || selection.empty) return null;
          const marks: Decoration[] = [];
          doc.nodesBetween(selection.from, selection.to, (node, at) => {
            const whole = node.type.isInGroup("bnBlock") && at >= selection.from && at + node.nodeSize <= selection.to;
            if (whole) marks.push(Decoration.node(at, at + node.nodeSize, { class: "picked" }));
            return !whole;
          });
          return DecorationSet.create(doc, marks);
        },
      },
    }),
  ],
});

/** macOS iki tireyi uzun tireye çevirir; üçüncüsü yine ayraç yapar. */
const DashDivider = createExtension({
  key: "dashDivider",
  inputRules: [{ find: /^[—–]-$/, replace: () => ({ type: "divider", props: {} }) as never }],
  // Ayraç yazılınca imleç üstünde kalmaz, alt satıra geçer.
  prosemirrorPlugins: [
    new Plugin({
      appendTransaction(changes, before, { selection, schema: { nodes }, tr }) {
        const made =
          changes.some(({ docChanged }) => docChanged) &&
          selection instanceof NodeSelection &&
          selection.node.type.name === "divider" &&
          before.selection instanceof TextSelection;
        if (!made) return null;
        const after = selection.$from.after();
        if (!tr.doc.resolve(after).nodeAfter) {
          tr.insert(after, nodes.blockContainer!.create(null, nodes.paragraph!.create()));
        }
        return tr.setSelection(Selection.near(tr.doc.resolve(after), 1));
      },
    }),
  ],
});

const SYNCED_LINK = /^mindfern:\/\/synced\/([\w-]+)$/;
export const syncedLink = (page: string) => `mindfern://synced/${page}`;

export function createEditor(blocks: EditorBlock[], language: Language, onLink: (href: string) => void): Editor {
  const t = (key: Parameters<typeof translate>[1]) => translate(language, key);
  const { en } = locales;
  return BlockNoteEditor.create({
    schema,
    initialContent: blocks.length ? (blocks as never) : undefined,
    animations: false,
    tabBehavior: "prefer-indent",
    dictionary: {
      ...en,
      placeholders: {
        ...en.placeholders,
        default: t("editor.placeholder"),
        heading: t("block.heading"),
        toggleListItem: t("block.toggle"),
        bulletListItem: t("editor.item"),
        numberedListItem: t("editor.item"),
        checkListItem: t("editor.task"),
      },
      toggle_blocks: { add_block_button: t("editor.toggleEmpty"), toggle_button: t("editor.toggle") },
      block_nesting: {
        indented: (level: number) => translate(language, "editor.indented", { level: String(level) }),
        outdented: (level: number) => translate(language, "editor.outdented", { level: String(level) }),
      },
    },
    links: {
      onClick: (event) => {
        const link = (event.target as Element).closest("a");
        if (link) onLink(link.getAttribute("href")!);
        return true;
      },
    },
    tables: { headers: true, splitCells: true, cellBackgroundColor: true, cellTextColor: true },
    pasteHandler: ({ event, editor, defaultPasteHandler }) => {
      const [, page] = SYNCED_LINK.exec(event.clipboardData?.getData("text/plain").trim() ?? "") ?? [];
      if (!page) return defaultPasteHandler();
      putBlock(editor as unknown as Editor, { type: "synced", props: { page } });
      return true;
    },
    extensions: [
      FindExtension(),
      PastedColors,
      DashDivider,
      NoControlKeys,
      PickedBlocks,
      SyntaxHighlightingExtension({ createHighlighter: createHighlighter as never }),
    ],
  }) as unknown as Editor;
}

/** En son açılan sayfaların editörleri; geri dönünce geri alma geçmişi de durur. */
const KEPT = 6;

/** Açık sayfalar. Yazılanı kayıt kuyruğuna bağlar. */
export class Documents {
  private readonly editors = new Map<string, Promise<Editor>>();
  private readonly copies = new Map<string, Set<Editor>>();
  private readonly following = new Set<Editor>();
  /** Ekranda duran editörler. */
  readonly mounted = new Set<Editor>();
  /** Yeni açılan ve içine girilecek eşzamanlı içerik. */
  fresh?: string;
  /** Bağlantıya tıklanınca çağrılır; kabuk her çizimde günceller. */
  onLink: (href: string) => void = () => {};

  constructor(
    private readonly space: Workspace,
    private readonly language: Language,
  ) {}

  open(id: string): Promise<Editor> {
    const opening = this.editors.get(id) ?? this.load(id);
    this.editors.delete(id);
    this.editors.set(id, opening);
    opening.catch(() => this.editors.delete(id));
    for (const old of [...this.editors.keys()].slice(0, -KEPT)) this.editors.delete(old);
    return opening;
  }

  /** Eşzamanlı içeriğin bir kopyası. Bir kopyada yazılan, açık olan öbür kopyalara da geçer. */
  async openCopy(id: string): Promise<{ editor: Editor; close: () => void }> {
    const editor = createEditor(fromStored(await this.space.content(id)), this.language, (href) => this.onLink(href));
    const copies = this.copies.get(id) ?? new Set();
    this.copies.set(id, copies.add(editor));
    editor.onChange(() => {
      if (this.following.has(editor)) return;
      this.space.touchContent(id, () => toStored(editor.document as EditorBlock[]) as unknown as Json);
      for (const other of copies) if (other !== editor) this.follow(other, editor);
    });
    return {
      editor,
      close: () => {
        copies.delete(editor);
        if (!copies.size) this.copies.delete(id);
      },
    };
  }

  private follow(copy: Editor, source: Editor) {
    this.following.add(copy);
    try {
      copy.transact((tr) => {
        tr.setMeta("addToHistory", false);
        copy.replaceBlocks(copy.document, source.document);
      });
    } finally {
      this.following.delete(copy);
    }
  }

  /** İmlecin içinde olduğu editör; eşzamanlı bloğun içindeyse onunki. */
  at(element: Element): Editor | undefined {
    const root = element.closest(".bn-editor");
    return [...this.mounted].find((editor) => editor.domElement === root);
  }

  private async load(id: string): Promise<Editor> {
    const editor = createEditor(fromStored(await this.space.content(id)), this.language, (href) => this.onLink(href));
    const read = () => toStored(editor.document as EditorBlock[]) as unknown as Json;
    editor.onChange(() => this.space.touchContent(id, read));
    return editor;
  }
}
