import "../mcp/mcp.css";
import { Fragment, useEffect, useState } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { type Access, ASSISTANT, changeApp, type Group, GROUPS, type Level, type Levels, LEVELS, levelsOf, presetOf, PRESETS, type Preset } from "../mcp/access";
import type { Gate } from "../mcp/gate";
import type { AppLink, system } from "../shell/system";
import { Confirm } from "../ui/Confirm";
import { Select, SettingRow, Switch } from "../ui/Controls";
import { timeAgo } from "../ui/time";

export const MCP_KEYS: MessageKey[] = ["mcp.on", "mcp.apps", "mcp.file", "mcp.copy", "mcp.everyApp", ...GROUPS.map((group): MessageKey => `mcp.group.${group}`), "mcp.work"];
const PRESET_NAMES = Object.keys(PRESETS) as Preset[];
const MOST_SHOWN = 30;

interface RightsProps {
  label: string;
  levels: Levels;
  /** Tek uygulamanın izinleriyse kendi seçtikleri ve genel ayar. */
  own?: Partial<Levels>;
  all?: Levels;
  onChange: (levels: Partial<Levels>) => void;
}

/** Hazır izin düğmeleri ve her izin grubunun seçimi. */
function Rights({ label, levels, own, all, onChange }: RightsProps) {
  const t = useTranslate();
  const [erasing, setErasing] = useState(false);
  const preset = presetOf(levels);
  const change = (group: Group, level: Level | "") => {
    const { [group]: _, ...rest } = own ?? levels;
    onChange(level ? { ...rest, [group]: level } : rest);
  };
  return (
    <>
      <div className="mcp-presets" role="group" aria-label={label}>
        {PRESET_NAMES.map((name) => (
          <button key={name} type="button" className="button" aria-pressed={preset === name} onClick={() => onChange(PRESETS[name])}>
            {t(`mcp.preset.${name}`)}
          </button>
        ))}
      </div>
      <ul className="settings-list">
        {GROUPS.map((group) => (
          <SettingRow key={group} label={t(`mcp.group.${group}`)} help={t(`mcp.group.${group}.help`)}>
            {(id) => (
              <Select<Level | "">
                labelId={id}
                value={own ? (own[group] ?? "") : levels[group]}
                options={[...(all ? [{ value: "" as const, label: t("mcp.level.same", { level: t(`mcp.level.${all[group]}`) }) }] : []), ...LEVELS.map((value) => ({ value, label: t(`mcp.level.${value}`) }))]}
                onChange={(level) => (group === "erase" && level === "always" ? setErasing(true) : change(group, level))}
              />
            )}
          </SettingRow>
        ))}
      </ul>
      {erasing && <Confirm danger title={t("mcp.eraseAsk")} body={t("mcp.eraseBody")} action={t("mcp.eraseAllow")} onConfirm={() => change("erase", "always")} onClose={() => setErasing(false)} />}
    </>
  );
}

export interface ConnectedAppsProps {
  language: Language;
  mcp: (typeof system)["mcp"];
  gate: Gate;
  access: Access;
  onAccess: (access: Access) => void;
  onOpenPage: (id: string) => void;
  /** Birden çok alan varsa her birinin adı ve izni. */
  seen?: { id: string; name: string; here: boolean; seen: boolean | undefined; onSeen: (on: boolean) => void }[];
  onUrl: (url: string) => void;
  onCopy: (text: string, done: string) => void;
}

export function ConnectedApps({ language, mcp, gate, access, onAccess, seen: spaces, onOpenPage, onUrl, onCopy }: ConnectedAppsProps) {
  const t = useTranslate();
  const [links, setLinks] = useState<AppLink[]>();
  const [adding, setAdding] = useState<AppLink>();
  const [removing, setRemoving] = useState<AppLink>();
  const [undoing, setUndoing] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [told, setTold] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** İzinleri satırının altında açık duran uygulama. */
  const [open, setOpen] = useState<string>();

  const load = () =>
    mcp.apps().then(setLinks, (error) => {
      console.error("Uygulamalar okunamadı", error);
      setLinks([]);
      setProblem(t("mcp.problem.list"));
    });
  // Claude'daki onay bu pencerenin dışında verilir; geri dönünce durum yenilenir.
  useEffect(() => {
    void load();
    const again = () => {
      setTold(undefined);
      void load();
    };
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [mcp]);

  const work = async (job: () => Promise<string | undefined>) => {
    setBusy(true);
    setProblem(undefined);
    setTold(undefined);
    try {
      setTold(await job());
    } catch (error) {
      console.error("Bağlantı değişmedi", error);
      const kind = (error as { kind?: string } | null)?.kind;
      setProblem(t(kind === "broken" || kind === "denied" || kind === "changed" || kind === "missing" ? `mcp.problem.${kind}` : "mcp.problem.other"));
    } finally {
      setBusy(false);
      await load();
    }
  };
  // İlk bağlantı ana anahtarı da açar; yoksa bağlanan uygulama hiçbir şey göremez.
  const turnOn = () => access.on || onAccess({ ...access, on: true });
  const rejoin = (app: Pick<AppLink, "id" | "name">) => onAccess({ ...(access.apps[app.id]?.cut ? changeApp(access, app.id, app.name, { cut: false }) : access), on: true });
  const connect = (app: AppLink) =>
    work(async () => {
      await mcp.connect(app.id);
      rejoin(app);
      return t(app.file === null ? "mcp.finishInClaude" : "mcp.connected", { app: app.name });
    });

  const near = links?.filter(({ installed, status }) => installed || status !== "off") ?? [];
  const far = links?.filter((link) => !near.includes(link)) ?? [];
  // Bağlantı bilgisi elle yapıştırılan uygulama listede yoktur; o da izin alabilmeli ve kesilebilmeli.
  const others = links ? Object.entries(access.apps).filter(([id]) => id !== ASSISTANT && !links.some((link) => link.id === id)) : [];

  /** Bağlı uygulamanın düğmeleri: izinleri ve bağlantıyı kesme. */
  const controls = (app: AppLink) => (
    <>
      <button type="button" className="button" aria-expanded={open === app.id} aria-label={t("mcp.rightsNamed", { app: app.name })} onClick={() => setOpen(open === app.id ? undefined : app.id)}>
        {t("mcp.rights")}
      </button>
      <button type="button" className="button" disabled={busy} aria-label={t("mcp.disconnectNamed", { app: app.name })} onClick={() => setRemoving(app)}>
        {t("mcp.disconnect")}
      </button>
    </>
  );

  const row = (app: AppLink) => {
    const { seen, cut, levels: own = {} } = access.apps[app.id] ?? {};
    const linked = app.status === "on" || app.status === "stale";
    const joined = linked && !cut;
    const levels = levelsOf(access, app.id);
    const facts = !linked
      ? [app.installed || app.status !== "off" ? t(`mcp.status.${app.status}`) : t("mcp.missing")]
      : cut
        ? [t("mcp.cut")]
        : [t(`mcp.status.${app.status}`), access.on ? t(`mcp.sum.${presetOf(levels) ?? "own"}`) : t("mcp.paused"), seen && t("mcp.seen", { time: timeAgo(seen, language) })];
    return (
      <Fragment key={app.id}>
        <SettingRow label={app.name} help={facts.filter(Boolean).join(" · ")}>
          {() => (
            <>
              {joined && controls(app)}
              {linked && cut && (
                <button type="button" className="button" aria-label={t("mcp.connectNamed", { app: app.name })} onClick={() => rejoin(app)}>
                  {t("mcp.rejoin")}
                </button>
              )}
              {app.installed && (app.status === "off" || (app.status === "stale" && !cut)) && (
                <button type="button" className="button" disabled={busy} aria-label={t("mcp.connectNamed", { app: app.name })} onClick={() => setAdding(app)}>
                  {t(app.status === "stale" ? "mcp.repair" : "mcp.connect")}
                </button>
              )}
              {!app.installed && app.status === "off" && app.download && (
                <button type="button" className="button" aria-label={t("mcp.getNamed", { app: app.name })} onClick={() => onUrl(app.download)}>
                  {t("mcp.get")}
                </button>
              )}
            </>
          )}
        </SettingRow>
        {joined && open === app.id && (
          <li className="mcp-own">
            <p className="calendar-note">{t("mcp.scope.one", { app: app.name })}</p>
            <Rights label={t("mcp.rightsNamed", { app: app.name })} levels={levels} own={own} all={access.all} onChange={(next) => onAccess(changeApp(access, app.id, app.name, { levels: next }))} />
          </li>
        )}
      </Fragment>
    );
  };

  return (
    <>
      <p className="calendar-note">{t("mcp.help")}</p>
      {spaces ? (
        <>
          <h3 className="settings-group">{t("mcp.spaces")}</h3>
          <p className="calendar-note">{t("mcp.spaces.help")}</p>
          <ul className="settings-list">
            {spaces.map(({ id: space, name, here, seen, onSeen }) => (
              <SettingRow key={space} label={name} help={t(seen === undefined ? "mcp.space.unknown" : `mcp.space.${here ? "open" : "closed"}.${seen ? "on" : "off"}`)}>
                {(id) => seen !== undefined && <Switch labelId={id} on={seen} onChange={onSeen} />}
              </SettingRow>
            ))}
          </ul>
        </>
      ) : (
        <ul className="settings-list">
          <SettingRow label={t("mcp.on")} help={t("mcp.on.help")}>
            {(id) => <Switch labelId={id} on={access.on} onChange={(on) => onAccess({ ...access, on })} />}
          </SettingRow>
        </ul>
      )}
      <h3 className="settings-group">{t("mcp.apps")}</h3>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      <ul className="settings-list">
        {near.map(row)}
        {others.map(([id, { name }]) => row({ id, name: name || id, file: null, installed: true, status: "on", download: "" }))}
        <SettingRow label={t("mcp.file")} help={t("mcp.file.help")}>
          {() => (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                void work(async () => {
                  const name = await mcp.addToFile(t("mcp.fileChoose"));
                  if (name === null) return undefined;
                  turnOn();
                  return t("mcp.fileDone", { name });
                })
              }
            >
              {t("mcp.choose")}
            </button>
          )}
        </SettingRow>
        <SettingRow label={t("mcp.copy")} help={t("mcp.copy.help")}>
          {() => (
            <button type="button" className="button" onClick={() =>
                void work(async () => {
                  onCopy(await mcp.snippet(), t("mcp.copied"));
                  return undefined;
                })
              }>
              {t("mcp.copyButton")}
            </button>
          )}
        </SettingRow>
      </ul>
      {/* Listenin altında durur: pencere öne gelince silinir, düğmeler tıklanırken kaymamalı. */}
      <p role="status" className="calendar-note">
        {told}
      </p>
      {far.length > 0 && (
        <details className="mcp-more">
          <summary>{t("mcp.others", { count: String(far.length) })}</summary>
          <ul className="settings-list">{far.map(row)}</ul>
        </details>
      )}

      <h3 className="settings-group">{t("mcp.everyApp")}</h3>
      <p className="calendar-note">{t("mcp.scope.all")}</p>
      <Rights label={t("mcp.presets")} levels={access.all} onChange={(next) => onAccess({ ...access, all: { ...access.all, ...next } })} />

      <h3 className="settings-group">{t("mcp.work")}</h3>
      {gate.work.length === 0 ? (
        <p className="calendar-note">{t("mcp.noWork")}</p>
      ) : (
        <>
          <ul className="settings-list">
            {gate.work.slice(0, MOST_SHOWN).map(({ id, client, about, time, page, undo, state }) => (
              <SettingRow key={id} label={about.title} help={[client, timeAgo(time, language), state && t(`mcp.${state}`)].filter(Boolean).join(" · ")}>
                {() => (
                  <>
                    {page && !state && (
                      <button type="button" className="button" onClick={() => onOpenPage(page)}>
                        {t("mcp.open")}
                      </button>
                    )}
                    {undo && !state && (
                      <button type="button" className="button" aria-label={`${t("action.undo")}: ${about.title}`} onClick={() => void gate.undo(id)}>
                        {t("action.undo")}
                      </button>
                    )}
                  </>
                )}
              </SettingRow>
            ))}
          </ul>
          <button type="button" className="button" disabled={!gate.work.some(({ undo, state }) => undo && !state)} onClick={() => setUndoing(true)}>
            {t("mcp.undoAll")}
          </button>
        </>
      )}

      {adding && <Confirm title={t("mcp.ask", { app: adding.name })} body={t(adding.file ? "mcp.askBody" : "mcp.askClaude", { app: adding.name, file: adding.file ?? "" })} action={t("mcp.connect")} onConfirm={() => void connect(adding)} onClose={() => setAdding(undefined)} />}
      {removing && (
        <Confirm
          title={t("mcp.removeAsk", { app: removing.name })}
          body={t(removing.file ? "mcp.removeBody" : "mcp.cutBody", { app: removing.name })}
          action={t("mcp.disconnect")}
          onConfirm={() =>
            void work(async () => {
              // Önce erişim kapanır; kayıt silinemese ya da uygulama açık kalsa da notlara ulaşamaz.
              onAccess(changeApp(access, removing.id, removing.name, { cut: true }));
              gate.withdraw(removing.id);
              setOpen(undefined);
              if (removing.file) await mcp.disconnect(removing.id);
              return t("mcp.disconnected", { app: removing.name });
            })
          }
          onClose={() => setRemoving(undefined)}
        />
      )}
      {undoing && (
        <Confirm
          title={t("mcp.undoAllAsk")}
          body={t("mcp.undoAllBody")}
          action={t("mcp.undoAll")}
          onConfirm={() => void gate.undoAll().then(({ done, stuck }) => setTold(t(stuck ? "mcp.undoneSome" : "mcp.undoneAll", { done: String(done), stuck: String(stuck) })))}
          onClose={() => setUndoing(false)}
        />
      )}
    </>
  );
}
