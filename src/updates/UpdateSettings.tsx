import packageInfo from "../../package.json";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { SettingRow, Switch } from "../ui/Controls";
import { changesOf, readChanges } from "./news";
import type { UpdateControl } from "./useUpdates";

export const UPDATE_KEYS: MessageKey[] = ["updates.version", "updates.auto", "updates.past"];
export const RELEASES = "https://github.com/recepaydogdu/mindfern/releases";

export interface UpdateSettingsProps {
  language: Language;
  updates: UpdateControl;
  auto: boolean;
  onAuto: (on: boolean) => void;
  onPast: () => void;
}

export function UpdateSettings({ language, updates: { state, check, load, install }, auto, onAuto, onPast }: UpdateSettingsProps) {
  const t = useTranslate();
  const { found, step, percent, problem } = state;
  const busy = step === "checking" || step === "loading" || step === "installing";
  /** İndirildi, kurulmayı bekliyor. */
  const pending = step === "ready" || step === "installing";
  const now = changesOf(packageInfo.version, language);
  const coming = readChanges(found?.changes, language);
  const list = (lines: string[]) => lines.length > 0 && <ul>{lines.map((line, i) => <li key={i}>{line}</li>)}</ul>;
  return (
    <>
      <ul className="settings-list" aria-busy={busy}>
        <SettingRow label={t("updates.version")} help={<span role="status">{step === "current" ? t("updates.current") : step === "checking" ? t("updates.checking") : found ? t("updates.found", { version: found.version }) : ""}</span>}>
          {() => (
            <>
              <span>{packageInfo.version}</span>
              {/* Kapanan düğme klavye odağını düşürürdü; basılamaz görünür ama yerinde durur. */}
              <button type="button" className="button" aria-disabled={step !== "rest" && step !== "current"} onClick={check}>
                {t("updates.check")}
              </button>
            </>
          )}
        </SettingRow>
        <SettingRow label={t("updates.auto")} help={t("updates.auto.help")}>
          {(id) => <Switch labelId={id} on={auto} onChange={onAuto} />}
        </SettingRow>
        <SettingRow label={t("updates.past")} help={t("updates.past.help")}>
          {() => (
            <button type="button" className="button" onClick={onPast}>
              {t("updates.open")}
            </button>
          )}
        </SettingRow>
      </ul>
      {found && (
        <section className="update-card" aria-labelledby="update-card">
          <h3 id="update-card">{t("updates.new", { version: found.version })}</h3>
          {list(coming)}
          <p>{t(pending ? "updates.ready" : "updates.offer")}</p>
          {step === "loading" && (
            <label className="storage-progress">
              {t("updates.loading")}
              <progress max={100} value={percent} />
            </label>
          )}
          <button type="button" className="button-main" aria-disabled={busy} onClick={pending ? install : load}>
            {t(step === "installing" ? "updates.installing" : step === "loading" ? "updates.loading" : pending ? "updates.install" : "updates.load")}
          </button>
        </section>
      )}
      {problem && (
        <p role="alert" className="problem">
          {t(`updates.problem.${problem}`)}
        </p>
      )}
      {now.length > 0 && (
        <section className="update-news" aria-labelledby="update-news">
          <h3 id="update-news">{t("updates.news", { version: packageInfo.version })}</h3>
          {list(now)}
        </section>
      )}
    </>
  );
}
