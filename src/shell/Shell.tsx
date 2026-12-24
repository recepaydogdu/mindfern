import { useState, useSyncExternalStore } from "react";
import type { Commands } from "../commands";
import { type Language, type MessageKey, translate } from "../i18n";
import type { Workspace } from "../store/workspace";
import { SaveNotice } from "./SaveNotice";

interface Props {
  language: Language;
  space: Workspace;
  commands: Commands;
}

export function Shell({ language, space, commands }: Props) {
  useSyncExternalStore(space.subscribe, () => space.version, () => space.version);
  const [openId, setOpenId] = useState<string>();
  const t = (key: MessageKey) => translate(language, key);
  const pages = space.children(null);
  const open = openId ? space.page(openId) : undefined;

  return (
    <div className="shell">
      <aside className="sidebar" aria-label={t("sidebar.label")}>
        <div className="sidebar-top" data-tauri-drag-region />
        <button type="button" className="row" onClick={() => setOpenId(commands.createPage())}>
          {t("sidebar.new")}
        </button>
        <h2>{t("sidebar.pages")}</h2>
        {pages.length === 0 && <p>{t("sidebar.empty")}</p>}
        <nav aria-label={t("sidebar.pages")}>
          {pages.map((page) => (
            <button
              type="button"
              className="row"
              key={page.id}
              aria-current={page.id === openId ? "page" : undefined}
              onClick={() => setOpenId(page.id)}
            >
              {page.title || t("page.untitled")}
            </button>
          ))}
        </nav>
      </aside>
      <main className="paper">
        <div className="topbar" data-tauri-drag-region />
        <article className="page">
          {open ? (
            <input
              key={open.id}
              className="page-title"
              aria-label={t("page.title")}
              placeholder={t("page.untitled")}
              value={open.title}
              onChange={(event) => commands.renamePage(open.id, event.target.value)}
              autoFocus
            />
          ) : (
            <>
              <h1 className="page-title">{t("start.title")}</h1>
              <p>{t("start.body")}</p>
            </>
          )}
        </article>
      </main>
      <SaveNotice language={language} saver={space.saver} />
    </div>
  );
}
