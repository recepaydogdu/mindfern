import { type ReactNode, useEffect, useState } from "react";
import type { Commands } from "../commands";
import { type MessageKey, useTranslate } from "../i18n";
import { type Opened, UnreadableContent } from "../store/opened";
import { errorKind, type Page } from "../store/types";
import type { Anchor } from "../ui/Menu";
import { PLAIN_TYPING } from "../ui/plain";
import { useBack } from "./away";
import { type NotesButton, PageTools } from "./PageView";

interface Props<T> {
  page: Page;
  opened: Opened<T>;
  commands: Commands;
  tools: ReactNode;
  untitled: MessageKey;
  focusTitle: number;
  onMenu: (anchor: Anchor) => void;
  notes: NotesButton;
  /** Örnek sayfadaysa üst çubuğun altındaki satır. */
  sample?: ReactNode;
  children: (opened: T) => ReactNode;
}

/** Bütün kâğıdı kaplayan sayfa (tahta, hesap tablosu): adı üst çubuktadır. */
export function WholePage<T extends object>({ page, opened, commands, tools, untitled, focusTitle, onMenu, notes, sample, children }: Props<T>) {
  const t = useTranslate();
  const [state, setState] = useState<T | "unreadable" | "failed" | "offline">();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let current = true;
    const release = opened.hold(page.id);
    opened.get(page.id).then(
      (found) => {
        if (current) setState(found);
      },
      (error) => {
        console.error("Sayfa açılamadı", error);
        if (current) setState(error instanceof UnreadableContent ? "unreadable" : errorKind(error) === "offline" ? "offline" : "failed");
      },
    );
    return () => {
      current = false;
      release();
    };
  }, [opened, page.id, tries]);
  const again = () => (setState(undefined), setTries(tries + 1));
  useBack(state === "offline", again);
  return (
    <div className="page-look whole-page" data-kind={page.kind}>
      <div className="topbar" data-tauri-drag-region>
        {tools}
        <input
          key={focusTitle}
          autoFocus={focusTitle > 0}
          data-app-undo
          className="whole-title"
          aria-label={t("page.title")}
          placeholder={t(untitled)}
          {...PLAIN_TYPING}
          readOnly={page.locked}
          size={(page.title || t(untitled)).length + 2}
          value={page.title}
          onChange={(event) => commands.renamePage(page.id, event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" && event.key !== "Escape") return;
            event.preventDefault();
            event.currentTarget.closest(".whole-page")?.querySelector<HTMLElement>("[data-whole-focus]")?.focus();
          }}
        />
        <span className="whole-drag" data-tauri-drag-region />
        <PageTools page={page} commands={commands} onMenu={onMenu} notes={notes} />
      </div>
      {sample}
      {typeof state === "object" && children(state)}
      {typeof state === "string" && (
        <div className="editor-problem" role="alert">
          <p>{t(`editor.${state}`)}</p>
          <button type="button" className="button" onClick={again}>
            {t("error.retry")}
          </button>
        </div>
      )}
    </div>
  );
}
