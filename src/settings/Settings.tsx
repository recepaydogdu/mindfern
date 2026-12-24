import { Keyboard, MagnifyingGlass, Palette, X } from "@phosphor-icons/react";
import { type ComponentProps, useState } from "react";
import packageInfo from "../../package.json";
import { ACTION_IDS, ACTIONS } from "../actions/actions";
import { type MessageKey, useTranslate } from "../i18n";
import type { ModeChoice } from "../theme/mode";
import { Layer } from "../ui/Layer";
import { fold } from "../ui/Menu";
import { Section } from "../ui/Section";
import { ShortcutList } from "./ShortcutList";

type Tab = "appearance" | "shortcuts";

/** Sekmeler ve aramada bulunabilmeleri için içlerindeki ayarların adları. */
const TABS: { id: Tab; icon: typeof Palette; label: MessageKey; contents: MessageKey[] }[] = [
  {
    id: "appearance",
    icon: Palette,
    label: "settings.appearance",
    contents: ["settings.mode", "settings.mode.system", "settings.mode.light", "settings.mode.dark"],
  },
  {
    id: "shortcuts",
    icon: Keyboard,
    label: "settings.shortcuts",
    contents: ACTION_IDS.map((id) => ACTIONS[id].label),
  },
];

const MODES: ModeChoice[] = ["system", "light", "dark"];

interface Props extends ComponentProps<typeof ShortcutList> {
  mode: ModeChoice;
  onMode: (mode: ModeChoice) => void;
  onClose: () => void;
}

export function Settings({ mode, onMode, onClose, ...shortcutProps }: Props) {
  const t = useTranslate();
  const [tab, setTab] = useState<Tab>("appearance");
  const [query, setQuery] = useState("");
  const has = (key: MessageKey) => fold(t(key)).includes(fold(query));
  const tabs = TABS.filter(({ label, contents }) => has(label) || contents.some(has));
  const shown = tabs.some(({ id }) => id === tab) ? tab : tabs[0]?.id;
  const active = TABS.find(({ id }) => id === shown);

  return (
    <Layer label={t("settings.title")} className="box settings" onClose={onClose}>
      <aside>
        <label className="search">
          <MagnifyingGlass aria-hidden />
          <input
            data-autofocus
            aria-label={t("settings.search")}
            placeholder={t("settings.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <nav aria-label={t("settings.title")}>
          <h3>{t("settings.app")}</h3>
          {tabs.map(({ id, icon: Icon, label }) => (
            <button
              key={id}
              type="button"
              className="row icon-row"
              aria-current={id === shown ? "page" : undefined}
              onClick={() => setTab(id)}
            >
              <Icon aria-hidden />
              {t(label)}
            </button>
          ))}
          {tabs.length === 0 && <p role="status">{t("menu.noResults")}</p>}
        </nav>
        <footer>{t("settings.version", { version: packageInfo.version })}</footer>
      </aside>
      <section>
        <button type="button" className="icon-button settings-close" aria-label={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
        {active && <h2>{t(active.label)}</h2>}
        <Section key={shown}>
          {shown === "appearance" && (
            <ul className="settings-list">
              <li>
                <span className="settings-name" id="mode-label">
                  {t("settings.mode")}
                </span>
                <div className="segments" role="radiogroup" aria-labelledby="mode-label">
                  {MODES.map((choice) => (
                    <label key={choice}>
                      <input
                        type="radio"
                        name="mode"
                        checked={mode === choice}
                        onChange={() => onMode(choice)}
                      />
                      <span>{t(`settings.mode.${choice}`)}</span>
                    </label>
                  ))}
                </div>
              </li>
            </ul>
          )}
          {shown === "shortcuts" && <ShortcutList {...shortcutProps} />}
        </Section>
      </section>
    </Layer>
  );
}
