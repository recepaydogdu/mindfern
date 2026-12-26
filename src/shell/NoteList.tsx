import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useReveal, useVisible } from "../database/parts";
import { type Language, useTranslate } from "../i18n";
import { backend } from "../store/backend";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import type { Anchor } from "../ui/Menu";
import { timeAgo } from "../ui/time";
import { shownInTree } from "./tree";
import { commandKey } from "../actions/modifier";
import { abilities } from "./abilities";

interface Props {
  space: Workspace;
  openId: string | null;
  onOpen: (id: string) => void;
  onMenu: (id: string, anchor: Anchor) => void;
  /** Sabitlenenler ayrı bölümde duruyorsa burada tekrarlanmaz. */
  split: boolean;
  language: Language;
  label: string;
}

/** Yazarken ilk satır her tuşta yeniden okunmasın. */
const SETTLE = 700;

/** Kenar çubuğundaki düz liste: veritabanı satırları dışında bütün sayfalar, son düzenlenen üstte. */
export function listedPages(space: Workspace, split: boolean): Page[] {
  return space
    .livePages()
    .filter((page) => !(split && page.pinned) && shownInTree(space, page.id) === page.id)
    .sort((a, b) => (b.edited_at || b.created_at) - (a.edited_at || a.created_at));
}

export function NoteList({ space, openId, onOpen, onMenu, split, language, label }: Props) {
  const t = useTranslate();
  const { version } = space;
  const pages = useMemo(() => listedPages(space, split), [space, version, split]);
  const list = useRef<HTMLUListElement>(null);
  const [focusId, setFocusId] = useState<string>();
  const [starts, setStarts] = useState<ReadonlyMap<string, { at: number; text: string }>>(new Map());
  const { from, to } = useVisible(list, pages.length, undefined, "[data-scroll]");
  useReveal(list, pages.findIndex((page) => page.id === openId), pages.length, openId);
  const stop = [focusId, openId].find((id) => pages.some((page) => page.id === id)) ?? pages[0]?.id;
  const drawn = pages.flatMap((page, at) => ((at >= from && at < to) || page.id === stop ? [{ page, at }] : []));

  const stale = drawn.filter(({ page }) => page.kind !== "database" && starts.get(page.id)?.at !== page.edited_at).map(({ page }) => page);
  const wanted = stale.map(({ id, edited_at }) => `${id}:${edited_at}`).join();
  useEffect(() => {
    if (!wanted || !abilities.digest) return;
    let current = true;
    const read = async () => {
      await space.saver.flush();
      const found = await Promise.all(
        stale.map(async ({ id, edited_at }) => {
          const lines = await backend.pageStart(id).catch(() => []);
          return [id, { at: edited_at, text: (lines ?? []).join(" ").slice(0, 120) }] as const;
        }),
      );
      if (current) setStarts((old) => new Map([...old, ...found]));
    };
    // İlk kez görünenler beklemez; değişenler yazı durunca okunur.
    const timer = setTimeout(() => void read(), stale.some(({ id }) => !starts.has(id)) ? 0 : SETTLE);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [wanted]);

  const focus = (id: string | undefined) => {
    if (!id) return;
    flushSync(() => setFocusId(id));
    list.current?.querySelector<HTMLElement>(`[data-id="${id}"]`)?.focus();
  };
  const onKeyDown = (event: KeyboardEvent, at: number) => {
    if (commandKey(event) || event.altKey) return;
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: pages.length - 1 }[event.key];
    if (next !== undefined) focus(pages[next]?.id);
    else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
      const box = event.currentTarget.getBoundingClientRect();
      onMenu(pages[at]!.id, { x: box.left + 24, y: box.bottom });
    } else return;
    event.preventDefault();
  };

  return (
    <ul ref={list} className="note-list" aria-label={label} style={{ height: `calc(${pages.length} * var(--note-height))` }}>
      {drawn.map(({ page, at }) => {
        const { id, title, kind, edited_at, created_at } = page;
        const about = kind === "database" ? t("home.rows", { count: String(space.children(id).length) }) : starts.get(id)?.text;
        return (
          <li key={id} aria-setsize={pages.length} aria-posinset={at + 1} style={{ top: `calc(${at} * var(--note-height))` }}>
            <button
              type="button"
              className="row note-row"
              data-id={id}
              tabIndex={id === stop ? 0 : -1}
              aria-current={id === openId ? "page" : undefined}
              onClick={() => onOpen(id)}
              onFocus={() => setFocusId(id)}
              onKeyDown={(event) => onKeyDown(event, at)}
              onContextMenu={(event) => {
                event.preventDefault();
                onMenu(id, { x: event.clientX, y: event.clientY });
              }}
            >
              <b>{title || t("page.untitled")}</b>
              <span>{about}</span>
              <small>{timeAgo(edited_at || created_at, language)}</small>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
