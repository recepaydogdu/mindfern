import { ChatCircleText, X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import { type Language, useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Notes } from "./notes";
import { NoteField, NoteThread } from "./NoteThread";

interface Props {
  page: Page;
  notes: Notes;
  language: Language;
  /** Yazıdan tıklanan not; panel onu gösterir. */
  shown?: string;
  onShow: (block: string) => void;
  onRemoved: (undo: () => void) => void;
  onClose: () => void;
  resizer: ReactNode;
}

/** Sayfanın bütün kenar notları. */
export function NotesPanel({ page, notes, language, shown, onShow, onRemoved, onClose, resizer }: Props) {
  useSyncExternalStore(notes.subscribe, () => notes.version, () => notes.version);
  const t = useTranslate();
  const [resolved, setResolved] = useState(false);
  const threads = notes.threads(page.id).filter(({ note }) => (note.resolved_at !== null) === resolved);
  useEffect(() => {
    if (shown) document.querySelector(`.panel [data-note-card="${CSS.escape(shown)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [shown]);
  return (
    <aside className="panel" aria-label={t("note.title")}>
      {resizer}
      <header>
        <ChatCircleText aria-hidden />
        <h2>{t("note.title")}</h2>
        <button type="button" className="note-filter" aria-pressed={resolved} onClick={() => setResolved(!resolved)}>
          {t(resolved ? "note.resolved" : "note.unresolved")}
        </button>
        <button type="button" className="icon-button" aria-label={t("dialog.close")} title={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
      </header>
      <div className="panel-body notes-list">
        {threads.length === 0 && <p className="notes-empty">{t(resolved ? "note.noneResolved" : "note.none")}</p>}
        {threads.map((thread) => (
          <NoteThread
            key={thread.note.id}
            thread={thread}
            notes={notes}
            language={language}
            onShow={() => thread.note.anchor && onShow(thread.note.anchor.block)}
            onRemoved={onRemoved}
            open
          />
        ))}
      </div>
      {!resolved && (
        <div className="notes-new">
          <NoteField label={t("note.addPage")} onSend={(text) => notes.add(page.id, text)} />
        </div>
      )}
    </aside>
  );
}
