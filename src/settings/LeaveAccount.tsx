import { useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import type { Account, Downloaded } from "../store/backend";
import { limitOf } from "../store/sync";
import { errorKind } from "../store/types";
import { SettingRow } from "../ui/Controls";
import { Layer } from "../ui/Layer";

interface Props {
  account: Account;
  /** Bütün alanları indirir; indirilene girmeyenleri verir. */
  onDownload: () => Promise<Downloaded>;
  /** Bu tarayıcıda gönderilememiş yazısı olan alanların adları. */
  onWaiting: () => Promise<string[]>;
  /** Kapatılmış hesabın ekranında: oturumun süresi dolunca çalışır. */
  onExpired?: () => void;
}
const GOES: MessageKey[] = ["account.delete.notes", "account.delete.spaces", "account.delete.files", "account.delete.sessions", "account.delete.devices"];

/** Bildirimde adı yazılan en çok dosya ya da alan. */
const NAMED = 5;
const named = (names: string[]) => names.slice(0, NAMED).join(", ") + (names.length > NAMED ? "…" : "");

/** Her şeyi indirme ve hesabı silme; yalnız web'de. */
export function LeaveAccount({ account, onDownload, onWaiting, onExpired }: Props) {
  const closed = !!onExpired;
  const t = useTranslate();
  const [busy, setBusy] = useState<"download" | "delete">();
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const [waiting, setWaiting] = useState<string[]>([]);
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const download = async () => {
    setBusy("download");
    setSaid(undefined);
    setSaid(
      await onDownload().then(
        ({ waiting, missing, deleted, empty }) => {
          if (empty) return { text: t("account.download.empty") };
          const parts = [t("account.download.done")];
          if (waiting.length) parts.push(t(closed ? "closed.waiting" : "account.download.waiting", { names: named(waiting) }));
          if (missing.length) parts.push(t("account.download.missing", { count: String(missing.length), names: named(missing) }));
          if (deleted.length) parts.push(t("account.download.deleted", { names: named(deleted) }));
          return { text: parts.join(" "), bad: waiting.length + missing.length > 0 };
        },
        (error) => {
          if (errorKind(error) === "signedOut") onExpired?.();
          return { text: t(limitOf(error) ? "account.download.limit" : "account.download.failed"), bad: true };
        },
      ),
    );
    setBusy(undefined);
  };
  const ask = () => {
    setSaid(undefined);
    setStep(1);
    void onWaiting().then(setWaiting, () => {});
  };
  const remove = async () => {
    setBusy("delete");
    setSaid(undefined);
    // Silinince giriş ekranı açılır.
    await account.remove().catch((error) => {
      if (errorKind(error) === "signedOut") onExpired?.();
      setSaid({ text: t("account.delete.failed"), bad: true });
      setBusy(undefined);
    });
  };
  const notice = said && (
    <p role={said.bad ? "alert" : "status"} className={said.bad ? "problem" : undefined}>
      {said.text}
    </p>
  );
  const unsent = waiting.length > 0 && (
    <p role="alert" className="problem">
      {t("account.delete.waiting", { names: named(waiting) })}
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
        <SettingRow label={t("account.download")} help={t(closed ? "closed.download.help" : "account.download.help")}>
          {save}
        </SettingRow>
        <SettingRow label={t("account.delete")} help={t("account.delete.help")}>
          {(id) => (
            <button type="button" className="button danger" aria-describedby={id} disabled={!!busy} onClick={ask}>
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
          {unsent}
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
          {unsent}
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
