import { ArrowsOutSimple } from "@phosphor-icons/react";
import { use, useCallback, useSyncExternalStore } from "react";
import { HostContext } from "../editor/host";
import { useTranslate } from "../i18n";
import { PageIcon } from "../ui/PageIcon";
import { PLAIN_TYPING } from "../ui/plain";
import { DatabaseView } from "./DatabaseView";
import { DatabaseContext } from "./host";
import { DATABASE } from "./model";

const NEVER = () => () => {};

/** Sayfanın içinde duran veritabanı. */
export function DatabaseBlock({ id, block }: { id: string; block: string }) {
  const t = useTranslate();
  const host = use(HostContext);
  const database = use(DatabaseContext);
  useSyncExternalStore(database?.space.subscribe ?? NEVER, () => database?.space.version);
  const page = database?.space.page(id);
  // Yazı alanı tıklamayı görürse bloğun tamamını seçer; ardından basılan bir harf bloğun yerine geçerdi.
  const keep = useCallback((box: HTMLDivElement | null) => {
    const stop = (event: Event) => event.stopPropagation();
    box?.addEventListener("mousedown", stop);
    return () => box?.removeEventListener("mousedown", stop);
  }, []);
  if (!host || !page || page.trashed_at !== null || page.kind !== DATABASE) return <p className="unknown-block">{t("database.gone")}</p>;
  return (
    <div ref={keep} className="database-block" contentEditable={false}>
      <div className="database-name">
        <PageIcon value={page.icon} />
        <input
          data-app-undo
          aria-label={t("page.title")}
          placeholder={t("page.untitled")}
          {...PLAIN_TYPING}
          value={page.title}
          readOnly={page.locked}
          onChange={(event) => database!.commands.renamePage(id, event.target.value)}
          onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
        />
        <button type="button" className="icon-button" aria-label={t("database.open")} title={t("database.open")} onClick={() => host.openPage(id)}>
          <ArrowsOutSimple />
        </button>
      </div>
      <DatabaseView database={page} place={block} />
    </div>
  );
}
