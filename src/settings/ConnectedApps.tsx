import "../mcp/mcp.css";
import { useEffect, useState } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { type Access, ASSISTANT, type Group, GROUPS, type Level, LEVELS, levelsOf, presetOf, PRESETS, type Preset } from "../mcp/access";
import type { Gate } from "../mcp/gate";
import type { AppLink, system } from "../shell/system";
import { Confirm } from "../ui/Confirm";
import { Select, SettingRow, Switch } from "../ui/Controls";
import { timeAgo } from "../ui/time";

export const MCP_KEYS: MessageKey[] = ["mcp.on", "mcp.apps", "mcp.file", "mcp.copy", "mcp.rights", ...GROUPS.map((group): MessageKey => `mcp.group.${group}`), "mcp.work"];
const PRESET_NAMES = Object.keys(PRESETS) as Preset[];
const MOST_SHOWN = 30;

export interface ConnectedAppsProps {
  language: Language;
  mcp: (typeof system)["mcp"];
  gate: Gate;
  access: Access;
  onAccess: (access: Access) => void;
  onOpenPage: (id: string) => void;
  onUrl: (url: string) => void;
  onCopy: (text: string, done: string) => void;
}

export function ConnectedApps({ language, mcp, gate, access, onAccess, onOpenPage, onUrl, onCopy }: ConnectedAppsProps) {
  const t = useTranslate();
  const [links, setLinks] = useState<AppLink[]>();
  const [adding, setAdding] = useState<AppLink>();
  const [removing, setRemoving] = useState<AppLink>();
  const [undoing, setUndoing] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [told, setTold] = useState<string>();
  const [busy, setBusy] = useState(false);
  /** İzinleri gösterilen uygulama; boşsa hepsi. */
  const [scope, setScope] = useState("");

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
  const connect = (app: AppLink) =>
    work(async () => {
      await mcp.connect(app.id);
      turnOn();
      return t(app.file === null ? "mcp.finishInClaude" : "mcp.connected", { app: app.name });
    });

  const levels = scope ? levelsOf(access, scope) : access.all;
  const own = access.apps[scope]?.levels ?? {};
  const change = (next: Partial<Record<Group, Level | "">>) => {
    if (!scope) return onAccess({ ...access, all: { ...access.all, ...(next as Partial<Record<Group, Level>>) } });
    const kept = Object.fromEntries(Object.entries({ ...own, ...next }).filter(([, level]) => level)) as Partial<Record<Group, Level>>;
    onAccess({ ...access, apps: { ...access.apps, [scope]: { ...access.apps[scope]!, levels: kept } } });
  };
  const preset = presetOf(levels);
  const known = Object.entries(access.apps).filter(([id]) => id !== ASSISTANT);
  const near = links?.filter(({ installed, status }) => installed || status !== "off") ?? [];
  const far = links?.filter((link) => !near.includes(link)) ?? [];

  const row = (app: AppLink) => {
    const seen = access.apps[app.id]?.seen;
    const last = seen && t("mcp.seen", { time: timeAgo(seen, language) });
    // Uzantıyı Claude'un kendisi kurar ve kaldırır; burada yalnız durumu görünür.
    const inClaude = app.file === null;
    const facts = [t(`mcp.status.${app.status}`), (inClaude || app.status !== "off") && last, inClaude && app.status === "on" && t("mcp.inClaude")].filter(Boolean);
    return (
      <SettingRow key={app.id} label={app.name} help={app.installed || app.status !== "off" ? facts.join(" · ") : t("mcp.missing")}>
        {() => (
          <>
            {!inClaude && (app.status === "on" || app.status === "stale") && (
              <button type="button" className="button" disabled={busy} aria-label={t("mcp.disconnectNamed", { app: app.name })} onClick={() => setRemoving(app)}>
                {t("mcp.disconnect")}
              </button>
            )}
            {app.installed && (app.status === "off" || app.status === "stale") && (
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
    );
  };

  return (
    <>
      <p className="calendar-note">{t("mcp.help")}</p>
      <ul className="settings-list">
        <SettingRow label={t("mcp.on")} help={t("mcp.on.help")}>
          {(id) => <Switch labelId={id} on={access.on} onChange={(on) => onAccess({ ...access, on })} />}
        </SettingRow>
      </ul>
      <h3 className="settings-group">{t("mcp.apps")}</h3>
      <p role="status" className="calendar-note">
        {told}
      </p>
      {problem && (
        <p role="alert" className="problem">
          {problem}
        </p>
      )}
      <ul className="settings-list">
        {near.map(row)}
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
      {far.length > 0 && (
        <details className="mcp-more">
          <summary>{t("mcp.others", { count: String(far.length) })}</summary>
          <ul className="settings-list">{far.map(row)}</ul>
        </details>
      )}

      <h3 className="settings-group">{t("mcp.rights")}</h3>
      <ul className="settings-list">
        {known.length > 0 && (
          <SettingRow label={t("mcp.scope")} help={scope ? t("mcp.scope.one") : t("mcp.scope.all")}>
            {(id) => <Select labelId={id} value={scope} options={[{ value: "", label: t("mcp.everyApp") }, ...known.map(([value, { name }]) => ({ value, label: links?.find((link) => link.id === value)?.name ?? name }))]} onChange={setScope} />}
          </SettingRow>
        )}
      </ul>
      <div className="mcp-presets" role="group" aria-label={t("mcp.presets")}>
        {PRESET_NAMES.map((name) => (
          <button key={name} type="button" className="button" aria-pressed={preset === name} onClick={() => change(PRESETS[name])}>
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
                value={scope ? (own[group] ?? "") : levels[group]}
                options={[...(scope ? [{ value: "" as const, label: t("mcp.level.same", { level: t(`mcp.level.${access.all[group]}`) }) }] : []), ...LEVELS.map((value) => ({ value, label: t(`mcp.level.${value}`) }))]}
                onChange={(level) => (group === "erase" && level === "always" ? setErasing(true) : change({ [group]: level }))}
              />
            )}
          </SettingRow>
        ))}
      </ul>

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
          body={t("mcp.removeBody", { app: removing.name })}
          action={t("mcp.disconnect")}
          onConfirm={() =>
            void work(async () => {
              await mcp.disconnect(removing.id);
              return t("mcp.disconnected", { app: removing.name });
            })
          }
          onClose={() => setRemoving(undefined)}
        />
      )}
      {erasing && <Confirm danger title={t("mcp.eraseAsk")} body={t("mcp.eraseBody")} action={t("mcp.eraseAllow")} onConfirm={() => change({ erase: "always" })} onClose={() => setErasing(false)} />}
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
