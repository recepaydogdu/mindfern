import { ArrowCounterClockwise, Trash } from "@phosphor-icons/react";
import { useContext, useRef, useState } from "react";
import type { Commands } from "../commands";
import { LanguageContext, useTranslate } from "../i18n";
import type { TrashItem, Workspace } from "../store/workspace";
import { Confirm } from "../ui/Confirm";
import { PageIcon } from "../ui/PageIcon";
import { useAway } from "./away";

interface Props {
  space: Workspace;
  commands: Commands;
  onRestored: (id: string) => void;
  /** Geri getirmeden önce içine bakar. */
  onLook: (item: TrashItem) => void;
}

/** Binlerce sayfalık çöpte ekranı bekletmemek için parça parça gösterilir. */
const STEP = 200;

export function TrashView({ space, commands, onRestored, onLook }: Props) {
  const t = useTranslate();
  const language = useContext(LanguageContext);
  const [asking, setAsking] = useState<TrashItem | "all">();
  const [limit, setLimit] = useState(STEP);
  // Kalıcı silme geri alınamaz; eski bir kopyaya bakılarak yapılmaz.
  const away = useAway() !== undefined;
  const title = useRef<HTMLHeadingElement>(null);
  const items = space.trash();
  const total = items.reduce((sum, { inside }) => sum + 1 + inside.length, 0);
  const day = new Intl.DateTimeFormat(language, { day: "numeric", month: "long", year: "numeric" });
  const nameOf = ({ page }: TrashItem) => page.title || t("page.untitled");

  return (
    <>
      <div className="trash-head">
        <h1 ref={title} tabIndex={-1} className="page-title">
          {t("trash.title")}
        </h1>
        {items.length > 0 && (
          <button type="button" className="button danger" disabled={away} onClick={() => setAsking("all")}>
            {t("trash.empty")}
          </button>
        )}
      </div>
      {away && items.length > 0 && <p role="status">{t("trash.offline")}</p>}
      {items.length === 0 ? (
        <div className="trash-none">
          <Trash weight="light" aria-hidden />
          <p>{t("trash.none")}</p>
        </div>
      ) : (
        <ul className="trash-list">
          {items.slice(0, limit).map((item) => {
            const { page, inside } = item;
            return (
              <li key={page.id}>
                <PageIcon value={page.icon} />
                <button type="button" className="trash-name" title={t("trash.look")} onClick={() => onLook(item)}>
                  <span>{nameOf(item)}</span>
                  <small>
                    {day.format(page.trashed_at!)}
                    {inside.length > 0 && ` · ${t("trash.inside", { count: String(inside.length) })}`}
                  </small>
                </button>
                <button
                  type="button"
                  className="button"
                  aria-label={`${t("trash.restore")}: ${nameOf(item)}`}
                  onClick={() => {
                    commands.restorePage(page.id);
                    title.current?.focus();
                    onRestored(page.id);
                  }}
                >
                  <ArrowCounterClockwise aria-hidden />
                  {t("trash.restore")}
                </button>
                <button
                  type="button"
                  className="icon-button danger"
                  disabled={away}
                  aria-label={`${t("trash.erase")}: ${nameOf(item)}`}
                  title={t("trash.erase")}
                  onClick={() => setAsking(item)}
                >
                  <Trash />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {items.length > limit && (
        <button type="button" className="button" onClick={() => setLimit(limit + STEP)}>
          {t("trash.more", { count: String(items.length - limit) })}
        </button>
      )}
      {asking && (
        <Confirm
          danger
          title={asking === "all" ? t("trash.emptyAsk") : t("trash.eraseAsk", { title: nameOf(asking) })}
          body={t("trash.eraseBody", { count: String(asking === "all" ? total : 1 + asking.inside.length) })}
          action={t(asking === "all" ? "trash.empty" : "trash.erase")}
          onConfirm={() => {
            commands.eraseTrash(asking === "all" ? undefined : asking.page.id);
            title.current?.focus();
          }}
          onClose={() => setAsking(undefined)}
        />
      )}
    </>
  );
}
