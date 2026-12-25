import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";

const RECENT_LIMIT = 30;

/** Son açılan sayfalar, en yenisi başta. */
export function readRecent(space: Workspace): Page[] {
  const value = space.setting("recent");
  const ids = Array.isArray(value) ? value : [];
  return ids.filter((id) => typeof id === "string" && space.isLive(id) && !space.inTemplate(id)).map((id) => space.page(id as string)!);
}

export function rememberPage(space: Workspace, id: string) {
  const before = readRecent(space).map((page) => page.id);
  if (before[0] === id) return;
  space.putSetting("recent", [id, ...before.filter((other) => other !== id)].slice(0, RECENT_LIMIT));
}

interface MissingProps {
  /** Sayfa çöpteyse kendisi, kalıcı silindiyse `undefined`. */
  page: Page | undefined;
  onRestore: () => void;
  onTrash: () => void;
  onStart: () => void;
}

/** Açılmak istenen sayfa çöpteyse veya artık yoksa. */
export function MissingView({ page, onRestore, onTrash, onStart }: MissingProps) {
  const t = useTranslate();
  return (
    <div className="missing">
      <h1>{t(page ? "missing.trashed" : "missing.gone")}</h1>
      <p>{page ? t("missing.trashed.body", { title: page.title || t("page.untitled") }) : t("missing.gone.body")}</p>
      <div className="actions">
        {page ? (
          <>
            <button type="button" className="button-main" onClick={onRestore}>
              {t("trash.restore")}
            </button>
            <button type="button" className="button" onClick={onTrash}>
              {t("missing.openTrash")}
            </button>
          </>
        ) : (
          <button type="button" className="button-main" onClick={onStart}>
            {t("missing.start")}
          </button>
        )}
      </div>
    </div>
  );
}
