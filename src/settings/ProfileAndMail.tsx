import { User } from "@phosphor-icons/react";
import { useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import { SettingRow, Segments } from "../ui/Controls";
import { chooseFiles } from "../ui/files";
import { type Mail, MAIL_APPS } from "./mail";
import { type Profile, smallPhoto } from "./profile";
import { abilities } from "../shell/abilities";
import { account, cloud, type Downloaded } from "../store/backend";
import { AppAccount, Devices } from "./Connect";
import { LeaveAccount } from "./LeaveAccount";

export const PROFILE_KEYS: MessageKey[] = ["profile.name", "profile.photo", "contact.title", ...(abilities.account ? (["account.signedIn", "account.everywhere", "account.download", "account.delete"] as const) : []), ...(abilities.connect ? (["cloud.title"] as const) : [])];
export const MAIL_KEYS: MessageKey[] = ["mail.app", "mail.signature"];

interface ProfileProps {
  profile: Profile;
  onProfile: (change: Partial<Profile>) => void;
  /** Ekrandaki yazıları sıraya sokar. */
  onSave: () => Promise<unknown>;
  /** Bütün alanları indirir; yalnız web'de. */
  onDownload?: () => Promise<Downloaded>;
  /** Bu tarayıcıda gönderilememiş yazısı olan alanların adları. */
  onWaiting?: () => Promise<string[]>;
  /** "Bize yaz" kutusunu açar. */
  onContact: () => void;
}

/** Giren hesap ve çıkış düğmeleri; yalnız web'de. */
function SignedIn({ onSave, onDownload, onWaiting }: Pick<ProfileProps, "onSave" | "onDownload" | "onWaiting">) {
  const t = useTranslate();
  const [state, setState] = useState<"busy" | "account.unsent" | "account.failed">();
  if (!account?.email) return null;
  const leave = async (everywhere: boolean) => {
    setState("busy");
    await onSave();
    // Çıkınca sayfa yeniden açılır.
    await account!.signOut(everywhere).then((left) => !left && setState("account.unsent"), () => setState("account.failed"));
  };
  return (
    <>
      <h3 className="settings-group">{t("account.title")}</h3>
      <ul className="settings-list">
        <SettingRow label={t("account.signedIn")} help={account.email}>
          {(id) => (
            <button type="button" className="button" aria-describedby={id} disabled={state === "busy"} onClick={() => void leave(false)}>
              {t("account.signOut")}
            </button>
          )}
        </SettingRow>
        <Devices account={account} />
        <SettingRow label={t("account.everywhere")} help={t("account.everywhere.help")}>
          {(id) => (
            <button type="button" className="button" aria-describedby={id} disabled={state === "busy"} onClick={() => void leave(true)}>
              {t("account.signOutAll")}
            </button>
          )}
        </SettingRow>
      </ul>
      {state && state !== "busy" && (
        <p role="alert" className="problem">
          {t(state)}
        </p>
      )}
      {onDownload && onWaiting && <LeaveAccount account={account} onDownload={onDownload} onWaiting={onWaiting} />}
    </>
  );
}

export function ProfileSettings({ profile, onProfile, onSave, onDownload, onWaiting, onContact }: ProfileProps) {
  const t = useTranslate();
  const [failed, setFailed] = useState(false);
  const choose = async () => {
    const [file] = await chooseFiles("image/*", false);
    if (!file) return;
    setFailed(false);
    await smallPhoto(file).then((photo) => onProfile({ photo }), () => setFailed(true));
  };
  return (
    <>
      <p className="settings-about">{t("profile.about")}</p>
      <ul className="settings-list">
        <SettingRow label={t("profile.name")} help={t("profile.name.help")}>
          {(id) => <input className="field settings-field" aria-labelledby={id} data-app-undo maxLength={60} value={profile.name} onChange={({ target }) => onProfile({ name: target.value })} />}
        </SettingRow>
        <SettingRow label={t("profile.photo")}>
          {(id) => (
            <>
              {profile.photo ? <img className="profile-photo" src={profile.photo} alt="" /> : <User className="profile-photo" aria-hidden />}
              <button type="button" className="button" aria-describedby={id} onClick={() => void choose()}>
                {t("profile.choose")}
              </button>
              {profile.photo && (
                <button type="button" className="button" aria-describedby={id} onClick={() => onProfile({ photo: undefined })}>
                  {t("profile.remove")}
                </button>
              )}
            </>
          )}
        </SettingRow>
      </ul>
      {failed && (
        <p role="alert" className="problem">
          {t("profile.failed")}
        </p>
      )}
      <SignedIn onSave={onSave} onDownload={onDownload} onWaiting={onWaiting} />
      {abilities.connect && cloud && <AppAccount cloud={cloud} />}
      <ul className="settings-list">
        <SettingRow label={t("contact.title")} help={t("contact.help")}>
          {(id) => (
            <button type="button" className="button" aria-describedby={id} onClick={onContact}>
              {t("contact.write")}
            </button>
          )}
        </SettingRow>
      </ul>
    </>
  );
}

export function MailSettings({ mail, onMail }: { mail: Mail; onMail: (change: Partial<Mail>) => void }) {
  const t = useTranslate();
  return (
    <ul className="settings-list">
      <SettingRow label={t("mail.app")} help={t("mail.app.help")}>
        {(id) => <Segments labelId={id} value={mail.app} options={MAIL_APPS.map((value) => ({ value, label: t(`mail.app.${value}`) }))} onChange={(app) => onMail({ app })} />}
      </SettingRow>
      <SettingRow label={t("mail.signature")} help={t("mail.signature.help")}>
        {(id) => <textarea className="field settings-field" aria-labelledby={id} rows={3} maxLength={1000} value={mail.signature} onChange={({ target }) => onMail({ signature: target.value })} />}
      </SettingRow>
    </ul>
  );
}
