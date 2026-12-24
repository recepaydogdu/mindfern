import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Commands } from "../commands";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import { PageIcon } from "../ui/PageIcon";

interface Props {
  page: Page | undefined;
  commands: Commands;
  /** Sıfırdan farklı her yeni değerde başlığa odaklanılır. */
  focusTitle: number;
  onIcon: () => void;
  children: ReactNode;
}

/** Sayfa ve üst çubuğu. Başlık kayıp gidince adı üst çubukta belirir. */
export function PageView({ page, commands, focusTitle, onIcon, children }: Props) {
  const t = useTranslate();
  const [scrolled, setScrolled] = useState(false);
  const title = useRef<HTMLTextAreaElement>(null);
  const name = page ? page.title || t("page.untitled") : "";

  useEffect(() => {
    const field = title.current;
    if (!focusTitle || !field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [focusTitle]);
  useEffect(() => {
    const field = title.current;
    if (!field) return;
    const fit = () => {
      field.style.height = "0";
      field.style.height = `${field.scrollHeight}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(field.parentElement!);
    return () => watch.disconnect();
  }, [page?.title]);

  return (
    <div className="paper-scroll" onScroll={(event) => setScrolled(event.currentTarget.scrollTop > 88)}>
      <div className="topbar" data-tauri-drag-region>
        {children}
        <span className="topbar-title" data-shown={scrolled ? "" : undefined} aria-hidden data-tauri-drag-region>
          {name}
        </span>
      </div>
      <article className="page">
        {page ? (
          <>
            <button type="button" className="page-icon-button" aria-label={t("page.icon")} onClick={onIcon}>
              <PageIcon value={page.icon} />
            </button>
            <textarea
              ref={title}
              rows={1}
              className="page-title"
              data-app-undo
              aria-label={t("page.title")}
              placeholder={t("page.untitled")}
              value={page.title}
              onChange={(event) => commands.renamePage(page.id, event.target.value.replace(/\s*\n\s*/g, " "))}
              onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
            />
          </>
        ) : (
          <>
            <h1 className="page-title">{t("start.title")}</h1>
            <p>{t("start.body")}</p>
          </>
        )}
      </article>
    </div>
  );
}
