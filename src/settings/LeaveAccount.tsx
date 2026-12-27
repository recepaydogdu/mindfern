import { useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import type { Account } from "../store/backend";
import { limitOf } from "../store/sync";
import { SettingRow } from "../ui/Controls";
import { Layer } from "../ui/Layer";

interface Props {
  account: Account;
  /** Bütün alanları indirir; son yazılanlar eksikse `false`. */
  onDownload: () => Promise<boolean>;
}
const GOES: MessageKey[] = ["account.delete.notes", "account.delete.files", "account.delete.sessions", "account.delete.devices"];

/** Her şeyi indirme ve hesabı silme; yalnız web'de. */
export function LeaveAccount({ account, onDownload }: Props) {
  const t = useTranslate();
  const [busy, setBusy] = useState<"download" | "delete">();
  const [said, setSaid] = useState<{ text: MessageKey; bad?: boolean }>();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const download = async () => {
    setBusy("download");
    setSaid(undefined);
    setSaid(await onDownload().then((whole) => ({ text: whole ? "account.download.done" : "account.download.partly", bad: !whole }), (error) => ({ text: limitOf(error) ? "account.download.limit" : "account.download.failed", bad: true })));
    setBusy(undefined);
  };
  const remove = async () => {
    setBusy("delete");
    setSaid(undefined);
    // Silinince giriş ekranı açılır.
    await account.remove().catch(() => {
      setSaid({ text: "account.delete.failed", bad: true });
      setBusy(undefined);
    });
  };
  const notice = said && (
    <p role={said.bad ? "alert" : "status"} className={said.bad ? "problem" : undefined}>
      {t(said.text)}
    </p>
  );
  const save = (id?: string) => (
    <button type="button" className="button" aria-describedby={id} disabled={!!busy} onClick={() => void download()}>
      {t(busy === "download" ? "account.download.busy" : "account.download.save")}
    </button>
  );
  const close = () => {
    if (busy) return;
    setStep(0);
    setSaid(undefined);
  };
  return (
    <>
      <h3 className="settings-group">{t("account.data")}</h3>
      <ul className="settings-list">
        <SettingRow label={t("account.download")} help={t("account.download.help")}>
          {save}
        </SettingRow>
        <SettingRow label={t("account.delete")} help={t("account.delete.help")}>
          {(id) => (
            <button type="button" className="button danger" aria-describedby={id} disabled={!!busy} onClick={() => (setSaid(undefined), setStep(1))}>
              {t("account.delete.open")}
            </button>
          )}
        </SettingRow>
      </ul>
      {!step && notice}
      {step === 1 && (
        <Layer role="alertdialog" label={t("account.delete.title")} className="box confirm leave-account" onClose={close}>
          <h2>{t("account.delete.title")}</h2>
          <p>{t("account.delete.body")}</p>
          <ul>
            {GOES.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
          <p>{t("account.delete.stays")}</p>
          <div className="leave-account-save">
            <p>{t("account.delete.first")}</p>
            {save()}
          </div>
          {notice}
          <div className="actions">
            <button type="button" className="button" data-autofocus disabled={!!busy} onClick={close}>
              {t("dialog.cancel")}
            </button>
            <button type="button" className="button danger" disabled={!!busy} onClick={() => (setSaid(undefined), setStep(2))}>
              {t("account.delete.next")}
            </button>
          </div>
        </Layer>
      )}
      {step === 2 && (
        <Layer role="alertdialog" label={t("account.delete.sure")} className="box confirm leave-account" onClose={close}>
          <h2>{t("account.delete.sure")}</h2>
          <p>{t("account.delete.sureBody", { email: account.email ?? "" })}</p>
          {busy && <p role="status">{t("account.delete.busy")}</p>}
          {notice}
          <div className="actions">
            <button type="button" className="button" data-autofocus disabled={!!busy} onClick={close}>
              {t("dialog.cancel")}
            </button>
            <button type="button" className="button danger" disabled={!!busy} onClick={() => void remove()}>
              {t("account.delete.forever")}
            </button>
          </div>
        </Layer>
      )}
    </>
  );
}
