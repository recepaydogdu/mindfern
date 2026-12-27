import { useContext, useEffect, useState } from "react";
import { LanguageContext, useTranslate } from "../i18n";
import type { Account, Cloud, CloudState, Device } from "../store/backend";
import { SettingRow } from "../ui/Controls";

/** Mac'te: web'deki hesaba bağlanma ve çıkış. Bağlanmak hiçbir not göndermez. */
export function AppAccount({ cloud }: { cloud: Cloud }) {
  const t = useTranslate();
  const [now, setNow] = useState<CloudState>();
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const stop = cloud.watch(setNow);
    // Oturum web'den kapatılmış olabilir.
    void cloud.check().catch(() => {});
    return stop;
  }, [cloud]);
  // Yanıt gelene kadar düğme basılmaz.
  const { state, email, code } = now ?? { state: "off", email: null, code: null };
  const connect = () => {
    setOffline(!navigator.onLine);
    if (navigator.onLine) void cloud.connect({ done: t("cloud.done"), failed: t("cloud.failed") }).catch(() => {});
  };
  const leave = () => {
    setBusy(true);
    void cloud.leave().catch(() => {}).finally(() => setBusy(false));
  };
  const problem = offline && state !== "waiting" ? "offline" : now?.problem;
  const [label, help]: [string, string] =
    state === "waiting" ? [t("cloud.waiting", { code: code ?? "" }), t("cloud.waiting.help")]
    : state === "on" ? [t("account.signedIn"), t("cloud.on.help", { email: email ?? "" })]
    : state === "out" ? [t("cloud.out"), t("cloud.out.help", { email: email ?? "" })]
    : [t("cloud.off"), t("cloud.connect.help")];
  return (
    <>
      <h3 className="settings-group">{t("cloud.title")}</h3>
      <ul className="settings-list" aria-live="polite">
        <SettingRow label={label} help={help}>
          {(id) => (
            <>
              {(state === "off" || state === "out") && (
                <button type="button" className="button" aria-describedby={id} disabled={busy || !now} onClick={connect}>
                  {t(state === "out" ? "cloud.again" : "cloud.connect")}
                </button>
              )}
              {state === "waiting" && (
                <button type="button" className="button" aria-describedby={id} onClick={() => void cloud.stop().catch(() => {})}>
                  {t("cloud.cancel")}
                </button>
              )}
              {(state === "on" || state === "out") && (
                <button type="button" className="button" aria-describedby={id} disabled={busy} onClick={leave}>
                  {t("account.signOut")}
                </button>
              )}
            </>
          )}
        </SettingRow>
      </ul>
      {problem && (
        <p role="alert" className="problem">
          {t(`cloud.problem.${problem}`)}
        </p>
      )}
    </>
  );
}

/** Web'de: bu hesaba bağlı bilgisayarlar. Bağlı olan yoksa satır da yoktur. */
export function Devices({ account }: { account: Account }) {
  const t = useTranslate();
  const language = useContext(LanguageContext);
  const [list, setList] = useState<Device[]>([]);
  const [state, setState] = useState<"busy" | "failed">();
  useEffect(() => {
    let on = true;
    account.devices().then((list) => on && setList(list), () => on && setState("failed"));
    return () => void (on = false);
  }, [account]);
  const leave = (id: string) => {
    setState("busy");
    account.leaveDevice(id).then((left) => (setList(left), setState(undefined)), () => setState("failed"));
  };
  return (
    <>
      {list.map(({ id, name, made }) => {
        const date = new Date(made).toLocaleDateString(language, { day: "numeric", month: "long", year: "numeric" });
        return (
          <SettingRow key={id} label={t("devices.title")} help={t("devices.made", { name, date })}>
            {() => (
              <button type="button" className="button" aria-label={t("devices.leave.label", { name, date })} disabled={state === "busy"} onClick={() => leave(id)}>
                {t("devices.leave")}
              </button>
            )}
          </SettingRow>
        );
      })}
      {state === "failed" && (
        <li role="alert" className="problem">
          {t("devices.failed")}
        </li>
      )}
    </>
  );
}
