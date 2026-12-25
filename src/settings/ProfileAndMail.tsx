import { User } from "@phosphor-icons/react";
import { useState } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import { SettingRow, Segments } from "../ui/Controls";
import { chooseFiles } from "../ui/files";
import { type Mail, MAIL_APPS } from "./mail";
import { type Profile, smallPhoto } from "./profile";

export const PROFILE_KEYS: MessageKey[] = ["profile.name", "profile.photo"];
export const MAIL_KEYS: MessageKey[] = ["mail.app", "mail.signature"];

export function ProfileSettings({ profile, onProfile }: { profile: Profile; onProfile: (change: Partial<Profile>) => void }) {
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
