import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { PLAIN_TYPING } from "./plain";
import { LanguageContext, useTranslate } from "../i18n";
import type { TagColor } from "../store/look";
import { Colors } from "./Colors";
import { type GridItem, IconGrid } from "./IconGrid";
import { ImageButton, saveIcon, useImageJob } from "./images";
import { PAGE_ICONS, type PageIconValue, readIcon } from "./icons";
import { Layer } from "./Layer";
import { fold } from "./Menu";
import { abilities } from "../shell/abilities";

interface Props {
  value: unknown;
  /** Kendi resmi seçilemez; resim dosyaları alanların içinde durur. */
  drawn?: boolean;
  onPick: (icon: PageIconValue | null) => void;
  onClose: () => void;
}

type Tab = "drawing" | "emoji";
type Emoji = [emoji: string, tr: string, en: string];

export function IconPicker({ value, drawn, onPick, onClose }: Props) {
  const t = useTranslate();
  const language = useContext(LanguageContext);
  const now = readIcon(value);
  const [tab, setTab] = useState<Tab>("emoji" in now ? "emoji" : "drawing");
  const [color, setColor] = useState<TagColor>("color" in now ? now.color : "gray");
  const search = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [emojis, setEmojis] = useState<Emoji[]>([]);

  useEffect(() => {
    if (tab === "emoji") void import("./emoji.json").then((list) => setEmojis(list.default as Emoji[]));
  }, [tab]);

  const pick = (icon: PageIconValue | null) => {
    onPick(icon);
    onClose();
  };
  const image = useImageJob((file) => pick({ file }));

  const items = useMemo((): GridItem[] => {
    const wanted = fold(query.trim());
    // Yapıştırılan emoji listede olmasa da seçilir.
    const pasted = query.trim();
    if (/^(?:\p{Extended_Pictographic}|\p{Regional_Indicator})/u.test(pasted) && [...new Intl.Segmenter().segment(pasted)].length === 1) return [{ id: pasted, label: pasted, content: pasted }];
    if (tab === "emoji") {
      return emojis
        .filter(([, tr, en]) => !wanted || fold(`${tr} ${en}`).includes(wanted))
        .map(([emoji, tr, en]) => ({ id: emoji, label: (language === "tr" ? tr : en).split("|")[0]!, content: emoji }));
    }
    return Object.entries(PAGE_ICONS)
      .filter(([name, [, words]]) => fold(`${name} ${words}`).includes(wanted))
      .map(([name, [Icon, words]]) => ({
        id: name,
        label: language === "tr" ? words.split(" ")[0]! : name,
        content: <Icon />,
      }));
  }, [tab, query, emojis, language]);

  const choose = (id: string) => pick(tab === "emoji" || !(id in PAGE_ICONS) ? { emoji: id } : { name: id, color });
  const loading = tab === "emoji" && !emojis.length;

  return (
    <Layer label={t("page.icon")} className="box icon-picker" onClose={onClose}>
      <div className="segments" role="radiogroup" aria-label={t("icon.kind")}>
        {(["drawing", "emoji"] as const).map((name) => (
          // Fareyle geçince hemen yazılabilsin; okla geçince odak sekmelerde kalır.
          <label key={name} onClick={(event) => event.detail > 0 && search.current?.focus()}>
            <input type="radio" name="icon-kind" checked={tab === name} onChange={() => setTab(name)} />
            <span>{t(`icon.${name}`)}</span>
          </label>
        ))}
      </div>
      <input
        ref={search}
        data-autofocus
        className="field"
        aria-label={t("menu.search")}
        {...PLAIN_TYPING}
        placeholder={t("menu.search")}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && query.trim() && items[0]) choose(items[0].id);
        }}
      />
      {tab === "drawing" && (
        <Colors
          label={t("icon.color")}
          value={color}
          onPick={(next) => {
            setColor(next);
            if (value === null || "name" in now) onPick({ name: "name" in now ? now.name : "file", color: next });
          }}
        />
      )}
      <IconGrid
        label={t(`icon.${tab}`)}
        items={items}
        selected={"name" in now ? now.name : "emoji" in now ? now.emoji : undefined}
        onPick={choose}
      />
      {items.length === 0 && !loading && <p role="status">{t("menu.noResults")}</p>}
      {image.problem && (
        <p className="problem" role="alert">
          {t(image.problem)}
        </p>
      )}
      <div className="actions">
        {!drawn && abilities.files && <ImageButton disabled={image.busy} onFile={(file) => void image.start(() => saveIcon(file), "image.failed")} />}
        {value !== null && (
          <button type="button" className="button" onClick={() => pick(null)}>
            {t("icon.remove")}
          </button>
        )}
      </div>
    </Layer>
  );
}
