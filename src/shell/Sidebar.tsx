import { GearSix, NotePencil, Plus } from "@phosphor-icons/react";
import type { ComponentProps } from "react";
import { useTranslate } from "../i18n";
import { PageTree } from "./PageTree";

interface Props extends ComponentProps<typeof PageTree> {
  onNew: () => void;
  onSettings: () => void;
}

export function Sidebar({ onNew, onSettings, ...tree }: Props) {
  const t = useTranslate();
  return (
    <>
      <div className="sidebar-scroll" data-scroll>
        <div className="sidebar-heading">
          <h2>{t("sidebar.pages")}</h2>
          <button type="button" className="icon-button" aria-label={t("sidebar.new")} onClick={onNew}>
            <Plus />
          </button>
        </div>
        {tree.space.children(null).length === 0 ? <p>{t("sidebar.empty")}</p> : <PageTree {...tree} />}
        <button type="button" className="row icon-row quiet" onClick={onNew}>
          <NotePencil aria-hidden />
          {t("sidebar.new")}
        </button>
      </div>
      <footer className="sidebar-foot">
        <button type="button" className="row icon-row" onClick={onSettings}>
          <GearSix aria-hidden />
          {t("settings.title")}
        </button>
      </footer>
    </>
  );
}
