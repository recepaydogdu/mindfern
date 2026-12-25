import { useEffect, useState } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import type { system as realSystem } from "../shell/system";
import type { PlaceFit, PlaceInfo } from "../store/backend";
import { errorKind } from "../store/types";
import type { MirrorControl } from "../mirror/useMirror";
import { MIRROR_KEYS, MirrorRow } from "./MirrorRow";
import { Confirm } from "../ui/Confirm";
import { SettingRow } from "../ui/Controls";
import { formatSize } from "../editor/media";

export const STORAGE_KEYS: MessageKey[] = ["storage.place", "storage.move", "storage.counts", "storage.size", ...MIRROR_KEYS];

export interface StorageProps {
  language: Language;
  place: (typeof realSystem)["place"];
  /** Sayfa, veritabanı ve çöpteki sayfa sayısı. */
  counts: { pages: number; databases: number; trash: number };
  /** Bekleyen kaydı yazar, sonra taşır. Eskiler Çöp Sepeti'ne gidemediyse `false` döner. */
  mirror: MirrorControl;
  onMove: (chosen: string | null) => Promise<boolean>;
}

const REFUSED: Record<Exclude<PlaceFit, "good">, MessageKey> = { same: "storage.same", used: "storage.used", cloud: "storage.cloud", closed: "storage.closed" };

export function Storage({ language, place, counts, mirror, onMove }: StorageProps) {
  const t = useTranslate();
  const [info, setInfo] = useState<PlaceInfo>();
  const [asking, setAsking] = useState<{ chosen: string | null; path: string }>();
  const [progress, setProgress] = useState<number>();
  const [said, setSaid] = useState<{ key: MessageKey; bad?: true }>();
  const read = () => place.info().then(setInfo, () => setSaid({ key: "storage.unreadable", bad: true }));
  useEffect(() => void read(), []);
  useEffect(() => {
    const listening = place.onProgress((percent) => setProgress((now) => (now === undefined ? now : percent)));
    return () => void listening.then((stop) => stop());
  }, [place]);
  const number = (value: number) => value.toLocaleString(language);

  const check = async (chosen: string | null) => {
    setSaid(undefined);
    const { fit, path } = await place.check(chosen);
    if (fit === "good") setAsking({ chosen, path });
    else setSaid({ key: REFUSED[fit], bad: true });
  };
  const failed = (error: unknown) => {
    console.error("Notların yeri değişmedi", error);
    setSaid({ key: errorKind(error) === "full" ? "storage.full" : "storage.failed", bad: true });
  };
  const choose = async () => {
    const chosen = await place.choose(t("storage.pick"));
    if (chosen) await check(chosen);
  };
  const move = async (chosen: string | null) => {
    setProgress(0);
    try {
      setSaid({ key: (await onMove(chosen)) ? "storage.moved" : "storage.movedKept" });
    } catch (error) {
      failed(error);
    } finally {
      setProgress(undefined);
      await read();
    }
  };
  const busy = progress !== undefined;
  return (
    <>
      <ul className="settings-list" aria-busy={busy}>
        <SettingRow label={t("storage.place")} help={info?.path}>
          {() => (
            <button type="button" className="button" onClick={() => void place.reveal().catch(failed)}>
              {t("storage.open")}
            </button>
          )}
        </SettingRow>
        <SettingRow label={t("storage.move")} help={t("storage.move.help")}>
          {() => (
            <>
              {info?.moved && (
                <button type="button" className="button" disabled={busy} onClick={() => void check(null).catch(failed)}>
                  {t("storage.back")}
                </button>
              )}
              <button type="button" className="button" disabled={busy} onClick={() => void choose().catch(failed)}>
                {t("storage.choose")}
              </button>
            </>
          )}
        </SettingRow>
        <SettingRow label={t("storage.counts")}>{() => <span>{t("storage.countsBody", { pages: number(counts.pages), databases: number(counts.databases), trash: number(counts.trash) })}</span>}</SettingRow>
        <SettingRow label={t("storage.size")} help={info && t("storage.sizeBody", { notes: formatSize(info.database, language), files: formatSize(info.files, language), count: number(info.file_count), backups: formatSize(info.backups, language) })}>
          {() => info && <span>{formatSize(info.database + info.files + info.backups, language)}</span>}
        </SettingRow>
      </ul>
      {busy && (
        <label className="storage-progress">
          {t("storage.moving")}
          <progress max={100} value={progress} />
        </label>
      )}
      {said && (
        <p role={said.bad ? "alert" : "status"} className={said.bad ? "problem" : "settings-about"}>
          {t(said.key)}
        </p>
      )}
      <MirrorRow mirror={mirror} language={language} />
      {asking && (
        <Confirm title={t("storage.ask")} body={t("storage.askBody", { path: asking.path })} action={t("storage.moveNow")} onConfirm={() => void move(asking.chosen)} onClose={() => setAsking(undefined)} />
      )}
    </>
  );
}
