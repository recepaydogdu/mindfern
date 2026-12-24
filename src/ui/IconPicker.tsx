import { useContext, useState } from "react";
import { LanguageContext, type MessageKey, useTranslate } from "../i18n";
import { PAGE_ICONS, type PageIconValue, readIcon, TAG_COLORS } from "./icons";
import { Layer } from "./Layer";
import { fold } from "./Menu";

interface Props {
  value: unknown;
  onPick: (icon: PageIconValue | null) => void;
  onClose: () => void;
}

export function IconPicker({ value, onPick, onClose }: Props) {
  const t = useTranslate();
  const language = useContext(LanguageContext);
  const now = readIcon(value);
  const [color, setColor] = useState(now.color);
  const [query, setQuery] = useState("");
  const names = Object.keys(PAGE_ICONS).filter((name) => fold(`${name} ${PAGE_ICONS[name]![1]}`).includes(fold(query)));
  const word = (name: string) => (language === "tr" ? PAGE_ICONS[name]![1].split(" ")[0]! : name);

  return (
    <Layer label={t("page.icon")} className="box icon-picker" onClose={onClose}>
      <input
        data-autofocus
        className="field"
        aria-label={t("menu.search")}
        placeholder={t("menu.search")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="colors" role="group" aria-label={t("icon.color")}>
        {TAG_COLORS.map((name) => (
          <button
            key={name}
            type="button"
            aria-label={t(`color.${name}` as MessageKey)}
            aria-pressed={name === color}
            style={{ background: `var(--tag-${name}-fill)` }}
            onClick={() => {
              setColor(name);
              onPick({ name: now.name, color: name });
            }}
          />
        ))}
      </div>
      <div className="icon-grid">
        {names.map((name) => {
          const [Icon] = PAGE_ICONS[name]!;
          return (
            <button
              key={name}
              type="button"
              aria-label={word(name)}
              title={word(name)}
              aria-pressed={name === now.name}
              onClick={() => {
                onPick({ name, color });
                onClose();
              }}
            >
              <Icon />
            </button>
          );
        })}
      </div>
      {names.length === 0 && <p role="status">{t("menu.noResults")}</p>}
      {value !== null && (
        <button
          type="button"
          className="button"
          onClick={() => {
            onPick(null);
            onClose();
          }}
        >
          {t("icon.remove")}
        </button>
      )}
    </Layer>
  );
}
