import { useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import { usePush } from "../reminders/push";
import { PushSteps } from "../reminders/PushSteps";
import { push } from "../store/backend";
import { SettingRow, Switch } from "../ui/Controls";
import type { NoticeProps } from "./Notices";

export const PUSH_KEYS: MessageKey[] = ["push.device", "push.names", "push.test"];

/** Web sürümünde Ayarlar > Bildirimler: bu cihaza hatırlatma gelsin mi, kilit ekranında ne yazsın? */
export function PushSettings({ choices, onChoices }: Pick<NoticeProps, "choices" | "onChoices">) {
  const t = useTranslate();
  const info = usePush(push);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<MessageKey>();
  const work = (job: () => Promise<MessageKey | undefined>) => {
    setBusy(true);
    setSaid(undefined);
    job()
      .then(setSaid, (error) => {
        console.error("Bildirim ayarı değiştirilemedi", error);
        setSaid("push.failed");
      })
      .finally(() => setBusy(false));
  };
  const turn = (on: boolean) =>
    work(async () => {
      const { state } = on ? await push!.on() : await push!.off();
      // Bütün bildirimler başka bir yerde kapatılmış olabilir; açan kişi gelmesini bekler.
      if (state === "on" && !choices.on) onChoices({ ...choices, on: true });
      return undefined;
    });
  if (!push || !info) return <p className="calendar-note">{t("push.about")}</p>;
  const { state, names } = info;
  const able = state === "on" || state === "off";
  return (
    <>
      <p className="calendar-note">{t(state === "unsupported" ? "push.unsupported" : state === "closed" ? "push.closed" : "push.about")}</p>
      {(state === "install" || state === "denied") && <PushSteps state={state} />}
      {able && (
        <ul className="settings-list" aria-busy={busy}>
          <SettingRow label={t("push.device")} help={t(state === "on" ? "push.device.on" : "push.device.off")}>
            {(id) => <Switch labelId={id} on={state === "on"} onChange={(on) => !busy && turn(on)} />}
          </SettingRow>
          {state === "on" && (
            <SettingRow label={t("push.names")} help={t("push.names.help")}>
              {(id) => <Switch labelId={id} on={names} onChange={(on) => !busy && work(async () => void (await push!.on(on)))} />}
            </SettingRow>
          )}
          {state === "on" && (
            <SettingRow label={t("push.test")} help={t("push.test.help")}>
              {() => (
                <button type="button" className="button" disabled={busy} onClick={() => work(async () => ((await push!.test()) ? "push.tested" : "push.testFailed"))}>
                  {t("push.send")}
                </button>
              )}
            </SettingRow>
          )}
        </ul>
      )}
      {said && (
        <p role={said === "push.tested" ? "status" : "alert"} className={said === "push.tested" ? undefined : "problem"}>
          {t(said)}
        </p>
      )}
    </>
  );
}
