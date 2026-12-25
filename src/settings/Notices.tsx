import { type MessageKey, useTranslate } from "../i18n";
import { type Allowed, type Digest, DIGESTS, EVENT_LEADS, type NoticeChoices } from "../reminders/plan";
import { Select, SettingRow, Switch } from "../ui/Controls";

export const NOTICE_KEYS: MessageKey[] = ["notices.allow", "notices.on", "notices.morning", "notices.evening", "notices.habits", "notices.event", "notices.test"];

export interface NoticeProps {
  allowed: Allowed | undefined;
  digests: ReadonlySet<Digest>;
  onDigests: (digests: Digest[]) => void;
  choices: NoticeChoices;
  onChoices: (choices: NoticeChoices) => void;
  onAsk: () => void;
  onSystem: () => void;
  onTest: () => void;
}

export function Notices({ allowed, digests, onDigests, choices, onChoices, onAsk, onSystem, onTest }: NoticeProps) {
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
      <SettingRow label={t("notices.on")} help={t("notices.on.help")}>
        {(id) => <Switch labelId={id} on={choices.on} onChange={(on) => onChoices({ ...choices, on })} />}
      </SettingRow>
      {DIGESTS.map((name) => (
        <SettingRow key={name} label={t(`notices.${name}`)} help={t(`notices.${name}.help`)}>
          {(id) => (
            <>
              {digests.has(name) && (
                <input type="time" required className="field notice-clock" aria-label={`${t(`notices.${name}`)}: ${t("routine.time")}`} value={choices.clocks[name]} onChange={({ target }) => target.value && onChoices({ ...choices, clocks: { ...choices.clocks, [name]: target.value } })} />
              )}
              <Switch labelId={id} on={digests.has(name)} onChange={(on) => onDigests(DIGESTS.filter((other) => (other === name ? on : digests.has(other))))} />
            </>
          )}
        </SettingRow>
      ))}
      <SettingRow label={t("notices.event")} help={t("notices.event.help")}>
        {(id) => (
          <Select
            labelId={id}
            value={String(choices.event ?? "")}
            options={[{ value: "", label: t("notices.event.off") }, ...EVENT_LEADS.map((lead) => ({ value: String(lead), label: lead ? t("notices.event.before", { count: String(lead) }) : t("notices.event.start") }))]}
            onChange={(value) => onChoices({ ...choices, event: value ? Number(value) : undefined })}
          />
        )}
      </SettingRow>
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
