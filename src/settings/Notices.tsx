import { type MessageKey, useTranslate } from "../i18n";
import { type Allowed, type Digest, DIGESTS } from "../reminders/plan";
import { SettingRow, Switch } from "../ui/Controls";

export const NOTICE_KEYS: MessageKey[] = ["notices.allow", "notices.morning", "notices.evening", "notices.habits", "notices.test"];

export interface NoticeProps {
  allowed: Allowed | undefined;
  digests: ReadonlySet<Digest>;
  onDigests: (digests: Digest[]) => void;
  onAsk: () => void;
  onSystem: () => void;
  onTest: () => void;
}

export function Notices({ allowed, digests, onDigests, onAsk, onSystem, onTest }: NoticeProps) {
  const t = useTranslate();
  return (
    <ul className="settings-list">
      <SettingRow label={t("notices.allow")} help={allowed && t(`notices.allow.${allowed}`)}>
        {() =>
          allowed === "undecided" ? (
            <button type="button" className="button" onClick={onAsk}>
              {t("notices.ask")}
            </button>
          ) : (
            (allowed === "denied" || allowed === "granted") && (
              <button type="button" className="button" onClick={onSystem}>
                {t("notices.system")}
              </button>
            )
          )
        }
      </SettingRow>
      {DIGESTS.map((name) => (
        <SettingRow key={name} label={t(`notices.${name}`)} help={t(`notices.${name}.help`)}>
          {(id) => <Switch labelId={id} on={digests.has(name)} onChange={(on) => onDigests(DIGESTS.filter((other) => (other === name ? on : digests.has(other))))} />}
        </SettingRow>
      ))}
      <SettingRow label={t("notices.test")} help={t("notices.test.help")}>
        {() => (
          <button type="button" className="button" disabled={allowed !== "granted" && allowed !== "undecided"} onClick={onTest}>
            {t("notices.send")}
          </button>
        )}
      </SettingRow>
    </ul>
  );
}
