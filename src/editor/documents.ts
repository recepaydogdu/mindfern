import { onTouch } from "../shell/device";
import { BlockNoteEditor, createExtension } from "@blocknote/core";
import { SyntaxHighlightingExtension } from "@blocknote/core/extensions";
import { Fragment, type Mark, type Node, type ResolvedPos, Slice } from "@tiptap/pm/model";
import { NodeSelection, Plugin, Selection, TextSelection, type Transaction } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import * as locales from "@blocknote/core/locales";
import { translate, type Language } from "../i18n";
import { putBlock } from "./blocks";
import { TAG_COLORS } from "../store/look";
import { same } from "../store/merge";
import type { Json } from "../store/types";
import { notesIn } from "../notes/mark";
import type { Workspace } from "../store/workspace";
import { type EditorBlock, fromStored, type StoredBlock, type StoredContent, toStored } from "./format";
import { FindExtension } from "./find";
import { createHighlighter } from "./languages";
import { type Editor, schema } from "./schema";

const COLOR_NAMES = new Set<unknown>(["default", ...TAG_COLORS]);
const isColorName = (name: string) => name === "textColor" || name === "backgroundColor";

/** Web'den yapıştırılan özel renkler alınmaz; koyu kâğıtta okunmaz olurdu. */
function plainColors(node: Node, notes: ReadonlySet<string>): Node {
  const marks = node.marks.filter(
    (mark: Mark) =>
      (!isColorName(mark.type.name) || COLOR_NAMES.has(mark.attrs.stringValue ?? mark.attrs.value)) &&
      !(mark.type.name === "note" && String(mark.attrs.stringValue).split(" ").some((id) => notes.has(id))),
  );
  if (node.isText) return node.mark(marks);
  const attrs = Object.fromEntries(
    Object.entries(node.attrs).map(([name, value]) => [name, isColorName(name) && !COLOR_NAMES.has(value) ? "default" : value]),
  );
  return node.type.create(attrs, plainFragment(node.content, notes), marks);
}
const plainFragment = (content: Fragment, notes: ReadonlySet<string>) => Fragment.fromArray(content.content.map((node) => plainColors(node, notes)));

const PastedColors = createExtension({
  key: "pastedColors",
  prosemirrorPlugins: [
    new Plugin({
      props: {
        transformPasted: (slice, view) => {
          // Kopyalanan yazı notunu götürmez; kesilen ya da sürüklenen götürür.
          const stay = view.dragging?.move ? new Set<string>() : notesIn(view.state.doc);
          return new Slice(plainFragment(slice.content, stay), slice.openStart, slice.openEnd);
        },
      },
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

/** Finder'dan bırakılan dosyalar, bırakıldıkları bloğun altına eklenir. */
const DroppedFiles = (onFiles: OnFiles) =>
  createExtension(({ editor }) => ({
    key: "droppedFiles",
    prosemirrorPlugins: [
      new Plugin({
        props: {
          handleDrop(view, event) {
            const files = [...(event.dataTransfer?.files ?? [])];
            if (!files.length || !view.editable) return false;
            event.preventDefault();
            const at = document.elementFromPoint(event.clientX, event.clientY)?.closest("[data-node-type=blockOuter]");
            onFiles(editor as unknown as Editor, files, at?.getAttribute("data-id") ?? editor.document.at(-1)!.id);
            return true;
          },
        },
      }),
    ],
  }))();

/** macOS düz tırnağı kıvırır; ardından boşluk yine alıntı yapar. */
const CurlyQuote = createExtension({
  key: "curlyQuote",
  inputRules: [{ find: /^[“”]\s$/, replace: () => ({ type: "quote", props: {} }) as never }],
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

/** Çalıştırılabilen adresler (javascript: gibi) bağlantı olamaz; araya gizli karakter konmuş olsa da. */
export function isSafeLink(href: string): boolean {
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(href.replace(/[\s\p{C}]/gu, ""))?.[1];
  return !scheme || /^(https?|ftps?|mailto|tel|sms|mindfern)$/i.test(scheme);
}

const SYNCED_LINK = /^mindfern:\/\/synced\/([\w-]+)$/;
export const syncedLink = (page: string) => `mindfern://synced/${page}`;

type OnFiles = (editor: Editor, files: File[], at?: string) => void;

/** Resim kopyalanınca tarayıcı, resmin kendisiyle birlikte adresini taşıyan bir HTML de koyar. */
const onlyPicture = (html: string) => {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  return !body.textContent!.trim() && body.querySelectorAll("img").length === 1;
};

export function createEditor(
  blocks: EditorBlock[],
  language: Language,
  onLink: (href: string) => void,
  onFiles: OnFiles = () => {},
): Editor {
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
        default: t(onTouch() ? "editor.placeholderTouch" : "editor.placeholder"),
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
      // Sayfaya, bloğa ya da videonun bir anına giden kendi adreslerimiz.
      isValidLink: isSafeLink,
      onClick: (event) => {
        const link = (event.target as Element).closest("a");
        if (link) onLink(link.getAttribute("href")!);
        return true;
      },
    },
    tables: { headers: true, splitCells: true, cellBackgroundColor: true, cellTextColor: true },
    pasteHandler: ({ event, editor, defaultPasteHandler }) => {
      const data = event.clipboardData;
      const files = [...(data?.files ?? [])];
      const html = data?.getData("text/html") ?? "";
      if (files.length && !data!.getData("blocknote/html") && (!html || onlyPicture(html))) {
        onFiles(editor as unknown as Editor, files);
        return true;
      }
      const [, page] = SYNCED_LINK.exec(event.clipboardData?.getData("text/plain").trim() ?? "") ?? [];
      if (!page) return defaultPasteHandler();
      putBlock(editor as unknown as Editor, { type: "synced", props: { page } });
      return true;
    },
    extensions: [
      FindExtension(),
      PastedColors,
      DashDivider, CurlyQuote,
      NoControlKeys,
      PickedBlocks,
      DroppedFiles(onFiles),
      SyntaxHighlightingExtension({ createHighlighter: createHighlighter as never }),
    ],
  }) as unknown as Editor;
}

/** En son açılan sayfaların editörleri; geri dönünce geri alma geçmişi de durur. */
const KEPT = 6;

const without = (props: StoredBlock["props"], name: string) => Object.fromEntries(Object.entries(props ?? {}).filter(([key]) => key !== name)) as StoredBlock["props"];

/** Editördeki blokları `next` ile aynı yapar; başta ve sonda aynı kalanlara dokunulmaz. */
function renew(editor: Editor, next: EditorBlock[]) {
  const store = (blocks: EditorBlock[]) => toStored(blocks).blocks;
  const [now, then] = [store(editor.document as EditorBlock[]), store(next)];
  let head = 0;
  while (head < now.length && head < then.length && same(now[head], then[head])) head++;
  let tail = 0;
  while (tail < now.length - head && tail < then.length - head && same(now.at(-1 - tail), then.at(-1 - tail))) tail++;
  const old = now.slice(head, now.length - tail).map(({ id }) => id);
  const fresh = next.slice(head, next.length - tail);
  if (old.length === fresh.length && old.every((id, i) => id === fresh[i]!.id))
    old.forEach((id, i) => !same(now[head + i], then[head + i]) && editor.replaceBlocks([id], [fresh[i] as never]));
  else if (old.length) editor.replaceBlocks(old, fresh as never);
  else if (fresh.length) editor.insertBlocks(fresh as never, now[head ? head - 1 : 0]!.id, head ? "after" : "before");
}

/** İmlecin hangi blokta, kaçıncı harfte olduğu. */
function spotOf(at: ResolvedPos): { block: string; offset: number } | undefined {
  for (let depth = at.depth; depth > 0; depth--) if (at.node(depth).type.name === "blockContainer") return { block: at.node(depth).attrs.id as string, offset: at.pos - at.before(depth) };
  return undefined;
}
function standAt(tr: Transaction, { block, offset }: { block: string; offset: number }) {
  tr.doc.descendants((node, pos) => {
    if (node.type.name !== "blockContainer" || node.attrs.id !== block) return true;
    // Blok kısaldıysa sonunda durur; alt bloklarına geçmez.
    const end = pos + 1 + (node.firstChild?.nodeSize ?? 1) - 1;
    tr.setSelection(Selection.near(tr.doc.resolve(Math.min(pos + offset, end)), -1));
    return false;
  });
}

/** Açık sayfalar. Yazılanı kayıt kuyruğuna bağlar. */
export class Documents {
  private readonly editors = new Map<string, Promise<Editor>>();
  private readonly copies = new Map<string, Set<Editor>>();
  private readonly following = new Set<Editor>();
  /** Ekranda duran editörler. */
  readonly mounted = new Set<Editor>();
  /** Yanda açık duran sayfa. */
  kept?: string;
  /** Yeni açılan ve içine girilecek eşzamanlı içerik. */
  fresh?: string;
  /** Yapıştırılan veya bırakılan dosyalar; kabuk her çizimde günceller. */
  onFiles: OnFiles = () => {};
  private readonly addFiles: OnFiles = (...given) => this.onFiles(...given);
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
    // Yanda açık duran sayfanın editörü ekrandadır; bırakılırsa aynı sayfanın ikinci bir editörü doğardı.
    for (const old of [...this.editors.keys()].slice(0, -KEPT)) if (old !== this.kept) this.editors.delete(old);
    return opening;
  }

  /** Eşzamanlı içeriğin bir kopyası. Bir kopyada yazılan, açık olan öbür kopyalara da geçer. */
  async openCopy(id: string): Promise<{ editor: Editor; close: () => void }> {
    const editor = createEditor(fromStored(await this.space.content(id)), this.language, (href) => this.onLink(href), this.addFiles);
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

  isOpen = (id: string) => this.editors.has(id) || this.copies.has(id);
  /**
   * Başka sekmede yazılan hâli açık editörlerde gösterir; kayda ve geri alma geçmişine girmez.
   * Yalnız değişen bloklar yenilenir, imleç durduğu blokta kalır.
   */
  async refresh(id: string, content: Json) {
    const open = await this.editors.get(id);
    const next = fromStored(content);
    for (const editor of [...(open ? [open] : []), ...(this.copies.get(id) ?? [])]) {
      this.following.add(editor);
      try {
        editor.transact((tr) => {
          tr.setMeta("addToHistory", false);
          const spot = spotOf(tr.selection.$from);
          renew(editor, next.length ? next : fromStored({ v: 1, blocks: [{ id: editor.document[0]!.id, type: "text" }] } as unknown as Json));
          if (spot) standAt(tr, spot);
        });
      } finally {
        this.following.delete(editor);
      }
    }
  }

  /** Sayfanın sonuna yazı ekler; açık sayfada imleç yerinde kalır. */
  async append(id: string, added: StoredBlock[]) {
    const isEmpty = (block: StoredBlock | undefined) => block?.type === "text" && !block.content?.length && !block.children?.length;
    const opening = this.editors.get(id);
    if (!opening) {
      const { blocks = [] } = ((await this.space.content(id)) ?? {}) as unknown as Partial<StoredContent>;
      const kept = isEmpty(blocks.at(-1)) ? blocks.slice(0, -1) : blocks;
      return this.space.putContent(id, { v: 1, blocks: [...kept, ...added] } as unknown as Json);
    }
    const editor = await opening;
    const last = editor.document.at(-1)!;
    const blocks = fromStored({ v: 1, blocks: added } as unknown as Json) as never;
    editor.insertBlocks(blocks, last, isEmpty(toStored([last as EditorBlock]).blocks[0]) ? "before" : "after");
  }

  /** Bir bloğun özelliklerini değiştirir. Blok artık yoksa `false` döner. */
  async update(id: string, block: string, props: Record<string, Json>): Promise<boolean> {
    const editor = await this.showing(id);
    if (editor) {
      const found = editor.getBlock(block);
      if (found) editor.updateBlock(found, { props } as never);
      return !!found;
    }
    return this.rewrite(id, block, (old) => [{ ...old, props: { ...old.props, ...props } }]);
  }

  /** Bloğun altına yenilerini koyar. Blok artık yoksa `false` döner. */
  async insertAfter(id: string, block: string, added: StoredBlock[]): Promise<boolean> {
    const editor = await this.showing(id);
    if (editor) {
      const found = editor.getBlock(block);
      if (found) editor.insertBlocks(fromStored({ v: 1, blocks: added } as unknown as Json) as never, found, "after");
      return !!found;
    }
    return this.rewrite(id, block, (old) => [old, ...added]);
  }

  /** Sayfanın açık editörü. */
  private showing(id: string) {
    return this.editors.get(id) ?? [...(this.copies.get(id) ?? [])][0];
  }

  /** Yazı okunurken çöpe atılan sayfaya yazılmaz; `false` döner. */
  private async rewrite(id: string, block: string, change: (old: StoredBlock) => StoredBlock[]): Promise<boolean> {
    const content = (await this.space.content(id)) as unknown as StoredContent | null;
    let found = false;
    const visit = (blocks: StoredBlock[]): StoredBlock[] =>
      blocks.flatMap((each) => {
        if (each.id === block) {
          found = true;
          return change(each);
        }
        return each.children ? [{ ...each, children: visit(each.children) }] : [each];
      });
    const blocks = visit(content?.blocks ?? []);
    if (!found || !this.space.isLive(id)) return false;
    this.space.putContent(id, { ...content, blocks } as unknown as Json);
    return true;
  }

  /** Sayfadaki bir yapılacağı işaretler ya da işaretini kaldırır. */
  async setTodo(id: string, block: string, done: boolean) {
    const editor = await this.showing(id);
    if (editor) {
      if (editor.getBlock(block)) editor.updateBlock(block, { type: "checkListItem", props: { checked: done } });
      return;
    }
    const content = (await this.space.content(id)) as unknown as StoredContent | null;
    const change = (blocks: StoredBlock[]): StoredBlock[] =>
      blocks.map((each) =>
        each.id === block ? { ...each, props: done ? { ...each.props, done } : without(each.props, "done") } : each.children ? { ...each, children: change(each.children) } : each,
      );
    if (content) this.space.putContent(id, { ...content, blocks: change(content.blocks) } as unknown as Json);
  }

  /** Sayfanın bütün içeriğini değiştirir. Açık sayfada ⌘Z ile geri alınabilir. */
  async replace(id: string, content: Json) {
    await this.replaceIf(id, content, () => true);
  }
  /** `still` yazmanın hemen öncesinde, araya bir şey giremeden sorulur; `false` derse dokunulmaz ve `false` döner. */
  async replaceIf(id: string, content: Json, still: () => boolean): Promise<boolean> {
    const blocks = fromStored(content);
    const opening = this.editors.get(id);
    const editor = opening && (await opening);
    if (!still()) return false;
    if (!editor) return this.space.putContent(id, content), true;
    // Sıra aynıysa yalnız değişen bloklar yenilenir; uzun sayfada tek sözcük için bütün sayfa kurulmaz.
    const now = toStored(editor.document as EditorBlock[]).blocks;
    const next = (content as unknown as StoredContent | null)?.blocks ?? [];
    if (next.length && now.length === next.length && now.every(({ id }, i) => id === next[i]!.id)) {
      editor.transact(() => {
        now.forEach((block, i) => {
          if (!same(block, next[i])) editor.replaceBlocks([block.id], [blocks[i] as never]);
        });
      });
      return true;
    }
    editor.replaceBlocks(editor.document, (blocks.length ? blocks : [{ type: "paragraph" }]) as never);
    return true;
  }

  /** İmlecin içinde olduğu editör; eşzamanlı bloğun içindeyse onunki. */
  at(element: Element): Editor | undefined {
    const root = element.closest(".bn-editor");
    return [...this.mounted].find((editor) => editor.domElement === root);
  }

  private async load(id: string): Promise<Editor> {
    const editor = createEditor(fromStored(await this.space.content(id)), this.language, (href) => this.onLink(href), this.addFiles);
    const read = () => toStored(editor.document as EditorBlock[]) as unknown as Json;
    editor.onChange(() => {
      if (!this.following.has(editor)) this.space.touchContent(id, read);
    });
    return editor;
  }
}
