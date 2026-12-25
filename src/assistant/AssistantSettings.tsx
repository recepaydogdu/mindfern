import "../mcp/mcp.css";
import "./assistant.css";
import { CheckCircle } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { formatSize } from "../editor/media";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { type Access, ASSISTANT, type Group, GROUPS, type Level, LEVELS, levelsOf, presetOf, PRESETS, type Preset } from "../mcp/access";
import type { backend, Target } from "../store/backend";
import { Confirm } from "../ui/Confirm";
import { Select, SettingRow, Switch } from "../ui/Controls";
import { PLAIN_TYPING } from "../ui/plain";
import { asProblem, type Problem } from "./chat";
import type { LocalModels } from "./models";
import { bestModel, serviceOf } from "./services";
import { type AssistantSettings as Choices, canUse, CLOUDS, type Kind } from "./settings";
import { Connect, kindName, Where } from "./Where";

export const ASSISTANT_KEYS: MessageKey[] = ["assistant.where", "assistant.instruction", "assistant.notes", "assistant.rights", "assistant.commands"];

export interface AssistantSettingsProps {
  language: Language;
  settings: Choices;
  onSettings: (change: Partial<Choices>) => void;
  machine: Pick<(typeof backend)["assistant"], "models" | "hasKey" | "setKey">;
  models: LocalModels;
  access: Access;
  onAccess: (access: Access) => void;
  /** Saklanan sohbet sayısı. */
  chats: number;
  onForget: () => void;
  /** Bağlantıyı tarayıcıda açar. */
  onUrl: (url: string) => void;
  /** Ayarları kapatıp soru kutusuna götürür. */
  onAsk: () => void;
  /** Kendiliğinden çalışanlar ve eklentiler. */
  children?: ReactNode;
}

export function AssistantSettings({ language, settings, onSettings, machine, models, access, onAccess, chats, onForget, onUrl, onAsk, children }: AssistantSettingsProps) {
  const t = useTranslate();
  const [open, setOpen] = useState(settings.kind);
  const detail = useRef<HTMLDivElement>(null);
  const levels = levelsOf(access, ASSISTANT);
  const change = (next: Partial<Record<Group, Level>>) => onAccess({ ...access, apps: { ...access.apps, [ASSISTANT]: { name: "", levels: { ...access.apps[ASSISTANT]?.levels, ...next } } } });
  const preset = presetOf(levels);
  const [asking, setAsking] = useState(false);
  return (
    <>
      <p className="calendar-note">{t("assistant.about")}</p>
      <h3 className="settings-group">{t("assistant.where")}</h3>
      <Where
        settings={settings}
        open={open}
        onOpen={(next) => {
          setOpen(next);
          // Ayrıntı kartların altında açılır; ekranın dışında kalırsa bir şey olmamış gibi durur.
          setTimeout(() => detail.current?.scrollIntoView?.({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }), 250);
          if (canUse(settings, next)) onSettings({ kind: next });
        }}
      />
      <div ref={detail}>
        {open && <p className="calendar-note">{t(CLOUDS.includes(open) ? "assistant.where.cloud" : open === "address" ? "assistant.where.address" : "assistant.where.local")}</p>}
        {open === "local" ? (
          <LocalChoice language={language} models={models} size={settings.kind === "local" ? settings.size : ""} onSize={(size) => onSettings(size ? { size, kind: "local" } : { size })} />
        ) : (
          open && <Service key={open} kind={open} settings={settings} onSettings={onSettings} machine={machine} onUrl={onUrl} onAsk={onAsk} />
        )}
      </div>

      <h3 className="settings-group">{t("assistant.instruction")}</h3>
      <Instruction value={settings.instruction} onChange={(instruction) => onSettings({ instruction })} />
      <ul className="settings-list">
        <SettingRow label={t("assistant.notes")} help={t("assistant.notes.help")}>
          {(id) => <Switch labelId={id} on={settings.notes} onChange={(notes) => onSettings({ notes })} />}
        </SettingRow>
        <SettingRow label={t("assistant.chats")} help={t("assistant.chats.help", { count: chats.toLocaleString(language) })}>
          {() => (
            <button type="button" className="button danger" disabled={!chats} onClick={() => setAsking(true)}>
              {t("assistant.chats.remove")}
            </button>
          )}
        </SettingRow>
      </ul>
      {asking && <Confirm danger title={t("assistant.chats.ask")} body={t("assistant.chats.body", { count: chats.toLocaleString(language) })} action={t("assistant.chats.remove")} onConfirm={onForget} onClose={() => setAsking(false)} />}
      {settings.notes && (
        <>
          <h3 className="settings-group">{t("assistant.rights")}</h3>
          <p className="calendar-note">{t("assistant.rights.help")}</p>
          <div className="mcp-presets" role="group" aria-label={t("mcp.presets")}>
            {(Object.keys(PRESETS) as Preset[]).map((name) => (
              <button key={name} type="button" className="button" aria-pressed={preset === name} onClick={() => change(PRESETS[name])}>
                {t(`mcp.preset.${name}`)}
              </button>
            ))}
          </div>
          <details className="mcp-more">
            <summary>{t("assistant.rights.each")}</summary>
            <ul className="settings-list">
              {GROUPS.map((group) => (
                <SettingRow key={group} label={t(`mcp.group.${group}`)} help={t(`mcp.group.${group}.help`)}>
                  {(id) => (
                    <Select<Level>
                      labelId={id}
                      value={levels[group]}
                      // Kalıcı silme her seferinde sorulur.
                      options={LEVELS.filter((level) => group !== "erase" || level !== "always").map((value) => ({ value, label: t(`mcp.level.${value}`) }))}
                      onChange={(level) => change({ [group]: level })}
                    />
                  )}
                </SettingRow>
              ))}
            </ul>
          </details>
        </>
      )}
      {children}
      <h3 className="settings-group">{t("assistant.commands")}</h3>
      {settings.commands.length === 0 ? (
        <p className="calendar-note">{t("assistant.commands.none")}</p>
      ) : (
        <ul className="settings-list">
          {settings.commands.map(({ id, name, prompt }) => (
            <SettingRow key={id} label={name} help={prompt}>
              {() => (
                <button type="button" className="button" aria-label={t("assistant.commands.removeNamed", { name })} onClick={() => onSettings({ commands: settings.commands.filter((each) => each.id !== id) })}>
                  {t("assistant.commands.remove")}
                </button>
              )}
            </SettingRow>
          ))}
        </ul>
      )}
    </>
  );
}

function Instruction({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const t = useTranslate();
  const [text, setText] = useState(value);
  return (
    <textarea
      className="field assistant-instruction"
      data-app-undo
      rows={3}
      maxLength={2000}
      aria-label={t("assistant.instruction")}
      placeholder={t("assistant.instruction.example")}
      value={text}
      onChange={({ target }) => {
        setText(target.value);
        onChange(target.value);
      }}
    />
  );
}

function LocalChoice({ language, models, size, onSize }: { language: Language; models: LocalModels; size: string; onSize: (size: string) => void }) {
  const t = useTranslate();
  useSyncExternalStore(models.subscribe, () => models.version, () => models.version);
  const [asking, setAsking] = useState<{ id: string; what: "load" | "remove" }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => void models.look().catch((error) => console.error("Modeller okunamadı", error)), [models]);
  const { list = [], loading, problem } = models;
  const load = (id: string) =>
    void models.load(id).then((ready) => {
      if (ready) onSize(id);
    });
  const asked = list.find(({ id }) => id === asking?.id);
  return (
    <>
      <ul className="settings-list">
        {list.map(({ id, size: bytes, ready, part, fits, needs, memory }) => {
          const name = t(`assistant.size.${id}`);
          return (
            <SettingRow key={id} label={`${name} · ${formatSize(bytes, language)}`} help={<>{t(`assistant.size.${id}.help`)} {t(fits ? "assistant.fits" : "assistant.heavy")}<Memory needs={needs} memory={memory} fits={fits} language={language} /></>}>
              {() =>
                loading?.id === id ? (
                  <>
                    <span role="status">{t("speech.loading", { percent: String(loading.percent) })}</span>
                    <button type="button" className="button" onClick={models.stop}>
                      {t("speech.stop")}
                    </button>
                  </>
                ) : ready ? (
                  <>
                    <button type="button" className="button" aria-label={`${t("speech.remove")}: ${name}`} onClick={() => setAsking({ id, what: "remove" })}>
                      {t("speech.remove")}
                    </button>
                    <button type="button" className="button" aria-pressed={size === id} aria-label={`${t("assistant.use")}: ${name}`} onClick={() => onSize(id)}>
                      {t(size === id ? "assistant.used" : "assistant.use")}
                    </button>
                  </>
                ) : (
                  <button type="button" className="button" disabled={!!loading} aria-label={`${t("speech.download")}: ${name}`} onClick={() => setAsking({ id, what: "load" })}>
                    {t(part ? "assistant.resume" : "speech.download")}
                  </button>
                )
              }
            </SettingRow>
          );
        })}
      </ul>
      <p className="calendar-note">{t("assistant.localNote")}</p>
      {problem && (
        <p role="alert" className="problem">
          {t(problem === "slow" ? "assistant.loadFailed" : `assistant.problem.${problem}`)}
        </p>
      )}
      {failed && (
        <p role="alert" className="problem">
          {t("speech.removeFailed")}
        </p>
      )}
      {asking && asked && (
        <Confirm
          title={t(asking.what === "load" ? "assistant.loadAsk" : "assistant.removeAsk", { name: t(`assistant.size.${asked.id}`) })}
          body={t(asking.what === "load" ? "assistant.loadBody" : "speech.removeBody", { size: formatSize(asked.size, language) })}
          action={t(asking.what === "load" ? "speech.download" : "speech.remove")}
          onConfirm={() => {
            if (asking.what === "load") return load(asking.id);
            void models.remove(asking.id).then(
              () => {
                setFailed(false);
                if (size === asking.id) onSize("");
              },
              () => setFailed(true),
            );
          }}
          onClose={() => setAsking(undefined)}
        />
      )}
    </>
  );
}

/** Bilgisayarın belleği çubuğun tamamıdır; dolu yer modelin çalışırken kapladığı kadardır. */
function Memory({ needs, memory, fits, language }: { needs: number; memory: number; fits: boolean; language: Language }) {
  const t = useTranslate();
  if (!needs || !memory) return null;
  const gb = (bytes: number, base: number) => (bytes / base).toLocaleString(language, { maximumFractionDigits: 1 });
  return (
    <span className="memory" data-heavy={!fits || undefined}>
      <span className="memory-bar" aria-hidden>
        <i style={{ width: `${Math.min(100, (needs / memory) * 100)}%` }} />
      </span>
      {/* Bilgisayarın belleği 1024'lü birimle söylenir. */}
      {t("assistant.memory", { needs: gb(needs, 1e9), memory: gb(memory, 1024 ** 3) })}
    </span>
  );
}

interface ServiceProps {
  kind: Kind;
  settings: Choices;
  onSettings: (change: Partial<Choices>) => void;
  machine: AssistantSettingsProps["machine"];
  onUrl: (url: string) => void;
  onAsk: () => void;
}

/** Bilgisayardaki başka bir program, kendi yazılan adres ya da anahtarlı hizmet. */
function Service({ kind, settings, onSettings, machine, onUrl, onAsk }: ServiceProps) {
  const t = useTranslate();
  const [url, setUrl] = useState(settings.url);
  const [key, setKey] = useState("");
  const [has, setHas] = useState<boolean>();
  const [names, setNames] = useState<string[]>();
  const [problem, setProblem] = useState<Problem>();
  const [asked, setAsked] = useState(0);
  const [trying, setTrying] = useState(false);
  /** Az önce bağlandı. */
  const [fresh, setFresh] = useState(false);
  const service = serviceOf(kind);
  const cloud = CLOUDS.includes(kind);
  const withKey = cloud || kind === "address";
  const target: Target = { kind, url: settings.url, size: "" };
  const model = settings.models[kind] ?? "";
  const choose = (name: string) => onSettings({ kind, models: { ...settings.models, [kind]: name } });

  useEffect(() => {
    let current = true;
    setProblem(undefined);
    setNames(undefined);
    const run = async () => {
      if (kind === "address" && !settings.url) return;
      const known = withKey && (await machine.hasKey(target));
      if (!current) return;
      setHas(known);
      if (cloud && !known) return;
      const found = await machine.models(target);
      if (!current) return;
      setNames([...found].sort((a, b) => a.localeCompare(b)));
    };
    run().catch((error) => current && setProblem(asProblem(error).problem));
    return () => void (current = false);
    // Hedef, aşağıdaki değerlerden oluşur.
  }, [kind, settings.url, asked]);

  const saveKey = async (value: string) => {
    setFresh(false);
    try {
      await machine.setKey(target, value);
      setKey("");
      if (!value && cloud) {
        // Anahtarı olmayan hizmet panelde kurulu görünmesin.
        const { [kind]: _, ...rest } = settings.models;
        onSettings({ models: rest });
      }
      setAsked(asked + 1);
    } catch (error) {
      console.error("Anahtar saklanamadı", asProblem(error).problem);
      setProblem(asProblem(error).problem);
    }
  };
  /** Anahtarı dener; kabul edilmeyen anahtar saklanmaz. */
  const connect = async (value: string): Promise<boolean> => {
    setTrying(true);
    setProblem(undefined);
    try {
      await machine.setKey(target, value);
      const found = await machine.models(target);
      setHas(true);
      setNames([...found].sort((a, b) => a.localeCompare(b)));
      const best = model && found.includes(model) ? model : service && bestModel(service, found);
      if (best) choose(best);
      setFresh(!!best);
      return true;
    } catch (error) {
      const { problem } = asProblem(error);
      setProblem(problem);
      await machine.setKey(target, "").catch(() => {});
      return false;
    } finally {
      setTrying(false);
    }
  };
  const options = names && !names.includes(model) && model ? [model, ...names] : (names ?? (model ? [model] : []));
  if (service && has === undefined && !problem) return null;
  if (service && !has)
    return (
      <Connect service={service} trying={trying} onUrl={onUrl} onKey={connect}>
        {problem && (
          <p role="alert" className="problem">
            {t(problem === "key" ? "assistant.keyRefused" : `assistant.problem.${problem}`)}
          </p>
        )}
      </Connect>
    );
  return (
    <>
      {fresh && service && (
        <div className="connect-ready" role="status">
          <CheckCircle weight="fill" aria-hidden />
          <span>{t("assistant.connected", { name: kindName(kind, t) })}</span>
          <button type="button" className="button-main" onClick={onAsk}>
            {t("assistant.askNow")}
          </button>
        </div>
      )}
      <ul className="settings-list">
        {kind === "address" && (
          <SettingRow label={t("assistant.address")} help={t("assistant.address.help")}>
            {(id) => (
              <form
                className="assistant-key"
                onSubmit={(event) => {
                  event.preventDefault();
                  onSettings({ url: url.trim() });
                  setAsked(asked + 1);
                }}
              >
                <input className="field settings-field" aria-labelledby={id} {...PLAIN_TYPING} placeholder="https://" value={url} onChange={({ target }) => setUrl(target.value)} />
                <button type="submit" className="button" disabled={!url.trim() || url.trim() === settings.url}>
                  {t("assistant.save")}
                </button>
              </form>
            )}
          </SettingRow>
        )}
        {withKey && (kind !== "address" || settings.url) && (
          <SettingRow label={t("assistant.key")} help={t(has ? "assistant.key.saved" : kind === "address" ? "assistant.key.maybe" : "assistant.key.help")}>
            {(id) =>
              has ? (
                <button type="button" className="button" onClick={() => void saveKey("")}>
                  {t("assistant.key.remove")}
                </button>
              ) : (
                <form
                  className="assistant-key"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveKey(key);
                  }}
                >
                  <input type="password" className="field settings-field" aria-labelledby={id} autoComplete="off" value={key} onChange={({ target }) => setKey(target.value)} />
                  <button type="submit" className="button" disabled={!key.trim()}>
                    {t("assistant.save")}
                  </button>
                </form>
              )
            }
          </SettingRow>
        )}
        {(names || model) && (
          <SettingRow label={t("assistant.model")} help={names?.length === 0 ? t("assistant.noModels") : undefined}>
            {(id) => <Select labelId={id} value={model} options={[...(model ? [] : [{ value: "", label: t("assistant.choose") }]), ...options.map((name) => ({ value: name, label: name }))]} onChange={(name) => name && choose(name)} />}
          </SettingRow>
        )}
      </ul>
      {problem && (
        <div className="assistant-trouble">
          <p role="alert" className="problem">
            {t(`assistant.problem.${problem}`)}
          </p>
          <button type="button" className="button" onClick={() => setAsked(asked + 1)}>
            {t("assistant.retry")}
          </button>
        </div>
      )}
    </>
  );
}
