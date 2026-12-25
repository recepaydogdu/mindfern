import { Bell, CalendarDots, ClockCounterClockwise, Files, Keyboard, MagnifyingGlass, Palette, X } from "@phosphor-icons/react";
import { PLAIN_TYPING } from "../ui/plain";
import { type ComponentProps, useState } from "react";
import packageInfo from "../../package.json";
import { ACTION_IDS, ACTIONS } from "../actions/actions";
import { type MessageKey, useTranslate } from "../i18n";
import { Confirm } from "../ui/Confirm";
import { Segments, SettingRow, Switch } from "../ui/Controls";
import { Layer } from "../ui/Layer";
import { fold } from "../ui/Menu";
import { Section } from "../ui/Section";
import { Appearance, APPEARANCE_KEYS, type AppearanceProps } from "./Appearance";
import { Backup, BACKUP_KEYS, type BackupProps } from "./Backup";
import { CALENDAR_KEYS, CalendarList } from "./CalendarList";
import { NOTICE_KEYS, type NoticeProps, Notices } from "./Notices";
import { ShortcutList } from "./ShortcutList";
import { SIDEBAR_PARTS, type SidebarPart } from "../shell/sidebarParts";
import { TRASH_CHOICES, type TrashDays } from "./trash";

type Tab = "appearance" | "pages" | "shortcuts" | "notices" | "backup" | "calendars";

/** Sekmeler ve aramada bulunabilmeleri için içlerindeki ayarların adları. */
const TABS: { id: Tab; icon: typeof Palette; label: MessageKey; contents: MessageKey[] }[] = [
  {
    id: "appearance",
    icon: Palette,
    label: "settings.appearance",
    contents: APPEARANCE_KEYS,
  },
  {
    id: "pages",
    icon: Files,
    label: "settings.pages",
    contents: ["settings.opening", "settings.daily", "settings.template.page", "settings.template.daily", "settings.spellcheck", "settings.trash", "trash.title", "settings.sidebar", ...SIDEBAR_PARTS.map((part) => `settings.sidebar.${part}` as const)],
  },
  {
    id: "shortcuts",
    icon: Keyboard,
    label: "settings.shortcuts",
    contents: ACTION_IDS.map((id) => ACTIONS[id].label),
  },
  { id: "notices", icon: Bell, label: "notices.title", contents: NOTICE_KEYS },
  {
    id: "backup",
    icon: ClockCounterClockwise,
    label: "backup.title",
    contents: BACKUP_KEYS,
  },
  { id: "calendars", icon: CalendarDots, label: "calendars.title", contents: CALENDAR_KEYS },
];

interface Props extends ComponentProps<typeof ShortcutList> {
  appearance: AppearanceProps;
  backup: BackupProps;
  notices: NoticeProps;
  calendars: ComponentProps<typeof CalendarList>;
  opening: "home" | "last";
  onOpening: (opening: "home" | "last") => void;
  /** Günlük sayfaların yeri; boş yazı en üst düzey, yokluğu kendi sayfasıdır. */
  daily: string | null;
  onDaily: (parent: string | null) => void;
  /** Kendi şablonları ve seçilenler. */
  templates: { id: string; title: string }[];
  pageTemplate?: string;
  dailyTemplate?: string;
  onTemplate: (which: "page" | "daily", id: string | undefined) => void;
  dailyChoices: { id: string; title: string }[];
  spellcheck: boolean;
  onSpellcheck: (on: boolean) => void;
  trashDays: TrashDays;
  onTrashDays: (days: TrashDays) => void;
  /** Bu süre seçilirse hemen silinecek sayfa sayısı. */
  expired: (days: TrashDays) => number;
  sidebarHidden: ReadonlySet<SidebarPart>;
  onSidebarHidden: (parts: SidebarPart[]) => void;
  onClose: () => void;
}

export function Settings({ opening, onOpening, daily, onDaily, dailyChoices, templates, pageTemplate, dailyTemplate, onTemplate, sidebarHidden, onSidebarHidden, appearance, backup, notices, calendars, spellcheck, onSpellcheck, trashDays, onTrashDays, expired, onClose, ...shortcutProps }: Props) {
  const t = useTranslate();
  const [tab, setTab] = useState<Tab>("appearance");
  const [query, setQuery] = useState("");
  const [asking, setAsking] = useState<TrashDays>();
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
            {...PLAIN_TYPING}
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
          {shown === "appearance" && <Appearance {...appearance} />}
          {shown === "pages" && (
            <ul className="settings-list">
              <SettingRow label={t("settings.opening")} help={t("settings.opening.help")}>
                {(id) => (
                  <Segments
                    labelId={id}
                    value={opening}
                    options={(["home", "last"] as const).map((value) => ({ value, label: t(`settings.opening.${value}`) }))}
                    onChange={onOpening}
                  />
                )}
              </SettingRow>
              <SettingRow label={t("settings.daily")} help={t("settings.daily.help")}>
                {(id) => (
                  <select className="select" aria-labelledby={id} value={daily ?? "own"} onChange={({ target }) => onDaily(target.value === "own" ? null : target.value)}>
                    <option value="own">{t("settings.daily.own")}</option>
                    <option value="">{t("settings.daily.top")}</option>
                    {dailyChoices.map(({ id: page, title }) => (
                      <option key={page} value={page}>
                        {title}
                      </option>
                    ))}
                  </select>
                )}
              </SettingRow>
              {(["page", "daily"] as const).map((which) => (
                <SettingRow key={which} label={t(`settings.template.${which}`)} help={templates.length ? undefined : t("templates.none")}>
                  {(id) => (
                    <select className="select" aria-labelledby={id} disabled={!templates.length} value={(which === "page" ? pageTemplate : dailyTemplate) ?? ""} onChange={({ target }) => onTemplate(which, target.value || undefined)}>
                      <option value="">{t("settings.template.blank")}</option>
                      {templates.map(({ id, title }) => (
                        <option key={id} value={id}>
                          {title}
                        </option>
                      ))}
                    </select>
                  )}
                </SettingRow>
              ))}
              <SettingRow label={t("settings.spellcheck")} help={t("settings.spellcheck.help")}>
                {(id) => <Switch labelId={id} on={spellcheck} onChange={onSpellcheck} />}
              </SettingRow>
              <SettingRow label={t("settings.trash")} help={t("settings.trash.help")}>
                {(id) => (
                  <Segments
                    labelId={id}
                    value={trashDays}
                    options={TRASH_CHOICES.map((days) => ({
                      value: days,
                      label: days ? t("settings.trash.days", { days: String(days) }) : t("settings.trash.never"),
                    }))}
                    onChange={(days) => (expired(days) ? setAsking(days) : onTrashDays(days))}
                  />
                )}
              </SettingRow>
              {SIDEBAR_PARTS.map((part) => (
                <SettingRow key={part} label={t(`settings.sidebar.${part}`)} help={part === "trash" ? t("settings.sidebar.trash.help") : undefined}>
                  {(id) => (
                    <Switch
                      labelId={id}
                      on={!sidebarHidden.has(part)}
                      onChange={(on) => onSidebarHidden(SIDEBAR_PARTS.filter((other) => (other === part ? !on : sidebarHidden.has(other))))}
                    />
                  )}
                </SettingRow>
              ))}
            </ul>
          )}
          {shown === "notices" && <Notices {...notices} />}
          {shown === "calendars" && <CalendarList {...calendars} />}
          {shown === "backup" && <Backup {...backup} />}
          {shown === "shortcuts" && <ShortcutList {...shortcutProps} />}
        </Section>
      </section>
      {asking !== undefined && (
        <Confirm
          danger
          title={t("settings.trash.ask")}
          body={t("settings.trash.askBody", { days: String(asking), count: String(expired(asking)) })}
          action={t("trash.erase")}
          onConfirm={() => onTrashDays(asking)}
          onClose={() => setAsking(undefined)}
        />
      )}
    </Layer>
  );
}
