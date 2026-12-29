import { hourStyle } from "../i18n/region";
import { useEffect, useState } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { abilities } from "../shell/abilities";
import { backend, type Restored } from "../store/backend";
import { errorKind } from "../store/types";
import { chooseFiles } from "../ui/files";
import { Confirm } from "../ui/Confirm";
import { Select, SettingRow, Switch } from "../ui/Controls";

export const BACKUP = "backup";
export const BACKUP_KEYS: MessageKey[] = [...(abilities.keeps ? (["backup.daily", "backup.day", "backup.file"] as const) : []), "backup.export", "import.title"];

export interface BackupProps {
  language: Language;
  /** Birden çok alan varsa açık olanın adı. */
  space?: string;
  daily: boolean;
  onDaily: (on: boolean) => void;
  /** Bekleyen kayıtları yazıp yedeği uygular, sonra uygulamayı yeniden açar. */
  onRestore: (restore: () => Promise<Restored>) => Promise<void>;
  onExport: () => Promise<void>;
  /** Yalnız web'de: kendiliğinden alınmış yedeği indirir. */
  onSaveDay?: (day: string) => Promise<void>;
  onImport: () => void;
}

export function Backup({ language, space, daily, onDaily, onRestore, onExport, onSaveDay, onImport }: BackupProps) {
  const t = useTranslate();
  /** `null`: sorulamadı. */
  const [days, setDays] = useState<string[] | null>();
  const [day, setDay] = useState("");
  const [asking, setAsking] = useState<{ name: string; restore: () => Promise<Restored> }>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey>();
  useEffect(() => {
    if (!abilities.keeps) return;
    backend.backups().then(
      (found) => {
        setDays(found.map((one) => one.day));
        setDay(found[0]?.day ?? "");
      },
      () => setDays(null),
    );
  }, []);
  // Günün başı yerel saatle okunur; yoksa batıdaki saat dilimlerinde bir gün geri kayardı. Web'de yedeğin saati de bilinir.
  const dayName = (value: string) =>
    /^\d+$/.test(value)
      ? new Date(Number(value)).toLocaleString(language, { day: "numeric", month: "long", year: "numeric", hour: hourStyle(language), minute: "2-digit" })
      : new Date(`${value}T00:00`).toLocaleDateString(language, { day: "numeric", month: "long", year: "numeric" });
  const work = async (job: () => Promise<void>, failed: MessageKey) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await job();
    } catch (error) {
      const kind = errorKind(error);
      setProblem(kind === "invalid" ? "backup.notBackup" : kind === "tooNew" ? "backup.tooNew" : kind === "full" ? "backup.full" : failed);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      {space && <p className="calendar-note">{t("backup.space", { space })}</p>}
      <ul className="settings-list" aria-busy={busy}>
        {abilities.keeps && (<>
        <SettingRow label={t("backup.daily")} help={t("backup.daily.help")}>
          {(id) => <Switch labelId={id} on={daily} onChange={onDaily} />}
        </SettingRow>
        <SettingRow label={t("backup.day")} help={t("backup.day.help")}>
          {(id) =>
            days?.length ? (
              <>
                <Select labelId={id} value={day} options={days.map((value) => ({ value, label: dayName(value) }))} onChange={setDay} />
                <button
                  type="button"
                  className="button"
                  disabled={busy}
                  onClick={() => setAsking({ name: dayName(day), restore: () => backend.restoreDay(day) })}
                >
                  {t("backup.restore")}
                </button>
                {onSaveDay && (
                  <button type="button" className="button" disabled={busy} onClick={() => void work(() => onSaveDay(day), "backup.saveDayFailed")}>
                    {t("backup.saveDay")}
                  </button>
                )}
              </>
            ) : (
              days !== undefined && <small>{t(days ? "backup.noDays" : "backup.daysFailed")}</small>
            )
          }
        </SettingRow>
        <SettingRow label={t("backup.file")} help={t("backup.file.help")}>
          {() => (
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() =>
                void chooseFiles(".zip,.json", false).then(([file]) => {
                  if (file) setAsking({ name: file.name, restore: () => backend.restoreFile(file) });
                })
              }
            >
              {t("backup.choose")}
            </button>
          )}
        </SettingRow>
        </>)}
        <SettingRow label={t("backup.export")} help={t("backup.export.help")}>
          {() => (
            <button type="button" className="button" disabled={busy} onClick={() => void work(onExport, "backup.exportFailed")}>
              {t("backup.save")}
            </button>
          )}
        </SettingRow>
        <SettingRow label={t("import.title")} help={t("import.setting.help")}>
          {() => (
            <button type="button" className="button" disabled={busy} onClick={onImport}>
              {t("import.choose")}
            </button>
          )}
        </SettingRow>
      </ul>
      {busy && <p role="status">{t("backup.busy")}</p>}
      {problem && (
        <p role="alert" className="problem">
          {t(problem)}
        </p>
      )}
      {asking && (
        <Confirm
          title={t("backup.ask", { name: asking.name })}
          body={[space && t("backup.askSpace", { space }), t("backup.askBody")].filter(Boolean).join(" ")}
          action={t("backup.restore")}
          onConfirm={() => void work(() => onRestore(asking.restore), "backup.restoreFailed")}
          onClose={() => setAsking(undefined)}
        />
      )}
    </>
  );
}
