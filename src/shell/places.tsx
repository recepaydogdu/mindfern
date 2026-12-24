import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { PageIcon } from "../ui/PageIcon";

const RECENT_LIMIT = 30;
const RECENT_SHOWN = 6;

/** Son açılan sayfalar, en yenisi başta. */
export function readRecent(space: Workspace): Page[] {
  const value = space.setting("recent");
  const ids = Array.isArray(value) ? value : [];
  return ids.filter((id) => typeof id === "string" && space.isLive(id)).map((id) => space.page(id as string)!);
}

export function rememberPage(space: Workspace, id: string) {
  const before = readRecent(space).map((page) => page.id);
  if (before[0] === id) return;
  space.putSetting("recent", [id, ...before.filter((other) => other !== id)].slice(0, RECENT_LIMIT));
}

export function StartView({ space, onOpen }: { space: Workspace; onOpen: (id: string) => void }) {
  const t = useTranslate();
  const recent = readRecent(space).slice(0, RECENT_SHOWN);
  return (
    <>
      <h1 className="page-title">{t("start.title")}</h1>
      <p>{t("start.body")}</p>
      {recent.length > 0 && (
        <section className="recent" aria-labelledby="recent-title">
          <h2 id="recent-title">{t("start.recent")}</h2>
          {recent.map((page) => (
            <button key={page.id} type="button" className="row icon-row" onClick={() => onOpen(page.id)}>
              <PageIcon value={page.icon} />
              <span className="row-title">{page.title || t("page.untitled")}</span>
            </button>
          ))}
        </section>
      )}
    </>
  );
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
