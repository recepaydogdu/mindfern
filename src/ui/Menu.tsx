import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { Layer } from "./Layer";

export type MenuItem = { id: string; label: string; icon?: ReactNode; danger?: boolean; run: () => void } | "-";
export type Anchor = { x: number; y: number };

interface Props {
  label: string;
  items: MenuItem[];
  anchor: Anchor;
  /** Üstte arama kutusu gösterir. */
  searchable?: boolean;
  onClose: () => void;
}

const EDGE = 8;

/** Aramada İ, I, ı ve i ile ş ve s gibi harfler aynı sayılır; çekirdekteki kuralla birdir. */
export const fold = (text: string) =>
  text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/ı/g, "i").replace(/\p{M}/gu, "");

export function Menu({ label, items, anchor, searchable = false, onClose }: Props) {
  const t = useTranslate();
  const [query, setQuery] = useState("");
  const [place, setPlace] = useState(anchor);
  const box = useRef<HTMLDivElement>(null);
  const shown = query ? items.filter((item) => item !== "-" && fold(item.label).includes(fold(query))) : items;

  useLayoutEffect(() => {
    const { width, height } = box.current!.getBoundingClientRect();
    setPlace({
      x: Math.max(EDGE, Math.min(anchor.x, innerWidth - width - EDGE)),
      y: Math.max(EDGE, Math.min(anchor.y, innerHeight - height - EDGE)),
    });
  }, [anchor.x, anchor.y]);

  const onKeyDown = (event: KeyboardEvent) => {
    const rows = [...box.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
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
    } else if (!searchable && event.key.length === 1 && event.key !== " " && !event.metaKey && !event.ctrlKey) {
      const after = [...rows.slice(at + 1), ...rows.slice(0, at + 1)];
      next = after.find((row) => fold(row.textContent ?? "").startsWith(fold(event.key)));
    } else return;
    event.preventDefault();
    next?.focus();
  };

  return (
    <Layer label={label} className="menu" style={{ left: place.x, top: place.y }} onClose={onClose}>
      <div ref={box} className="menu-body" onKeyDown={onKeyDown}>
        {searchable && (
          <input
            data-autofocus
            className="field"
            aria-label={t("menu.search")}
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
                role="menuitem"
                className={item.danger ? "menu-row danger" : "menu-row"}
                data-autofocus={!searchable && i === 0 ? "" : undefined}
                onClick={() => {
                  onClose();
                  item.run();
                }}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ),
          )}
        </div>
        {shown.length === 0 && <p role="status">{t("menu.noResults")}</p>}
      </div>
    </Layer>
  );
}
