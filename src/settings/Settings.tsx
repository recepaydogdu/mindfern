import { useDevice } from "../shell/device";
import { ArrowsClockwise, Bell, BookOpen, CalendarDots, CirclesThree, ClockCounterClockwise, Envelope, Files, HardDrives, Keyboard, MagnifyingGlass, MaskHappy, Microphone, Palette, PaperPlaneTilt, Plant, PlayCircle, PlugsConnected, ShareNetwork, User, X } from "@phosphor-icons/react";
import { PLAIN_TYPING } from "../ui/plain";
import { type ComponentProps, useEffect, useRef, useState, Fragment } from "react";
import packageInfo from "../../package.json";
import { ACTION_IDS, ACTIONS } from "../actions/actions";
import { type MessageKey, useTranslate } from "../i18n";
import { Layer } from "../ui/Layer";
import { fold } from "../ui/Menu";
import { Section } from "../ui/Section";
import { Contact } from "./Contact";
import { Appearance, APPEARANCE_KEYS, type AppearanceProps } from "./Appearance";
import { Backup, BACKUP_KEYS, type BackupProps } from "./Backup";
import { CALENDAR_KEYS, CalendarList } from "./CalendarList";
import { NOTICE_KEYS, type NoticeProps, Notices } from "./Notices";
import { PUSH_KEYS, PushSettings } from "./PushSettings";
import { Pages, PAGES_KEYS, type PagesProps } from "./Pages";
import { MAIL_KEYS, MailSettings, PROFILE_KEYS, ProfileSettings } from "./ProfileAndMail";
import { ShortcutList } from "./ShortcutList";
import { ConnectedApps, type ConnectedAppsProps, MCP_KEYS } from "./ConnectedApps";
import { PLUG_KEYS } from "../plugs/PlugSettings";
import { ASSISTANT_KEYS, AssistantSettings, type AssistantSettingsProps } from "../assistant/AssistantSettings";
import { VOICE_KEYS, VoiceSettings, type VoiceSettingsProps } from "./VoiceSettings";
import { SPACE_KEYS, SpaceSettings, type SpaceSettingsProps } from "../spaces/SpaceSettings";
import { Licenses } from "./Licenses";
import { MASCOT_KEYS, Mascots, type MascotsProps } from "./Mascots";
import { UPDATE_KEYS, UpdateSettings, type UpdateSettingsProps } from "../updates/UpdateSettings";
import { Storage, STORAGE_KEYS, type StorageProps } from "./Storage";
import { SHARE_KEYS, ShareSettings } from "../share/ShareSettings";
import { abilities } from "../shell/abilities";

export type Tab = "spaces" | "appearance" | "mascots" | "pages" | "shortcuts" | "notices" | "calendars" | "mail" | "storage" | "voice" | "assistant" | "mcp" | "backup" | "profile" | "updates" | "share";

/** Sekmeler ve aramada bulunabilmeleri için içlerindeki ayarların adları. */
const GROUPS = ["app", "notes", "links"] as const;
const ALL_TABS: { id: Tab; group: (typeof GROUPS)[number]; icon: typeof Palette; label: MessageKey; contents: MessageKey[] }[] = [
  { id: "profile", group: "app", icon: User, label: "profile.title", contents: PROFILE_KEYS },
  { id: "appearance", group: "app", icon: Palette, label: "settings.appearance", contents: APPEARANCE_KEYS },
  { id: "mascots", group: "app", icon: MaskHappy, label: "mascots.title", contents: MASCOT_KEYS },
  { id: "pages", group: "app", icon: Files, label: "settings.pages", contents: PAGES_KEYS },
  { id: "shortcuts", group: "app", icon: Keyboard, label: "settings.shortcuts", contents: ACTION_IDS.map((id) => ACTIONS[id].label) },
  { id: "notices", group: "app", icon: Bell, label: "notices.title", contents: abilities.notices ? NOTICE_KEYS : PUSH_KEYS },
  { id: "updates", group: "app", icon: ArrowsClockwise, label: "updates.title", contents: UPDATE_KEYS },
  { id: "spaces", group: "notes", icon: CirclesThree, label: "spaces.title", contents: SPACE_KEYS },
  { id: "storage", group: "notes", icon: HardDrives, label: "storage.title", contents: STORAGE_KEYS },
  { id: "backup", group: "notes", icon: ClockCounterClockwise, label: "backup.title", contents: BACKUP_KEYS },
  { id: "voice", group: "notes", icon: Microphone, label: "speech.title", contents: VOICE_KEYS },
  { id: "assistant", group: "links", icon: Plant, label: "assistant.title", contents: [...ASSISTANT_KEYS, "brain.title", "routine.title", ...PLUG_KEYS] },
  { id: "share", group: "links", icon: ShareNetwork, label: "share.title", contents: SHARE_KEYS },
  { id: "mcp", group: "links", icon: PlugsConnected, label: "mcp.title", contents: MCP_KEYS },
  { id: "calendars", group: "links", icon: CalendarDots, label: "calendars.title", contents: CALENDAR_KEYS },
  { id: "mail", group: "links", icon: Envelope, label: "mail.title", contents: MAIL_KEYS },
];
const TABS = ALL_TABS.filter(({ id }) => {
  const needs = { notices: "notices", updates: "updates", storage: "place", voice: "voice", assistant: "assistant", mcp: "apps", calendars: "calendars", share: "share" } as const;
  return !(id in needs) || abilities[needs[id as keyof typeof needs]] || (id === "notices" && abilities.push);
});
const MOST_FOUND = 8;

interface Props extends ComponentProps<typeof ShortcutList> {
  first?: Tab;
  spaces?: SpaceSettingsProps;
  appearance: AppearanceProps;
  mascots: MascotsProps;
  pages: PagesProps;
  backup: BackupProps;
  notices: NoticeProps;
  calendars: ComponentProps<typeof CalendarList>;
  mail: ComponentProps<typeof MailSettings>;
  storage: StorageProps;
  voice: VoiceSettingsProps;
  assistant: AssistantSettingsProps;
  mcp: ConnectedAppsProps;
  updates: UpdateSettingsProps;
  profile: Omit<ComponentProps<typeof ProfileSettings>, "onContact">;
  /** "Bize yaz": yeni iletiyi posta uygulamasında açar. */
  onWrite: (href: string) => void;
  /** "Mindfern'i tanı" sahnelerini açar. */
  onMeet: () => void;
  /** Örnek defteri açar; açık defter yerinde kalır. */
  onTryOut?: () => void;
  onClose: () => void;
}

export function Settings({ first = "appearance", spaces, appearance, mascots, pages, backup, notices, calendars, mail, storage, voice, assistant, mcp, updates, profile, onWrite, onMeet, onTryOut, onClose, ...shortcutProps }: Props) {
  const t = useTranslate();
  const [tab, setTab] = useState<Tab>(first);
  const [query, setQuery] = useState("");
  const [licenses, setLicenses] = useState(false);
  const [writing, setWriting] = useState(false);
  /** Aramadan seçilen ayar; sekmesi açılınca satırına gidilir. */
  const [wanted, setWanted] = useState<{ label: string }>();
  const body = useRef<HTMLElement>(null);
  const wants = fold(query.trim());
  // Menüde üç nokta "pencere açar" demektir; ayar listesinde yazılmaz.
  const nameOf = (key: MessageKey) => t(key).replace("…", "");
  const has = (key: MessageKey) => fold(t(key)).includes(wants);
  const tabs = TABS.filter(({ id }) => id !== "spaces" || (spaces && abilities.spacesEdit)).map((each) => ({ ...each, found: wants ? each.contents.filter((key) => has(key) && (key !== "own.look" || appearance.onEverywhere)) : [] })).filter(({ label, found }) => !wants || has(label) || found.length);
  const shown = tabs.some(({ id }) => id === tab) ? tab : (tabs[0]?.id ?? tab);
  const active = TABS.find(({ id }) => id === shown)!;
  // Yeni sekme baştan başlar; öncekinin kaydırıldığı yerde kalmaz.
  const { narrow } = useDevice();
  useEffect(() => {
    body.current!.scrollTop = 0;
    // Telefonda bölümler yan yana dizilir; seçileni görünür kalsın.
    if (narrow) body.current!.parentElement!.querySelector("nav [aria-current]")?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [shown, narrow]);
  useEffect(() => {
    if (!wanted) return;
    // Adı taşıyan en içteki öğe; satırıyla birlikte ortaya gelir.
    const name = [...body.current!.querySelectorAll<HTMLElement>("li span, h3, label, dt")].findLast((each) => each.textContent?.trim() === wanted.label);
    const row = name?.closest<HTMLElement>("li, label, dl > div") ?? name;
    if (!row) return;
    row.scrollIntoView({ block: "center" });
    row.dataset.found = "";
    (row instanceof HTMLLabelElement ? row.control : row.querySelector<HTMLElement>("input:checked, input, select, button, textarea"))?.focus({ preventScroll: true });
    const timer = setTimeout(() => delete row.dataset.found, 1800);
    return () => {
      clearTimeout(timer);
      delete row.dataset.found;
    };
  }, [wanted]);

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
          {GROUPS.map((group) => {
            const inside = tabs.filter((each) => each.group === group);
            return inside.length > 0 && (
              <Fragment key={group}>
                <h3>{t(`settings.${group}`)}</h3>
              {inside.map(({ id, icon: Icon, label, found }) => (
                <div key={id}>
                  <button type="button" className="row icon-row" aria-current={id === shown ? "page" : undefined} onClick={() => setTab(id)}>
                    <Icon aria-hidden />
                    {t(label)}
                  </button>
                  {found.slice(0, MOST_FOUND).map((key) => (
                    <button
                      key={key}
                      type="button"
                      className="row settings-found"
                      onClick={() => {
                        setTab(id);
                        setWanted({ label: nameOf(key) });
                      }}
                    >
                      <span className="row-title">{nameOf(key)}</span>
                    </button>
                  ))}
                </div>
              ))}
              </Fragment>
            );
          })}
          {tabs.length === 0 && <p role="status">{t("menu.noResults")}</p>}
        </nav>
        <button type="button" className="row icon-row settings-meet" onClick={onMeet}>
          <PlayCircle aria-hidden />
          {t("meet.label")}
        </button>
        {onTryOut && (
          <button type="button" className="row icon-row settings-try" onClick={onTryOut}>
            <BookOpen aria-hidden />
            {t("tryOut.title")}
          </button>
        )}
        <button type="button" className="row icon-row settings-contact" onClick={() => setWriting(true)}>
          <PaperPlaneTilt aria-hidden />
          {t("contact.title")}
        </button>
        <footer>
          {t("settings.version", { version: packageInfo.version })}
          <button type="button" onClick={() => setLicenses(true)}>
            {t("licenses.title")}
          </button>
        </footer>
      </aside>
      <section ref={body}>
        <button type="button" className="icon-button settings-close" aria-label={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
        <h2>{t(active.label)}</h2>
        <Section key={shown}>
          {shown === "spaces" && spaces && abilities.spacesEdit && <SpaceSettings {...spaces} onAccount={() => setTab("profile")} />}
          {shown === "appearance" && <Appearance {...appearance} />}
          {shown === "mascots" && <Mascots {...mascots} />}
          {shown === "pages" && <Pages {...pages} />}
          {shown === "notices" && (abilities.notices ? <Notices {...notices} /> : <PushSettings {...notices} />)}
          {shown === "calendars" && <CalendarList {...calendars} />}
          {shown === "mail" && <MailSettings {...mail} />}
          {shown === "storage" && <Storage {...storage} />}
          {shown === "voice" && <VoiceSettings {...voice} />}
          {shown === "assistant" && <AssistantSettings {...assistant} />}
          {shown === "share" && <ShareSettings />}
          {shown === "mcp" && <ConnectedApps {...mcp} />}
          {shown === "updates" && <UpdateSettings {...updates} />}
          {shown === "backup" && <Backup {...backup} />}
          {shown === "profile" && <ProfileSettings {...profile} onContact={() => setWriting(true)} />}
          {shown === "shortcuts" && <ShortcutList {...shortcutProps} />}
        </Section>
      </section>
      {writing && <Contact onWrite={onWrite} onClose={() => setWriting(false)} />}
      {licenses && <Licenses onClose={() => setLicenses(false)} />}
    </Layer>
  );
}
