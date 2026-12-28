import { ChatCircleText, CaretLeft, DotsThree, ImageSquare, Lock, Plant, Smiley } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Commands } from "../commands";
import { useTranslate } from "../i18n";
import { Picture } from "../ui/Picture";
import { type Cover, newCover, readCover, readStyle } from "../store/look";
import type { pagePaper } from "../theme/look";
import type { Json, Page } from "../store/types";
import { CoverArt } from "../ui/CoverArt";
import type { Anchor } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";

/** Sayfanın kâğıdı: üst çubuk, kaydırma ve üst çubukta beliren ad. */
export function Paper(props: {
  title: string;
  tools: ReactNode;
  pageTools?: ReactNode;
  cover?: ReactNode;
  children: ReactNode;
}) {
  const [scrolled, setScrolled] = useState(false);
  const page = useRef<HTMLElement>(null);
  return (
    <div
      className="paper-scroll"
      onScroll={(event) => setScrolled(event.currentTarget.scrollTop > page.current!.offsetTop + 36)}
    >
      <div className="topbar" data-over-cover={props.cover && !scrolled ? "" : undefined} data-tauri-drag-region>
        {props.tools}
        <span className="topbar-title" data-shown={scrolled ? "" : undefined} aria-hidden data-tauri-drag-region>
          {props.title}
        </span>
        {props.pageTools}
      </div>
      {props.cover}
      <article ref={page} className="page">
        {props.children}
      </article>
    </div>
  );
}

function CoverView({ cover, onChange }: { cover: Cover; onChange?: (anchor: Anchor) => void }) {
  const t = useTranslate();
  return (
    <div className="cover">
      {"seed" in cover ? (
        <CoverArt {...cover} />
      ) : (
        <Picture file={cover.file} alt="" lost={<p role="status">{t("cover.lost")}</p>} away={<p role="status">{t("cover.offline")}</p>} />
      )}
      {onChange && (
        <button
          type="button"
          className="button cover-change"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            onChange({ x: box.left, y: box.bottom + 6 });
          }}
        >
          {t("cover.change")}
        </button>
      )}
    </div>
  );
}

/** Sayfanın adı; yazdıkça boyu uzar. */
export function TitleField({ page, commands, focus, onEnter }: { page: Page; commands: Commands; focus: number; onEnter: () => void }) {
  const t = useTranslate();
  const title = useRef<HTMLTextAreaElement>(null);
  const { id, locked } = page;
  const style = readStyle(page.style);
  useEffect(() => {
    const field = title.current;
    if (!focus || !field) return;
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }, [focus]);
  useEffect(() => {
    // Yeni sürümlerde yüksekliği CSS ayarlar (field-sizing); ölçmek yalnız eski macOS için.
    if (globalThis.CSS?.supports?.("field-sizing", "content")) return;
    const field = title.current!;
    const fit = () => {
      field.style.height = "0";
      field.style.height = `${field.scrollHeight}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(field.parentElement!);
    // Yazı tipi sonradan yüklenirse satırın boyu değişir.
    document.fonts?.addEventListener("loadingdone", fit);
    return () => {
      watch.disconnect();
      document.fonts?.removeEventListener("loadingdone", fit);
    };
  }, [page.title, style.font]);
  return (
    <textarea
      ref={title}
      rows={1}
      className="page-title"
      data-app-undo
      aria-label={t("page.title")}
      placeholder={t("page.untitled")}
      value={page.title}
      readOnly={locked}
      onChange={(event) => commands.renamePage(id, event.target.value.replace(/\s*\n\s*/g, " "))}
      onKeyDown={(event) => {
        const { selectionStart, value } = event.currentTarget;
        const last = event.key === "ArrowDown" && !value.includes("\n", selectionStart) && selectionStart === value.length;
        if (event.nativeEvent.isComposing || (event.key !== "Enter" && !last)) return;
        event.preventDefault();
        onEnter();
      }}
    />
  );
}

/** Üst çubuğun sağındakiler: kilit, sabitleme şeridi ve sayfa menüsü. */
export interface NotesButton {
  count: number;
  open: boolean;
  onToggle: () => void;
  /** Asistan düğmesi yalnız asıl bölmede durur. */
  assistant?: { open: boolean; hint: string; onToggle: () => void };
}

export function PageTools({ page, commands, onMenu, notes }: { page: Page; commands: Commands; onMenu: (anchor: Anchor) => void; notes: NotesButton }) {
  const t = useTranslate();
  const { id, locked } = page;
  return (
    <>
      {locked && (
        <button type="button" className="button locked" onClick={() => commands.setLocked(id, false)}>
          <Lock aria-hidden />
          {t("page.unlock")}
        </button>
      )}
      <button
        type="button"
        className="ribbon"
        aria-label={t(page.pinned ? "page.unpin" : "page.pin")}
        title={t(page.pinned ? "page.unpin" : "page.pin")}
        aria-pressed={page.pinned}
        onClick={() => commands.setPinned(id, !page.pinned)}
      >
        <svg viewBox="0 0 16 46" aria-hidden>
          <path d="M0 0H16V46L8 39L0 46Z" />
        </svg>
      </button>
      <span className="add-place" />
      <button
        type="button"
        className="icon-button notes-button"
        aria-label={notes.count ? `${t("note.title")} (${notes.count})` : t("note.title")}
        title={t("note.title")}
        aria-pressed={notes.open}
        onClick={notes.onToggle}
      >
        <ChatCircleText />
        {notes.count > 0 && <span aria-hidden>{notes.count}</span>}
      </button>
      {notes.assistant && (
        <button type="button" className="icon-button" aria-label={t("assistant.title")} title={notes.assistant.hint} aria-pressed={notes.assistant.open} onClick={notes.assistant.onToggle}>
          <Plant />
        </button>
      )}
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
    </>
  );
}

interface Props {
  page: Page;
  notes: NotesButton;
  /** Başlığın altındaki bilgi satırı. */
  info: ReactNode;
  commands: Commands;
  /** Sade görünümde çizim kapakları gösterilmez. */
  plain: boolean;
  /** Sayfanın kendi kâğıdı varsa `data-` değerleri. */
  paper?: ReturnType<typeof pagePaper>;
  /** Sıfırdan farklı her yeni değerde başlığa odaklanılır. */
  focusTitle: number;
  onIcon: () => void;
  onCover: (anchor: Anchor) => void;
  onMenu: (anchor: Anchor) => void;
  tools: ReactNode;
  /** Satırın veritabanı; başlığın üstünde ona dönen bir düğme olur. */
  home?: { title: string; onOpen: () => void };
  /** Başlıktan yazıya geçer. */
  onEnter: () => void;
  children: ReactNode;
}

export function PageView({ page, notes, info, plain, paper, commands, focusTitle, onIcon, onCover, onMenu, tools, home, onEnter, children }: Props) {
  const t = useTranslate();
  const { id, locked } = page;
  const cover = readCover(page.cover);
  const style = readStyle(page.style);

  return (
    <div className="page-look" data-font={style.font} data-small={style.small || undefined} data-wide={style.wide || undefined} data-kind={page.kind} {...paper}>
      <Paper
        title={page.title || t("page.untitled")}
        tools={tools}
        pageTools={<PageTools page={page} commands={commands} onMenu={onMenu} notes={notes} />}
        cover={cover && !(plain && "seed" in cover) && <CoverView cover={cover} onChange={locked ? undefined : onCover} />}
      >
        <header className="page-head">
          {home && (
            <button type="button" className="page-home" onClick={home.onOpen}>
              <CaretLeft weight="bold" aria-hidden />
              {home.title}
            </button>
          )}
          {page.icon !== null && (
            <button
              type="button"
              className="page-icon-button"
              aria-label={t("page.icon")}
              disabled={locked}
              onClick={onIcon}
            >
              <PageIcon value={page.icon} />
            </button>
          )}
          {!locked && (page.icon === null || !cover) && (
            <div className="page-adds">
              {page.icon === null && (
                <button type="button" onClick={onIcon}>
                  <Smiley aria-hidden />
                  {t("page.addIcon")}
                </button>
              )}
              {!cover && (
                <button
                  type="button"
                  onClick={(event) => {
                    // Kapak hemen gelir; beğenmeyen, yanında açılan kutudan başkasını seçer.
                    const { left, bottom } = event.currentTarget.getBoundingClientRect();
                    const paper = event.currentTarget.closest(".paper-scroll");
                    // Bu düğme kapakla birlikte gider; kutu kapanınca odak, onun yerine gelene dönsün.
                    flushSync(() => commands.setCover(id, newCover() as Json));
                    (paper?.querySelector<HTMLElement>(".cover-change") ?? [...(paper?.querySelectorAll<HTMLElement>(".topbar .icon-button") ?? [])].at(-1))?.focus({ preventScroll: true });
                    onCover({ x: left, y: bottom + 6 });
                  }}
                >
                  <ImageSquare aria-hidden />
                  {t("cover.add")}
                </button>
              )}
            </div>
          )}
          <TitleField page={page} commands={commands} focus={focusTitle} onEnter={onEnter} />
          {info}
        </header>
        {children}
      </Paper>
    </div>
  );
}
