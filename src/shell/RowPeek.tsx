import { ArrowsOutSimple, DotsThree, X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef } from "react";
import type { Commands } from "../commands";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Anchor } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { TitleField } from "./PageView";

interface Props {
  page: Page;
  commands: Commands;
  /** Sıfırdan farklı her yeni değerde başlığa odaklanılır. */
  focusTitle: number;
  onEnter: () => void;
  onExpand: () => void;
  onMenu: (anchor: Anchor) => void;
  onClose: () => void;
  resizer: ReactNode;
  children: ReactNode;
}

/** Satırı, bulunduğu yerden ayrılmadan yanda gösteren sayfa. */
export function RowPeek({ page, commands, focusTitle, onEnter, onExpand, onMenu, onClose, resizer, children }: Props) {
  const t = useTranslate();
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      // Açık bir menü veya kutu varsa Esc önce onu kapatır.
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      latest.current();
    };
    addEventListener("keydown", close);
    return () => removeEventListener("keydown", close);
  }, []);
  return (
    <aside className="panel peek" aria-label={t("row.peek")}>
      {resizer}
      <header>
        <button type="button" className="icon-button" aria-label={t("dialog.close")} title={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
        <button type="button" className="icon-button" aria-label={t("row.expand")} title={t("row.expand")} onClick={onExpand}>
          <ArrowsOutSimple />
        </button>
        <span />
        <span className="add-place" />
        <button
          type="button"
          className="icon-button"
          aria-label={t("page.menu")}
          title={t("page.menu")}
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            onMenu({ x: box.right, y: box.bottom + 4 });
          }}
        >
          <DotsThree weight="bold" />
        </button>
      </header>
      <div className="paper-scroll">
        <article className="page">
          <div className="page-head">
            {page.icon !== null && <PageIcon value={page.icon} />}
            <TitleField page={page} commands={commands} focus={focusTitle} onEnter={onEnter} />
          </div>
          {children}
        </article>
      </div>
    </aside>
  );
}
