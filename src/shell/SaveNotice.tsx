import { type Language, translate } from "../i18n";
import type { Saver } from "../store/saver";

export function SaveNotice({ language, saver }: { language: Language; saver: Saver }) {
  const { status } = saver;
  if (status.state !== "failed") return null;
  const rejected = status.kind === "invalid";
  const text = rejected ? "save.rejected" : status.kind === "full" ? "save.full" : "save.failed";
  return (
    <div className="notice" role="alert">
      <span>{translate(language, text)}</span>
      <button
        type="button"
        className="button-main"
        onClick={() => (rejected ? saver.dismiss() : void saver.flush())}
      >
        {translate(language, rejected ? "save.dismiss" : "save.retry")}
      </button>
    </div>
  );
}
