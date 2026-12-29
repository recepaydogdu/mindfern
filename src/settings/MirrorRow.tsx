import { useState } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { clockTag, hourStyle } from "../i18n/region";
import type { MirrorControl } from "../mirror/useMirror";
import { SettingRow } from "../ui/Controls";

export const MIRROR_KEYS: MessageKey[] = ["mirror.title"];

/** Notların düz Markdown kopyasını tutan, iki yönlü eşlenen klasör. */
export function MirrorRow({ mirror, language }: { mirror: MirrorControl; language: Language }) {
  const t = useTranslate();
  const [bad, setBad] = useState(false);
  const [busy, setBusy] = useState(false);
  const { folder, problem, stopped, last } = mirror;
  const choose = async () => {
    setBad(false);
    setBusy(true);
    try {
      setBad(!(await mirror.choose(t("storage.pick"))));
    } catch (error) {
      console.error("Ayna klasörü seçilemedi", error);
      setBad(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <ul className="settings-list" aria-busy={busy}>
        <SettingRow label={t("mirror.title")} help={folder ?? t("mirror.help")}>
          {() =>
            folder ? (
              <>
                <button type="button" className="button" onClick={mirror.reveal}>{t("storage.open")}</button>
                <button type="button" className="button" onClick={mirror.stop}>{t("mirror.stop")}</button>
              </>
            ) : (
              <button type="button" className="button" disabled={busy} onClick={() => void choose()}>{t("mirror.choose")}</button>
            )
          }
        </SettingRow>
      </ul>
      {folder && !problem && last && <p role="status" className="settings-about">{t("mirror.last", { time: new Date(last).toLocaleTimeString(clockTag(language), { hour: hourStyle(clockTag(language)), minute: "2-digit" }) })}</p>}
      {(problem || bad) && <p role="alert" className="problem">{t(bad ? "mirror.unfit" : problem!)}</p>}
      {folder && stopped && <button type="button" className="button" onClick={mirror.rewrite}>{t("mirror.rewrite")}</button>}
    </>
  );
}
