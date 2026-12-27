import { useSyncExternalStore } from "react";
import { type Language, type MessageKey, translate } from "../i18n";
import { sync } from "../store/backend";
import { roomNote } from "../spaces/contact";
import type { Saver } from "../store/saver";
import type { Sync } from "../store/sync";
import { untilText } from "./until";

const NOTHING = () => () => {};
const SAID: Partial<Record<Sync["state"], MessageKey>> = { waiting: "save.waiting", losing: "save.failed", gone: "save.gone", signedOut: "save.signedOut", rejected: "save.rejected", uploading: "save.uploading", filesWaiting: "save.filesWaiting", filesFull: "save.filesFull", filesRefused: "save.filesRefused", limited: "save.dayLimit", notesFull: "save.notesFull", offline: "save.offline" };

/** Web'de yazılanlar daha sunucuya ulaşmadıysa söylenecek. */
export function useUnsent(language: Language): { key: MessageKey; text: string } | undefined {
  // Önce yalnız dosyaların, sonra bütün hakkın dolması da ayrı bir haberdir; ikisinde de durum "limited"dır.
  const now = () => [sync?.state, sync?.limit?.kind, sync?.limit?.files, sync?.limit?.until, sync?.away].join(" ");
  useSyncExternalStore(sync?.subscribe ?? NOTHING, now, now);
  const state = sync?.state;
  const limit = state === "limited" ? sync!.limit : undefined;
  const key = limit ? (limit.files ? "save.filesLimit" : `save.${limit.kind}` as const) : state && SAID[state];
  return key && { key, text: translate(language, key, limit ? { time: untilText(limit.until, language) } : key === "save.offline" ? { time: untilText(sync!.away!, language) } : key === "save.filesFull" ? { limit: roomNote((name, values) => translate(language, name, values)) } : undefined) };
}

/** Kaydedilemeyen ya da web'de daha gönderilemeyen yazıların bildirimi. */
export function SaveNotice({ language, saver, onElsewhere }: { language: Language; saver: Saver; onElsewhere: () => void }) {
  const unsent = useUnsent(language);
  const { status } = saver;
  const state = sync?.state;
  const said = unsent?.key;
  if (status.state !== "failed" && !said) return null;
  const rejected = status.state === "failed" ? status.kind === "invalid" : state === "rejected";
  const text = status.state !== "failed" ? said! : rejected ? "save.rejected" : status.kind === "full" ? "save.full" : "save.failed";
  const dismiss = rejected || text === "save.offline" || text === "save.filesFull" || text === "save.filesRefused";
  const run = () => {
    if (status.state !== "failed") return state === "gone" ? onElsewhere() : state === "signedOut" ? location.reload() : sync!.retry();
    if (rejected) saver.dismiss();
    else void saver.flush();
  };
  return (
    <div className="notice" role={text === "save.waiting" || text === "save.uploading" || text === "save.filesWaiting" || text === "save.offline" || state === "limited" ? "status" : "alert"}>
      <span>{text === said ? unsent!.text : translate(language, text)}</span>
      {text !== "save.uploading" && <button type="button" className="button-main" onClick={run}>
        {translate(language, dismiss ? "save.dismiss" : text === "save.gone" ? "save.elsewhere" : text === "save.signedOut" ? "save.signIn" : "save.retry")}
      </button>}
    </div>
  );
}
