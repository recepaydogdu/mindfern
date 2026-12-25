import { useState, useSyncExternalStore } from "react";
import { formatSize } from "../editor/media";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { Confirm } from "../ui/Confirm";
import { Select, SettingRow } from "../ui/Controls";
import { LANGUAGES } from "../voice/languages";
import type { Speech } from "../voice/speech";

export const VOICE_KEYS: MessageKey[] = ["speech.language", "speech.model"];

export interface VoiceSettingsProps {
  language: Language;
  speech: Speech;
  /** Boşsa dil sesten anlaşılır. */
  spoken: string;
  onSpoken: (code: string) => void;
}

export function VoiceSettings({ language, speech, spoken, onSpoken }: VoiceSettingsProps) {
  const t = useTranslate();
  useSyncExternalStore(speech.subscribe, () => speech.version, () => speech.version);
  const [asking, setAsking] = useState<"load" | "remove">();
  const [problem, setProblem] = useState(false);
  const names = new Intl.DisplayNames(language, { type: "language" });
  const choices = LANGUAGES.map((code) => ({ value: code as string, label: names.of(code) ?? code })).sort((a, b) => a.label.localeCompare(b.label, language));
  const size = formatSize(speech.size, language);
  const { ready, loading } = speech;
  return (
    <>
      <ul className="settings-list">
        <SettingRow label={t("speech.language")} help={t("speech.language.help")}>
          {(id) => <Select labelId={id} value={spoken} options={[{ value: "", label: t("speech.language.auto") }, ...choices]} onChange={onSpoken} />}
        </SettingRow>
        <SettingRow label={t("speech.model")} help={ready ? t("speech.model.ready", { size }) : t("speech.model.help", { size })}>
          {() =>
            loading !== undefined ? (
              <>
                <span role="status">{t("speech.loading", { percent: String(loading) })}</span>
                <button type="button" className="button" onClick={() => speech.stop()}>
                  {t("speech.stop")}
                </button>
              </>
            ) : ready ? (
              <button type="button" className="button" disabled={!!speech.job} onClick={() => setAsking("remove")}>
                {t("speech.remove")}
              </button>
            ) : (
              ready === false && (
                <button type="button" className="button" onClick={() => setAsking("load")}>
                  {t("speech.download")}
                </button>
              )
            )
          }
        </SettingRow>
      </ul>
      <p className="calendar-note">{t("speech.private")}</p>
      {speech.loadProblem && (
        <p role="alert" className="problem">
          {t(`speech.${speech.loadProblem}`)}
        </p>
      )}
      {problem && (
        <p role="alert" className="problem">
          {t("speech.removeFailed")}
        </p>
      )}
      {asking === "load" && <Confirm title={t("speech.ask")} body={t("speech.askBody", { size })} action={t("speech.download")} onConfirm={() => void speech.load()} onClose={() => setAsking(undefined)} />}
      {asking === "remove" && (
        <Confirm
          title={t("speech.removeAsk")}
          body={t("speech.removeBody", { size })}
          action={t("speech.remove")}
          onConfirm={() =>
            void speech.remove().then(
              () => setProblem(false),
              () => setProblem(true),
            )
          }
          onClose={() => setAsking(undefined)}
        />
      )}
    </>
  );
}
