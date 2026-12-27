import { screenPart } from "../shell/device";
import { Check } from "@phosphor-icons/react";
import { PLAIN_TYPING } from "./plain";
import { type KeyboardEvent, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { Layer } from "./Layer";
import { commandKey } from "../actions/modifier";

export type MenuItem =
  | {
      id: string;
      label: string;
      /** Aynı adlı satırları ayırmaya yarayan soluk yazı. */
      detail?: string;
      /** Aynı işi yapan kısayol, ekranda yazıldığı gibi. */
      keys?: string;
      /** Görünmeden aranan sözcükler. */
      words?: string;
      icon?: ReactNode;
      danger?: boolean;
      /** Verilirse satır açılıp kapanan bir seçenektir. */
      checked?: boolean;
      /** Basılınca menü açık kalır; art arda birkaç seçenek değiştirilebilir. */
      stay?: boolean;
      run: () => void;
    }
  | "-";
export type Anchor = { x: number; y: number };

interface Props {
  label: string;
  items: MenuItem[];
  anchor: Anchor;
  /** Listenin altındaki bilgi satırı. */
  footer?: string;
  /** Üstte arama kutusu gösterir. */
  searchable?: boolean;
  /** Açıklamalı satırlar için geniş kutu. */
  wide?: boolean;
  onClose: () => void;
}

const EDGE = 8;
/** Binlerce sayfalık listede yalnız baştakiler çizilir; kalanı aramayla bulunur. */
const MOST = 100;

/** Kutuyu istenen yere, pencerenin dışına taşırmadan koyar. */
export function usePlace(box: RefObject<HTMLElement | null>, { x, y }: Anchor): Anchor {
  const [place, setPlace] = useState({ x, y });
  useLayoutEffect(() => {
    const element = box.current!;
    const settle = (from: Anchor) => {
      // Açılış canlandırması kutuyu küçük gösterir; asıl boyu alınır.
      const { offsetWidth: width, offsetHeight: height } = element;
      const { top, bottom } = screenPart();
      const next = {
        x: Math.max(EDGE, Math.min(from.x, innerWidth - width - EDGE)),
        y: Math.max(top + EDGE, Math.min(from.y, bottom - height - EDGE)),
      };
      return next.x === from.x && next.y === from.y ? from : next;
    };
    setPlace(settle({ x, y }));
    // İçeriği uzayan kutu taşmasın; kısalınca da yerinden oynamasın.
    const observer = new ResizeObserver(() => setPlace(settle));
    observer.observe(element);
    return () => observer.disconnect();
  }, [box, x, y]);
  return place;
}

/** Aramada İ, I, ı ve i ile ş ve s gibi harfler aynı sayılır; çekirdekteki kuralla birdir. */
export const fold = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i").replace(/\p{M}/gu, "");

export function Menu({ label, items, anchor, footer, searchable = false, wide = false, onClose }: Props) {
  const t = useTranslate();
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const place = usePlace(box, anchor);
  const found = query ? items.filter((item) => item !== "-" && fold(`${item.label} ${item.words ?? ""}`).includes(fold(query))) : items;
  const shown = found.slice(0, MOST);

  const onKeyDown = (event: KeyboardEvent) => {
    const rows = [...box.current!.querySelectorAll<HTMLElement>("[role^=menuitem]")];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    let next: HTMLElement | undefined;
    if (event.key === "ArrowDown") next = rows[(at + 1) % rows.length];
    else if (event.key === "ArrowUp") next = rows.at(at <= 0 ? -1 : at - 1);
    else if (event.key === "Home" && !searchable) next = rows[0];
    else if (event.key === "End" && !searchable) next = rows.at(-1);
    else if (event.key === "Enter" && at < 0) {
      event.preventDefault();
      rows[0]?.click();
      return;
    } else if (!searchable && event.key.length === 1 && event.key !== " " && !commandKey(event)) {
      const after = [...rows.slice(at + 1), ...rows.slice(0, at + 1)];
      next = after.find((row) => fold(row.textContent ?? "").startsWith(fold(event.key)));
    } else return;
    event.preventDefault();
    next?.focus();
  };

  return (
    <Layer label={label} className={wide ? "menu wide" : "menu"} style={{ left: place.x, top: place.y }} onClose={onClose}>
      <div ref={box} className="menu-body" onKeyDown={onKeyDown}>
        {searchable && (
          <input
            data-autofocus
            className="field"
            aria-label={t("menu.search")}
            {...PLAIN_TYPING}
            placeholder={t("menu.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        <div role="menu" aria-label={label} className="menu-list">
          {shown.map((item, i) =>
            item === "-" ? (
              <hr key={`-${i}`} />
            ) : (
              <button
                key={item.id}
                type="button"
                role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                aria-checked={item.checked}
                className={item.danger ? "menu-row danger" : "menu-row"}
                data-autofocus={!searchable && i === 0 ? "" : undefined}
                onClick={() => {
                  if (!item.stay) onClose();
                  item.run();
                }}
              >
                {item.icon}
                <span className="menu-label">{item.label}</span>
                {item.detail && <span className="menu-detail">{item.detail}</span>}
                {item.keys && <span className="menu-keys" aria-hidden>{item.keys}</span>}
                {item.checked && <Check weight="bold" className="menu-check" aria-hidden />}
              </button>
            ),
          )}
        </div>
        {found.length > MOST && <p>{t("menu.more")}</p>}
        {footer && <p className="menu-footer">{footer}</p>}
        {shown.length === 0 && <p role="status">{t("menu.noResults")}</p>}
      </div>
    </Layer>
  );
}
