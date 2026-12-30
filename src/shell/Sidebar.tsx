import { ArrowsClockwise, CalendarBlank, CaretDown, DotsThree, Eye, GearSix, Graph, GridNine, House, SquaresFour, MagnifyingGlass, NotePencil, Plant, Plus, Presentation, Table, Trash } from "@phosphor-icons/react";
import { type ComponentProps, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { type Drag, PageTree } from "./PageTree";
import { type Anchor, Menu } from "../ui/Menu";
import { Mark } from "../ui/Mark";
import { SpaceMark } from "../spaces/SpaceMark";
import { spaceName } from "../spaces/spaces";
import type { SampleKind } from "../samples/build";
import type { Space } from "../store/types";
import type { Profile } from "../settings/profile";
import { NoteList } from "./NoteList";
import type { Language } from "../i18n";
import type { SidebarPart, SidebarView } from "./sidebarParts";
import type { Extra } from "./extras";

interface Props extends Omit<ComponentProps<typeof PageTree>, "part" | "label" | "drag" | "setDrag"> {
  /** Açık alan ve alanlar menüsü. */
  here?: Space;
  onSpaces: (anchor: Anchor) => void;
  onSearch: () => void;
  /** Aramanın tuşu, ekranda yazıldığı gibi. */
  searchKeys?: string;
  onNew: () => void;
  /** Yeni sayfa düğmesinin ipucu, tuşuyla birlikte. */
  newHint: string;
  /** "+" menüsü ve listenin altındaki düğmeler; örnek isteyip istemediğini sorar. */
  onAddNew: (kind: SampleKind) => void;
  onHome: () => void;
  homeOpen: boolean;
  /** Bekleyen iş sayısı. */
  waiting?: string;
  onToday: () => void;
  todayOpen: boolean;
  onAssistant: () => void;
  assistantOpen: boolean;
  onMap: () => void;
  mapOpen: boolean;
  onTemplates: () => void;
  templatesOpen: boolean;
  onTrash: () => void;
  trashOpen: boolean;
  onSettings: () => void;
  /** Bulunan yeni sürüm; basınca ayarlardaki yeri açılır. */
  update?: { version: string; ready: boolean; open: () => void };
  profile: Profile;
  hidden: ReadonlySet<SidebarPart>;
  /** "Yalnız not" seçiliyse gizli özellikler ve hepsini geri getiren düğme. */
  more?: { extras: Extra[]; onAll: () => void };
  view: SidebarView;
  language: Language;
  /** Ayarlar'ın üstünde duran Potto ile Ferni. */
  corner?: ReactNode;
}

export function Sidebar({ here, onSpaces, onSearch, searchKeys, onNew, newHint, onAddNew, onHome, homeOpen, waiting, onToday, todayOpen, onAssistant, assistantOpen, onMap, mapOpen, onTemplates, templatesOpen, onTrash, trashOpen, onSettings, update, profile, hidden, more, view, language, corner, ...tree }: Props) {
  const t = useTranslate();
  const [drag, setDrag] = useState<Drag>();
  const [adding, setAdding] = useState<Anchor>();
  const [showing, setShowing] = useState<Anchor>();
  // "Her şeyi göster" kendi düğmesini de kaldırır; odak sayfanın başına düşmesin.
  const home = useRef<HTMLButtonElement>(null);
  const folded = useRef(false);
  useEffect(() => {
    if (folded.current && !more && document.activeElement === document.body) home.current?.focus();
    folded.current = !!more;
  }, [!!more]);
  const split = !hidden.has("pinned") && tree.space.pinned().length > 0;
  return (
    <>
      {here ? (
        <button
          type="button"
          className="sidebar-brand sidebar-space"
          aria-label={t("spaces.switch", { name: spaceName(here, t) })}
          title={t("spaces.title")}
          aria-haspopup="menu"
          onClick={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            onSpaces({ x: box.left, y: box.bottom + 2 });
          }}
        >
          <SpaceMark icon={here.icon} />
          <span>{spaceName(here, t)}</span>
          <CaretDown weight="bold" aria-hidden />
        </button>
      ) : (
        <div className="sidebar-brand" aria-hidden>
          <Mark />
          Mindfern
        </div>
      )}
      <div className="sidebar-find">
        <button type="button" className="sidebar-search" onClick={onSearch}>
          <MagnifyingGlass aria-hidden />
          <span>{t("action.search")}</span>
          {searchKeys && <span aria-hidden>{searchKeys}</span>}
        </button>
        <button type="button" className="sidebar-new" aria-label={t("action.newPage")} title={newHint} onClick={onNew}>
          <NotePencil aria-hidden />
        </button>
      </div>
      <div className="sidebar-scroll" data-scroll>
        <button ref={home} type="button" className="row icon-row" aria-current={homeOpen ? "page" : undefined} onClick={onHome}>
          <House aria-hidden />
          {t("home.title")}
          {waiting && (
            <span className="sidebar-count" role="img" aria-label={t("home.waiting", { count: waiting })}>
              {waiting}
            </span>
          )}
        </button>
        {more && (
          <button
            type="button"
            className="row icon-row"
            aria-haspopup="menu"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              setShowing({ x: box.left, y: box.bottom + 2 });
            }}
          >
            <DotsThree aria-hidden />
            {t("more.title")}
          </button>
        )}
        {!hidden.has("today") && (
          <button type="button" className="row icon-row" aria-current={todayOpen ? "page" : undefined} onClick={onToday}>
            <CalendarBlank aria-hidden />
            {t("home.today")}
          </button>
        )}
        {!hidden.has("assistant") && (
          <button type="button" className="row icon-row" aria-expanded={assistantOpen} onClick={onAssistant}>
            <Plant aria-hidden />
            {t("assistant.title")}
          </button>
        )}
        {!hidden.has("map") && (
          <button type="button" className="row icon-row" aria-current={mapOpen ? "page" : undefined} onClick={onMap}>
            <Graph aria-hidden />
            {t("map.title")}
          </button>
        )}
        {!hidden.has("templates") && (
          <button type="button" className="row icon-row" aria-current={templatesOpen ? "page" : undefined} onClick={onTemplates}>
            <SquaresFour aria-hidden />
            {t("templates.title")}
          </button>
        )}
        {split && (
          <section className="pinned" aria-labelledby="pinned-title">
            <div className="sidebar-heading">
              <h2 id="pinned-title">{t("sidebar.pinned")}</h2>
            </div>
            <PageTree {...tree} part="pinned" label={t("sidebar.pinned")} drag={drag} setDrag={setDrag} />
          </section>
        )}
        <div className="sidebar-heading">
          <h2>{t("sidebar.pages")}</h2>
          <button
            type="button"
            className="icon-button"
            aria-label={t("sidebar.add")}
            title={t("sidebar.add")}
            aria-haspopup="menu"
            onClick={(event) => {
              const box = event.currentTarget.getBoundingClientRect();
              setAdding({ x: box.left, y: box.bottom + 4 });
            }}
          >
            <Plus />
          </button>
        </div>
        {tree.space.children(null).length === 0 ? <p>{t("sidebar.empty")}</p> : view === "list" ? <NoteList space={tree.space} openId={tree.openId} onOpen={tree.onOpen} onMenu={tree.onMenu} split={split} language={language} label={t("sidebar.pages")} /> : <PageTree {...tree} part={split ? "pages" : "whole"} label={t("sidebar.pages")} drag={drag} setDrag={setDrag} />}
        {!hidden.has("create") && (
          <>
        <button type="button" className="row icon-row quiet" onClick={() => onAddNew("page")}>
          <NotePencil aria-hidden />
          {t("sidebar.new")}
        </button>
        <button type="button" className="row icon-row quiet" onClick={() => onAddNew("database")}>
          <Table aria-hidden />
          {t("action.newDatabase")}
        </button>
        <button type="button" className="row icon-row quiet" onClick={() => onAddNew("board")}>
          <Presentation aria-hidden />
          {t("action.newBoard")}
        </button>
        <button type="button" className="row icon-row quiet" onClick={() => onAddNew("sheet")}>
          <GridNine aria-hidden />
          {t("action.newSheet")}
        </button>
          </>
        )}
      </div>
      <footer className="sidebar-foot">
        {(corner || !hidden.has("trash")) && (
          <div className="sidebar-ledge" data-duo={corner ? "" : undefined}>
            {!hidden.has("trash") && (
              <button type="button" className="row icon-row quiet" aria-current={trashOpen ? "page" : undefined} onClick={onTrash}>
                <Trash aria-hidden />
                {t("trash.title")}
              </button>
            )}
            {corner}
          </div>
        )}
        {update && (
          <button type="button" className="row icon-row sidebar-update" onClick={update.open}>
            <ArrowsClockwise aria-hidden />
            {t(update.ready ? "updates.sidebarReady" : "updates.sidebar", { version: update.version })}
          </button>
        )}
        {profile.name ? (
          <button type="button" className="sidebar-me" aria-label={`${profile.name}, ${t("settings.title")}`} title={t("settings.title")} onClick={onSettings}>
            {profile.photo ? <img src={profile.photo} alt="" /> : <span aria-hidden>{[...profile.name][0]!.toLocaleUpperCase()}</span>}
            <b>{profile.name}</b>
            <GearSix aria-hidden />
          </button>
        ) : (
          <button type="button" className="row icon-row" onClick={onSettings}>
            <GearSix aria-hidden />
            {t("settings.title")}
          </button>
        )}
      </footer>
      {more && showing && (
        <Menu
          label={t("more.title")}
          anchor={showing}
          onClose={() => setShowing(undefined)}
          items={[...more.extras, ...(more.extras.length ? ["-" as const] : []), { id: "all", icon: <Eye />, label: t("more.all"), run: more.onAll }]}
        />
      )}
      {adding && (
        <Menu
          label={t("sidebar.add")}
          anchor={adding}
          onClose={() => setAdding(undefined)}
          items={[
            { id: "page", icon: <NotePencil />, label: t("sidebar.new"), run: () => onAddNew("page") },
            { id: "database", icon: <Table />, label: t("action.newDatabase"), run: () => onAddNew("database") },
            { id: "board", icon: <Presentation />, label: t("action.newBoard"), run: () => onAddNew("board") },
            { id: "sheet", icon: <GridNine />, label: t("action.newSheet"), run: () => onAddNew("sheet") },
          ]}
        />
      )}
    </>
  );
}
