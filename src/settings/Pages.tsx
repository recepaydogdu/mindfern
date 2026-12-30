import type { Language, MessageKey } from "../i18n";
import { useTranslate } from "../i18n";
import { type Clock, CLOCKS, type Region, type Week, WEEKS } from "../i18n/region";
import type { LoginState } from "../shell/system";
import { SIDEBAR_PARTS, SIDEBAR_VIEWS, type SidebarPart, type SidebarView } from "../shell/sidebarParts";
import { PAGE_FONTS } from "../store/look";
import { useState } from "react";
import { Confirm } from "../ui/Confirm";
import { Segments, Select, SettingRow, Switch } from "../ui/Controls";
import { type NewPage, ROWS, type RowsOpen } from "./newPage";
import { TRASH_CHOICES, type TrashDays } from "./trash";
import { abilities } from "../shell/abilities";

export type LanguageChoice = "system" | Language;
const LANGUAGES: LanguageChoice[] = ["system", "tr", "en"];

export const PAGES_KEYS: MessageKey[] = [
  "settings.language", "settings.clock", "settings.week",
  "settings.newPage.font", "settings.newPage.wide", "settings.newPage.cover", "settings.samples", "settings.template.page", "settings.template.daily", "settings.daily", "settings.rows",
  "settings.spellcheck", "settings.wordCount",
  ...(abilities.login ? (["settings.login"] as const) : []), ...(abilities.keeps ? (["settings.opening", "settings.trash"] as const) : []),
  "screen.ask", "settings.sidebarView",
  ...SIDEBAR_PARTS.map((part) => `settings.sidebar.${part}` as const),
];

export interface PagesProps {
  language: LanguageChoice;
  onLanguage: (language: LanguageChoice) => void;
  region: Region;
  onRegion: (change: Partial<Region>) => void;
  /** Okunana kadar yoktur. */
  login?: LoginState;
  onLogin: (on: boolean) => void;
  onLoginSettings: () => void;
  opening: "home" | "last";
  onOpening: (opening: "home" | "last") => void;
  newPage: NewPage;
  onNewPage: (change: Partial<NewPage>) => void;
  /** "+" örnek isteyip istemediğini sorsun mu? */
  samples: boolean;
  onSamples: (ask: boolean) => void;
  rows: RowsOpen;
  onRows: (rows: RowsOpen) => void;
  /** Günlük sayfaların yeri; boş yazı en üst düzey, yokluğu kendi sayfasıdır. */
  daily: string | null;
  onDaily: (parent: string | null) => void;
  dailyChoices: { id: string; title: string }[];
  /** Kendi şablonları ve seçilenler. */
  templates: { id: string; title: string }[];
  pageTemplate?: string;
  dailyTemplate?: string;
  onTemplate: (which: "page" | "daily", id: string | undefined) => void;
  spellcheck: boolean;
  onSpellcheck: (on: boolean) => void;
  wordCount: boolean;
  onWordCount: (on: boolean) => void;
  trashDays: TrashDays;
  onTrashDays: (days: TrashDays) => void;
  /** Bu süre seçilirse hemen silinecek sayfa sayısı. */
  expired: (days: TrashDays) => number;
  sidebarView: SidebarView;
  onSidebarView: (view: SidebarView) => void;
  /** "Yalnız not" seçili mi? */
  /** Yoksa bölümlerin bir kısmı gizlidir; iki seçenek de seçili görünmez. */
  screen: "all" | "notes" | undefined;
  onNotesOnly: (on: boolean) => void;
  sidebarHidden: ReadonlySet<SidebarPart>;
  onSidebarHidden: (parts: SidebarPart[]) => void;
}

export function Pages(props: PagesProps) {
  const t = useTranslate();
  const [asking, setAsking] = useState<TrashDays>();
  const { newPage, onNewPage, templates, login, sidebarHidden } = props;
  return (
    <>
      <h3 className="settings-group">{t("settings.region")}</h3>
      <ul className="settings-list">
        <SettingRow label={t("settings.language")}>
          {(id) => <Segments labelId={id} value={props.language} options={LANGUAGES.map((value) => ({ value, label: t(`settings.language.${value}`) }))} onChange={props.onLanguage} />}
        </SettingRow>
        <SettingRow label={t("settings.clock")}>
          {(id) => <Segments<Clock> labelId={id} value={props.region.clock} options={CLOCKS.map((value) => ({ value, label: t(`settings.clock.${value}`) }))} onChange={(clock) => props.onRegion({ clock })} />}
        </SettingRow>
        <SettingRow label={t("settings.week")}>
          {(id) => <Select<Week> labelId={id} value={props.region.week} options={WEEKS.map((value) => ({ value, label: t(`settings.week.${value}`) }))} onChange={(week) => props.onRegion({ week })} />}
        </SettingRow>
      </ul>

      <h3 className="settings-group">{t("settings.newPages")}</h3>
      <ul className="settings-list">
        <SettingRow label={t("settings.newPage.font")}>
          {(id) => <Segments labelId={id} value={newPage.font} options={PAGE_FONTS.map((value) => ({ value, label: t(`font.${value}`) }))} onChange={(font) => onNewPage({ font })} />}
        </SettingRow>
        <SettingRow label={t("settings.newPage.wide")}>{(id) => <Switch labelId={id} on={newPage.wide} onChange={(wide) => onNewPage({ wide })} />}</SettingRow>
        <SettingRow label={t("settings.newPage.cover")}>{(id) => <Switch labelId={id} on={newPage.cover} onChange={(cover) => onNewPage({ cover })} />}</SettingRow>
        <SettingRow label={t("settings.samples")} help={t("settings.samples.help")}>
          {(id) => (
            <Segments
              labelId={id}
              value={props.samples ? "ask" : "blank"}
              options={(["ask", "blank"] as const).map((value) => ({ value, label: t(`settings.samples.${value}`) }))}
              onChange={(value) => props.onSamples(value === "ask")}
            />
          )}
        </SettingRow>
        {(["page", "daily"] as const).map((which) => (
          <SettingRow key={which} label={t(`settings.template.${which}`)} help={templates.length ? (which === "page" ? t("settings.template.page.help") : undefined) : t("templates.none")}>
            {(id) =>
              templates.length > 0 && (
                <Select
                  labelId={id}
                  value={(which === "page" ? props.pageTemplate : props.dailyTemplate) ?? ""}
                  options={[{ value: "", label: t("settings.template.blank") }, ...templates.map(({ id, title }) => ({ value: id, label: title }))]}
                  onChange={(template) => props.onTemplate(which, template || undefined)}
                />
              )
            }
          </SettingRow>
        ))}
        <SettingRow label={t("settings.daily")} help={t("settings.daily.help")}>
          {(id) => (
            <Select
              labelId={id}
              value={props.daily ?? "own"}
              options={[{ value: "own", label: t("settings.daily.own") }, { value: "", label: t("settings.daily.top") }, ...props.dailyChoices.map(({ id, title }) => ({ value: id, label: title }))]}
              onChange={(parent) => props.onDaily(parent === "own" ? null : parent)}
            />
          )}
        </SettingRow>
        <SettingRow label={t("settings.rows")} help={t("settings.rows.help")}>
          {(id) => <Segments labelId={id} value={props.rows} options={ROWS.map((value) => ({ value, label: t(`settings.rows.${value}`) }))} onChange={props.onRows} />}
        </SettingRow>
      </ul>

      <h3 className="settings-group">{t("settings.writing")}</h3>
      <ul className="settings-list">
        <SettingRow label={t("settings.spellcheck")} help={t("settings.spellcheck.help")}>
          {(id) => <Switch labelId={id} on={props.spellcheck} onChange={props.onSpellcheck} />}
        </SettingRow>
        <SettingRow label={t("settings.wordCount")} help={t("settings.wordCount.help")}>
          {(id) => <Switch labelId={id} on={props.wordCount} onChange={props.onWordCount} />}
        </SettingRow>
      </ul>

      {abilities.keeps && <>
      <h3 className="settings-group">{t("settings.start")}</h3>
      <ul className="settings-list">
        {abilities.login && (
          <SettingRow label={t("settings.login")} help={login === "waiting" ? t("settings.login.waiting") : login === "unsupported" ? t("settings.login.unsupported") : t("settings.login.help")}>
            {(id) =>
              login === "waiting" ? (
                <button type="button" className="button" aria-describedby={id} onClick={props.onLoginSettings}>
                  {t("notices.system")}
                </button>
              ) : (
                login && login !== "unsupported" && <Switch labelId={id} on={login === "on"} onChange={props.onLogin} />
              )
            }
          </SettingRow>
        )}
        <SettingRow label={t("settings.opening")} help={t("settings.opening.help")}>
          {(id) => <Segments labelId={id} value={props.opening} options={(["home", "last"] as const).map((value) => ({ value, label: t(`settings.opening.${value}`) }))} onChange={props.onOpening} />}
        </SettingRow>
        <SettingRow label={t("settings.trash")} help={t("settings.trash.help")}>
          {(id) => (
            <Segments
              labelId={id}
              value={props.trashDays}
              options={TRASH_CHOICES.map((days) => ({ value: days, label: days ? t("settings.trash.days", { days: String(days) }) : t("settings.trash.never") }))}
              onChange={(days) => (props.expired(days) ? setAsking(days) : props.onTrashDays(days))}
            />
          )}
        </SettingRow>
      </ul>

      </>}
      <h3 className="settings-group">{t("settings.sidebar")}</h3>
      <ul className="settings-list">
        <SettingRow label={t("screen.ask")} help={`${t(`screen.${props.screen ?? "some"}.help`)} ${t("screen.safe")}`}>
          {(id) => <Segments labelId={id} value={props.screen} options={(["all", "notes"] as const).map((value) => ({ value, label: t(`screen.${value}`) }))} onChange={(value) => props.onNotesOnly(value === "notes")} />}
        </SettingRow>
        <SettingRow label={t("settings.sidebarView")} help={t("settings.sidebarView.help")}>
          {(id) => <Segments labelId={id} value={props.sidebarView} options={SIDEBAR_VIEWS.map((value) => ({ value, label: t(`settings.sidebarView.${value}`) }))} onChange={props.onSidebarView} />}
        </SettingRow>
        {SIDEBAR_PARTS.map((part) => (
          <SettingRow key={part} label={t(`settings.sidebar.${part}`)} help={part === "trash" ? t("settings.sidebar.trash.help") : undefined}>
            {(id) => <Switch labelId={id} on={!sidebarHidden.has(part)} onChange={(on) => props.onSidebarHidden(SIDEBAR_PARTS.filter((other) => (other === part ? !on : sidebarHidden.has(other))))} />}
          </SettingRow>
        ))}
      </ul>
      {asking !== undefined && (
        <Confirm
          danger
          title={t("settings.trash.ask")}
          body={t("settings.trash.askBody", { days: String(asking), count: String(props.expired(asking)) })}
          action={t("trash.erase")}
          onConfirm={() => props.onTrashDays(asking)}
          onClose={() => setAsking(undefined)}
        />
      )}
    </>
  );
}
