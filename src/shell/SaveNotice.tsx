import { useSyncExternalStore } from "react";
import { type Language, type MessageKey, translate } from "../i18n";
import { sync } from "../store/backend";
import { roomNote } from "../spaces/contact";
import type { Saver } from "../store/saver";
import type { Sync } from "../store/sync";

const NOTHING = () => () => {};
const SAID: Partial<Record<Sync["state"], MessageKey>> = { waiting: "save.waiting", losing: "save.failed", gone: "save.gone", signedOut: "save.signedOut", rejected: "save.rejected", uploading: "save.uploading", filesWaiting: "save.filesWaiting", filesFull: "save.filesFull", filesRefused: "save.filesRefused" };

/** Kaydedilemeyen ya da web'de daha gönderilemeyen yazıların bildirimi. */
export function SaveNotice({ language, saver, onElsewhere }: { language: Language; saver: Saver; onElsewhere: () => void }) {
  const state = useSyncExternalStore(sync?.subscribe ?? NOTHING, () => sync?.state, () => sync?.state);
  const { status } = saver;
  const said = state && SAID[state];
  if (status.state !== "failed" && !said) return null;
  const rejected = status.state === "failed" ? status.kind === "invalid" : state === "rejected";
  const text = status.state !== "failed" ? said! : rejected ? "save.rejected" : status.kind === "full" ? "save.full" : "save.failed";
  const dismiss = rejected || text === "save.filesFull" || text === "save.filesRefused";
  const run = () => {
    if (status.state !== "failed") return state === "gone" ? onElsewhere() : state === "signedOut" ? location.reload() : sync!.retry();
    if (rejected) saver.dismiss();
    else void saver.flush();
  };
  return (
    <div className="notice" role={text === "save.waiting" || text === "save.uploading" || text === "save.filesWaiting" ? "status" : "alert"}>
      <span>{translate(language, text, text === "save.filesFull" ? { limit: roomNote((key, values) => translate(language, key, values)) } : undefined)}</span>
      {text !== "save.uploading" && <button type="button" className="button-main" onClick={run}>
        {translate(language, dismiss ? "save.dismiss" : text === "save.gone" ? "save.elsewhere" : text === "save.signedOut" ? "save.signIn" : "save.retry")}
      </button>}
    </div>
  );
}
