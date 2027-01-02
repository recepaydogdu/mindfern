import {
  ClockCounterClockwise,
  DownloadSimple,
  ArrowLeft,
  ArrowRight,
  ArrowsHorizontal,
  ArrowsOutCardinal,
  ArrowsInSimple,
  ArrowsOutSimple,
  Copy,
  ImageSquare,
  LinkSimple,
  Lock,
  LockOpen,
  PencilSimple,
  Plus,
  Plant,
  Notepad,
  PushPin,
  PushPinSlash,
  Browsers,
  CalendarPlus,
  Cards,
  MonitorPlay,
  PresentationChart,
  Timer as TimerIcon,
  House,
  CheckSquare,
  SlidersHorizontal,
  CalendarCheck,
  GearSix,
  ChatCircleText,
  Graph as GraphIcon,
  SidebarSimple,
  SquareSplitHorizontal,
  SquaresFour,
  Smiley,
  X,
  TextAa,
  TextT,
  Trash,
  TreeStructure,
  ArrowBendUpLeft,
  IconContext,
} from "@phosphor-icons/react";
import { type DateValue, readFields, underOf, valueOf } from "../database/model";
import { writeCalendar } from "../calendar/write";
import { type ComponentProps, Fragment, type ReactNode, type RefObject, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ACTIONS, type ActionId, readOverrides, resolveShortcuts } from "../actions/actions";
import { formatCombo, type Keymap, US_KEYMAP, sameCombo } from "../actions/keys";
import { menuSpec } from "../actions/menu";
import { Calendars } from "../calendar/calendars";
import type { Commands } from "../commands";
import { DatabaseView, starter } from "../database/DatabaseView";
import { DatabaseContext, type DatabaseHost } from "../database/host";
import { CALM, canFill, Filler } from "../database/fill";
import { Boards } from "../board/board";
import { BoardView } from "../board/BoardView";
import { BOARD } from "../board/model";
import { InkContext } from "../ink/InkBlock";
import { Inks } from "../ink/ink";
import { INK } from "../ink/model";
import { InkView } from "../ink/InkView";
import { Books } from "../sheet/book";
import { SHEET } from "../sheet/model";
import { SheetView } from "../sheet/SheetView";
import { DATABASE } from "../database/model";
import type { ButtonProps } from "../editor/host";
import { databaseOf, RowFields } from "../database/Row";
import { addFiles, followTimeLink, formatSize } from "../editor/media";
import { type ExportKind, exportPage, kindsFor, mailFor, pageText } from "../export/save";
import { everything, namesIn } from "../export/everything";
import { AnnouncementStrip, keepStarted, startedOn } from "../announcements/AnnouncementStrip";
import { fileName, toMarkdown } from "../export/markdown";
import { bring } from "../import/bring";
import { saveHaul, sourceOf } from "../import/save";
import type { Source } from "../import/zip";
import { gather } from "../export/gather";
import { imagesIn, loadPictures } from "../export/pictures";
import { useMirror } from "../mirror/useMirror";
import { ExportBox } from "../transfer/ExportBox";
import { ImportBox } from "../transfer/ImportBox";
import { MissedCard } from "../reminders/MissedCard";
import { DIGEST_SETTING, NOTICE_SETTING, readDigests, readNotices, writeNotices } from "../reminders/plan";
import { useReminders } from "../reminders/useReminders";
import { HistoryPanel } from "../history/HistoryPanel";
import { Corner } from "../mascot/Corner";
import { mascotArea, MASCOTS_SETTING, type MascotSettings, readMascots } from "../mascot/settings";
import { SearchBox } from "../search/SearchBox";
import { BACKUP } from "../settings/Backup";
import { SampleStrip } from "../sample/SampleStrip";
import { account, backend, FILES_CAME, fileUrl, links, type Restored, sync, type TextFile } from "../store/backend";
import { arrive } from "../store/arrive";
import type { LinkStatus } from "../store/cloud";
import { syncRound } from "../store/round";
import type { Followed } from "../store/sync";
import { errorKind } from "../store/types";
import { dayId } from "../editor/dates";
import { writeAtTop } from "../editor/blocks";
import { Documents } from "../editor/documents";
import { EditorView } from "../editor/EditorView";
import { countText, linkMention, pageLink, readPageLink, summarize, type StoredContent, toStored, type EditorBlock } from "../editor/format";
import type { Editor } from "../editor/schema";
import { type Language, LanguageContext, type MessageKey, useTranslate } from "../i18n";
import { Settings, type Tab } from "../settings/Settings";
import { readTrashDays, TRASH_DAYS } from "../settings/trash";
import { areaFor } from "../sample/area";
import { AskSample } from "../samples/AskSample";
import { clearStarters, previewStarters, type StarterClear } from "../samples/clear";
import { ClearBox } from "../samples/ClearBox";
import { plantStarter, type PreparedStarter, prepareStarter } from "../samples/plant";
import { hasStarters, starterOf, startersIn } from "../samples/starter";
import { buildStarter, dealStarterCards } from "../starters";
import { buildSample, type SampleKind } from "../samples/build";
import { isSample } from "../samples/mark";
import { SampleBar } from "../samples/SampleBar";
import { clearSamples, keepSamples } from "../samples/work";
import { newCover, PAGE_FONTS, readCover, readStyle } from "../store/look";
import type { Json, Page } from "../store/types";
import type { TrashItem, Workspace } from "../store/workspace";
import { applyLook, type Look, pagePaper } from "../theme/look";
import { type Mode, type ModeChoice, readMode, watchMode } from "../theme/mode";
import { WarmLight } from "../theme/WarmLight";
import { Water } from "../theme/Water";
import { CoverPicker } from "../ui/CoverPicker";
import { PaperPicker } from "../ui/PaperPicker";
import { IconPicker } from "../ui/IconPicker";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { Section } from "../ui/Section";
import { isCounted, type Planned, readItems, waitingTodos } from "../home/agenda";
import { Capture, DAILY_PARENT, readTarget } from "../home/capture";
import { HomeView, listTasks, useNow, useOpenTasks } from "../home/HomeView";
import { HOME_HIDDEN, HOME_PARTS } from "../home/parts";
import { QUICK, type QuickEvents, readQuick } from "../home/quickLink";
import { PlanView } from "../home/PlanView";
import { usePlannedTodos } from "../home/planned";
import { WeekReview } from "../home/WeekReview";
import { controlPresent, Present } from "../present/Present";
import { Prompter } from "../present/Prompter";
import { FocusTimer } from "../study/FocusTimer";
import { StudyView } from "../study/StudyView";
import { startTimer, type Timer } from "../study/timer";
import { Toast, type ToastMessage } from "../ui/Toast";
import { Notes } from "../notes/notes";
import { NotesPanel } from "../notes/NotesPanel";
import "../notes/notes.css";
import { abilities } from "./abilities";
import { tabsFromAddress, useAddress } from "./address";
import { useBackCloses } from "./backLayer";
import { useDevice } from "./device";
import { Drawer } from "./Drawer";
import { DAILY_TEMPLATE, ownTemplate, PAGE_TEMPLATE, readSeed, type Seed, seedOf, writeSeed } from "../templates/seed";
import { TemplatesView } from "../templates/TemplatesView";
import { MapView } from "../map/MapView";
import { current, type History, isScreen, MAP, START, step, TEMPLATES, TRASH, visit } from "./history";
import { type PageFacts, PageInfo, PageLinks, usePageFacts } from "./PageLinks";
import { useIntent, useScrollMemory } from "./gestures";
import { LinkPreview } from "./LinkPreview";
import { Resizer } from "./Resizer";
import { extrasOf } from "./extras";
import { isNotesOnly, readHidden, readSidebarView, SIDEBAR_VIEW, withHidden, withNotesOnly, withoutFeatures } from "./sidebarParts";
import { TabBar } from "./TabBar";
import { activeTab, closeOthers, closeTab, mapTabs, MOST_TABS, moveTab, nextTab, openTab, readTabs, storeTabs, type Tabs } from "./tabs";
import { PageView, Paper } from "./PageView";
import { readExpanded, setExpanded } from "./PageTree";
import { MissingView, readRecent, rememberPage } from "./places";
import { RowPeek } from "./RowPeek";
import { ShareBox } from "../share/ShareBox";
import { SaveNotice } from "./SaveNotice";
import { untilText } from "./until";
import { WholePage } from "./WholePage";
import { SpaceBox } from "../spaces/SpaceBox";
import { SpaceButton } from "../spaces/SpaceButton";
import { SpaceMark } from "../spaces/SpaceMark";
import { needsYou } from "../spaces/SpaceCloud";
import { changeLook, changeScreen, changeSidebar, foldsFeatures, homeHiddenOf, homeOrderOf, kindValue, lookOf, mixLook, readKind, resetLook, screenIn, sidebarOf, SPACE_KIND, SPACE_LOOK, type SpaceKind } from "../spaces/own";
import { type Arrival, arrival, leaveFor, spaceName, type Spaces, takeBack } from "../spaces/spaces";
import { Sidebar } from "./Sidebar";
import { useLogin } from "./useLogin";
import packageInfo from "../../package.json";
import { RELEASES } from "../updates/UpdateSettings";
import { changesOf } from "../updates/news";
import { SEEN_VERSION, UPDATES, useUpdates } from "../updates/useUpdates";
import { countPages } from "./countPages";
import { readRegion, setRegion } from "../i18n/region";
import { MAIL, mailAddress, readMail } from "../settings/mail";
import { readAccess, writeAccess } from "../mcp/access";
import { ChatPanel } from "../assistant/ChatPanel";
import { PlugSettings } from "../plugs/PlugSettings";
import { RoutineSettings } from "../assistant/RoutineSettings";
import { isReady, readSettings, writeSettings } from "../assistant/settings";
import { useAssistant } from "../assistant/useAssistant";
import { ToolError } from "../mcp/schema";
import type { Tools } from "../mcp/tool";
import { ApprovalCard } from "../mcp/ApprovalCard";
import { ASK_NOTICE, useMcp } from "../mcp/useMcp";
import { lookOfNew, NEW_PAGE, readNewPage, ROWS_OPEN, readRowsOpen, SAMPLES } from "../settings/newPage";
import { PROFILE, readProfile } from "../settings/profile";
import { canPlay, Intro } from "../welcome/Intro";
import { AreasNote, tellAreas, wasToldAreas, WELCOMED } from "../welcome/AreasNote";
import { nameOf } from "../welcome/choices";
import { Pick } from "../welcome/Pick";
import { spaceButton, SpaceTip } from "../welcome/SpaceTip";
import { Meet } from "../welcome/Meet";
import { addProblem } from "../ui/images";
import { VoiceContext } from "../voice/context";
import { RecordingBar } from "../voice/RecordingBar";
import { SPEECH_LANGUAGE, useVoice, voiceName } from "../voice/useVoice";
import { Confirm } from "../ui/Confirm";
import { system as realSystem } from "./system";
import { TrashLook } from "./TrashLook";
import { TrashView } from "./TrashView";
import { pageTrail, shownInTree, type Target, treeChildren } from "./tree";
import { mainKey, otherKey } from "../actions/modifier";

interface Props {
  language: Language;
  space: Workspace;
  commands: Commands;
  spaces?: Spaces;
  system?: typeof realSystem;
}

type Overlay =
  | { name: "settings"; first?: Tab; next?: Overlay }
  /** İlk açılıştaki tek ekran. */
  | { name: "welcome" }
  | { name: "meet" }
  | { name: "spaces"; anchor: Anchor }
  | { name: "space"; id?: string; next?: Overlay }
  | { name: "spaceDelete"; id: string }
  | { name: "sample"; kind: SampleKind }
  | { name: "clear" }
  | { name: "import"; next?: Overlay }
  | { name: "export"; id: string }
  | { name: "menu" | "pageMenu" | "show" | "font" | "paper" | "cover"; id: string; anchor: Anchor }
  | { name: "rowMenu"; id: string; anchor: Anchor; more?: MenuItem[] }
  | { name: "search" | "week" }
  | { name: "plan"; plan: Planned[] }
  | { name: "present" | "prompter" | "study"; id: string }
  | { name: "home"; anchor: Anchor }
  | { name: "tab"; id: string; anchor: Anchor }
  | { name: "move"; id: string; anchor: Anchor }
  | { name: "icon"; id: string }
  | { name: "trashed"; item: TrashItem };

interface Pane {
  host: ComponentProps<typeof EditorView>["host"];
  tools: ReactNode;
  /** Üst sayfalar üst çubukta yazar; dar olan yan bölmede yazmaz. */
  trail?: boolean;
  editor: RefObject<Editor | null>;
  onReady: (editor: Editor | null) => void;
  facts: PageFacts;
}

/** Şablon dosyasının en büyük boyu. */
const MOST_TEMPLATE = 30 * 1024 * 1024;
/** Odak tahtadaysa yakınlaştırmayı tahta üstlenir. */
const boardZoom = (detail: string) =>
  !(document.activeElement?.closest(".whiteboard")?.dispatchEvent(new CustomEvent("board-zoom", { detail, cancelable: true })) ?? true);
const ZOOM_STEP = 1.1;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 3;

/** İçindeki işlevler hep güncel kalır ama nesnenin kendisi değişmez; editör boşuna yeniden çizilmez. */
function useStable<T extends Record<string, (...args: never[]) => unknown>>(functions: T): T {
  const latest = useRef(functions);
  latest.current = functions;
  return useMemo(
    () =>
      Object.fromEntries(
        Object.keys(latest.current).map((name) => [name, (...args: never[]) => latest.current[name]!(...args)]),
      ) as T,
    [],
  );
}

export function Shell(props: Props) {
  const { space } = props;
  useSyncExternalStore(space.subscribe, () => space.version, () => space.version);
  const chosen = space.setting(LANGUAGE);
  const language = chosen === "tr" || chosen === "en" ? chosen : props.language;
  // Çocuklar çizilmeden önce kurulur; saat ve hafta yazan her yer aynı seçimi görür.
  setRegion(readRegion(space.setting(CLOCK), space.setting(WEEK)));
  useLayoutEffect(() => void (document.documentElement.lang = language), [language]);
  return (
    <LanguageContext value={language}>
      <ShellBody {...props} language={language} />
    </LanguageContext>
  );
}

/** Kullanıcının seçtiği dil; yoksa bilgisayarın dili kullanılır. */
const LANGUAGE = "language";
const CLOCK = "clock";
const WEEK = "week";
/** İlk açılış bitti ya da atlandı. */
/** İlk ekranda sunucunun yanıtı en çok bu kadar beklenir. */
const LOOK_WAIT = 8000;
/** İlk ekran açıkken çalışan komutlar. */
const WHILE_PICKING: ReadonlySet<string> = new Set<ActionId>(["quit", "closeWindow", "toggleMode", "actualSize", "zoomIn", "zoomOut"]);
/** Kenar çubuğundaki simgeler Gölgelik'te dolu çizilir. */
const LINED = { color: "currentColor", size: "1em", weight: "regular", mirrored: false } as const;
const FILLED = { ...LINED, weight: "fill" } as const;

const NOTHING = () => () => {};
const TABS = "tabs";
/** Açılışta ana sayfa mı, son sayfa mı gelsin? */
const OPENING = "opening";
const WORD_COUNT = "wordCount";
/** Geri yüklemenin sonucu, uygulama yeniden açılınca gösterilir. */
const RESTORED = "restored";

function ShellBody({ language, space, commands, spaces, system = realSystem }: Props) {
  useSyncExternalStore(spaces?.subscribe ?? NOTHING, () => spaces?.version, () => spaces?.version);
  useSyncExternalStore(space.subscribe, () => space.version, () => space.version);
  const t = useTranslate();
  const here = spaces?.open.id ?? "";
  const [tabs, setTabs] = useState(() => {
    if (abilities.address) {
      const found = tabsFromAddress(here, (id) => space.isLive(id));
      const last = space.setting(OPENING) === "last" && location.pathname === "/" && found.list.length === 1 && readRecent(space)[0];
      return last ? mapTabs(found, () => ({ places: [last.id], at: 0 })) : found;
    }
    const saved = readTabs(space.setting(TABS), (id) => space.isLive(id));
    const last = space.setting(OPENING) === "last" && saved.list.length === 1 && readRecent(space)[0];
    return last ? mapTabs(saved, () => ({ places: [last.id], at: 0 })) : saved;
  });
  const { history } = activeTab(tabs);
  const setHistory = (next: History | ((now: History) => History)) =>
    setTabs((now) => mapTabs(now, (old, { id }) => (id === activeTab(now).id ? (typeof next === "function" ? next(old) : next) : old)));
  /** Yanda açık duran sayfa ve gezdikleri. */
  const [beside, setBeside] = useState<History>();
  const [focused, setFocused] = useState(false);
  const [overlay, setOverlay] = useState<Overlay | undefined>(() => (space.setting(WELCOMED) === undefined && !space.livePages().length && !space.trash().length ? { name: "welcome" } : undefined));
  const closeOverlay = useCallback(() => setOverlay(undefined), []);
  /** İlk ekran açık; içe aktarma ya da yedek penceresi onun üstünde olabilir. */
  const picking = overlay?.name === "welcome" || (!!overlay && "next" in overlay && overlay.next?.name === "welcome");
  /** İlk ekrandan geçtiği gün yazılır; ondan önceki yenilikler duyurulmaz. */
  const picked = useRef(false);
  useLayoutEffect(() => {
    if (picked.current && !picking && space.setting(WELCOMED) !== undefined) keepStarted(space);
    picked.current = picking;
  }, [picking]);
  /** İlk alan kurulunca bir kez çıkan ipucu ve çıktığı yer. */
  const [tip, setTip] = useState<{ at: string | null }>();
  const closeTip = useCallback(() => setTip(undefined), []);
  /** Mindfern'i önceden kullanana hazır alanlar bir kez söylenir. */
  const [areasNew, setAreasNew] = useState(() => !abilities.sample && !picking && !readKind(space.setting(SPACE_KIND)) && !wasToldAreas(space));
  const areasWait = areasNew && !!spaces?.closed && !spaces.closed.some(({ notes }) => readKind(notes.setting(SPACE_KIND)));
  const closeAreas = () => {
    setAreasNew(false);
    tellAreas(space);
  };
  const [toast, setToast] = useState<ToastMessage>();
  const [focusTitle, setFocusTitle] = useState({ id: "", count: 0 });
  const [find, setFind] = useState({ page: "", count: 0 });
  const [target, setTarget] = useState<{ page: string; block: string; count: number }>();
  const editor = useRef<Editor | null>(null);
  const setEditor = useCallback((ready: Editor | null) => void (editor.current = ready), []);
  const documents = useMemo(() => new Documents(space, language), [space, language]);
  const capture = useMemo(() => new Capture(space, commands, documents, t, language), [space, commands, documents, t, language]);
  const boards = useMemo(() => new Boards(space), [space]);
  const calendars = useMemo(() => new Calendars(space), [space]);
  useSyncExternalStore(calendars.subscribe, () => calendars.version, () => calendars.version);
  useEffect(() => {
    void calendars.open();
    const renew = () => void calendars.refresh();
    const timer = setInterval(renew, 10 * 60 * 1000);
    addEventListener("focus", renew);
    return () => {
      clearInterval(timer);
      removeEventListener("focus", renew);
    };
  }, [calendars]);
  const books = useMemo(() => new Books(space), [space]);
  const inks = useMemo(() => new Inks(space), [space]);
  const inkContext = useMemo(() => ({ space, inks }), [space, inks]);
  books.firstName = `${t("sheet.tab")} 1`;
  const sideEditor = useRef<Editor | null>(null);
  const setSideEditor = useCallback((ready: Editor | null) => void (sideEditor.current = ready), []);
  const notes = useMemo(() => new Notes(space, backend.notes), [space]);
  useSyncExternalStore(notes.subscribe, () => notes.version, () => notes.version);
  /** Yandaki panelde geçmişi ya da notları gösterilen sayfa. */
  const [panel, setPanel] = useState<{ page: string; name: "history" | "notes"; note?: string }>();
  /** Haritada çevresiyle gösterilecek sayfa. */
  const [mapped, setMapped] = useState<string>();
  /** Yanda açık duran satır ve başlığına odaklanma isteği. */
  const [peeked, setPeeked] = useState({ id: "", title: 0 });
  const peekEditor = useRef<Editor | null>(null);
  const setPeekEditor = useCallback((ready: Editor | null) => void (peekEditor.current = ready), []);
  const [timer, setTimer] = useState<Timer>();
  const [recording, setRecording] = useState(false);
  const [keymap, setKeymap] = useState<Keymap>(US_KEYMAP);

  const alive = (id: string) => isScreen(id) || space.isLive(id);
  const place = current(history);
  const page = place !== null && space.isLive(place) ? space.page(place) : undefined;
  const peek = page && peeked.id !== page.id && space.isLive(peeked.id) ? space.page(peeked.id) : undefined;
  const besideId = beside && current(beside);
  const side = besideId && besideId !== page?.id && space.isLive(besideId) ? space.page(besideId) : undefined;
  documents.kept = side?.id;
  const missing = place !== null && !alive(place);
  useEffect(() => {
    if (tip && (overlay || tip.at !== place)) setTip(undefined);
  }, [tip, overlay, place]);
  const browse = useAddress(here, spaces?.many ?? false, tabs, setTabs);
  const back = step(history, -1, alive);
  const forward = step(history, 1, alive);
  const { narrow, touch } = useDevice();
  /** Dar ekranda kenar çubuğu çekmecedir; açık olması saklanmaz, öbür cihazlardakini de değiştirmez. */
  const [drawer, setDrawer] = useState(false);
  const closeDrawer = () => setDrawer(false);
  useEffect(() => {
    if (!narrow) setDrawer(false);
  }, [narrow]);
  const sidebar = narrow ? drawer : space.setting("sidebar") !== false;
  const mode = readMode(space.setting("mode"));
  const [shownMode, setShownMode] = useState<Mode>("light");
  const looks = [space.setting("look"), space.setting(SPACE_KIND), space.setting(SPACE_LOOK)] as const;
  const look = useMemo(() => mixLook(...looks), looks);
  const [intro, setIntro] = useState(() => !arrival && overlay?.name !== "welcome" && look.intro && look.motion && canPlay());
  const endIntro = useCallback(() => setIntro(false), []);
  const region = readRegion(space.setting(CLOCK), space.setting(WEEK));
  /** Seçilen saat ya da hafta değişince tarih yazan editörler de yeniden çizilsin. */
  const regionKey = `${region.clock} ${region.week}`;
  const rowsOpen = readRowsOpen(space.setting(ROWS_OPEN));
  const newPageLook = () => lookOfNew(readNewPage(space.setting(NEW_PAGE)));
  const login = useLogin(system, overlay?.name === "settings");
  const savedHidden = sidebarOf(space);
  const notesOnly = isNotesOnly(savedHidden);
  const folded = notesOnly || foldsFeatures(space);
  const savedMascots = space.setting(MASCOTS_SETTING);
  const mascots = useMemo(() => readMascots(savedMascots), [savedMascots]);
  const kind = useMemo(() => readKind(looks[1]), [looks[1]]);
  const area = mascotArea(kind);
  const setMascots = (change: Partial<MascotSettings>) => space.putSetting(MASCOTS_SETTING, { ...mascots, ...change });
  const setMode = (choice: ModeChoice) => space.putSetting("mode", choice);
  const setLook = (change: Partial<Look>) => void changeLook(space, change);
  const savedZoom = space.setting("zoom");
  const zoom = typeof savedZoom === "number" ? Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, savedZoom)) : 1;
  const savedKeys = space.setting("shortcuts");
  const overrides = useMemo(() => readOverrides(savedKeys), [savedKeys]);
  const shortcuts = useMemo(() => resolveShortcuts(keymap, overrides), [keymap, overrides]);

  const closePeek = () => setPeeked(({ title }) => ({ id: "", title }));
  const openPeek = (id: string, title = false) => {
    // Yandaki veritabanının satırı da yanda açılır; asıl sayfa yerinde kalır.
    if (intent.current.from === "side" || intent.current.to !== "here") return go(id, { title });
    setPanel(undefined);
    setPeeked((old) => ({ id, title: title ? old.title + 1 : old.id === id ? old.title : 0 }));
  };
  /** Satır, ayarda seçildiği gibi yanda ya da bütün sayfada açılır. */
  const openRow = (id: string, title = false) => (rowsOpen === "page" ? go(id, { title }) : openPeek(id, title));
  /** Son tıklamanın nereden geldiği ve nereye açılacağı: ⌘ yeni sekme, ⌥ yanda, düz tıklama olduğu bölmede. */
  const intent = useIntent();
  const openInTab = (id: string | null) => {
    closeDrawer();
    const next = openTab(tabs, id);
    if (!next) return setToast({ text: t("tabs.full", { count: String(MOST_TABS) }) });
    closePeek();
    setTabs(next);
  };
  const openBeside = (id: string) => {
    closePeek();
    setPanel(undefined);
    setChatOpen(false);
    setFocused(false);
    // Aynı sayfa iki yerde birden yazılmaz; açık olan yana geçer, yerine önceki sayfa gelir.
    if (id === page?.id) setHistory((now) => step(now, -1, (other) => other !== id && alive(other)) ?? visit(now, null));
    setBeside((now) => (now ? visit(now, id) : { places: [id], at: 0 }));
  };
  const go = (id: string | null, { title = false } = {}) => {
    closeDrawer();
    const { to, from } = intent.current;
    if (id !== null && !isScreen(id) && (to === "beside" || (to === "here" && from === "side"))) openBeside(id);
    else if (to === "tab") openInTab(id);
    else {
      closePeek();
      setHistory((now) => visit(now, id));
    }
    setFocusTitle(({ count }) => ({ id: title && id ? id : "", count: count + 1 }));
  };
  const open = (id: string, title = false) => go(id, { title });
  const openPage = (id: string, block?: string) => {
    goTo(id);
    setTarget((old) => (block ? { page: id, block, count: (old?.count ?? 0) + 1 } : undefined));
  };
  documents.onLink = (href) => {
    const inside = readPageLink(href);
    if (inside) openPage(inside.page, inside.block);
    else if (followTimeLink(href)) return;
    else system.openUrl(mailAddress(href, readMail(space.setting(MAIL)))).catch(() => setToast({ text: t("editor.linkFailed") }));
  };
  const addTo: Documents["onFiles"] = (editor, files, at) =>
    void addFiles(
      editor,
      files,
      ({ name }, error) => setToast({ text: t(addProblem(error), { name }) }),
      at,
    );
  documents.onFiles = addTo;
  const create = (parent: string | null = null) => {
    if (parent && space.page(parent)?.kind === DATABASE) {
      if (space.page(parent)!.locked) return setToast({ text: t("database.locked") });
      goTo(parent);
      return openRow(commands.addRow(parent), true);
    }
    const show = (id: string) => {
      if (parent) setExpanded(space, parent, true);
      open(id, true);
    };
    const template = ownTemplate(space, PAGE_TEMPLATE);
    if (!template) return show(commands.createPage({ parent, ...newPageLook() }));
    seedOf(space, template).then(
      (seed) => show(commands.plant(seed, { parent, title: "" })),
      (error) => {
        console.error("Şablon okunamadı", error);
        show(commands.createPage({ parent, ...newPageLook() }));
      },
    );
  };
  const setNotesOnly = (on: boolean) => void changeScreen(space, on);
  /** Tanıtımı atlayana, onu sonra nerede bulacağı söylenir. */
  const sayWhereMeet = () => setToast({ text: t("meet.later"), action: { label: t("settings.show"), run: () => setOverlay({ name: "meet" }) } });
  const starting = useRef(false);
  /** İlk ekran seçim yapılmadan kapandı: notlar içe aktarıldı ya da başka cihazda başlandı. */
  const leaveFirst = () => {
    if (space.setting(WELCOMED) === undefined && !space.livePages().length) return false;
    tellAreas(space);
    // Öbür cihaz alana ad da koymuştur.
    void spaces?.refresh().catch(() => {});
    closeOverlay();
    return true;
  };
  useEffect(() => {
    if (overlay?.name === "welcome" && !starting.current) leaveFirst();
  }, [overlay, space.version]);
  /** İlk ekranda bu cihazın alana verdiği ad. */
  const given = useRef<string>(undefined);
  const naming = useRef(false);
  /** Yedek yükleniyor: türü önce, adı sonra gelir. Arada türün adı konursa yedekteki ad yerini bulamaz. */
  const restoring = useRef(false);
  /** Bağlantı gelince adı yeniden dener; bir tane durur. */
  const nameAgain = useRef<() => void>(undefined);
  const forgetName = () => nameAgain.current && removeEventListener("online", nameAgain.current);
  useEffect(() => forgetName, []);
  /** Ad türü izler: iki cihazda birden başlanırsa hangi tür kaldıysa ad da onunkidir. Kişinin verdiği ada dokunulmaz. */
  const nameArea = async () => {
    if (!spaces || naming.current || restoring.current) return;
    naming.current = true;
    forgetName();
    try {
      for (;;) {
        const kind = readKind(space.setting(SPACE_KIND));
        const name = kind && t(nameOf(kind));
        const now = spaces.open.name;
        if (!name || now === name || (now && now !== given.current)) break;
        given.current = name;
        await spaces.change(here, { name });
        if (spaces.open.name !== name) break;
      }
    } catch (error) {
      console.error("Alanın adı yazılamadı", error);
      // Bağlantı gelince konur. Gelmeden her tuşta yeniden denenmez; başka bir hataysa 5 sn sonraki değişiklikte denenir.
      const timer = setTimeout(() => (naming.current = false), 5000);
      nameAgain.current = () => {
        clearTimeout(timer);
        naming.current = false;
        void nameArea();
      };
      addEventListener("online", nameAgain.current);
      return;
    }
    naming.current = false;
  };
  useEffect(() => {
    // Adı konamadan sayfa yenilenmişse de tür adını verir.
    if (abilities.address && (given.current || !spaces?.open.name)) void nameArea();
  }, [space.version]);
  /** Alan sunucuda dolu mu? Yanıt gelmezse ya da çok gecikirse hata verir; bilinmeden bir şey yazılmaz. */
  const filledThere = async (id: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, fail) => (timer = setTimeout(() => fail({ kind: navigator.onLine ? "late" : "offline", message: "yanıt gelmedi" }), LOOK_WAIT)));
    try {
      const { pages, settings } = await Promise.race([spaces!.io.look(id), late]);
      return pages.length > 0 || settings[WELCOMED] !== undefined;
    } finally {
      clearTimeout(timer);
    }
  };
  /** İlk ekrandaki seçim: türü, hazır sayfaları ve "karşılandı" işareti tek kayıtta yazılır. Kurulamazsa söylenecek yazıyı döndürür. */
  const startFirst = async (choice: SpaceKind): Promise<MessageKey | undefined> => {
    starting.current = true;
    let wrote = false;
    try {
      // Aynı hesapla başka cihazda az önce başlanmış olabilir; ikinci takım yazılmaz.
      if (abilities.address && spaces && (await filledThere(here))) {
        location.reload();
        return undefined;
      }
      const ready = await prepareStarter(buildStarter(choice, { turkish: language === "tr", now: new Date(), touch }), space.children(null));
      // Beklerken öbür cihazın sayfaları gelmiş olabilir.
      if (leaveFirst()) return undefined;
      wrote = true;
      space.putSetting(SPACE_KIND, kindValue(choice));
      tellAreas(space);
      plantStarter(space, ready);
      await dealStarterCards(space).catch((error) => console.error("Örnek kartlar dağıtılamadı", error));
      // Aynı hesaptaki öbür cihaz hemen görsün; yoksa orada da başlanıp ikinci takım yazılabilir.
      if (abilities.address) void syncRound(here, sync, links).catch(() => {});
      else void space.saver.flush();
      const start = choice.kind === "blank" ? (ready.pages.find(({ parent }) => parent === null)?.id ?? null) : null;
      setOverlay(undefined);
      if (start) openPage(start);
      else goTo(null);
      setTip({ at: start });
    } catch (error) {
      console.error("İlk alan kurulamadı", error);
      // Alanı bu arada öbür cihaz kurmuşsa ilk ekrandan çıkılır.
      if (!wrote && leaveFirst()) return undefined;
      return errorKind(error) === "offline" ? "pick.offline" : "pick.failed";
    } finally {
      starting.current = false;
    }
    void nameArea();
    return undefined;
  };
  /** Yeni alan: yarıda kalırsa yeniden denemede aynı kimlik ve aynı sayfalar kullanılır. Pencere kapanınca unutulur. */
  const attempt = useRef<{ id: string; ready: PreparedStarter; key: string }>(undefined);
  useEffect(() => {
    if (overlay?.name !== "space") attempt.current = undefined;
  }, [overlay]);
  const addSpace = async ({ name, icon, seen, choice }: Parameters<ComponentProps<typeof SpaceBox>["onSave"]>[0]) => {
    const key = JSON.stringify(kindValue(choice));
    if (attempt.current?.key !== key) attempt.current = { id: crypto.randomUUID(), key, ready: await prepareStarter(buildStarter(choice, { turkish: language === "tr", now: new Date(), touch })) };
    const { id, ready } = attempt.current;
    await spaces!.addFilled({ id, name, icon, seen, choice, ops: ready.ops });
    attempt.current = undefined;
    // Yeni alan eski kullanıcıya yeniden karşılama göstermesin.
    tellAreas(space);
    void switchSpace(id, { fresh: true, page: choice.kind === "blank" ? ready.pages.find(({ parent }) => parent === null)?.id : undefined });
  };
  const { voice, asking: askingModel, setAsking: setAskingModel } = useVoice({
    space,
    documents,
    language,
    t,
    say: setToast,
    openPage: (id, block) => openPage(id, block),
    createPage: (title) => commands.createPage({ title, ...newPageLook() }),
    isShown: (id) => id === page?.id || id === side?.id || id === peek?.id,
  });
  const toolset: Tools = {
    space,
    commands,
    documents,
    boards,
    books,
    notes,
    calendars,
    backend,
    language,
    t,
    newLook: newPageLook,
    shell: {
      open: (id, block) => {
        setOverlay(undefined);
        openPage(id, block);
        void system.showWindow();
      },
      present: (id) => {
        setOverlay({ name: "present", id });
        void system.showWindow();
      },
      control: controlPresent,
      measure: async (file) => {
        const image = new Image();
        image.src = fileUrl(file);
        return image.decode().then(() => ({ w: image.naturalWidth, h: image.naturalHeight }), () => undefined);
      },
      save: async (id, kind) => {
        await space.saver.flush();
        if (kind === "png") {
          const { pictureOf } = await import("../board/picture");
          const { items } = await boards.get(id);
          if (!items.length) throw new ToolError("The board is empty; there is nothing to save.");
          const name = `${fileName(space.page(id)!.title, t("page.untitled"))}.png`;
          const path = await backend.savePicture(await pictureOf(items, space, language), name);
          saved(path);
          return path;
        }
        const path = await exportPage(space, space.page(id)!, kind as Exclude<ExportKind, "mail">, exportNames);
        saved(path!);
        return path!;
      },
      read: backend.readPath,
      bring: (file) => importFiles([sourceOf(file)], () => {}),
      pictures: async (id, from, count) => {
        await space.saver.flush();
        const { blocks, drawings } = await gather(space, space.page(id)!, exportNames);
        const all = [...new Map([...imagesIn(blocks)].map((image) => [image.file, image])).values()];
        const chosen = all.slice(from, from + count).map(({ file, name }) => ({ id: file, type: "image", props: { file, name } }));
        const pictures = await loadPictures({ blocks: chosen, drawings }, 1500);
        return { all: all.map(({ name }) => name), shown: [...pictures.values()].flatMap(({ from: at, type }) => ("base64" in at ? [{ data: at.base64, mimeType: `image/${type}` }] : [])) };
      },
    },
  };
  const gate = useMcp({
    ...toolset,
    mcp: system.mcp,
    notices: system.notices,
    say: setToast,
  });
  const [chatOpen, setChatOpen] = useState(false);
  const showChat = () => {
    closePeek();
    setPanel(undefined);
    setFocused(false);
    setChatOpen(true);
  };
  const helper = useAssistant({ ...toolset, today: () => capture.today(), machine: backend.assistant, plugMachine: backend.plugs, gate, say: setToast, show: showChat, settings: () => setOverlay({ name: "settings", first: "assistant" }), openUrl: system.openUrl, openPage: (id) => {
    if (!space.isLive(id)) return;
    setOverlay(undefined);
    openPage(id);
  } });
  helper.setPage(() => page?.id);
  useEffect(() => {
    // Panel açılınca eklentiler, ilk soru beklemesin diye bağlanır.
    if (chatOpen && helper.assistant.settings.notes) void helper.plugs.wake();
  }, [chatOpen, helper]);
  const fillerNeeds = useRef<ConstructorParameters<typeof Filler>[0]>(null!);
  fillerNeeds.current = () => ({
    space,
    commands,
    language,
    assistant: helper.host,
    ready: () => isReady(readSettings(space)),
    done: (count, undo) => setToast({ text: t("ai.filled", { count: String(count) }), action: { label: t("action.undo"), run: undo } }),
    failed: (problem) => setToast({ text: t(`assistant.problem.${problem}`), action: { label: t("assistant.settings"), run: () => setOverlay({ name: "settings", first: "assistant" }) } }),
  });
  const filler = useMemo(() => new Filler(() => fillerNeeds.current()), []);
  useEffect(() => {
    // Yazarken değil, durulunca bakılır.
    let timer = 0;
    const stop = space.subscribe(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => filler.watch(), CALM + 500);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [space, filler]);
  /** Sesli notu olan yeni bir sayfa açar ve kaydı başlatır. */
  const createVoice = () => {
    const id = commands.createPage({ title: voiceName(t, language), ...newPageLook() });
    const block = crypto.randomUUID();
    space.putContent(id, { v: 1, blocks: [{ id: block, type: "audio" }, { id: crypto.randomUUID(), type: "text" }] });
    open(id);
    voice.start({ page: id, block });
  };
  const useTemplate = (seed: Seed, parent: string | null = null) => openPage(commands.plant(seed, { parent }));
  const templateSeed = useCallback((id: string) => seedOf(space, id), [space]);
  const reveal = (path: string) => (abilities.reveal ? { label: t("file.reveal"), run: () => void backend.revealFile(path) } : undefined);
  const failed = (key: "templates.failed" | "templates.badFile") => (error?: unknown) => {
    if (error) console.error("Şablon işi yapılamadı", error);
    setToast({ text: t(key) });
  };
  const saveTemplate = (id: string) =>
    void seedOf(space, id)
      .then((seed) => {
        commands.plant(seed, { template: true });
        setToast({ text: t("templates.saved"), action: { label: t("templates.show"), run: () => goTo(TEMPLATES) } });
      })
      .catch(failed("templates.failed"));
  const exportTemplate = (id: string) =>
    void seedOf(space, id)
      .then((seed) => backend.exportText(`${fileName(space.page(id)!.title, t("page.untitled"))}.mindfern`, writeSeed(seed)))
      .then((path) => setToast({ text: t("templates.exported"), action: reveal(path) }))
      .catch(failed("templates.failed"));
  const importTemplate = async (file: File) => {
    const seed = file.size <= MOST_TEMPLATE ? readSeed(await file.text().catch(() => "")) : undefined;
    if (!seed) return failed("templates.badFile")();
    commands.plant(seed, { template: true });
    setToast({ text: t("templates.added", { title: seed.pages[0]!.title || t("page.untitled") }) });
  };
  const createDatabase = (parent: string | null, view?: "table" | "board" | "calendar") => {
    const id = commands.createDatabase({ parent, icon: { name: "table", color: "blue" }, ...starter(t, view) });
    if (parent) setExpanded(space, parent, true);
    return id;
  };
  const createBoard = (parent: string | null) => {
    const id = commands.createPage({ parent, kind: BOARD, icon: { name: "board", color: "orange" } });
    if (parent) setExpanded(space, parent, true);
    return id;
  };
  /** Çizim yazının içinde durur; kenar çubuğunda açılmaz. */
  const createInk = (parent: string | null) => commands.createPage({ parent, kind: INK, icon: { name: "ink", color: "purple" } });
  const createSheet = (parent: string | null) => {
    const id = commands.createPage({ parent, kind: SHEET, icon: { name: "sheet", color: "green" } });
    if (parent) setExpanded(space, parent, true);
    return id;
  };
  const createBlank = (kind: SampleKind) => {
    if (kind === "page") create();
    else if (kind === "database") open(createDatabase(null), true);
    else goTo(kind === "board" ? createBoard(null) : createSheet(null));
  };
  const createSample = (kind: SampleKind) => open(commands.plant(buildSample(kind, { turkish: language === "tr", t, sheetName: books.firstName, look: newPageLook(), touch })), true);
  /** Yeni sayfalar için kendi şablonu seçiliyse örnek sorulmaz. */
  const addNew = (kind: SampleKind) => {
    if (space.setting(SAMPLES) === false || (kind === "page" && ownTemplate(space, PAGE_TEMPLATE))) createBlank(kind);
    else setOverlay({ name: "sample", kind });
  };
  const sampleTools = { space, commands, documents, boards, books };
  const sampleFailed = (error: unknown) => {
    console.error("Örnek değiştirilemedi", error);
    setToast({ text: t("sample.failed") });
  };
  const starterTools = { ...sampleTools, notes, backend, settle: () => syncRound(here, sync, links) };
  /** Temizlenirken örnek işareti taşıyan sayfalar. */
  const clearing = useRef<string[]>([]);
  /** Basılan düğme ekrandan gidince odak ana sayfanın başlığına verilir. */
  const [lostFocus, setLostFocus] = useState(0);
  useEffect(() => {
    if (lostFocus && document.activeElement === document.body) document.querySelector<HTMLElement>(".home h1")?.focus({ preventScroll: true });
  }, [lostFocus]);
  const startersCleared = ({ count, undo }: StarterClear, marked: readonly string[]) => {
    const back = { label: t("action.undo"), run: () => (setLostFocus((count) => count + 1), void bringBack()) };
    const bringBack = () =>
      undo().then(
        (whole) => {
          if (whole) return;
          // Örneği dönmeyen sayfanın işareti de dönmez; ilkinin geçmişine gidilir.
          const lost = marked.find((id) => space.isLive(id) && !starterOf(space.page(id)));
          setToast({ text: t("starter.half"), action: lost ? { label: t("history.title"), run: () => showPanel(lost, "history") } : undefined });
        },
        (error) => {
          console.error("Örnekler geri getirilemedi", (error as Error | null)?.name);
          setToast({ text: t("starter.notBack"), action: back });
        },
      );
    setToast({ text: count.unread.length ? t("starter.doneUnread", { unread: String(count.unread.length) }) : t("starter.done"), action: back });
    setLostFocus((count) => count + 1);
  };
  const sampleBar = (page: Page) => (
    <SampleBar
      key={`sample ${page.id}`}
      page={page}
      space={space}
      onClear={() =>
        void clearSamples(sampleTools, page.id).then(
          (undo) => setToast({ text: t("sample.cleared"), action: { label: t("action.undo"), run: () => void undo().catch(sampleFailed) } }),
          sampleFailed,
        )
      }
      onKeep={() => void keepSamples(sampleTools, page.id).then(() => setToast({ text: t("sample.kept") }), sampleFailed)}
    />
  );
  const move = (id: string, { parent, index }: Target) => {
    const revert = commands.movePage(id, parent, index);
    if (parent) setExpanded(space, parent, true);
    return revert;
  };
  const goTo = (next: string | null) => go(next);
  /** Öbür alana geçilirken hiçbir yere yazılamaz; bekleyen her şey önce kaydedilir. */
  const [leaving, setLeaving] = useState(false);
  const spaceTrouble = (error: unknown, otherwise: MessageKey = "spaces.workFailed") => t(errorKind(error) === "offline" ? "spaces.offline" : otherwise);
  const switchSpace = async (id: string, arrive: Arrival = {}, then?: () => Promise<unknown>) => {
    if (leaving || !spaces) return;
    if (voice.recorder.busy) return setToast({ text: t("spaces.recording") });
    settleSheets();
    setOverlay(undefined);
    setLeaving(true);
    // Kayıt sürerken okunur; geçişi uzatmaz.
    const there = spaces.settingsOf(id);
    try {
      if (!(await space.saver.flush())) {
        setLeaving(false);
        return setToast({ text: t("spaces.unsaved") });
      }
      await spaces.io.open(id);
    } catch (error) {
      console.error("Alan açılamadı", error);
      setLeaving(false);
      return setToast({ text: spaceTrouble(error, "spaces.openFailed") });
    }
    // Buradan sonra bu ekranın notları kapalı bir alanındır; her durumda baştan yüklenir.
    await then?.().catch((error) => {
      console.error("Alan işi yapılamadı", error);
      arrive = { say: spaceTrouble(error) };
    });
    // Gidilen alanın kendi rengi taşınır; bu alanınki orada bir an görünüp kaybolurdu.
    leaveFor({ ...arrive, mode: shownMode, look: { ...lookOf(await there, space) } }, id);
  };
  const deleteSpace = (id: string) => {
    if (!spaces) return;
    const name = spaceName(spaces.find(id)!, t);
    const said = t("spaces.deletedNow", { name });
    const next = spaces.list.find((each) => each.id !== id);
    if (!next) return;
    // Açık alan silinemez; önce öbürüne geçilir.
    if (id === spaces.open.id) return void switchSpace(next.id, { say: said }, () => spaces.io.delete(id));
    spaces.delete(id).then(
      () => setToast({ text: said, action: { label: t("action.undo"), run: () => void spaces.restore(id) } }),
      (error) => {
        console.error("Alan silinemedi", error);
        setToast({ text: spaceTrouble(error) });
      },
    );
  };
  useEffect(() => {
    if (!arrival) return;
    if (arrival.page && space.isLive(arrival.page)) openPage(arrival.page);
    if (arrival.say) setToast({ text: arrival.say });
    if (arrival.fresh) {
      void dealStarterCards(space).catch((error) => console.error("Örnek kartlar dağıtılamadı", error));
      spaceButton()?.focus();
    }
  }, []);
  useEffect(() => {
    if (!spaces) return;
    void spaces.readClosed();
  }, [spaces]);
  const openToday = () => {
    setOverlay(undefined);
    void capture.today().then(goTo);
  };
  const captureNote = async (text: string, kind: Parameters<Capture["save"]>[2]) => {
    try {
      const { page, place } = await capture.save(text, "auto", kind);
      setToast({ text: t("capture.added", { place }), action: { label: t("capture.open"), run: () => openPage(page) } });
      return true;
    } catch (error) {
      console.error("Hızlı not eklenemedi", error);
      setToast({ text: t("capture.failed") });
      return false;
    }
  };
  /** Panel hep asıl bölmedeki sayfanındır; yanda duran sayfa oraya geçer. */
  const showPanel = (id: string, name: "history" | "notes", note?: string) => {
    closeDrawer();
    closePeek();
    setChatOpen(false);
    setFocused(false);
    if (id === side?.id) setBeside(undefined);
    setHistory((now) => visit(now, id));
    setPanel({ page: id, name, note });
  };
  const noteRemoved = (undo: () => void) => setToast({ text: t("note.removed"), action: { label: t("action.undo"), run: undo } });
  /** Başka sayfada geçen adı bu sayfaya bağlar. */
  const linkFrom = async (from: string, to: Page, refresh: () => void) => {
    const title = space.page(from)!.title || t("page.untitled");
    const before = await space.content(from);
    const linked = before && linkMention(before as unknown as StoredContent, to.title, to.id);
    if (!linked) return setToast({ text: t("links.notFound") });
    await documents.replace(from, linked as unknown as Json);
    const after = JSON.stringify(await space.content(from));
    const undo = async () => {
      // Arada o sayfaya yazıldıysa eskisine dönmek yazılanı silerdi.
      if (JSON.stringify(await space.content(from)) !== after) return setToast({ text: t("links.changed") });
      await documents.replace(from, before);
      await space.saver.flush();
      refresh();
    };
    setToast({ text: t("links.linked", { title }), action: { label: t("action.undo"), run: () => void undo() } });
    await space.saver.flush();
  };
  /** Açık sayfa çöpe giderse gezilen en yakın sayfaya, yoksa başlangıca dönülür. */
  const trash = (id: string) => {
    const { title } = space.page(id)!;
    /** Çöpe gideni gösteren sekmeler ve gösterdikleri. */
    const wasOpen = new Map(
      tabs.list.flatMap((tab) => {
        const shown = current(tab.history);
        return shown !== null && !isScreen(shown) && space.isInside(shown, id) ? [[tab.id, shown] as const] : [];
      }),
    );
    const wasBeside = side && space.isInside(side.id, id) ? beside : undefined;
    const revert = commands.trashPage(id);
    setTabs((now) => mapTabs(now, (old, tab) => (wasOpen.has(tab.id) ? (step(old, -1, alive) ?? visit(old, null)) : old)));
    if (wasBeside) setBeside(undefined);
    // Satırı kalkan sayfanın odağı ağaçta, veritabanı satırınınki tabloda kalsın.
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) {
        const next = document.querySelector<HTMLElement>(".table-row [tabindex='0']");
        (next ?? document.querySelector<HTMLElement>("[role=treeitem][tabindex='0']"))?.focus();
      }
    });
    setToast({
      text: t("page.trashed", { title: title || t("page.untitled") }),
      action: {
        label: t("action.undo"),
        run: () => {
          revert();
          setTabs((now) => mapTabs(now, (old, tab) => (wasOpen.has(tab.id) && space.isLive(wasOpen.get(tab.id)!) ? visit(old, wasOpen.get(tab.id)!) : old)));
          if (wasBeside) setBeside(wasBeside);
        },
      },
    });
  };
  const restored = (id: string) =>
    setToast({
      text: t("trash.restored", { title: space.page(id)?.title || t("page.untitled") }),
      action: { label: t("trash.open"), run: () => goTo(id) },
    });
  const copy = (text: string, done: string) =>
    void navigator.clipboard.writeText(text).then(
      () => setToast({ text: done }),
      () => setToast({ text: t("page.linkFailed") }),
    );
  const changeZoom = (factor: number) => {
    const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(factor * 100) / 100));
    space.putSetting("zoom", next);
    setToast({ text: t("zoom.now", { percent: String(Math.round(next * 100)) }) });
  };
  /** Arama kutusu gibi alanlar kendi yazdığını geri alır; başka her yerde sayfalar geri alınır. */
  const replay = (side: "undo" | "redo") => {
    const field = document.activeElement;
    const drawn = (["board", "ink"] as const).find((name) => (!field || field === document.body ? page?.kind === name : field.closest(`[data-${name}]`)));
    if (drawn) {
      const id = field?.closest<HTMLElement>(`[data-${drawn}]`)?.dataset[drawn] ?? page!.id;
      if (!space.page(id)!.locked) (drawn === BOARD ? boards : inks).now(id)?.[side]();
      return;
    }
    const table = !field || field === document.body ? page?.id : field.closest<HTMLElement>("[data-sheet]")?.dataset.sheet;
    const book = table && space.page(table)?.kind === SHEET ? books.now(table) : undefined;
    // Hücreye yazarken yazılan geri alınır, yazmıyorken tablo.
    if (book && !field?.closest("[data-sheet][data-editing], .sheet-rename, .sheet-place")) {
      if (!space.page(table!)!.locked) book[side]();
      return;
    }
    // Yazının içinde duran veritabanındaki iş, yazının değil sayfaların geçmişindedir.
    const written = field && !field.closest(".database, .database-name") && documents.at(field);
    if (written) return void written[side]();
    const typed = field instanceof HTMLTextAreaElement || (field instanceof HTMLInputElement && field.type !== "radio");
    const own = typed && !field.hasAttribute("data-app-undo");
    if (own) document.execCommand(side);
    else commands[side]();
  };

  /** Hücreye yazılmakta olan, uygulama kapanırken kaybolmasın. */
  const settleSheets = () => [page, side].forEach((each) => each && books.now(each.id)?.settle?.());
  const warned = useRef(false);
  const leave = async (then: (saved: boolean) => Promise<void>) => {
    settleSheets();
    // Kayıt olmuyorsa ilk istekte uyarı görünsün; ikinci istek kullanıcının kararıdır.
    const saved = await space.saver.flush();
    if (saved || warned.current) return then(saved);
    warned.current = true;
    await system.stay();
    return system.showWindow();
  };

  const updatesOn = abilities.updates && space.setting(UPDATES) !== false;
  const updates = useUpdates(system, updatesOn, async () => {
    settleSheets();
    await voice.recorder.finish();
    if (!(await space.saver.flush())) return false;
    if (space.setting(BACKUP) !== false) await backend.backUp().catch((error) => console.error("Güncellemeden önce yedek alınamadı", error));
    return true;
  });
  const showUpdates = () => setOverlay({ name: "settings", first: "updates" });
  useEffect(() => {
    const { version } = packageInfo;
    const seen = space.setting(SEEN_VERSION);
    if (!abilities.updates || seen === version) return;
    space.putSetting(SEEN_VERSION, version);
    // İlk kurulumda söylenecek bir yenilik yoktur.
    if (seen && changesOf(version, language).length) setToast({ text: t("updates.done", { version }), action: { label: t("updates.what"), run: showUpdates } });
  }, []);

  /** Kendi görünümü olan, bütün kâğıdı kaplayan sayfalar. */
  const isWhole = (kind: string) => [BOARD, SHEET, INK].includes(kind);
  /** Sunulan ve çalışılan sayfa: yazılan yer yandaysa oradaki. */
  const written = () => (inSide() ? [side, page] : [page, side]).find((each) => each?.kind === "page");
  const enabled = (id: ActionId) => {
    if (picking && !WHILE_PICKING.has(id)) return false;
    if (id === "present" || id === "prompter" || id === "study") return [page, side].some((each) => each?.kind === "page");
    if (id === "back") return !!back;
    if (id === "forward") return !!forward;
    if (id === "find") return [page, side].some((each) => each && !isWhole(each.kind));
    if (id === "nextTab" || id === "previousTab") return tabs.list.length > 1;
    if (id === "openBeside") return !!page || !!side;
    if (id === "focusMode" || id === "export" || id === "print") return !!page;
    return true;
  };
  /** Yazılan yer yandaki sayfa mı? */
  const inSide = () => !!document.activeElement?.closest("[data-pane=side]");
  const switchTab = (next: Tabs) => {
    closePeek();
    setTabs(next);
  };
  const shutTab = (id: string) => switchTab(closeTab(tabs, id));
  const showWhole = (name: "present" | "prompter" | "study") => {
    const wanted = written();
    if (wanted) setOverlay({ name, id: wanted.id });
  };
  const run: Record<ActionId, () => void> = {
    settings: () => setOverlay({ name: "settings" }),
    updates: () => {
      showUpdates();
      updates.check();
    },
    quit: () => void voice.recorder.finish().then(() => leave(system.quit)),
    newPage: () => {
      setOverlay(undefined);
      create();
    },
    quickNote: () => void system.quickToggle().catch((error) => console.error("Hızlı not açılamadı", error)),
    today: openToday,
    newBoard: () => {
      setOverlay(undefined);
      goTo(createBoard(null));
    },
    newSheet: () => {
      setOverlay(undefined);
      goTo(createSheet(null));
    },
    newVoice: () => {
      setOverlay(undefined);
      if (voice.recorder.busy) setToast({ text: t("voice.other") });
      else createVoice();
    },
    newTab: () => {
      openInTab(null);
      setOverlay({ name: "search" });
    },
    closeTab: () => {
      if (side) setBeside(undefined);
      else if (tabs.list.length > 1) shutTab(tabs.active);
      else run.closeWindow();
    },
    nextTab: () => switchTab(nextTab(tabs, 1)),
    previousTab: () => switchTab(nextTab(tabs, -1)),
    openBeside: () => {
      if (side) setBeside(undefined);
      else if (page) openBeside(page.id);
    },
    meet: () => setOverlay({ name: "meet" }),
    import: () => setOverlay({ name: "import" }),
    export: () => page && setOverlay({ name: "export", id: (inSide() ? side ?? page : page).id }),
    print: () => {
      const wanted = inSide() ? side ?? page : page;
      if (wanted) void exportAs(wanted.id, "print").catch((error) => {
        console.error("Yazdırılamadı", error);
        setToast({ text: t("export.printFailed") });
      });
    },
    assistant: () => (showAssistant ? setChatOpen(false) : showChat()),
    map: () => {
      setOverlay(undefined);
      setMapped(undefined);
      goTo(place === MAP ? null : MAP);
    },
    templates: () => {
      setOverlay(undefined);
      goTo(TEMPLATES);
    },
    present: () => showWhole("present"),
    prompter: () => showWhole("prompter"),
    study: () => showWhole("study"),
    timer: () => setTimer((now) => (now ? undefined : startTimer(Date.now()))),
    focusMode: () => {
      if (!page) return;
      if (!focused) setToast({ text: t("focus.on") });
      setFocused(!focused);
    },
    search: () => setOverlay((open) => (open?.name === "search" ? undefined : { name: "search" })),
    closeWindow: () => void leave(() => system.hideWindow()),
    undo: () => replay("undo"),
    redo: () => replay("redo"),
    find: () => {
      const [first, second] = inSide() ? [side, page] : [page, side];
      const wanted = [first, second].find((each) => each && !isWhole(each.kind));
      if (wanted) setFind(({ count }) => ({ page: wanted.id, count: count + 1 }));
    },
    toggleSidebar: () => (narrow ? setDrawer(!drawer) : space.putSetting("sidebar", !sidebar)),
    toggleMode: () => setMode(shownMode === "dark" ? "light" : "dark"),
    back: () => {
      closePeek();
      if (back && !browse(-1, back)) setHistory(back);
    },
    forward: () => {
      closePeek();
      if (forward && !browse(1, forward)) setHistory(forward);
    },
    actualSize: () => boardZoom("actualSize") || changeZoom(1),
    zoomIn: () => boardZoom("zoomIn") || changeZoom(zoom * ZOOM_STEP),
    zoomOut: () => boardZoom("zoomOut") || changeZoom(zoom / ZOOM_STEP),
  };

  const latest = useRef(run);
  latest.current = run;
  const pickingNow = useRef(picking);
  pickingNow.current = picking;
  useEffect(() => {
    const menu = system.onMenu((id) => (!pickingNow.current || WHILE_PICKING.has(id)) && latest.current[id as ActionId]?.());
    const closing = system.onCloseRequested(() => void space.saver.flush());
    const readKeys = () =>
      void system.keymap().then(
        (found) => {
          if (!Object.keys(found).length) return;
          const keys = { ...found, Tab: "\t" };
          setKeymap((old) => (JSON.stringify(old) === JSON.stringify(keys) ? old : keys));
        },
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

  const keys = useRef({ shortcuts, enabled });
  keys.current = { shortcuts, enabled };
  useEffect(() => {
    // macOS ⌃Tab'ı menüye vermez, tablo ile editör de Tab'ı kendine alır; bu yüzden önce burada bakılır.
    const pressed = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.code !== "Tab" || !event.ctrlKey || document.querySelector("dialog[open]")) return;
      const combo = { code: event.code, cmd: mainKey(event), ctrl: otherKey(event), alt: event.altKey, shift: event.shiftKey };
      const id = (["nextTab", "previousTab"] as const).find((each) => {
        const wanted = keys.current.shortcuts[each];
        return wanted && sameCombo(wanted, combo);
      });
      if (!id) return;
      event.preventDefault();
      event.stopPropagation();
      if (keys.current.enabled(id)) latest.current[id]();
    };
    addEventListener("keydown", pressed, true);
    return () => removeEventListener("keydown", pressed, true);
  }, []);
  const spec = menuSpec(t, shortcuts, keymap, enabled, language);
  const menus = JSON.stringify(recording ? spec.map((menu) => ({ ...menu, items: [] })) : spec);
  useEffect(() => void system.setMenu(JSON.parse(menus)).catch((e) => console.error("Menü kurulamadı", e)), [menus, system]);
  useLayoutEffect(
    () =>
      watchMode(matchMedia("(prefers-color-scheme: dark)"), mode, (now) => {
        setShownMode(now);
        applyLook(document.documentElement, look, now);
      }),
    [mode, look],
  );
  useEffect(() => void system.setZoom(zoom).catch(() => {}), [zoom, system]);

  /** Hızlı notun her yerden çalışan tuşu. Kısayol değiştirilirken basılan tuş pencereyi açmasın. */
  const quickCombo = recording ? null : shortcuts.quickNote;
  const quickKey = quickCombo && [...(["ctrl", "alt", "shift", "cmd"] as const).filter((name) => quickCombo[name]), quickCombo.code].join("+");
  useEffect(
    () =>
      void system.quickKey(quickKey).catch((error) => {
        console.error("Hızlı not tuşu alınamadı", error);
        setToast({ text: t("quick.keyTaken") });
      }),
    [system, quickKey, t],
  );
  const quick = useRef({ setup: () => {}, save: async (_: QuickEvents["quick-save"]) => {}, open: (_: string) => {} });
  quick.current = {
    setup: () => {
      const { target, draft } = readQuick(space.setting(QUICK));
      void system.emit("quick", "quick-setup", { language, region, look, mode, target: readTarget(target), draft, ...(spaces?.many && { space: spaceName(spaces.open, t) }) });
    },
    save: async ({ id, text, target }) => {
      const done = await capture.save(text, target).catch((error) => console.error("Hızlı not eklenemedi", error));
      // Yazılamadıysa kayıt uyarısı ana pencerededir; görünmeden kalmasın.
      if (done && !(await space.saver.flush())) void system.showWindow();
      void system.emit("quick", "quick-saved", { id, ...done });
    },
    open: (id) => {
      void system.showWindow();
      openPage(id);
    },
  };
  useEffect(() => {
    const listening = [
      system.listen("quick-ready", () => quick.current.setup()),
      system.listen("quick-keep", (kept) => space.putSetting(QUICK, kept)),
      system.listen("quick-save", (note) => void quick.current.save(note)),
      system.listen("quick-open", ({ page }) => quick.current.open(page)),
    ];
    return () => {
      for (const each of listening) void each.then((stop) => stop());
    };
  }, [space, system]);

  const notify = useCallback((text: string) => setToast({ text }), []);
  const openTasks = useOpenTasks(space);
  usePlannedTodos(space, commands, documents, openTasks);
  const todos = useMemo(() => waitingTodos(space, openTasks, t("page.untitled")), [space, space.version, openTasks, t]);
  const reminders = useReminders({
    space,
    commands,
    calendars,
    language,
    notices: system.notices,
    notify,
    onOpen: (id) => {
      if (id === ASK_NOTICE) return;
      setOverlay(undefined);
      if (!id) goTo(null);
      else if (space.isLive(id)) openPage(id);
      else setToast({ text: t("notice.gone") });
    },
    todos,
    spaces,
    onSpace: (id, page) => {
      void system.showWindow();
      void switchSpace(id, { page });
    },
  });
  const now = useNow();
  const homeHidden = homeHiddenOf(space);
  const version = space.version;
  const waitingCount = useMemo(() => listTasks(space, openTasks, readItems(space), now).length, [space, version, openTasks, now]);
  const savedDaily = space.setting(DAILY_PARENT);
  const dailyParent = savedDaily === "" || (typeof savedDaily === "string" && space.isLive(savedDaily)) ? savedDaily : null;

  const spellcheck = space.setting("spellcheck") !== false;
  const ownLanguage = space.setting(LANGUAGE);
  const savedLanguage = ownLanguage === "tr" || ownLanguage === "en" ? ownLanguage : "system";
  const actionsForEditor = useStable({
    subscribe: space.subscribe,
    page: (id: string) => space.page(id),
    openPage,
    copy: (text: string, done: string) => copy(text, done),
    notify: (text: string) => setToast({ text }),
    openLink: (href: string) => documents.onLink(href),
    ownTemplates: () => space.templates(),
    templatesOf: (database: string) => space.children(database).filter((row) => row.template),
    runButton: ({ action, page: id, template, url }: ButtonProps) => {
      if (action === "web") {
        if (!url) return false;
        documents.onLink(url);
        return true;
      }
      if (action === "today") {
        openToday();
        return true;
      }
      const target = space.page(id);
      if (!target || target.trashed_at !== null) return false;
      if (action === "template") {
        if (!space.templates().includes(target)) return false;
        void seedOf(space, id).then((seed) => useTemplate(seed)).catch(failed("templates.failed"));
        return true;
      }
      if (action === "page") {
        openPage(id);
        return true;
      }
      if (action !== "row" || target.kind !== DATABASE) return false;
      if (target.locked) {
        setToast({ text: t("button.locked") });
        return true;
      }
      const base = space.page(template);
      openRow(commands.addRow(id, { template: base?.trashed_at === null ? template : undefined }), true);
      return true;
    },
    openFile: (id: string, name: string) =>
      void backend
        .openFile(id, name)
        .catch((error) => setToast({ text: t(errorKind(error) === "invalid" ? "file.cantOpen" : "file.openFailed") })),
    saveFile: (id: string, name: string) =>
      void backend.saveFile(id, name).then(
        (path) =>
          setToast({
            text: t("file.saved", { name }),
            action: reveal(path),
          }),
        () => setToast({ text: t("file.saveFailed") }),
      ),
    openNote: (id: string, note: string) => showPanel(id, "notes", note),
    noteRemoved: (undo: () => void) => noteRemoved(undo),
    openNew: (id: string) => open(id, true),
    createSynced: (content: StoredContent) => commands.createSynced(content),
    linkableFrom: (from: string | undefined) => {
      const recent = readRecent(space);
      const seen = new Set(recent.map(({ id }) => id));
      return [...recent, ...space.livePages().filter((page) => !seen.has(page.id) && !isSample(page))].filter(({ id, template }) => id !== from && !template);
    },
    createIn: (parent: string | null, title: string) => {
      const id = commands.createPage({ parent, title, ...newPageLook() });
      if (parent) setExpanded(space, parent, true);
      return id;
    },
    createBoardIn: (parent: string | null) => createBoard(parent),
    createSheetIn: (parent: string | null) => createSheet(parent),
    createInkIn: (parent: string | null) => createInk(parent),
    createDatabaseIn: (parent: string | null, view: "table" | "board" | "calendar") => createDatabase(parent, view),
  });
  /** Yeni sayfanın açık sayfayla aynı yerde duracağı üst sayfa; satırın yanına sayfa konmaz. */
  const besideOf = (id: string | undefined) => {
    const parent = id && space.page(id) ? space.parentOf(space.page(id)!) : null;
    return parent !== null && space.page(parent)?.kind === "database" ? id : parent;
  };
  const hostFor = (id: string | undefined) => ({
    ...actionsForEditor,
    assistant: abilities.assistant ? helper.host : undefined,
    documents,
    notes,
    language,
    spellcheck,
    brief: notesOnly,
    linkable: () => actionsForEditor.linkableFrom(id),
    createBoard: () => actionsForEditor.createBoardIn(id ?? null),
    createSheet: () => actionsForEditor.createSheetIn(id ?? null),
    createInk: () => actionsForEditor.createInkIn(id ?? null),
    createPage: (title: string, beside = false) => actionsForEditor.createIn((beside ? besideOf(id) : id) ?? null, title),
    createDatabase: (view: "table" | "board" | "calendar") => actionsForEditor.createDatabaseIn(id ?? null, view),
  });
  const host = useMemo(() => hostFor(page?.id), [actionsForEditor, documents, language, regionKey, spellcheck, notesOnly, page?.id]);
  const sideHost = useMemo(() => hostFor(side?.id), [actionsForEditor, documents, language, regionKey, spellcheck, notesOnly, side?.id]);
  const peekHost = useMemo(() => hostFor(peek?.id), [actionsForEditor, documents, language, regionKey, spellcheck, notesOnly, peek?.id]);
  const rowActions = useStable({
    peek: openRow,
    follow: (id: string) => {
      setPanel(undefined);
      setPeeked((old) => (old.id === id ? old : { id, title: 0 }));
    },
    notify: (text: string, undo?: () => void) => setToast({ text, action: undo && { label: t("action.undo"), run: undo } }),
    toCalendar: (id: string, field: string) => toCalendar(id, field),
    rowMenu: (id: string, anchor: Anchor, more?: MenuItem[]) => setOverlay({ name: "rowMenu", id, anchor, more }),
    save: (name: string, content: string | TextFile[]) =>
      void (typeof content === "string" ? backend.exportText(name, content) : backend.exportZip(name, content, [], false))
        .then(saved)
        .catch(() => setToast({ text: t("export.failed") })),
    addFiles: async (files: File[]) => {
      const added: { file: string; name: string }[] = [];
      for (const file of files) {
        try {
          added.push({ file: (await backend.addFile(file)).id, name: file.name });
        } catch (error) {
          setToast({ text: t(addProblem(error), { name: file.name }) });
        }
      }
      return added;
    },
  });
  const databaseHost = useMemo<DatabaseHost>(
    () => ({ ...rowActions, follow: rowsOpen === "follow" ? rowActions.follow : undefined, space, commands, calendars, filler: abilities.assistant ? filler : undefined, language, openLink: actionsForEditor.openLink, openFile: actionsForEditor.openFile }),
    [rowActions, rowsOpen, actionsForEditor, space, commands, calendars, language, regionKey],
  );
  // Yazının dışına bırakılan dosya pencerede açılıp uygulamanın yerini almasın.
  useEffect(() => {
    const stop = (event: DragEvent) => {
      if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
    };
    addEventListener("dragover", stop);
    addEventListener("drop", stop);
    return () => {
      removeEventListener("dragover", stop);
      removeEventListener("drop", stop);
    };
  }, []);
  const daily = space.setting(BACKUP) !== false;
  const backUp = useRef(() => {});
  const backupWarned = useRef(false);
  backUp.current = () => {
    if (!daily || !abilities.keeps) return;
    backend.backUp().catch((error) => {
      console.error("Günlük yedek alınamadı", error);
      if (!backupWarned.current) setToast({ text: t("backup.dailyFailed") });
      backupWarned.current = true;
    });
  };
  useEffect(() => {
    // Açılışı yavaşlatmasın diye biraz sonra başlar.
    const first = setTimeout(() => {
      backend.clean().catch((error) => console.error("Temizlik yapılamadı", error));
      if (spaces?.deleted.length) void spaces.erase().catch((error) => console.error("Süresi dolan alan kaldırılamadı", error));
      backUp.current();
    }, 4000);
    const hourly = setInterval(() => backUp.current(), 60 * 60 * 1000);
    const done = sessionStorage.getItem(RESTORED);
    sessionStorage.removeItem(RESTORED);
    if (done) {
      const { pages, kept, missing_files, full, filesUntil, left } = JSON.parse(done) as Restored;
      const parts = [t(pages ? "backup.restored" : "backup.nothing", { count: String(pages) })];
      if (kept) parts.push(t("backup.kept", { count: String(kept) }));
      const at = (until?: number) => (until ? untilText(until, language) : "");
      if (left) parts.push(t(!left.pages ? "backup.leftHistory" : left.why === "day" ? "backup.leftDay" : left.why === "full" ? "backup.leftFull" : "backup.leftOther", { count: String(left.pages), time: at(left.until) }));
      if (missing_files) parts.push(t(full ? "backup.noRoom" : filesUntil ? "backup.filesLater" : "backup.missing", { count: String(missing_files), time: at(filesUntil) }));
      // Uzun bildirim okunabilsin diye düğmeli olanlar kadar kalır.
      setToast({ text: parts.join(" "), action: { label: t("dialog.close"), run: () => {} } });
    }
    return () => {
      clearTimeout(first);
      clearInterval(hourly);
    };
  }, [t]);
  const saved = (path: string) =>
    setToast({
      text: t("file.saved", { name: path.split(/[/\\]/).at(-1)! }),
      action: reveal(path),
    });
  const datesOf = (row: Page) => readFields(space.page(row.parent ?? "")?.fields ?? null).filter((field) => field.type === "date" && valueOf(row, field));
  const toCalendar = (id: string, field: string) => {
    const row = space.page(id)!;
    const value = valueOf(row, datesOf(row).find((each) => each.id === field)!) as DateValue;
    const title = row.title || t("page.untitled");
    backend.exportText(`${fileName(row.title, t("page.untitled"))}.ics`, writeCalendar({ uid: `${id}-${field}@mindfern.app`, title, value })).then(
      (path) => setToast({ text: t("date.calendarSaved", { name: path.split(/[/\\]/).at(-1)! }), action: reveal(path) ?? { label: t("dialog.close"), run: () => {} } }),
      () => setToast({ text: t("export.failed") }),
    );
  };
  const exportNames = namesIn(language);
  const exportAs = async (id: string, kind: ExportKind) => {
    await space.saver.flush();
    const page = space.page(id)!;
    if (kind === "mail") {
      const mail = readMail(space.setting(MAIL));
      // Gmail ve Outlook yazıyı adresin içinde alır; uzun adresi reddederler.
      const { href, cut } = mailFor(page.title || t("page.untitled"), await pageText(space, page, exportNames), mail.app === "system" ? 30_000 : 6000);
      await system.openUrl(mailAddress(href, mail));
      if (cut) setToast({ text: t("export.mailCut") });
      return;
    }
    const path = await exportPage(space, page, kind, exportNames);
    if (path) saved(path);
  };
  const importFiles = async (sources: Source[], onProgress: (done: number, all: number) => void) =>
    saveHaul(await bring(sources, { language, words: { tags: t("import.tags"), from: t("import.from"), untitled: t("page.untitled"), archive: t("import.archive"), more: t("import.listed") }, onProgress }), space, commands, onProgress);
  const exportAll = async () => {
    await space.saver.flush();
    const { texts, attachments } = await toMarkdown(space, space.livePages(), exportNames);
    const day = new Date().toLocaleDateString("sv");
    saved(await backend.exportZip(`Mindfern ${spaces?.many ? `${fileName(spaceName(spaces.open, t), "")} ` : ""}${day}.zip`, texts, attachments, true));
  };
  /** Kendiliğinden alınmış bir yedek, `exportAll` ile aynı düzende. */
  const saveDay = async (day: string) => {
    const at = new Date(Number(day)).toLocaleDateString("sv");
    const { name, missing } = await backend.saveDay!(day, `Mindfern ${spaces?.many ? `${fileName(spaceName(spaces.open, t), "")} ` : ""}${t("backup.fileName")} ${at}`, everything(language).readable);
    if (missing.length) setToast({ text: t("backup.missing", { count: String(missing.length) }), action: { label: t("dialog.close"), run: () => {} } });
    else saved(name);
  };
  /** Bütün alanlar, hesapla birlikte; `exportAll` yalnız açık olanı verir. */
  const downloadAll = async () => {
    await space.saver.flush();
    return account!.download(everything(language));
  };
  const restoreBackup = async (restore: () => Promise<Restored>) => {
    if (!(await space.saver.flush())) throw new Error("Bekleyen kayıt yazılamadı");
    restoring.current = true;
    const { space: old, ...done } = await restore().catch((error) => {
      restoring.current = false;
      throw error;
    });
    sessionStorage.setItem(RESTORED, JSON.stringify(done));
    if (old) await takeBack(space, spaces, old).catch((error) => console.error("Yedekteki alanın adı ya da görünümü konamadı", error));
    location.reload();
  };
  const restoreVersion = async (id: string, content: Json) => {
    const before = await space.content(id);
    const put = (next: Json) =>
      ({ [BOARD]: boards, [SHEET]: books, [INK]: inks }[space.page(id)!.kind] ?? documents).replace(id, next).catch((error) => {
        console.error("Geri getirilemedi", error);
        setToast({ text: t("history.restoreFailed") });
      });
    await space.keepVersion(id);
    await put(content);
    setToast({ text: t("history.restored"), action: { label: t("action.undo"), run: () => void put(before) } });
  };
  const clashed = useRef<Followed["tell"]>(() => {});
  clashed.current = (what, pages) => {
    const page = pages.map((id) => space.page(id)).find((each) => each?.trashed_at === null);
    if (!page) return;
    const title = page.title || t("page.untitled");
    if (what === "revived") return setToast({ text: t("sync.revived", { title }) });
    setToast({ text: t(pages.length > 1 ? "sync.clashes" : "sync.clash", { title, count: String(pages.length) }), action: { label: t("history.title"), run: () => showPanel(page.id, "history") } });
  };
  useEffect(
    () =>
      sync?.follow({
        drain: () => space.saver.flush(),
        take: (news) => void arrive(news, { space, notes, opened: [documents, boards, books, inks], sync: sync! }),
        tell: (what, pages) => clashed.current(what, pages),
      }),
    [space, documents, boards, books, inks, notes],
  );
  // Web'le eşitleme kişi bir şey yapmadan sürmeyecekse bir kez söylenir; ayrıntısı alan ayarlarındadır.
  const halted = useRef(new Map<string, string | undefined>());
  const stopped = useRef((_: LinkStatus[]) => {});
  stopped.current = (all) => {
    for (const status of all) {
      const now = needsYou(status);
      const old = halted.current.get(status.id);
      halted.current.set(status.id, now);
      const of = spaces?.find(status.id);
      if (!now || now === old || !of || overlay?.name === "settings") continue;
      setToast({ text: t(now.startsWith("brake") ? "link.needs.brake" : "link.needs", { name: spaceName(of, t) }), action: { label: t("link.needs.show"), run: () => setOverlay({ name: "settings", first: "spaces" }) } });
    }
  };
  useEffect(() => links?.watch((all) => stopped.current(all)), []);
  useEffect(() => {
    // Web'den sonradan inen resimler: sayfadakiler kendileri bakar, simge ve kapaklar burada yenilenir.
    const hear = (event: Event) => {
      for (const id of (event as CustomEvent<string[]>).detail) for (const image of document.querySelectorAll<HTMLImageElement>(`img[src*="${id}"]`)) if (!image.naturalWidth) image.src = image.src;
    };
    addEventListener(FILES_CAME, hear);
    return () => removeEventListener(FILES_CAME, hear);
  }, []);
  const mirror = useMirror(
    space,
    commands,
    (id, content) => documents.replace(id, content),
    () => ({ ...exportNames, conflict: (title) => t("mirror.conflictName", { title }) }),
    ({ conflicts }) => conflicts.length && setToast({ text: t("mirror.conflicts", { count: String(conflicts.length) }), action: { label: t("dialog.close"), run: () => {} } }),
  );
  const trashDays = readTrashDays(space);
  const eraseExpired = useRef(() => {});
  eraseExpired.current = () => void (sync?.away || commands.eraseExpired(trashDays));
  useEffect(() => {
    const run = () => eraseExpired.current();
    run();
    // Uygulama günlerce açık kalabilir; öne her gelişinde yeniden bakılır.
    addEventListener("focus", run);
    return () => removeEventListener("focus", run);
  }, []);

  const stored = JSON.stringify(storeTabs(tabs));
  useEffect(() => {
    if (!abilities.address && JSON.stringify(space.setting(TABS) ?? {}) !== stored) space.putSetting(TABS, JSON.parse(stored) as NonNullable<Json>);
  }, [space, stored]);
  // Kip kapanınca "açık" diyen bildirim ekranda kalmasın.
  useEffect(() => {
    if (!focused) setToast((now) => (now?.text === t("focus.on") ? undefined : now));
  }, [focused, t]);
  useEffect(() => {
    if (!page) setFocused(false);
  }, [page]);
  useEffect(() => {
    if (!focused) return;
    const leave = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      setFocused(false);
    };
    addEventListener("keydown", leave);
    return () => removeEventListener("keydown", leave);
  }, [focused]);
  const paneKey = `${tabs.active}:${place ?? "start"}`;
  const mainPane = useScrollMemory(paneKey, target !== undefined && target.page === place);

  const openId = page?.id;
  useEffect(() => {
    if (openId) rememberPage(space, openId);
  }, [space, openId]);

  /** Sayfanın sağ üstündeki menü görünümü de değiştirir; ağaçtaki kısa olandır. */
  const keysOf = (id: ActionId) => {
    const combo = shortcuts[id];
    return combo ? formatCombo(combo, keymap, language) : undefined;
  };
  const pageMenu = (id: string, anchor: Anchor, full: boolean): MenuItem[] => {
    const { icon, cover, style, locked, pinned, kind } = space.page(id)!;
    const { small, wide } = readStyle(style);
    const look: MenuItem[] = [
      { id: "icon", icon: <Smiley />, label: t("page.icon"), run: () => setOverlay({ name: "icon", id }) },
      readCover(cover)
        ? {
            id: "cover",
            icon: <ImageSquare />,
            label: t("cover.change"),
            run: () => setOverlay({ name: "cover", id, anchor }),
          }
        : {
            id: "cover",
            icon: <ImageSquare />,
            label: t("cover.add"),
            run: () => {
              commands.setCover(id, newCover() as Json);
              setOverlay({ name: "cover", id, anchor });
            },
          },
      "-",
      { id: "font", icon: <TextAa />, label: t("page.font"), run: () => setOverlay({ name: "font", id, anchor }) },
      { id: "paper", icon: <Notepad />, label: t("page.paper"), run: () => setOverlay({ name: "paper", id, anchor }) },
      {
        id: "small",
        icon: <TextT />,
        label: t("page.small"),
        checked: small,
        stay: true,
        run: () => commands.setStyle(id, { small: !small }),
      },
      {
        id: "wide",
        icon: <ArrowsHorizontal />,
        label: t("page.wide"),
        checked: wide,
        stay: true,
        run: () => commands.setStyle(id, { wide: !wide }),
      },
      "-",
    ];
    const isOwn = space.templates().some((page) => page.id === id);
    const names: MenuItem[] = [
      { id: "rename", icon: <PencilSimple />, label: t("page.rename"), run: () => open(id, true) },
      { id: "icon", icon: <Smiley />, label: t(icon ? "page.icon" : "page.addIcon"), run: () => setOverlay({ name: "icon", id }) },
    ];
    return [
      ...(full && !locked ? (isWhole(kind) ? look.slice(0, 1) : look) : []),
      ...(id === side?.id || narrow ? [] : [{ id: "beside", icon: <SquareSplitHorizontal />, label: t("page.openBeside"), keys: full ? keysOf("openBeside") : undefined, run: () => openBeside(id) }]),
      { id: "tab", icon: <Browsers />, label: t("page.openTab"), run: () => openInTab(id) },
      { id: "add", icon: <Plus />, label: t("page.addInside"), run: () => create(id) },
      ...(full || locked ? [] : names),
      ...(isOwn ? [] : [{ id: "pin", icon: pinned ? <PushPinSlash /> : <PushPin />, label: t(pinned ? "page.unpin" : "page.pin"), run: () => commands.setPinned(id, !pinned) }]),
      {
        id: "lock",
        icon: locked ? <LockOpen /> : <Lock />,
        label: t(locked ? "page.unlock" : "page.lock"),
        run: () => commands.setLocked(id, !locked),
      },
      "-",
      {
        id: "duplicate",
        icon: <Copy />,
        label: t("page.duplicate"),
        run: () =>
          void commands
            .duplicatePage(id, (title) => t("page.copyName", { title: title || t("page.untitled") }))
            .then(openPage, () => setToast({ text: t("page.duplicateFailed") })),
      },
      ...(isOwn ? [] : [{ id: "move", icon: <ArrowsOutCardinal />, label: t("page.moveTo"), run: () => setOverlay({ name: "move", id, anchor }) }]),
      ...(isOwn ? [] : [{ id: "template", icon: <SquaresFour />, label: t("templates.make"), run: () => saveTemplate(id) }]),
      ...(full && kind === "page"
        ? [
            "-" as const,
            // Bu kipten yalnız Esc ile çıkılır; telefonda o tuş yoktur.
            ...(touch ? [] : [{ id: "focus", icon: <ArrowsInSimple />, label: t("action.focusMode"), keys: keysOf("focusMode"), checked: focused, run: run.focusMode }]),
            { id: "show", icon: <PresentationChart />, label: t("page.show"), run: () => setOverlay({ name: "show", id, anchor }) },
            "-" as const,
          ]
        : []),
      { id: "history", icon: <ClockCounterClockwise />, label: t("history.title"), run: () => showPanel(id, "history") },
      { id: "notes", icon: <ChatCircleText />, label: t("note.title"), run: () => showPanel(id, "notes") },
      ...(isWhole(kind) || locked
        ? []
        : [
            {
              id: "count",
              icon: <CheckSquare />,
              label: t("page.countTasks"),
              checked: isCounted(space.page(id)),
              run: () => commands.setStyle(id, { uncounted: isCounted(space.page(id)) || undefined }),
            },
          ]),
      { id: "map", icon: <GraphIcon />, label: t("map.show"), run: () => (setMapped(id), goTo(MAP)) },
      {
        id: "export",
        icon: <DownloadSimple />,
        label: t("export.open"),
        run: () => setOverlay({ name: "export", id }),
      },
      ...(abilities.copyLinks ? [{ id: "link", icon: <LinkSimple />, label: t("page.copyLink"), run: () => copy(pageLink(id), t("page.linkCopied")) }] : []),
      "-",
      { id: "trash", icon: <Trash />, label: t("page.trash"), danger: true, run: () => trash(id) },
    ];
  };
  /** Sayfa menüsünden açılan ikinci liste; seyrek kullanılanlar asıl menüyü uzatmaz. */
  const showMenu = (id: string): MenuItem[] => [
    { id: "present", icon: <PresentationChart />, label: t("action.present"), keys: keysOf("present"), run: () => setOverlay({ name: "present", id }) },
    { id: "prompter", icon: <MonitorPlay />, label: t("action.prompter"), keys: keysOf("prompter"), run: () => setOverlay({ name: "prompter", id }) },
    { id: "study", icon: <Cards />, label: t("action.study"), keys: keysOf("study"), run: () => setOverlay({ name: "study", id }) },
    { id: "timer", icon: <TimerIcon />, label: t("action.timer"), keys: keysOf("timer"), checked: !!timer, run: run.timer },
  ];
  const rowMenu = (id: string, more: MenuItem[] = []): MenuItem[] => {
    const row = space.page(id)!;
    const locked = space.parentOf(row) !== null && space.page(row.parent!)!.locked;
    return [
      { id: "peek", icon: <SidebarSimple mirrored />, label: t("row.openSide"), run: () => openPeek(id) },
      { id: "open", icon: <ArrowsOutSimple />, label: t("row.expand"), run: () => open(id) },
      { id: "tab", icon: <Browsers />, label: t("page.openTab"), run: () => openInTab(id) },
      ...datesOf(row).map(({ id: field, name }, _, all) => ({ id: `calendar ${field}`, icon: <CalendarPlus />, label: all.length > 1 ? t("date.toCalendarOne", { name }) : t("date.toCalendar"), run: () => toCalendar(id, field) })),
      ...(locked
        ? []
        : ([
            ...more,
            {
              id: "duplicate",
              icon: <Copy />,
              label: t("page.duplicate"),
              run: () =>
                void commands
                  .duplicatePage(id, (title) => t("page.copyName", { title: title || t("page.untitled") }))
                  .catch(() => setToast({ text: t("page.duplicateFailed") })),
            },
            ...(row.template
              ? []
              : [
                  {
                    id: "under",
                    icon: <TreeStructure />,
                    label: t("row.addUnder"),
                    run: () => {
                      // Üstü kapalıysa yeni alt görev görünmez kalmasın diye yanda açılır.
                      const siblings = space.children(row.parent);
                      openRow(commands.addRow(row.parent!, { under: id, index: siblings.length }), true);
                    },
                  },
                ]),
            ...readFields(space.page(row.parent ?? "")?.fields ?? null)
              .filter((field) => abilities.assistant && field.ai && canFill(field))
              .map(({ id: field, name }) => ({ id: `ai ${field}`, icon: <Plant />, label: t("ai.again", { name }), run: () => void filler.fill(row.parent!, field, [id]) })),
            ...(underOf(row) ? [{ id: "detach", icon: <ArrowBendUpLeft />, label: t("row.detach"), run: () => commands.detachRow(id) }] : []),
            ...(abilities.copyLinks ? [{ id: "link", icon: <LinkSimple />, label: t("page.copyLink"), run: () => copy(pageLink(id), t("page.linkCopied")) }] : []),
            "-",
            { id: "trash", icon: <Trash />, label: t("page.trash"), danger: true, run: () => trash(id) },
          ] as MenuItem[])),
    ];
  };
  const count = (id: string) => {
    const open = (id === side?.id ? sideEditor : editor).current;
    if (!open) return undefined;
    const { words, characters } = countText(summarize(toStored(open.document as EditorBlock[])).text);
    return t("editor.count", { words: words.toLocaleString(language), characters: characters.toLocaleString(language) });
  };
  const fontMenu = (id: string): MenuItem[] => {
    const now = readStyle(space.page(id)!.style).font;
    return PAGE_FONTS.map((font) => ({
      id: font,
      label: t(`font.${font}`),
      checked: font === now,
      run: () => commands.setStyle(id, { font }),
    }));
  };
  const moveMenu = (id: string): MenuItem[] => {
    const from = space.parentOf(space.page(id)!);
    const go = (parent: string | null, place: string) => () => {
      const wasOpen = parent !== null && readExpanded(space).has(parent);
      const revert = move(id, { parent, index: space.children(parent).length });
      setToast({
        text: t("page.moved", { place }),
        action: {
          label: t("action.undo"),
          run: () => {
            revert();
            if (parent !== null) setExpanded(space, parent, wasOpen);
          },
        },
      });
    };
    const items: MenuItem[] = [];
    if (from !== null) items.push({ id: "", label: t("page.moveTop"), run: go(null, t("page.moveTop")) });
    const add = (parent: string | null, detail?: string) => {
      const inside = parent === null ? space.children(null) : treeChildren(space, space.page(parent)!);
      for (const other of inside) {
        if (other.id === id || other.kind === DATABASE) continue;
        const label = other.title || t("page.untitled");
        if (other.id !== from) {
          items.push({ id: other.id, icon: <PageIcon value={other.icon} />, label, detail, run: go(other.id, label) });
        }
        add(other.id, label);
      }
    };
    add(null);
    return items;
  };

  const closeToast = useCallback(() => setToast(undefined), []);
  const hint = (id: ActionId) => {
    const keys = keysOf(id);
    const label = t(ACTIONS[id].label);
    return keys ? `${label} ${keys}` : label;
  };
  const sidebarButton = (
    <button
      type="button"
      className="icon-button"
      aria-label={t("action.toggleSidebar")}
      aria-expanded={sidebar}
      data-drawer-button={narrow ? "" : undefined}
      title={hint("toggleSidebar")}
      onClick={run.toggleSidebar}
    >
      <SidebarSimple />
    </button>
  );
  const openSpaces = (anchor: Anchor) => {
    setOverlay({ name: "spaces", anchor });
    // Web'de alan başka bir cihazdan da açılmış olabilir; Mac'te liste zaten burada tutulur.
    if (!links) void spaces?.refresh().catch(() => {});
  };
  const tools = (
    <>
      {/* Türü olan alanda telefonun üst çubuğu alanın rengindedir ve adını taşır; çekmece düğmesi sağ uçtadır. */}
      {narrow && kind && spaces && <SpaceButton space={spaces.open} className="topbar-space" onSpaces={openSpaces} />}
      {(narrow || !sidebar) && sidebarButton}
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
        className="icon-button topbar-forward"
        aria-label={t("action.forward")}
        title={hint("forward")}
        disabled={!forward}
        onClick={run.forward}
      >
        <ArrowRight />
      </button>
    </>
  );
  const mainFacts = usePageFacts(space, page);
  const sideFacts = usePageFacts(space, side);
  useEffect(() => {
    for (const id of [page?.id, side?.id, peek?.id]) if (id) notes.open(id).catch((error) => console.error("Notlar okunamadı", error));
  }, [notes, page?.id, side?.id, peek?.id]);
  /** Bir bölmede bir sayfa; asıl bölme de yandaki de bununla çizilir. */
  const pageView = (page: Page, pane: Pane) => {
    const home = databaseOf(page, (id) => space.page(id));
    const focusCount = focusTitle.id === page.id ? focusTitle.count : 0;
    const onMenu = (anchor: Anchor) => setOverlay({ name: "pageMenu", id: page.id, anchor });
    const above = pane.trail ? pageTrail(space, page) : [];
    const tools = (
      <>
        {pane.tools}
        {above.length > 0 && (
          <nav className="trail" aria-label={t("page.trail")}>
            {above.map(({ id, title }, i) => (
              <Fragment key={id}>
                {i > 0 && <span aria-hidden>/</span>}
                <button type="button" data-page-link={id} onClick={() => goTo(id)}>
                  {title || t("page.untitled")}
                </button>
              </Fragment>
            ))}
          </nav>
        )}
      </>
    );
    const notesOpen = shownPanel === "notes" && panel?.page === page.id;
    const notesButton = {
      count: notes.unresolved(page.id).length,
      open: notesOpen,
      onToggle: () => (notesOpen ? setPanel(undefined) : showPanel(page.id, "notes")),
      assistant: abilities.assistant && pane.trail ? { open: chatOpen, hint: hint("assistant"), onToggle: run.assistant } : undefined,
    };
    if (isWhole(page.kind)) {
      const frame = { page, commands, sample: sampleBar(page), onMenu, notes: notesButton, tools, focusTitle: focusCount };
      if (page.kind === INK) {
        return (
          <WholePage key={page.id} {...frame} opened={inks} untitled="ink.untitled">
            {(ink) => <InkView page={page} ink={ink} space={space} />}
          </WholePage>
        );
      }
      return page.kind === BOARD ? (
        <WholePage key={page.id} {...frame} opened={boards} untitled="board.untitled">
          {(board) => <BoardView page={page} board={board} space={space} host={pane.host} />}
        </WholePage>
      ) : (
        <WholePage key={page.id} {...frame} opened={books} untitled="sheet.untitled">
          {(book) => <SheetView page={page} book={book} language={language} notify={pane.host.notify} />}
        </WholePage>
      );
    }
    const finding = find.page === page.id ? find.count : 0;
    return (
      <PageView
        page={page}
        notes={notesButton}
        info={<PageInfo page={page} facts={pane.facts} language={language} counts={space.setting(WORD_COUNT) !== false} />}
        plain={look.plain}
        paper={pagePaper(readStyle(page.style), look, shownMode)}
        commands={commands}
        focusTitle={focusCount}
        onIcon={() => setOverlay({ name: "icon", id: page.id })}
        onCover={(anchor) => setOverlay({ name: "cover", id: page.id, anchor })}
        onMenu={onMenu}
        tools={tools}
        home={space.templates().includes(page) ? { title: t("templates.editing"), onOpen: () => goTo(TEMPLATES) } : home && !pane.trail ? { title: home.title || t("page.untitled"), onOpen: () => goTo(home.id) } : undefined}
        onEnter={() => pane.editor.current && writeAtTop(pane.editor.current)}
      >
        {sampleBar(page)}
        {home && <RowFields row={page} editable={!page.locked && !home.locked} />}
        {page.kind === DATABASE ? (
          <DatabaseView database={page} find={finding} />
        ) : (
          <EditorView
            page={page}
            editable={!page.locked}
            host={pane.host}
            target={target?.page === page.id ? target : undefined}
            notesInPanel={notesOpen}
            find={finding}
            onFindClose={() => setFind(({ count }) => ({ page: "", count }))}
            onReady={pane.onReady}
          />
        )}
        <PageLinks space={space} facts={pane.facts} onOpen={goTo} onLink={(from) => linkFrom(from, page, pane.facts.refresh)} />
      </PageView>
    );
  };
  const resizer = (name: "panelWidth" | "peekWidth" | "sideWidth") => {
    const width = space.setting(name);
    return <Resizer key={name} width={typeof width === "number" ? width : undefined} onChange={(next) => space.putSetting(name, next ?? false)} />;
  };
  const besideBack = beside && step(beside, -1, alive);
  const sideTools = side && (
    <>
      <button type="button" className="icon-button" aria-label={t("side.close")} title={t("side.close")} onClick={() => setBeside(undefined)}>
        <X />
      </button>
      <button
        type="button"
        className="icon-button"
        aria-label={t("side.expand")}
        title={t("side.expand")}
        onClick={() => {
          setBeside(undefined);
          closePeek();
          setHistory((now) => visit(now, side.id));
        }}
      >
        <ArrowsOutSimple />
      </button>
      {besideBack && (
        <button type="button" className="icon-button" aria-label={t("action.back")} title={t("action.back")} onClick={() => setBeside(besideBack)}>
          <ArrowLeft />
        </button>
      )}
    </>
  );
  const tabLabel = (place: string | null) => {
    if (place === null) return { title: t("home.title"), icon: <House aria-hidden /> };
    if (place === TRASH) return { title: t("trash.title"), icon: <Trash aria-hidden /> };
    if (place === MAP) return { title: t("map.title"), icon: <GraphIcon aria-hidden /> };
    if (place === TEMPLATES) return { title: t("templates.title"), icon: <SquaresFour aria-hidden /> };
    const shown = space.page(place);
    return { title: shown?.title || t("page.untitled"), icon: <PageIcon value={shown?.icon ?? null} /> };
  };
  const tabMenu = (id: string): MenuItem[] => {
    const shown = current(tabs.list.find((tab) => tab.id === id)?.history ?? START);
    return [
      { id: "close", icon: <X />, label: t("action.closeTab"), run: () => shutTab(id) },
      { id: "others", icon: <Browsers />, label: t("tabs.closeOthers"), run: () => switchTab(closeOthers(tabs, id)) },
      ...(!narrow && shown !== null && !isScreen(shown) && space.isLive(shown)
        ? [{ id: "beside", icon: <SquareSplitHorizontal />, label: t("page.openBeside"), run: () => openBeside(shown) }]
        : []),
    ];
  };
  const bare = focused && !!page;
  const showTabs = tabs.list.length > 1 && !bare;
  const showPeek = !bare && peek;
  const shownPanel = !bare && !peek && page && panel?.page === page.id ? panel.name : undefined;
  const showAssistant = !bare && !showPeek && !shownPanel && chatOpen;
  const showSide = !bare && !showPeek && !shownPanel && !showAssistant && side;
  // Dar ekranda sağdaki bölme bütün ekranı kaplar; geri tuşu sayfayı değil onu kapatır.
  const covered = narrow && !!(showPeek || shownPanel || showAssistant || showSide);
  useBackCloses(covered, () => {
    closePeek();
    setPanel(undefined);
    setChatOpen(false);
    setBeside(undefined);
  });
  const sidebarPlace = (children: ReactNode) =>
    narrow ? (
      <Drawer open={drawer} onOpen={() => setDrawer(true)} onClose={closeDrawer} blocked={covered} label={t("sidebar.label")}>
        {children}
      </Drawer>
    ) : (
      <aside className="sidebar" aria-label={t("sidebar.label")}>
        {children}
      </aside>
    );
  const hiddenParts = readHidden(savedHidden);
  const extras = folded ? extrasOf(hiddenParts, t, run, addNew) : [];
  const overlayPage = overlay && "id" in overlay && overlay.id && space.isLive(overlay.id) ? space.page(overlay.id) : undefined;

  return (
    <DatabaseContext value={databaseHost}>
    <VoiceContext value={voice}>
    <InkContext value={inkContext}>
    <div className="shell" data-sidebar={sidebar && !narrow && !bare ? "" : undefined} data-panel={showPeek || shownPanel || showAssistant || showSide ? "" : undefined} data-tabs={showTabs ? "" : undefined} data-focus={bare ? "" : undefined} data-kind={kind?.kind} inert={leaving || picking}>
      <Water on={look.motion} />
      {(sidebar || narrow) && !bare && (
        <IconContext value={look.style === "canopy" ? FILLED : LINED}>
        {sidebarPlace(
          <>
          <div className="sidebar-top" data-tauri-drag-region>
            {sidebarButton}
          </div>
          <Section>
            <Sidebar
              key="sidebar"
              here={spaces?.open}
              onSpaces={openSpaces}
              space={space}
              openId={page ? shownInTree(space, page.id) : null}
              onOpen={open}
              onMove={move}
              onAdd={create}
              onMenu={(id, anchor) => setOverlay({ name: "menu", id, anchor })}
              onSearch={() => (closeDrawer(), run.search())}
              searchKeys={shortcuts.search && !touch ? formatCombo(shortcuts.search, keymap, language) : undefined}
              onNew={() => create()}
              newHint={hint("newPage")}
              onAddNew={addNew}
              onHome={() => goTo(null)}
              homeOpen={place === null}
              waiting={waitingCount ? waitingCount.toLocaleString(language) : undefined}
              onToday={openToday}
              todayOpen={!!page && (page.props as { day?: unknown } | null)?.day === dayId(now)}
              onAssistant={run.assistant}
              assistantOpen={showAssistant}
              onMap={run.map}
              mapOpen={place === MAP}
              onTemplates={run.templates}
              templatesOpen={place === TEMPLATES}
              onTrash={() => goTo(TRASH)}
              trashOpen={place === TRASH}
              onSettings={() => (closeDrawer(), run.settings())}
              update={updates.state.found && { version: updates.state.found.version, ready: updates.state.step === "ready", open: showUpdates }}
              profile={readProfile(space.setting(PROFILE))}
              hidden={hiddenParts}
              more={
                folded
                  ? {
                      extras,
                      onAll: () => {
                        // Türün gizlediğini kişi gizlememiştir; ona "senin gizlediklerin" denmez, hepsi açılır.
                        const left = foldsFeatures(space) ? withoutFeatures(savedHidden) : withNotesOnly(savedHidden, false);
                        const undo = changeSidebar(space, left);
                        setToast({ text: t(left.length ? "more.shown.own" : "more.shown"), action: { label: t("action.undo"), run: undo } });
                      },
                    }
                  : undefined
              }
              view={readSidebarView(space.setting(SIDEBAR_VIEW))}
              language={language}
              corner={
                mascots.show && !narrow ? (
                  <Corner
                    settings={mascots}
                    area={area}
                    greets={kind?.kind === "personal"}
                    language={language}
                    moving={look.motion}
                    paused={!!overlay || intro || !!timer || !!askingModel}
                    quiet={!!toast || recording || place === TRASH || space.saver.status.state === "failed"}
                    onMute={() => setMascots({ talk: "never" })}
                  />
                ) : undefined
              }
            />
          </Section>
          </>,
        )}
        </IconContext>
      )}
      {showTabs && (
        <TabBar
          tabs={tabs.list.map(({ id, history }) => ({ id, ...tabLabel(current(history)) }))}
          active={tabs.active}
          inert={narrow && drawer}
          onPick={(id) => id !== tabs.active && switchTab({ ...tabs, active: id })}
          onClose={shutTab}
          onMove={(id, to) => setTabs((now) => moveTab(now, id, to))}
          onNew={run.newTab}
          onMenu={(id, anchor) => setOverlay({ name: "tab", id, anchor })}
        />
      )}
      <main ref={mainPane} className="paper" data-kind={page?.kind} inert={narrow && drawer}>
        <Section key={paneKey}>
          {page ? (
            pageView(page, { host, tools, trail: true, onReady: setEditor, editor, facts: mainFacts })
          ) : place === MAP ? (
            <MapView space={space} commands={commands} name={spaces ? spaceName(spaces.open, t) : t("spaces.first")} newLook={newPageLook} tools={tools} chosen={mapped} notify={rowActions.notify} onOpen={goTo} onBeside={openBeside} />
          ) : place === TEMPLATES ? (
            <Paper title={t("templates.title")} tools={tools}>
              <TemplatesView
                space={space}
                language={language}
                preview={{ host, database: databaseHost }}
                standard={ownTemplate(space, PAGE_TEMPLATE)}
                seedOf={templateSeed}
                onUse={(seed) => useTemplate(seed)}
                onStandard={(id) => space.putSetting(PAGE_TEMPLATE, id ?? false)}
                onEdit={openPage}
                onSave={exportTemplate}
                onRemove={trash}
                onFile={(file) => void importTemplate(file)}
                onFailed={failed("templates.failed")}
              />
            </Paper>
          ) : place === null ? (
            <Paper
              title={t("home.title")}
              tools={tools}
              pageTools={
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t("home.edit")}
                  title={t("home.edit")}
                  aria-haspopup="menu"
                  onClick={(event) => {
                    const { right, bottom } = event.currentTarget.getBoundingClientRect();
                    setOverlay({ name: "home", anchor: { x: right, y: bottom + 4 } });
                  }}
                >
                  <SlidersHorizontal />
                </button>
              }
            >
              <HomeView
                space={space}
                commands={commands}
                documents={documents}
                language={language}
                blocks={openTasks}
                calendars={calendars}
                hidden={homeHidden}
                order={homeOrderOf(space)}
                quiet={notesOnly}
                style={look.style}
                plant={look.buddy}
                kind={kind}
                onClear={hasStarters(space) ? () => setOverlay({ name: "clear" }) : undefined}
                onCapture={(text, kind) => captureNote(text, { kind })}
                onOpen={openPage}
                onNote={(id, note) => showPanel(id, "notes", note)}
                onPlan={(plan) => setOverlay({ name: "plan", plan })}
                onWeek={() => setOverlay({ name: "week" })}
                onStudy={(id) => setOverlay({ name: "study", id })}
              />
            </Paper>
          ) : (
            <Paper title={place === TRASH ? t("trash.title") : ""} tools={tools}>
              {place === TRASH && <TrashView space={space} commands={commands} onRestored={restored} onLook={(item) => setOverlay({ name: "trashed", item })} />}
              {missing && (
                <MissingView
                  page={space.page(place)}
                  onRestore={() => commands.restorePage(place)}
                  onTrash={() => goTo(TRASH)}
                  onStart={() => goTo(null)}
                />
              )}
            </Paper>
          )}
        </Section>
      </main>
      {showPeek && peek && (
        <Section key={peek.id}>
          <RowPeek
            page={peek}
            commands={commands}
            focusTitle={peeked.title}
            onEnter={() => peekEditor.current && writeAtTop(peekEditor.current)}
            onExpand={() => open(peek.id)}
            onMenu={(anchor) => setOverlay({ name: "rowMenu", id: peek.id, anchor })}
            onClose={closePeek}
            resizer={resizer("peekWidth")}
          >
            <RowFields row={peek} editable={!peek.locked && !databaseOf(peek, (id) => space.page(id))?.locked} />
            <EditorView
              page={peek}
              editable={!peek.locked}
              host={peekHost}
              find={0}
              onFindClose={() => {}}
              onReady={setPeekEditor}
            />
          </RowPeek>
        </Section>
      )}
      {shownPanel === "notes" && page && (
        <Section key={`notes ${page.id}`}>
          <NotesPanel
            page={page}
            notes={notes}
            language={language}
            shown={panel?.note}
            onShow={(block) => openPage(page.id, block)}
            onRemoved={noteRemoved}
            onClose={() => setPanel(undefined)}
            resizer={resizer("panelWidth")}
          />
        </Section>
      )}
      {shownPanel === "history" && page && (
        <Section>
          <HistoryPanel
            key={page.id}
            space={space}
            page={page}
            language={language}
            onRestore={(content) => restoreVersion(page.id, content)}
            onClose={() => setPanel(undefined)}
            resizer={resizer("panelWidth")}
          />
        </Section>
      )}
      {showAssistant && (
        <Section>
          <ChatPanel
            assistant={helper.assistant}
            gate={gate}
            space={space}
            page={page}
            language={language}
            wide={space.setting("assistantWide") === true}
            onWide={(wide) => space.putSetting("assistantWide", wide)}
            onOpenPage={(id) => openPage(id)}
            onUrl={(url) => documents.onLink(url)}
            onCopy={copy}
            blocks={helper.blocks}
            onAdd={(id, text) => void helper.add(id, text)}
            onNewPage={(title, text) => openPage(helper.newPage(title, text))}
            onRemoved={(undo) => setToast({ text: t("assistant.removed"), action: { label: t("action.undo"), run: undo } })}
            onSettings={() => setOverlay({ name: "settings", first: "assistant" })}
            onNotify={notify}
            onClose={() => setChatOpen(false)}
            resizer={resizer("panelWidth")}
          />
        </Section>
      )}
      {showSide && (
        <section className="paper side" data-pane="side" aria-label={t("side.label")}>
          {resizer("sideWidth")}
          <Section key={showSide.id}>{pageView(showSide, { host: sideHost, tools: sideTools, onReady: setSideEditor, editor: sideEditor, facts: sideFacts })}</Section>
        </section>
      )}
      <LinkPreview space={space} />
      {overlay?.name === "search" && (
        <SearchBox
          space={space}
          language={language}
          onOpen={open}
          onCreate={(title) => open(commands.createPage({ title, ...newPageLook() }), true)}
          extras={extras}
          onClose={() => setOverlay(undefined)}
          mascots={mascots}
          area={area}
          moving={look.motion}
          onMute={() => setMascots({ search: false })}
        />
      )}
      {overlay?.name === "present" && overlayPage && (
        <Present space={space} page={overlayPage} host={host} language={language} onFullscreen={system.fullscreen} onClose={closeOverlay} />
      )}
      {overlay?.name === "prompter" && overlayPage && <Prompter space={space} page={overlayPage} onClose={closeOverlay} />}
      {overlay?.name === "study" && overlayPage && <StudyView key={overlayPage.id} space={space} commands={commands} page={overlayPage} language={language} say={setToast} onStudy={(id) => setOverlay({ name: "study", id })} assistant={overlayPage.locked || !abilities.assistant ? undefined : helper.host} onAdd={(blocks) => helper.add(overlayPage.id, blocks)} onClose={closeOverlay} />}
      {timer && (
        <FocusTimer
          timer={timer}
          onChange={setTimer}
          onPhase={(phase) => {
            const text = t(phase === "work" ? "timer.toWork" : phase === "long" ? "timer.toLong" : "timer.toRest");
            setToast({ text });
            // Başka uygulamadayken içerideki yazı görülmez.
            if (!document.hasFocus()) system.notices.show({ id: "timer", at: null, title: t("action.timer"), body: text, kind: "digest" }).catch(() => {});
          }}
        />
      )}
      <RecordingBar
        recorder={voice.recorder}
        onOpen={() => {
          const { place } = voice.recorder;
          if (place) openPage(place.page, place.block);
        }}
      />
      {askingModel && (
        <Confirm
          title={t("speech.ask")}
          body={t("speech.askBody", { size: formatSize(voice.speech.size, language) })}
          action={t("speech.download")}
          onConfirm={() => void voice.speech.write(askingModel.place, askingModel.file)}
          onClose={() => setAskingModel(undefined)}
        />
      )}
      {overlay?.name === "sample" && (
        <AskSample
          kind={overlay.kind}
          onAnswer={(answer) => {
            if (answer === "yes") return createSample(overlay.kind);
            if (answer === "never") {
              space.putSetting(SAMPLES, false);
              setToast({ text: t("sample.neverSaid"), action: { label: t("sample.settings"), run: () => setOverlay({ name: "settings", first: "pages" }) } });
            }
            createBlank(overlay.kind);
          }}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "import" && (
        <ImportBox
          language={language}
          onBring={importFiles}
          onAddress={(url) => system.openUrl(url).catch(() => setToast({ text: t("editor.linkFailed") }))}
          onOpen={(id) => {
            if (picking) leaveFirst();
            closeOverlay();
            openPage(id);
          }}
          onClose={() => setOverlay(overlay.next)}
        />
      )}
      {overlay?.name === "export" && space.page(overlay.id) && (
        <ExportBox title={space.page(overlay.id)!.title || t("page.untitled")} kinds={kindsFor(space.page(overlay.id)!)} onPick={(kind) => exportAs(overlay.id, kind)} onClose={closeOverlay} />
      )}
      {overlay?.name === "trashed" && (
        <TrashLook
          item={overlay.item}
          space={space}
          host={host}
          database={databaseHost}
          language={language}
          onRestore={() => {
            commands.restorePage(overlay.item.page.id);
            restored(overlay.item.page.id);
          }}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "week" && <WeekReview space={space} language={language} onOpen={openPage} onClose={closeOverlay} />}
      {overlay?.name === "plan" && (
        <PlanView
          plan={overlay.plan}
          language={language}
          onAccept={(chosen) => {
            const { revert } = commands.group(() => {
              commands.setRows(chosen.filter(({ todo }) => !todo));
              for (const each of chosen) if (each.todo) capture.schedule(each);
            });
            setToast({ text: t("home.planned", { count: String(chosen.length) }), action: { label: t("action.undo"), run: revert } });
          }}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "home" && (
        <Menu
          label={t("home.edit")}
          anchor={overlay.anchor}
          items={[
            { id: "week-review", icon: <CalendarCheck />, label: t("week.title"), run: () => setOverlay({ name: "week" }) },
            "-",
            ...HOME_PARTS.map((part) => ({
              id: part,
              label: t(`home.part.${part}`),
              checked: !homeHidden.has(part),
              stay: true,
              run: () => space.putSetting(HOME_HIDDEN, HOME_PARTS.filter((other) => homeHidden.has(other) !== (other === part))),
            })),
          ]}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "settings" && (
        <Settings
          onMeet={run.meet}
          first={overlay.first}
          appearance={{
            mode,
            shownMode,
            look,
            onMode: setMode,
            onLook: setLook,
            onIntro: () => {
              if (canPlay()) {
                closeOverlay();
                setIntro(true);
              } else setToast({ text: t("look.intro.still") });
            },
            onReset: () => {
              const undo = resetLook(space);
              setMode("system");
              setToast({
                text: t("look.reset.done"),
                action: {
                  label: t("action.undo"),
                  run: () => {
                    undo();
                    setMode(mode);
                  },
                },
              });
            },
            onEverywhere: spaces?.many
              ? () =>
                  void spaces.copyLook(look).then(({ undo, missed }) =>
                    setToast({ text: t(missed ? "own.look.missed" : "own.look.done"), action: { label: t("action.undo"), run: () => void undo() } }),
                  )
              : undefined,
          }}
          mascots={{ settings: mascots, area, language, moving: look.motion, onChange: setMascots }}
          notices={{
            allowed: reminders.allowed,
            digests: readDigests(space.setting(DIGEST_SETTING)),
            onDigests: (list) => {
              space.putSetting(DIGEST_SETTING, Object.fromEntries(list.map((name) => [name, true])));
              if (list.length && reminders.allowed === "undecided") reminders.ask();
            },
            choices: readNotices(space.setting(NOTICE_SETTING)),
            onChoices: (choices) => {
              writeNotices(space, choices);
              if (choices.event !== undefined && reminders.allowed === "undecided") reminders.ask();
            },
            onAsk: reminders.ask,
            onSystem: () => {
              reminders.watch();
              void system.notices.settings().catch(() => setToast({ text: t("notice.settingsFailed") }));
            },
            onTest: reminders.test,
          }}
          calendars={{ calendars, language }}
          voice={{
            language,
            speech: voice.speech,
            spoken: voice.speech.language,
            onSpoken: (code) => space.putSetting(SPEECH_LANGUAGE, code),
          }}
          assistant={{
            language,
            settings: readSettings(space),
            onSettings: (change) => writeSettings(space, change),
            machine: backend.assistant,
            models: helper.models,
            access: readAccess(space),
            onAccess: (access) => writeAccess(space, access),
            chats: helper.assistant.chats.length,
            onForget: () => {
              helper.assistant.removeAll();
              setToast({ text: t("assistant.chats.removed") });
            },
            onUrl: (url) => void system.openUrl(url).catch(() => setToast({ text: t("editor.linkFailed") })),
            onAsk: () => {
              closeOverlay();
              showChat();
            },
            children: (
              <>
              <RoutineSettings
                space={space}
                language={language}
                routines={helper.routines}
                ready={isReady(readSettings(space)) && readSettings(space).notes}
                onOpenPage={(id) => {
                  closeOverlay();
                  openPage(id);
                }}
              />
              <PlugSettings plugs={helper.plugs} />
              </>
            ),
          }}
          mcp={{
            language,
            mcp: system.mcp,
            gate,
            access: readAccess(space),
            onAccess: (access) => writeAccess(space, access),
            seen: spaces?.many
              ? spaces.list.map((each) => {
                  const here = each.id === spaces.open.id;
                  return {
                    id: each.id,
                    name: spaceName(each, t),
                    here,
                    seen: spaces.isSeen(each.id, space),
                    onSeen: (on) => {
                      if (here) writeAccess(space, { ...readAccess(space), on });
                      else spaces.setSeen(each.id, on).catch((error) => {
                        console.error("Alan izni yazılamadı", error);
                        setToast({ text: t("spaces.workFailed") });
                      });
                    },
                  };
                })
              : undefined,
            onOpenPage: (id) => {
              if (!space.isLive(id)) return setToast({ text: t("notice.gone") });
              closeOverlay();
              openPage(id);
            },
            onUrl: (url) => void system.openUrl(url).catch(() => setToast({ text: t("editor.linkFailed") })),
            onCopy: copy,
          }}
          spaces={
            spaces && {
              spaces,
              notes: space,
              language,
              onOpen: (id) => void switchSpace(id),
              onEdit: ({ id }) => setOverlay({ name: "space", id, next: { name: "settings", first: "spaces" } }),
              onNew: () => setOverlay({ name: "space", next: { name: "settings", first: "spaces" } }),
              onFailed: () => setToast({ text: spaceTrouble(sync?.away && { kind: "offline" }) }),
              links,
            }
          }
          backup={{
            language,
            space: spaces?.many ? spaceName(spaces.open, t) : undefined,
            daily,
            onDaily: (on) => space.putSetting(BACKUP, on),
            onRestore: restoreBackup,
            onExport: exportAll,
            onSaveDay: backend.saveDay && saveDay,
            onImport: run.import,
          }}
          shortcuts={shortcuts}
          overrides={overrides}
          keymap={keymap}
          onChange={(next) => space.putSetting("shortcuts", next as NonNullable<Json>)}
          onRecording={setRecording}
          pages={{
            language: savedLanguage,
            // Bekleyen yazılar eski dilde açık editörlerden önce kaydedilir; editörler yeni dilde yeniden kurulur.
            onLanguage: (choice) => void space.saver.flush().then(() => space.putSetting(LANGUAGE, choice)),
            region,
            onRegion: ({ clock, week }) => {
              if (clock) space.putSetting(CLOCK, clock);
              if (week) space.putSetting(WEEK, week);
            },
            login: login.state,
            onLogin: (on) => void login.set(on).catch((error) => {
              console.error("Girişte başlatma değişmedi", error);
              setToast({ text: t("settings.login.failed") });
            }),
            onLoginSettings: () => void system.login.settings(),
            opening: space.setting(OPENING) === "last" ? "last" : "home",
            onOpening: (opening) => space.putSetting(OPENING, opening),
            newPage: readNewPage(space.setting(NEW_PAGE)),
            onNewPage: (change) => space.putSetting(NEW_PAGE, { ...readNewPage(space.setting(NEW_PAGE)), ...change }),
            samples: space.setting(SAMPLES) !== false,
            onSamples: (on) => space.putSetting(SAMPLES, on),
            rows: rowsOpen,
            onRows: (rows) => space.putSetting(ROWS_OPEN, rows),
            daily: dailyParent,
            onDaily: (parent) => space.putSetting(DAILY_PARENT, parent ?? false),
            templates: space.templates().map(({ id, title }) => ({ id, title: title || t("page.untitled") })),
            pageTemplate: ownTemplate(space, PAGE_TEMPLATE),
            dailyTemplate: ownTemplate(space, DAILY_TEMPLATE),
            onTemplate: (which, id) => space.putSetting(which === "page" ? PAGE_TEMPLATE : DAILY_TEMPLATE, id ?? false),
            dailyChoices: space
              .livePages()
              .filter(({ kind, template, parent }) => kind === "page" && !template && (parent === null || space.page(parent)?.kind !== DATABASE))
              .map(({ id, title }) => ({ id, title: title || t("page.untitled") }))
              .sort((a, b) => a.title.localeCompare(b.title, language)),
            spellcheck,
            onSpellcheck: (on) => space.putSetting("spellcheck", on),
            wordCount: space.setting(WORD_COUNT) !== false,
            onWordCount: (on) => space.putSetting(WORD_COUNT, on),
            sidebarView: readSidebarView(space.setting(SIDEBAR_VIEW)),
            onSidebarView: (view) => space.putSetting(SIDEBAR_VIEW, view),
            sidebarHidden: hiddenParts,
            onSidebarHidden: (parts) => void changeSidebar(space, withHidden(savedHidden, parts)),
            screen: screenIn(space),
            onNotesOnly: setNotesOnly,
            trashDays,
            expired: (days) => commands.expired(days).reduce((sum, { inside }) => sum + 1 + inside.length, 0),
            onTrashDays: (days) => {
              space.putSetting(TRASH_DAYS, days);
              commands.eraseExpired(days);
            },
          }}
          onWrite={(href) => void system.openUrl(mailAddress(href, { ...readMail(space.setting(MAIL)), signature: "" })).catch(() => setToast({ text: t("editor.linkFailed") }))}
          onTryOut={abilities.tryOut ? () => void system.openSample(language, areaFor(kind)).catch(() => setToast({ text: t("editor.linkFailed") })) : undefined}
          mail={{ mail: readMail(space.setting(MAIL)), onMail: (change) => space.putSetting(MAIL, { ...readMail(space.setting(MAIL)), ...change }) }}
          profile={{
            onSave: () => space.saver.flush(),
            onDownload: account && downloadAll,
            onWaiting: () => account!.waiting((each) => spaceName(each, t)),
            profile: readProfile(space.setting(PROFILE)),
            onProfile: (change) => space.putSetting(PROFILE, JSON.parse(JSON.stringify({ ...readProfile(space.setting(PROFILE)), ...change })) as NonNullable<Json>),
          }}
          updates={{
            language,
            updates,
            auto: updatesOn,
            onAuto: (on) => space.putSetting(UPDATES, on),
            onPast: () => void system.openUrl(RELEASES),
          }}
          storage={{
            language,
            place: system.place,
            counts: countPages(space),
            mirror,
            onMove: async (chosen) => {
              if (!(await space.saver.flush())) throw new Error("bekleyen kayıt yazılamadı");
              return system.place.move(chosen);
            },
          }}
          onClose={() => setOverlay(overlay.next)}
        />
      )}
      {(overlay?.name === "menu" || overlay?.name === "pageMenu") && overlayPage && (
        <Menu
          label={t("page.menu")}
          items={pageMenu(overlay.id, overlay.anchor, overlay.name === "pageMenu")}
          anchor={overlay.anchor}
          footer={overlay.name === "pageMenu" ? count(overlay.id) : undefined}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "tab" && (
        <Menu label={t("tabs.label")} items={tabMenu(overlay.id)} anchor={overlay.anchor} onClose={closeOverlay} />
      )}
      {overlay?.name === "rowMenu" && overlayPage && (
        <Menu label={t("page.menu")} items={rowMenu(overlay.id, overlay.more)} anchor={overlay.anchor} onClose={closeOverlay} />
      )}
      {overlay?.name === "show" && overlayPage && <Menu key="show" label={t("page.show")} items={showMenu(overlay.id)} anchor={overlay.anchor} onClose={closeOverlay} />}
      {overlay?.name === "font" && overlayPage && (
        <Menu
          key="font"
          label={t("page.font")}
          items={fontMenu(overlay.id)}
          anchor={overlay.anchor}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "paper" && overlayPage && <PaperPicker value={readStyle(overlayPage.style)} shownMode={shownMode} anchor={overlay.anchor} onPick={(change) => commands.setStyle(overlayPage.id, change)} onClose={closeOverlay} />}
      {overlay?.name === "cover" && overlayPage && (
        <CoverPicker
          value={readCover(overlayPage.cover)}
          anchor={overlay.anchor}
          onPick={(cover) => commands.setCover(overlayPage.id, cover as Json)}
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
          onPick={(icon) => commands.setIcon(overlayPage.id, icon as Json)}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "spaces" && spaces && (
        <Menu
          label={t("spaces.title")}
          anchor={overlay.anchor}
          items={[
            ...spaces.list.map((each): MenuItem => {
              const seen = spaces.isSeen(each.id, space);
              return {
                id: each.id,
                icon: <SpaceMark icon={each.icon} />,
                label: spaceName(each, t),
                detail: seen === undefined ? undefined : t(seen ? "spaces.seen.yes" : "spaces.seen.no"),
                checked: each.id === spaces.open.id,
                run: () => each.id !== spaces.open.id && void switchSpace(each.id),
              };
            }),
            ...(abilities.spacesEdit ? (["-",
            { id: "new", icon: <Plus />, label: t("spaces.new"), run: () => setOverlay({ name: "space" }) },
            { id: "edit", icon: <PencilSimple />, label: t("spaces.edit"), run: () => setOverlay({ name: "space", id: spaces.open.id }) },
            { id: "manage", icon: <GearSix />, label: t("spaces.manage"), run: () => setOverlay({ name: "settings", first: "spaces" }) },
            ] as MenuItem[]) : []),
          ]}
          wide
          footer={abilities.apps ? t("spaces.menu") : undefined}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "space" && spaces && (
        <SpaceBox
          key={overlay.id ?? "new"}
          space={overlay.id ? spaces.find(overlay.id) : undefined}
          language={language}
          shownMode={shownMode}
          taken={spaces.list.map((each) => spaceName(each, t))}
          seen={overlay.id ? (spaces.isSeen(overlay.id, space) ?? false) : false}
          onSave={async (made) => {
            const { id } = overlay;
            if (!id) return addSpace(made);
            const { name, icon, seen } = made;
            await spaces.change(id, { name, ...(icon !== null && { icon }) });
            if (id === spaces.open.id) writeAccess(space, { ...readAccess(space), on: seen });
            else if (seen !== spaces.isSeen(id, space)) await spaces.setSeen(id, seen);
          }}
          onDelete={overlay.id && spaces.many ? () => setOverlay({ name: "spaceDelete", id: overlay.id! }) : undefined}
          onClose={() => setOverlay(overlay.next)}
        />
      )}
      {overlay?.name === "spaceDelete" && spaces?.find(overlay.id) && (
        <Confirm
          danger
          title={t("spaces.deleteAsk", { name: spaceName(spaces.find(overlay.id)!, t) })}
          body={t("spaces.deleteBody")}
          action={t("spaces.delete")}
          onConfirm={() => deleteSpace(overlay.id)}
          onClose={closeOverlay}
        />
      )}
      {overlay?.name === "meet" && (
        <Meet
          onClose={(finished) => {
            closeOverlay();
            if (!finished) sayWhereMeet();
          }}
        />
      )}
      {intro && <Intro onDone={endIntro} />}
      {tip && !overlay && tip.at === place && !drawer && <SpaceTip onClose={closeTip} />}
      {areasWait && !overlay && !intro && !bare && !reminders.missed.length && (
        <AreasNote
          onClose={closeAreas}
          onAdd={() => {
            closeAreas();
            setOverlay({ name: "space" });
          }}
        />
      )}
      {overlay?.name === "clear" && <ClearBox preview={() => previewStarters(starterTools)} clear={() => ((clearing.current = startersIn(space).map(({ id }) => id)), clearStarters(starterTools))} onDone={(cleared) => startersCleared(cleared, clearing.current)} onClose={closeOverlay} />}
      <MissedCard list={reminders.missed.filter(({ row }) => space.isLive(row.id))} language={language} onAnswer={reminders.answer} onClose={reminders.clearMissed} />
      <ApprovalCard gate={gate} />
      <WarmLight when={look.warm} />
      <Toast message={toast} onClose={closeToast} />
      <SaveNotice language={language} saver={space.saver} onElsewhere={() => location.assign("/")} />
      {abilities.share && <ShareBox paused={picking || overlay?.name === "meet"} space={space} capture={capture} spaceName={spaces?.many ? spaceName(spaces.open, t) : undefined} onOpen={openPage} onSay={setToast} />}
      {abilities.sample && <SampleStrip language={language} />}
      {abilities.announcements && !bare && !picking && !areasWait && (!spaces || spaces.closed) && <AnnouncementStrip language={language} started={startedOn([space, ...(spaces?.closed ?? []).map(({ notes }) => notes)])} />}
    </div>
    {picking && (
      <Pick
        language={language}
        shownMode={shownMode}
        mascots={mascots}
        moving={look.motion}
        covered={overlay?.name !== "welcome"}
        onLanguage={(choice) => space.putSetting(LANGUAGE, choice)}
        onMode={run.toggleMode}
        onHush={() => setMascots({ talk: "never" })}
        onStart={startFirst}
        onBring={() => setOverlay({ name: "import", next: { name: "welcome" } })}
        onBackup={() => setOverlay({ name: "settings", first: "backup", next: { name: "welcome" } })}
      />
    )}
    </InkContext>
    </VoiceContext>
    </DatabaseContext>
  );
}
