import { SideMenuExtension, SuggestionMenu } from "@blocknote/core/extensions";
import { Draft, type DraftJob, selectedIn } from "../assistant/Draft";
import { BlockNoteViewRaw, SideMenuController, useExtension, useExtensionState } from "@blocknote/react";
import { ArrowsClockwise, ChatCircleText, Copy, DotsSixVertical, LinkSimple, MagicWand, PaintBucket, Plus, Swap, Trash } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslate } from "../i18n";
import { markNote } from "../notes/mark";
import { NoteField } from "../notes/NoteThread";
import { abilities } from "../shell/abilities";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { AddButton } from "./AddButton";
import { BlockEditor } from "./BlockEditor";
import { colorBlocks, convertBlocks, duplicateBlocks, kindOf, targetBlocks, TEXT_KINDS, writeBelow } from "./blocks";
import { ColorChoices } from "./ColorChoices";
import { pageLink } from "./format";
import { type BlockEdit, type EditorHost, HostContext } from "./host";
import { KeepCaret, Popover } from "./Popover";
import type { Editor, EditorBlockOf } from "./schema";
import { Suggestions, useLists } from "./suggest";
import { makeSynced } from "./synced";
import { TableTools } from "./tables";
import { TouchBar } from "./TouchBar";
import { useDevice } from "../shell/device";
import { Toolbars } from "./toolbar";

/** Yazılmakta olan not: bir blok ya da seçili yazı. */
type NewNote = { block: string; anchor: Anchor; range?: { from: number; to: number }; quote: string };

type Overlay = { name: "block" | "kind" | "color"; blocks: EditorBlockOf[]; anchor: Anchor };

interface Props {
  editor: Editor;
  pageId: string;
  editable: boolean;
  host: Omit<EditorHost, "edit" | "inside">;
  /** Eşzamanlı bloğun içindeki küçük editör. */
  inside?: boolean;
}

const QUOTE = 140;

/** Bloğun yazısı; notun yanında neye ait olduğunu gösterir. */
function quoteOf(editor: Editor, id: string): string {
  let text = "";
  editor.prosemirrorState.doc.descendants((node) => {
    if (text || node.attrs.id !== id) return !text;
    text = node.firstChild?.textBetween(0, node.firstChild.content.size, " ").trim() ?? "";
    return false;
  });
  return text;
}

/** Yazı alanı ile ona ait menüler, çubuklar ve küçük pencereler. */
export function EditorSurface({ editor, pageId, editable, host, inside = false }: Props) {
  const t = useTranslate();
  const [overlay, setOverlay] = useState<Overlay>();
  const [edit, setEdit] = useState<BlockEdit>();
  const [note, setNote] = useState<NewNote>();
  const [draft, setDraft] = useState<DraftJob>();
  const context = useMemo(() => ({ ...host, inside, pageId, edit: setEdit }), [host, inside, pageId]);
  const { documents, spellcheck } = host;
  const { touch } = useDevice();

  useEffect(() => {
    documents.mounted.add(editor);
    return () => void documents.mounted.delete(editor);
  }, [documents, editor]);
  useEffect(() => {
    const field = editor.domElement;
    if (!field) return;
    field.spellcheck = spellcheck;
    field.setAttribute("aria-label", t(inside ? "block.synced" : "editor.label"));
  }, [editor, spellcheck, inside, t]);

  useEffect(() => {
    const field = editor.domElement;
    if (!field) return;
    const strike = ({ target }: Event) => {
      const block = target instanceof HTMLInputElement && target.type === "checkbox" && target.checked && target.closest(".bn-editor") === field && target.closest<HTMLElement>("[data-node-type=blockOuter]");
      // İşaretlenen satır baştan kurulur; geçiş yerine, yeni gelen yazının çizgisi bir kez belirtilir.
      if (block) requestAnimationFrame(() => showStrike(field, block.dataset.id!));
    };
    // Kutu da yeniden kurulur; olay ona varmadan, yeri daha belliyken dinlenir.
    field.addEventListener("change", strike, true);
    return () => field.removeEventListener("change", strike, true);
  }, [editor]);

  const openBlock = (block: string, anchor: Anchor) => setOverlay({ name: "block", blocks: targetBlocks(editor, block), anchor });
  const sideMenu = useSideMenu(editor, openBlock);
  const close = () => setOverlay(undefined);
  const noteSelection = useCallback(() => {
    const { from, to } = editor.prosemirrorState.selection;
    const block = editor.getSelection()?.blocks[0] ?? editor.getTextCursorPosition().block;
    const box = getSelection()?.rangeCount ? getSelection()!.getRangeAt(0).getBoundingClientRect() : editor.domElement!.getBoundingClientRect();
    const quote = editor.prosemirrorState.doc.textBetween(from, to, " ").trim();
    setNote({ block: block.id, range: { from, to }, quote, anchor: { x: box.left, y: box.bottom + 8 } });
  }, [editor]);
  const under = useCallback((): Anchor => {
    const box = getSelection()?.rangeCount ? getSelection()!.getRangeAt(0).getBoundingClientRect() : undefined;
    // Boş satırda seçimin kutusu sıfırdır; bloğun kendisine bakılır.
    const { left, bottom } = box?.height ? box : (editor.domElement!.querySelector(`[data-id="${CSS.escape(editor.getTextCursorPosition().block.id)}"]`) ?? editor.domElement!).getBoundingClientRect();
    return { x: left, y: bottom + 8 };
  }, [editor]);
  const rewriteSelection = useCallback(() => setDraft({ name: "rewrite", selected: selectedIn(editor), anchor: under() }), [editor, under]);
  const lists = useLists({ editor, host: context, onWrite: (name) => setDraft({ name, after: editor.getTextCursorPosition().block.id, anchor: under() }) });
  const saveNote = (text: string) => {
    const { block, range, quote } = note!;
    const id = crypto.randomUUID();
    if (range) markNote(editor, range.from, range.to, id);
    host.notes.add(pageId, text, { id, anchor: { block, ...(quote && { quote: quote.length > QUOTE ? `${quote.slice(0, QUOTE)}…` : quote }) } });
    setNote(undefined);
  };
  const items = ({ blocks, anchor }: Overlay): MenuItem[] => {
    const texts = blocks.filter(kindOf);
    const styled = blocks.filter((block) => "textColor" in block.props);
    return [
      ...(texts.length
        ? [
            {
              id: "kind",
              icon: <Swap />,
              label: t("editor.turnIntoMore"),
              run: () => setOverlay({ name: "kind", blocks: texts, anchor }),
            },
          ]
        : []),
      ...(styled.length
        ? [
            {
              id: "color",
              icon: <PaintBucket />,
              label: t("editor.colorMore"),
              run: () => setOverlay({ name: "color", blocks: styled, anchor }),
            },
          ]
        : []),
      ...(texts.length && host.assistant
        ? [{ id: "rewrite", icon: <MagicWand />, label: t("rewrite.more"), run: () => setDraft({ name: "rewrite", selected: selectedIn(editor, blocks.map(({ id }) => id)), anchor }) }]
        : []),
      { id: "copy", icon: <Copy />, label: t("editor.duplicate"), run: () => duplicateBlocks(editor, blocks) },
      ...(abilities.copyLinks ? [{ id: "link", icon: <LinkSimple />, label: t("editor.blockLink"), run: () => host.copy(pageLink(pageId, blocks[0]!.id), t("editor.blockLinkCopied")) }] : []),
      ...(inside || blocks.some(({ type }) => type === "synced")
        ? []
        : [
            {
              id: "synced",
              icon: <ArrowsClockwise />,
              label: t("synced.make"),
              run: () => makeSynced(editor, blocks, host.createSynced),
            },
          ]),
      ...(inside
        ? []
        : [
            {
              id: "note",
              icon: <ChatCircleText />,
              label: t("note.add"),
              run: () => setNote({ block: blocks[0]!.id, anchor, quote: quoteOf(editor, blocks[0]!.id) }),
            },
          ]),
      "-",
      { id: "delete", icon: <Trash />, label: t("editor.delete"), danger: true, run: () => void editor.removeBlocks(blocks) },
    ];
  };

  return (
    <HostContext value={context}>
      <BlockNoteViewRaw
        editor={editor}
        editable={editable}
        className={inside ? "editor editor-inside" : "editor"}
        onMouseDown={(event) => {
          if (event.target !== event.currentTarget || event.button !== 0 || !editable) return;
          event.preventDefault();
          writeBelow(editor);
        }}
      >
        {editable && (
          <>
            <Suggestions {...lists} />
            <Toolbars editor={editor} onCopy={host.copy} onNote={inside ? undefined : noteSelection} assistant={host.assistant} onRewrite={rewriteSelection} selection={!touch} />
            {touch && <TouchBar editor={editor} onNote={inside ? undefined : noteSelection} onBlock={openBlock} />}
            <TableTools editor={editor} />
            {!inside && !touch && <SideMenuController sideMenu={sideMenu} />}
          </>
        )}
      </BlockNoteViewRaw>
      {editable && !inside && !touch && <AddButton key={pageId} editor={editor} lists={lists} />}
      {(overlay || edit || note || draft) && <KeepCaret editor={editor} />}
      {overlay && <Frozen editor={editor} />}
      {overlay?.name === "block" && (
        <Menu label={t("editor.blockMenu")} items={items(overlay)} anchor={overlay.anchor} onClose={close} />
      )}
      {overlay?.name === "kind" && (
        <Menu
          label={t("editor.turnInto")}
          anchor={overlay.anchor}
          items={TEXT_KINDS.map((kind) => ({
            id: kind.id,
            icon: <kind.Icon />,
            label: t(kind.label),
            checked: overlay.blocks.every((block) => kindOf(block) === kind),
            run: () => convertBlocks(editor, overlay.blocks, kind),
          }))}
          onClose={close}
        />
      )}
      {overlay?.name === "color" && <BlockColors editor={editor} overlay={overlay} onClose={close} />}
      {note && (
        <Popover label={t("note.add")} anchor={note.anchor} onClose={() => setNote(undefined)}>
          <div className="note-new">
            <h2>{t("note.one")}</h2>
            <NoteField autoFocus label={t("note.write")} onSend={saveNote} />
          </div>
        </Popover>
      )}
      {draft && <Draft key={`${draft.name} ${draft.anchor.x} ${draft.anchor.y}`} editor={editor} job={draft} onClose={() => setDraft(undefined)} />}
      {edit && <BlockEditor key={edit.block} editor={editor} edit={edit} onClose={() => setEdit(undefined)} />}
    </HostContext>
  );
}

/** Üst çizgi yazının üstünde yumuşakça belirir. */
function showStrike(field: HTMLElement, id: string) {
  const line = field.querySelector(`[data-id="${CSS.escape(id)}"] [data-content-type="checkListItem"][data-checked="true"] .bn-inline-content`);
  if (!line?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off") return;
  line.animate({ color: ["var(--text)", "var(--text-3)"], textDecorationColor: ["transparent", "var(--text-3)"] }, { duration: 350, easing: "ease" });
}

/** Menü açıkken tutamaç başka bloğa kaymasın. */
function Frozen({ editor }: { editor: Editor }) {
  const side = useExtension(SideMenuExtension, { editor });
  useEffect(() => {
    side.freezeMenu();
    return () => side.unfreezeMenu({ restoreFocus: false });
  }, [side]);
  return null;
}

function BlockColors({ editor, overlay, onClose }: { editor: Editor; overlay: Overlay; onClose: () => void }) {
  const t = useTranslate();
  const props = editor.getBlock(overlay.blocks[0]!.id)?.props as Record<string, string> | undefined;
  const [now, setNow] = useState({ textColor: props?.textColor, backgroundColor: props?.backgroundColor });
  const pick = (change: Partial<typeof now>) => {
    setNow({ ...now, ...change });
    colorBlocks(editor, overlay.blocks, change);
  };
  return (
    <Popover label={t("style.color")} anchor={overlay.anchor} onClose={onClose}>
      <ColorChoices
        text={now.textColor}
        background={now.backgroundColor}
        onText={(color) => pick({ textColor: color ?? "default" })}
        onBackground={(color) => pick({ backgroundColor: color ?? "default" })}
      />
    </Popover>
  );
}

function useSideMenu(editor: Editor, onMenu: (block: string, anchor: Anchor) => void) {
  const [latest] = useState({ onMenu });
  latest.onMenu = onMenu;
  // Bileşen kimliği sabit kalmalı; değişirse sürükleme yarıda kesilir.
  return useState(() => () => <SideButtons editor={editor} onMenu={(...args) => latest.onMenu(...args)} />)[0];
}

function SideButtons({ editor, onMenu }: { editor: Editor; onMenu: (block: string, anchor: Anchor) => void }) {
  const t = useTranslate();
  const side = useExtension(SideMenuExtension, { editor });
  const suggest = useExtension(SuggestionMenu, { editor });
  const id = useExtensionState(SideMenuExtension, { editor, selector: (state) => state?.blockId });
  if (id === undefined) return null;
  const add = () => {
    const block = editor.getBlock(id);
    if (!block) return;
    const empty = Array.isArray(block.content) && block.content.length === 0;
    editor.setTextCursorPosition(empty ? block : editor.insertBlocks([{ type: "paragraph" }], block, "after")[0]!);
    suggest.openSuggestionMenu("/");
  };
  return (
    <div className="side-buttons">
      <button type="button" tabIndex={-1} aria-label={t("editor.addBlock")} title={t("editor.addBlock")} onClick={add}>
        <Plus weight="bold" />
      </button>
      <button
        type="button"
        tabIndex={-1}
        draggable
        className="grip"
        aria-label={t("editor.blockMenu")}
        title={t("editor.grip")}
        onDragStart={(event) => side.blockDragStart(event, id)}
        onDragEnd={side.blockDragEnd}
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          onMenu(id, { x: box.left, y: box.bottom + 4 });
        }}
      >
        <DotsSixVertical weight="bold" />
      </button>
    </div>
  );
}
