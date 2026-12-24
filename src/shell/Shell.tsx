import { ArrowLeft, ArrowRight, ArrowsOutCardinal, PencilSimple, Plus, SidebarSimple, Smiley } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ACTIONS, type ActionId, readOverrides, resolveShortcuts } from "../actions/actions";
import { formatCombo, type Keymap, US_KEYMAP } from "../actions/keys";
import { menuSpec } from "../actions/menu";
import type { Commands } from "../commands";
import { type Language, LanguageContext, useTranslate } from "../i18n";
import { Settings } from "../settings/Settings";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { applyMode, readMode } from "../theme/mode";
import { IconPicker } from "../ui/IconPicker";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { Section } from "../ui/Section";
import { Toast, type ToastMessage } from "../ui/Toast";
import { current, START, step, visit } from "./history";
import { PageView } from "./PageView";
import { readExpanded, setExpanded } from "./PageTree";
import { SaveNotice } from "./SaveNotice";
import { Sidebar } from "./Sidebar";
import { system as realSystem } from "./system";
import type { Target } from "./tree";

interface Props {
  language: Language;
  space: Workspace;
  commands: Commands;
  system?: typeof realSystem;
}

type Overlay =
  | { name: "settings" }
  | { name: "menu"; id: string; anchor: Anchor }
  | { name: "move"; id: string; anchor: Anchor }
  | { name: "icon"; id: string };

const ZOOM_STEP = 1.1;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;

export function Shell(props: Props) {
  return (
    <LanguageContext value={props.language}>
      <ShellBody {...props} />
    </LanguageContext>
  );
}

function ShellBody({ language, space, commands, system = realSystem }: Props) {
  useSyncExternalStore(space.subscribe, () => space.version, () => space.version);
  const t = useTranslate();
  const [history, setHistory] = useState(START);
  const [overlay, setOverlay] = useState<Overlay>();
  const [toast, setToast] = useState<ToastMessage>();
  const [focusTitle, setFocusTitle] = useState({ id: "", count: 0 });
  const [recording, setRecording] = useState(false);
  const [keymap, setKeymap] = useState<Keymap>(US_KEYMAP);

  const alive = (id: string) => space.page(id)?.trashed_at === null;
  const place = current(history);
  const page = place !== null && alive(place) ? space.page(place) : undefined;
  const back = step(history, -1, alive);
  const forward = step(history, 1, alive);
  const sidebar = space.setting("sidebar") !== false;
  const mode = readMode(space.setting("mode"));
  const savedZoom = space.setting("zoom");
  const zoom = typeof savedZoom === "number" ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, savedZoom)) : 1;
  const savedKeys = space.setting("shortcuts");
  const overrides = useMemo(() => readOverrides(savedKeys), [savedKeys]);
  const shortcuts = useMemo(() => resolveShortcuts(keymap, overrides), [keymap, overrides]);

  const open = (id: string, title = false) => {
    setHistory((now) => visit(now, id));
    setFocusTitle(({ count }) => ({ id: title ? id : "", count: count + 1 }));
  };
  const create = (parent: string | null = null) => {
    const id = commands.createPage({ parent });
    if (parent) setExpanded(space, parent, true);
    open(id, true);
  };
  const move = (id: string, { parent, index }: Target) => {
    commands.movePage(id, parent, index);
    if (parent) setExpanded(space, parent, true);
  };
  const changeZoom = (factor: number) => {
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(factor * 100) / 100));
    space.putSetting("zoom", next);
    setToast({ text: t("zoom.now", { percent: String(Math.round(next * 100)) }) });
  };
  /** Arama kutusu gibi alanlar kendi yazdığını geri alır; başka her yerde sayfalar geri alınır. */
  const replay = (side: "undo" | "redo") => {
    const field = document.activeElement;
    const own = field instanceof HTMLInputElement && field.type !== "radio" && !field.hasAttribute("data-app-undo");
    if (own) document.execCommand(side);
    else commands[side]();
  };

  const warned = useRef(false);
  const leave = async (then: () => Promise<void>) => {
    // Kayıt olmuyorsa ilk istekte uyarı görünsün; ikinci istek kullanıcının kararıdır.
    if ((await space.saver.flush()) || warned.current) return then();
    warned.current = true;
    return system.showWindow();
  };

  const enabled = (id: ActionId) => {
    if (id === "back") return !!back;
    if (id === "forward") return !!forward;
    return true;
  };
  const run: Record<ActionId, () => void> = {
    settings: () => setOverlay({ name: "settings" }),
    quit: () => void leave(system.quit),
    newPage: () => {
      setOverlay(undefined);
      create();
    },
    closeWindow: () => void leave(system.hideWindow),
    undo: () => replay("undo"),
    redo: () => replay("redo"),
    toggleSidebar: () => space.putSetting("sidebar", !sidebar),
    toggleMode: () => space.putSetting("mode", document.documentElement.dataset.mode === "dark" ? "light" : "dark"),
    back: () => back && setHistory(back),
    forward: () => forward && setHistory(forward),
    actualSize: () => changeZoom(1),
    zoomIn: () => changeZoom(zoom * ZOOM_STEP),
    zoomOut: () => changeZoom(zoom / ZOOM_STEP),
  };

  const latest = useRef(run);
  latest.current = run;
  useEffect(() => {
    const menu = system.onMenu((id) => latest.current[id as ActionId]?.());
    const closing = system.onCloseRequested(() => void space.saver.flush());
    const readKeys = () =>
      void system.keymap().then(
        (keys) => setKeymap((old) => (JSON.stringify(old) === JSON.stringify(keys) || !Object.keys(keys).length ? old : keys)),
        () => {},
      );
    const flush = () => void space.saver.flush();
    readKeys();
    // Klavye düzeni başka uygulamadayken değişmiş olabilir.
    addEventListener("focus", readKeys);
    addEventListener("blur", flush);
    return () => {
      removeEventListener("focus", readKeys);
      removeEventListener("blur", flush);
      for (const listening of [menu, closing]) void listening.then((stop) => stop());
    };
  }, [space, system]);

  const spec = menuSpec(t, shortcuts, keymap, enabled);
  const menus = JSON.stringify(recording ? spec.map((menu) => ({ ...menu, items: [] })) : spec);
  useEffect(() => void system.setMenu(JSON.parse(menus)).catch((e) => console.error("Menü kurulamadı", e)), [menus, system]);
  useEffect(() => applyMode(document.documentElement, matchMedia("(prefers-color-scheme: dark)"), mode), [mode]);
  useEffect(() => void system.setZoom(zoom).catch(() => {}), [zoom, system]);

  const pageMenu = (id: string, anchor: Anchor): MenuItem[] => [
    { id: "add", icon: <Plus />, label: t("page.addInside"), run: () => create(id) },
    { id: "rename", icon: <PencilSimple />, label: t("page.rename"), run: () => open(id, true) },
    { id: "icon", icon: <Smiley />, label: t("page.icon"), run: () => setOverlay({ name: "icon", id }) },
    "-",
    {
      id: "move",
      icon: <ArrowsOutCardinal />,
      label: t("page.moveTo"),
      run: () => setOverlay({ name: "move", id, anchor }),
    },
  ];
  const moveMenu = (id: string): MenuItem[] => {
    const from = space.page(id)?.parent ?? null;
    const go = (parent: string | null, place: string) => () => {
      const wasOpen = parent !== null && readExpanded(space).has(parent);
      move(id, { parent, index: space.children(parent).length });
      setToast({
        text: t("page.moved", { place }),
        action: {
          label: t("action.undo"),
          run: () => {
            commands.undo();
            if (parent !== null) setExpanded(space, parent, wasOpen);
          },
        },
      });
    };
    const items: MenuItem[] = [];
    if (from !== null) items.push({ id: "", label: t("page.moveTop"), run: go(null, t("page.moveTop")) });
    const add = (parent: string | null) => {
      for (const other of space.children(parent)) {
        if (other.id === id) continue;
        const label = other.title || t("page.untitled");
        if (other.id !== from) {
          items.push({ id: other.id, icon: <PageIcon value={other.icon} />, label, run: go(other.id, label) });
        }
        add(other.id);
      }
    };
    add(null);
    return items;
  };

  const closeOverlay = useCallback(() => setOverlay(undefined), []);
  const closeToast = useCallback(() => setToast(undefined), []);
  const hint = (id: ActionId) => {
    const combo = shortcuts[id];
    const label = t(ACTIONS[id].label);
    return combo ? `${label} ${formatCombo(combo, keymap, language)}` : label;
  };
  const sidebarButton = (
    <button
      type="button"
      className="icon-button"
      aria-label={t("action.toggleSidebar")}
      aria-expanded={sidebar}
      title={hint("toggleSidebar")}
      onClick={run.toggleSidebar}
    >
      <SidebarSimple />
    </button>
  );
  const overlayPage = overlay && "id" in overlay ? space.page(overlay.id) : undefined;

  return (
    <div className="shell" data-sidebar={sidebar ? "" : undefined}>
      {sidebar && (
        <aside className="sidebar" aria-label={t("sidebar.label")}>
          <div className="sidebar-top" data-tauri-drag-region>
            {sidebarButton}
          </div>
          <Section>
            <Sidebar
              key="sidebar"
              space={space}
              openId={page?.id ?? null}
              onOpen={open}
              onMove={move}
              onAdd={create}
              onMenu={(id, anchor) => setOverlay({ name: "menu", id, anchor })}
              onNew={() => create()}
              onSettings={run.settings}
            />
          </Section>
        </aside>
      )}
      <main className="paper">
        <Section key={page?.id ?? "start"}>
          <PageView
            page={page}
            commands={commands}
            focusTitle={page && focusTitle.id === page.id ? focusTitle.count : 0}
            onIcon={() => page && setOverlay({ name: "icon", id: page.id })}
          >
            {!sidebar && sidebarButton}
            <button
              type="button"
              className="icon-button"
              aria-label={t("action.back")}
              title={hint("back")}
              disabled={!back}
              onClick={run.back}
            >
              <ArrowLeft />
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label={t("action.forward")}
              title={hint("forward")}
              disabled={!forward}
              onClick={run.forward}
            >
              <ArrowRight />
            </button>
          </PageView>
        </Section>
      </main>
      {overlay?.name === "settings" && (
        <Settings
          mode={mode}
          onMode={(choice) => space.putSetting("mode", choice)}
          shortcuts={shortcuts}
          overrides={overrides}
          keymap={keymap}
          onChange={(next) => space.putSetting("shortcuts", next as Json)}
          onRecording={setRecording}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "menu" && overlayPage && (
        <Menu
          label={t("page.menu")}
          items={pageMenu(overlay.id, overlay.anchor)}
          anchor={overlay.anchor}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "move" && overlayPage && (
        <Menu
          key="move"
          label={t("page.moveTo")}
          items={moveMenu(overlay.id)}
          anchor={overlay.anchor}
          searchable
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "icon" && overlayPage && (
        <IconPicker
          value={overlayPage.icon}
          onPick={(icon) => commands.updatePage(overlayPage.id, { icon: icon as unknown as Json })}
          onClose={closeOverlay}
        />
      )}
      <Toast message={toast} onClose={closeToast} />
      <SaveNotice language={language} saver={space.saver} />
    </div>
  );
}
