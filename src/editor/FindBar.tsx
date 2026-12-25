import { useExtension, useExtensionState } from "@blocknote/react";
import { ArrowDown, ArrowUp, ArrowsLeftRight, X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { fold } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { FindExtension } from "./find";
import type { Editor } from "./schema";

interface Props {
  editor: Editor;
  /** Her ⌘F'de artar; kutuya yeniden odaklanılır. */
  request: number;
  canReplace: boolean;
  /** Kaç yerde değiştiğini söyler. */
  onReplaced: (count: number) => void;
  /** Yazının dışında kalan sayfa adı. */
  title: string;
  onClose: () => void;
}

export function FindBar({ editor, request, canReplace, title, onReplaced, onClose }: Props) {
  const t = useTranslate();
  const find = useExtension(FindExtension, { editor });
  const { count, at } = useExtensionState(FindExtension, { editor });
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [text, setText] = useState("");

  useEffect(() => {
    const field = input.current!;
    // Seçili kısa metin aranacak metin olur.
    const selected = request ? editor.getSelectedText() : "";
    if (selected && !selected.includes("\n") && selected.length <= 100) {
      setQuery(selected);
      find.search(selected);
    }
    field.focus();
    field.select();
  }, [request, editor, find]);
  useEffect(() => () => find.search(""), [find]);

  return (
    <div
      className="find-bar"
      role="search"
      aria-label={t("find.title")}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.stopPropagation();
        onClose();
      }}
    >
      <div className="toolbar-row">
        <input
          ref={input}
          className="field"
          aria-label={t("find.title")}
          placeholder={t("find.title")}
          {...PLAIN_TYPING}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            find.search(event.target.value);
          }}
          onKeyDown={(event) => event.key === "Enter" && find.step(event.shiftKey ? -1 : 1)}
        />
        <span className="find-count" role="status">
          {query && (count ? `${at + 1}/${count}` : t(fold(title).includes(fold(query)) ? "find.inTitle" : "find.none"))}
        </span>
        <button type="button" className="icon-button" aria-label={t("find.previous")} title={t("find.previous")} disabled={!count} onClick={() => find.step(-1)}>
          <ArrowUp />
        </button>
        <button type="button" className="icon-button" aria-label={t("find.next")} title={t("find.next")} disabled={!count} onClick={() => find.step(1)}>
          <ArrowDown />
        </button>
        {canReplace && (
          <button
            type="button"
            className="icon-button"
            aria-label={t("find.replace")}
            title={t("find.replace")}
            aria-expanded={replacing}
            onClick={() => setReplacing(!replacing)}
          >
            <ArrowsLeftRight />
          </button>
        )}
        <button type="button" className="icon-button" aria-label={t("find.close")} title={t("find.close")} onClick={onClose}>
          <X />
        </button>
      </div>
      {replacing && canReplace && (
        <div className="toolbar-row">
          <input
            autoFocus
            className="field"
            aria-label={t("find.with")}
            placeholder={t("find.with")}
            {...PLAIN_TYPING}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && find.replace(text)}
          />
          <button type="button" className="button" disabled={!count} onClick={() => find.replace(text)}>
            {t("find.replace")}
          </button>
          <button type="button" className="button" disabled={!count} onClick={() => onReplaced(find.replaceAll(text))}>
            {t("find.replaceAll")}
          </button>
        </div>
      )}
    </div>
  );
}
