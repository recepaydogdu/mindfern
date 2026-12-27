import { type Language, translate } from "../i18n";
import type { ErrorKind } from "../store/types";
import { untilText } from "./until";

interface Props {
  language: Language;
  kind: Exclude<ErrorKind, "signedOut" | "accountClosed">;
  /** Günlük hak dolduysa yenileneceği an. */
  until?: number;
  onRetry: () => void;
  onStartFresh: () => void;
}

/** Notlar açılamadığında görünür. Hiçbir düğme veri silmez. */
export function Recovery({ language, kind, until, onRetry, onStartFresh }: Props) {
  const reason = kind === "invalid" || kind === "accountFull" || kind === "serverFull" || kind === "notesFull" ? "other" : kind;
  return (
    <main className="recovery" data-tauri-drag-region>
      <div className="recovery-card" role="alert">
        <h1>{translate(language, `recover.${reason}.title`)}</h1>
        <p>{translate(language, `recover.${reason}.body`, { time: until ? untilText(until, language) : "" })}</p>
        <div className="actions">
          <button type="button" className="button-main" onClick={onRetry}>
            {translate(language, "recover.retry")}
          </button>
          {reason === "corrupt" && (
            <button type="button" className="button" onClick={onStartFresh}>
              {translate(language, "recover.fresh")}
            </button>
          )}
          {reason === "missing" && (
            <button type="button" className="button" onClick={onStartFresh}>
              {translate(language, "recover.here")}
            </button>
          )}
        </div>
      </div>
    </main>
  );
}
