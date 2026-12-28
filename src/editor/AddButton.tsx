import { Plus } from "@phosphor-icons/react";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslate } from "../i18n";
import type { Anchor } from "../ui/Menu";
import { KeepCaret } from "./Popover";
import type { Editor, EditorBlockOf } from "./schema";
import { AddMenu, type Suggestion, type useLists } from "./suggest";

/** İmlecin olduğu yer: yazının içi, ya da içinde başka bir alanın kullanıldığı blok. Yoksa sayfanın sonu. */
type Caret = "text" | { block: string } | undefined;

const BLOCK = "[data-node-type=blockOuter]";

/** İmleci eklenecek yere koyar. Sayfa değişmez; dolu satırda ekleyen işin kendisi alta geçer. */
export function placeCaret(editor: Editor, caret: Caret) {
  const last = editor.document.at(-1) as EditorBlockOf;
  const block = typeof caret === "object" ? editor.getBlock(caret.block) : undefined;
  if (caret !== "text") {
    editor.setTextCursorPosition(block ?? last, "end");
    return;
  }
  // Seçili yazının üstüne yazılmaz, sonuna geçilir.
  editor.transact((tr) => {
    const { selection } = tr;
    if (!selection.empty && !(selection instanceof NodeSelection)) tr.setSelection(TextSelection.near(tr.doc.resolve(selection.to), -1));
  });
}

/** Satırın içine yazılacak şey için: imleç kod ya da resim gibi bir bloktaysa altında yeni satır açar; alttaki bloğa girmez. */
function openLine(editor: Editor) {
  const parent = editor.transact((tr) => tr.selection.$from.parent);
  if (parent.inlineContent && !parent.type.spec.code) return;
  const [line] = editor.insertBlocks([{ type: "paragraph" }], editor.getTextCursorPosition().block, "after");
  editor.setTextCursorPosition(line!, "start");
}

/** Blok görünmüyorsa, üst çubuğun altında kalıyorsa sayfanın ortasına getirir. */
function reveal(editor: Editor) {
  const id = editor.domElement?.isConnected && editor.getTextCursorPosition().block.id;
  const block = id && editor.domElement!.querySelector(`${BLOCK}[data-id="${CSS.escape(id)}"]`);
  if (!block) return;
  const { top, bottom } = block.getBoundingClientRect();
  if (top < 60 || bottom > innerHeight - 40) block.scrollIntoView({ block: "center" });
}

/**
 * Sayfanın üst çubuğunda hep duran "Ekle". "/" ile açılan listenin aynısını verir; vazgeçilirse sayfada iz kalmaz.
 */
export function AddButton({ editor, lists }: { editor: Editor; lists: ReturnType<typeof useLists> }) {
  const t = useTranslate();
  const button = useRef<HTMLButtonElement>(null);
  const caret = useRef<Caret>(undefined);
  const [place, setPlace] = useState<Element | null>();
  const [open, setOpen] = useState<Anchor>();

  useEffect(() => {
    const field = editor.domElement;
    if (!field) return;
    setPlace((field.closest(".peek") ?? field.closest(".paper-scroll"))?.querySelector(".add-place"));
    const read = () => {
      const now = document.activeElement;
      if (now === field) caret.current = "text";
      else if (now && field.contains(now)) {
        // Eşzamanlı bloğun ya da veritabanının içindeki alan; ekleme onu taşıyan bloğun altına yapılır.
        let outer = now.closest<HTMLElement>(BLOCK);
        while (outer && !editor.getBlock(outer.dataset.id!)) outer = outer.parentElement!.closest<HTMLElement>(BLOCK);
        if (outer) caret.current = { block: outer.dataset.id! };
      }
    };
    read();
    field.addEventListener("focusin", read);
    return () => field.removeEventListener("focusin", read);
  }, [editor]);

  const pick = (item: Suggestion, inline: boolean) => {
    placeCaret(editor, caret.current);
    if (inline) {
      // Açılan satır ile içine yazılan tek adımda geri alınır.
      editor.transact(() => {
        openLine(editor);
        item.run();
      });
    } else {
      reveal(editor);
      item.run();
    }
    // Seçilen iş başka bir kutu ya da sayfa açmadıysa yazmaya kalınan yerden devam edilir.
    requestAnimationFrame(() => {
      const now = document.activeElement;
      if (!editor.domElement?.isConnected || (now && now !== document.body && now !== button.current)) return;
      editor.focus();
      reveal(editor);
    });
  };

  if (!place) return null;
  return (
    <>
      {createPortal(
        <button
          ref={button}
          type="button"
          className="add-button"
          aria-label={t("editor.add")}
          title={t("editor.add")}
          aria-haspopup="dialog"
          aria-expanded={!!open}
          onClick={() => {
            const box = button.current!.getBoundingClientRect();
            setOpen({ x: box.left, y: box.bottom + 6 });
          }}
        >
          <Plus weight="bold" aria-hidden />
          <span>{t("editor.add")}</span>
        </button>,
        place,
      )}
      {open && caret.current === "text" && <KeepCaret editor={editor} />}
      {open && <AddMenu lists={lists} anchor={open} onPick={pick} onClose={() => setOpen(undefined)} />}
    </>
  );
}
