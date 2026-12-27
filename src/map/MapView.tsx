import "./map.css";
import { ArrowCounterClockwise, CornersOut, ImageSquare, Minus, Plus, Question } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import type { Commands } from "../commands";
import { DATABASE } from "../database/model";
import { useTranslate } from "../i18n";
import { isSample } from "../samples/mark";
import { lookInto } from "../shell/LinkPreview";
import { keyboardTarget, type Target } from "../shell/tree";
import { backend } from "../store/backend";
import type { Json } from "../store/types";
import { SYNCED, type Workspace } from "../store/workspace";
import { fold } from "../ui/Menu";
import { type Acts, BranchView, type Handle, type Memory, newMemory } from "./BranchView";
import { canCarry, carryTo, pageLinks, type Place, readPlaces, ROOT, spaceSource } from "./branches";
import { Lesson } from "./Lesson";
import { MapFind } from "./MapFind";
import { NetView, SETTING } from "./NetView";
import { PictureSheet } from "./PictureSheet";

interface Props {
  space: Workspace;
  commands: Commands;
  /** Defterin adı; haritanın ortasında yazar. */
  name: string;
  /** Yeni sayfaların kullanıcının seçtiği görünümü. */
  newLook: () => { icon?: Json; cover?: Json; style?: Json };
  tools: ReactNode;
  /** Çevresiyle birlikte öne çıkarılacak sayfa. */
  chosen?: string;
  notify: (text: string, undo?: () => void) => void;
  onOpen: (id: string) => void;
  onBeside: (id: string) => void;
}

const MOST_FOUND = 8;
/** Dallar görünümünde elle oynatılmış maddeler, düzen düzen. */
const PLACES = "mapPlaces";
type Saved = Record<string, Record<string, Place>>;
/** Bundan az ana dalı olan defterde yeni dal ekleten filiz de görünür. */
const FEW_MAINS = 5;
const WAYS = { ArrowUp: "up", ArrowDown: "down" } as const;

/** Haritanın son hâli, çalışma alanı açık kaldıkça durur. */
const memories = new WeakMap<Workspace, Memory>();
const memoryOf = (space: Workspace) => {
  let memory = memories.get(space);
  if (!memory) memories.set(space, (memory = newMemory()));
  return memory;
};

export function MapView({ space, commands, name, newLook, tools, chosen, notify, onOpen, onBeside }: Props) {
  const t = useTranslate();
  const map = useRef<Handle>(null);
  const [links, setLinks] = useState<[string, string][]>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const saved = (space.setting(SETTING) ?? {}) as { view?: unknown; taught?: unknown };
  const net = saved.view === "net";
  const [lesson, setLesson] = useState(saved.taught !== true && !net);
  const [picture, setPicture] = useState<ReturnType<Handle["picture"]>>();
  const [arranged, setArranged] = useState(false);
  const memory = memoryOf(space);
  const put = (change: object) => space.putSetting(SETTING, { ...saved, ...change } as NonNullable<Json>);

  useEffect(() => {
    let current = true;
    void space.saver
      .flush()
      .then(() => backend.graph())
      .then(
        (found) => current && setLinks(found),
        () => current && setFailed(true),
      );
    return () => void (current = false);
  }, [space]);

  const source = useMemo(() => spaceSource(space, (id) => isSample(space.page(id))), [space, space.version]);
  const ties = useMemo(() => pageLinks(links ?? [], (id) => space.page(id)?.kind === SYNCED), [links, space.version]);
  const pages = useMemo(() => space.livePages().filter((page) => !page.template && !isSample(page)), [space, space.version]);
  const wanted = fold(query.trim());
  const found = useMemo(() => (wanted ? pages.filter(({ title }) => fold(title || t("page.untitled")).includes(wanted)) : undefined), [wanted, pages]);
  const foundIds = useMemo(() => found && new Set(found.map(({ id }) => id)), [found]);

  useEffect(() => {
    if (chosen && !net) map.current?.reveal(chosen);
  }, [chosen, net]);

  const tell = (id: string, revert: () => boolean) => notify(t("map.moved", { title: space.page(id)?.title || t("page.untitled") }), () => void revert());
  const move = (id: string, { parent, index }: Target) => commands.movePage(id, parent, index);
  const acts: Acts = {
    open: onOpen,
    beside: onBeside,
    canAdd: (id) => id === ROOT || !!space.page(id),
    add: (id, index, title) => {
      const parent = id === ROOT ? null : id;
      if (parent && space.page(parent)?.kind === DATABASE) {
        if (!space.page(parent)!.locked) return commands.addRow(parent, { title, index });
        notify(t("map.dbLocked"));
        return undefined;
      }
      return commands.createPage({ parent, index, title, ...newLook() });
    },
    canRename: (id) => {
      const open = !space.page(id)?.locked;
      if (!open) notify(t("map.locked"));
      return open;
    },
    rename: (id, title) => commands.renamePage(id, title),
    canCarry: (id) => canCarry(space, id),
    canDrop: (id, over) => !!carryTo(space, id, over),
    carry: (id, over) => {
      const target = carryTo(space, id, over);
      if (target) tell(id, move(id, target));
    },
    shift: (id, key) => {
      const way = WAYS[key as keyof typeof WAYS];
      const target = way && keyboardTarget(space, id, way);
      if (target) move(id, target);
      return !!target;
    },
    preview: async (id) => lookInto(space, id),
  };
  const arrangement = space.setting(PLACES) as unknown as Saved | undefined;
  const places = useMemo(() => new Map(Object.entries(arrangement ?? {}).map(([layout, each]) => [layout, readPlaces(each)])), [arrangement]);
  acts.place = (layout, changes, how) => {
    const now = () => (space.setting(PLACES) ?? {}) as unknown as Saved;
    const write = (next: ReadonlyMap<string, Place | undefined>) => {
      // Kalıcı silinmiş sayfaların yeri de silinir.
      const kept = Object.entries({ ...now()[layout], ...Object.fromEntries(next) }).filter(([id, place]) => place && space.page(id));
      const { [layout]: _, ...rest } = now();
      space.putSetting(PLACES, (kept.length ? { ...rest, [layout]: Object.fromEntries(kept) } : rest) as unknown as NonNullable<Json>);
    };
    const before = new Map([...changes.keys()].map((id) => [id, now()[layout]?.[id]]));
    const revert = commands.aside({ undo: () => write(before), redo: () => write(changes) }, how === "keys" ? `place ${[...changes.keys()].join()}` : undefined);
    // Telefonda geri alma tuşu yoktur; düğmesi haberle gelir.
    if (how === "reset") notify(t("map.resetDone"), () => void revert());
    else if (how === "touch") notify(t("map.placed", { title: space.page([...changes.keys()][0]!)?.title || t("page.untitled") }), () => void revert());
  };
  const closeLesson = () => {
    setLesson(false);
    if (saved.taught !== true) put({ taught: true });
  };

  const views = (
    <span className="map-views" role="group" aria-label={t("map.views")}>
      <button type="button" aria-pressed={!net} onClick={() => put({ view: "branches" })}>
        {t("map.branches")}
      </button>
      <button type="button" aria-pressed={net} onClick={() => put({ view: "net" })}>
        {t("map.net")}
      </button>
    </span>
  );
  if (net) return <NetView space={space} tools={tools} views={views} links={links} failed={failed} chosen={chosen} onOpen={onOpen} onBeside={onBeside} />;

  const button = (label: string, icon: ReactNode, run: () => void, className = "") => (
    <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} onClick={run}>
      {icon}
    </button>
  );
  return (
    <div className="map" data-view="branches">
      <div className="topbar" data-tauri-drag-region>
        {tools}
        <h1 className="map-title" data-tauri-drag-region>
          {t("map.title")}
        </h1>
        <MapFind
          query={query}
          onQuery={setQuery}
          results={(found ?? []).slice(0, MOST_FOUND).map(({ id, icon, title }) => ({ id, icon, title: title || t("page.untitled") }))}
          onPick={(id) => {
            setQuery("");
            map.current?.reveal(id);
          }}
        />
      </div>
      <BranchView
        ref={map}
        source={source}
        name={name}
        pageOf={(id) => space.page(id)}
        parentOf={(id) => {
          const page = space.page(id);
          return page && (space.parentOf(page) ?? ROOT);
        }}
        links={ties}
        found={foundIds}
        memory={memory}
        acts={acts}
        placesOf={(layout) => places.get(layout)}
        onArranged={setArranged}
        label={t("map.title")}
        sprout={source.children(ROOT).length < FEW_MAINS}
      />
      {!pages.length && <p className="map-hint">{t("map.hint")}</p>}
      <p className="map-count" aria-live="polite">
        {pages.length > 0 && t("map.count", { pages: String(pages.length), links: String(ties.length) })}
      </p>
      <div className="map-bar" role="toolbar" aria-label={t("map.title")}>
        {views}
        <span className="map-rule" />
        {button(t("map.zoomOut"), <Minus />, () => map.current?.zoom(0.8), "map-zoom")}
        {button(t("map.zoomIn"), <Plus />, () => map.current?.zoom(1.25), "map-zoom")}
        {button(t("map.fit"), <CornersOut />, () => map.current?.fit())}
        {arranged && button(t("map.reset"), <ArrowCounterClockwise />, () => map.current?.reset())}
        {button(t("map.save"), <ImageSquare />, () => setPicture(map.current?.picture()))}
        {button(t("map.help"), <Question />, () => setLesson(true))}
      </div>
      {picture && <PictureSheet {...picture} name={`${name} - ${t("map.title")}`} notify={notify} onClose={() => setPicture(undefined)} />}
      {lesson && <Lesson onClose={closeLesson} />}
    </div>
  );
}
