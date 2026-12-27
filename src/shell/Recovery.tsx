import { type Language, translate } from "../i18n";
import type { ErrorKind } from "../store/types";

interface Props {
  language: Language;
  kind: Exclude<ErrorKind, "signedOut">;
  onRetry: () => void;
  onStartFresh: () => void;
}

/** Notlar açılamadığında görünür. Hiçbir düğme veri silmez. */
export function Recovery({ language, kind, onRetry, onStartFresh }: Props) {
  const reason = kind === "invalid" || kind === "accountFull" || kind === "serverFull" ? "other" : kind;
  return (
    <main className="recovery" data-tauri-drag-region>
      <div className="recovery-card" role="alert">
        <h1>{translate(language, `recover.${reason}.title`)}</h1>
        <p>{translate(language, `recover.${reason}.body`)}</p>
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
