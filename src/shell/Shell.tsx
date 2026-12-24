import { type Language, type MessageKey, translate } from "../i18n";

export function Shell({ language }: { language: Language }) {
  const t = (key: MessageKey) => translate(language, key);
  return (
    <div className="shell">
      <aside className="sidebar" aria-label={t("sidebar.label")}>
        <div className="sidebar-top" data-tauri-drag-region />
        <h2>{t("sidebar.pages")}</h2>
        <p>{t("sidebar.empty")}</p>
      </aside>
      <main className="paper">
        <div className="topbar" data-tauri-drag-region />
        <article className="page">
          <h1>{t("start.title")}</h1>
          <p>{t("start.body")}</p>
        </article>
      </main>
    </div>
  );
}
