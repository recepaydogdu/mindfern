import { ArrowCounterClockwise, ArrowUp, Check, Trash } from "@phosphor-icons/react";
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import { type Language, useTranslate } from "../i18n";
import { timeAgo } from "../ui/time";
import type { Notes, Thread } from "./notes";

/** Yazdıkça uzayan not alanı. Enter gönderir, ⇧Enter alt satıra geçer. */
export function NoteField({ label, value = "", onSend, autoFocus }: { label: string; value?: string; onSend: (text: string) => void; autoFocus?: boolean }) {
  const t = useTranslate();
  const [text, setText] = useState(value);
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const { style } = field.current!;
    style.height = "0";
    style.height = `${field.current!.scrollHeight}px`;
  }, [text]);
  const send = () => {
    if (!text.trim()) return;
    onSend(text.trim());
    setText("");
  };
  return (
    <div className="note-field">
      <textarea
        ref={field}
        rows={1}
        autoFocus={autoFocus}
        data-autofocus={autoFocus ? "" : undefined}
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
      />
      {text.trim() && (
        <button type="button" className="note-send" aria-label={t("note.send")} title={t("note.send")} onClick={send}>
          <ArrowUp weight="bold" />
        </button>
      )}
    </div>
  );
}

interface Props {
  thread: Thread;
  notes: Notes;
  language: Language;
  /** Alıntıya tıklanınca yazıdaki yerine gider. */
  onShow?: () => void;
  onRemoved: (undo: () => void) => void;
  /** Yanıt alanı görünsün mü? */
  open: boolean;
}

export function NoteThread({ thread: { note, replies }, notes, language, onShow, onRemoved, open }: Props) {
  const t = useTranslate();
  const { id, page, anchor, resolved_at } = note;
  const resolved = resolved_at !== null;
  return (
    <article
      className="note"
      data-note-card={id}
      data-active={notes.active === id ? "" : undefined}
      onPointerEnter={() => notes.setActive(id)}
      onPointerLeave={(event) => !event.currentTarget.contains(document.activeElement) && notes.setActive(undefined)}
      onFocus={() => notes.setActive(id)}
      onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && notes.setActive(undefined)}
    >
      {anchor?.quote && onShow && (
        <button type="button" className="note-quote" onClick={onShow}>
          {anchor.quote}
        </button>
      )}
      <p>{note.text}</p>
      <footer>
        <time dateTime={new Date(note.created_at).toISOString()}>{timeAgo(note.created_at, language)}</time>
        <button
          type="button"
          className="icon-button"
          aria-label={t(resolved ? "note.reopen" : "note.resolve")}
          title={t(resolved ? "note.reopen" : "note.resolve")}
          onClick={() => notes.resolve(page, id, !resolved)}
        >
          {resolved ? <ArrowCounterClockwise /> : <Check />}
        </button>
        <button type="button" className="icon-button" aria-label={t("note.remove")} title={t("note.remove")} onClick={() => onRemoved(notes.remove(page, id))}>
          <Trash />
        </button>
      </footer>
      {replies.length > 0 && (
        <ul>
          {replies.map((reply) => (
            <li key={reply.id}>
              <p>{reply.text}</p>
              <time dateTime={new Date(reply.created_at).toISOString()}>{timeAgo(reply.created_at, language)}</time>
            </li>
          ))}
        </ul>
      )}
      {!resolved && open && <NoteField label={t("note.reply")} onSend={(text) => notes.add(page, text, { parent: id })} />}
    </article>
  );
}
