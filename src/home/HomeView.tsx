import "./home.css";
import "./typed.css";
import { ArrowRight, CalendarCheck, Cards as CardsIcon, Check, ChatCircleText, Sparkle } from "@phosphor-icons/react";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { dateLabel, timeLabel } from "../database/values";
import { addDays, dayDate, dayId, dayLabel } from "../editor/dates";
import { isSample } from "../samples/mark";
import type { Documents } from "../editor/documents";
import type { CalendarEvent, Calendars } from "../calendar/calendars";
import { EventCard } from "../calendar/EventCard";
import type { Commands } from "../commands";
import type { Anchor } from "../ui/Menu";
import { type Language, useTranslate } from "../i18n";
import { lastSeen } from "../shell/places";
import { backend } from "../store/backend";
import type { TagColor } from "../store/look";
import type { OpenTask, Page, RecentNote } from "../store/types";
import { firstDayOfWeek } from "../i18n/region";
import type { Workspace } from "../store/workspace";
import { readIcon } from "../ui/icons";
import { duePages, leftText } from "../study/exam";
import { PageIcon } from "../ui/PageIcon";
import { timeAgo } from "../ui/time";
import { Buddy } from "../welcome/Buddy";
import type { Style } from "../theme/look";
import { PROFILE, readProfile } from "../settings/profile";
import { ACTIVITY, pagesMade, readActivity, readWeek } from "./activity";
import { isCounted, type Item, minuteId, nextExam, planDay, type Planned, readItems, unplanned, upcoming, waiting } from "./agenda";
import { CaptureBox } from "./CaptureBox";
import { homesOf } from "./capture";
import { Frond } from "./Frond";
import { HOME_PARTS, type HomePart } from "./parts";
import { ExamStrip, LeafCalendar, StarterLine } from "./typed";
import type { SpaceKind } from "../spaces/own";
import type { Kind } from "./understand";

const SHOWN = 5;
/** Bağlı takvimlerde kaç gün ilerisine bakılır. */
const EVENT_DAYS = 60;
const MOST = 100;
const RECENT = 6;
const REVIEWED = 3;
const REVIEW_AFTER = 30 * 24 * 60 * 60 * 1000;
/** İşaretlenen iş, vazgeçilebilsin diye hemen kaybolmaz. */
const TICK_MS = 900;
const WAIT_MS = 300;

/** Bekleyen iş: sayfadaki bir yapılacak ya da veritabanı satırı. */
type Task = { id: string; title: string; host: Page; block?: OpenTask; item?: Item };

/** Sayfalardaki işaretlenmemiş yapılacaklar; sayfalar değiştikçe yenilenir. */
export function useOpenTasks(space: Workspace): OpenTask[] {
  const [tasks, setTasks] = useState<OpenTask[]>([]);
  // Yalnız yazılan ya da çöpe giden sayfa listeyi değiştirebilir; ayarlar ve kayıt durumu değil.
  let stamp = 0;
  for (const { edited_at, style } of space.livePages()) stamp += edited_at + (style ? 1 : 0);
  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      void space.saver
        .flush()
        .then(() => backend.openTasks())
        .then(
          (found) => current && setTasks(found ?? []),
          () => {},
        );
    }, WAIT_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [space, stamp]);
  return useMemo(() => tasks.filter(({ host }) => space.isLive(host) && !space.inTemplate(host) && isCounted(space.page(host))), [space, tasks, stamp]);
}

/** Bekleyen her iş; ana sayfa ile kenar çubuğundaki sayı aynı listeden gelir. */
export function listTasks(space: Workspace, blocks: OpenTask[], items: Item[], now: Date): Task[] {
  return [
    ...waiting(items, now, homesOf(space).task).map((item) => ({ id: item.row.id, title: item.row.title, host: item.database, item })),
    ...unplanned(blocks, items).map((block) => ({ id: `${block.page} ${block.block}`, title: block.text, host: space.page(block.host)!, block })),
  ];
}

/** Dakikada bir ilerleyen saat. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = setInterval(tick, 60_000);
    addEventListener("focus", tick);
    return () => {
      clearInterval(timer);
      removeEventListener("focus", tick);
    };
  }, []);
  return now;
}

interface Props {
  space: Workspace;
  commands: Commands;
  documents: Documents;
  language: Language;
  blocks: OpenTask[];
  hidden: ReadonlySet<HomePart>;
  /** Bölümlerin sırası; "tasks" ile "upcoming" yan yanadır. */
  order?: readonly HomePart[];
  /** Boş "Bitmemiş işler" ve "Yaklaşanlar" görünmesin. */
  quiet: boolean;
  style: Style;
  /** Bitki görünsün mü? Gölgelik'te filiz, öbürlerinde yılın eğreltisi. */
  plant: boolean;
  /** Alanın türü. Yoksa ana sayfa eskisi gibidir. */
  kind?: SpaceKind;
  /** Alanda örnek varsa sayfanın sonunda bunu söyleyen satır çıkar. */
  onClear?: () => void;
  onCapture: (text: string, kind: Kind | undefined) => Promise<boolean>;
  onOpen: (id: string, block?: string) => void;
  onNote: (page: string, note: string) => void;
  onPlan: (plan: Planned[]) => void;
  onWeek: () => void;
  onStudy: (page: string) => void;
  calendars: Calendars;
}

const greeting = (hour: number) => (hour < 5 ? "home.night" : hour < 12 ? "home.morning" : hour < 18 ? "home.day" : hour < 23 ? "home.evening" : "home.night");

export function HomeView({ space, commands, documents, language, blocks, hidden, order = HOME_PARTS, quiet, style, plant, kind, onClear, onCapture, onOpen, onNote, onPlan, onWeek, onStudy, calendars }: Props) {
  const t = useTranslate();
  const now = useNow();
  const [all, setAll] = useState(false);
  const [allNext, setAllNext] = useState(false);
  const [sample, setSample] = useState({ text: "", count: 0 });
  const items = useMemo(() => readItems(space), [space, space.version]);
  const tasks = listTasks(space, blocks, items, now);
  const coming = upcoming(items, now);
  const exam = nextExam(coming, now);
  useSyncExternalStore(calendars.subscribe, () => calendars.version, () => calendars.version);
  const today = dayId(now);
  const plan = planDay(items, now, homesOf(space).task, calendars.between(today, today), blocks);
  const [event, setEvent] = useState<{ event: CalendarEvent; anchor: Anchor }>();
  const minute = minuteId(now);
  const next: Next[] = [
    ...coming.map(({ row, database, value }) => {
      const icon = readIcon(database.icon);
      return { key: row.id, title: row.title || t("page.untitled"), start: value.start, color: "name" in icon ? icon.color : ("gray" as const), onOpen: () => onOpen(row.id) };
    }),
    ...calendars
      .between(today, dayId(addDays(now, EVENT_DAYS)))
      .filter(({ start, end = start }) => end >= minute.slice(0, end.length))
      .map((event) => ({
        key: `${event.calendar.id} ${event.uid} ${event.start}`,
        title: event.title || t("event.untitled"),
        start: event.start,
        color: event.calendar.color,
        from: event.calendar.name || t("calendars.untitled"),
        onOpen: (element: Element) => {
          const box = element.getBoundingClientRect();
          setEvent({ event, anchor: { x: box.left, y: box.bottom + 4 } });
        },
      })),
  ].sort((a, b) => a.start.localeCompare(b.start));
  const { ticked, tick } = useTicks((task) => (task.block ? void documents.setTodo(task.block.page, task.block.block, true) : void commands.setDone(task.item!.row.id, true)));
  const left = tasks.length - tasks.filter(({ id }) => ticked.has(id)).length;
  const shows = (part: HomePart) => !hidden.has(part);
  const profile = readProfile(space.setting(PROFILE));
  const isNew = space.livePages().length === 0;
  const savedActivity = space.setting(ACTIVITY);
  const activity = useMemo(() => readActivity(savedActivity), [savedActivity]);
  const thisWeek = readWeek(activity, now, 0, () => false, firstDayOfWeek(language));
  const weekend = [0, 6].includes(now.getDay());
  const book = style === "herbarium";
  const frond = plant && style !== "canopy" && (!kind || kind.kind === "personal");
  const due = kind?.role === "learn" && shows("study") ? duePages(space, today) : [];
  const day = new Intl.DateTimeFormat(language, { weekday: "long", day: "numeric", month: "long" }).format(now);
  const date = book && !language.startsWith("en") ? `${new Intl.DateTimeFormat(language, { day: "numeric", month: "long" }).format(now)}, ${new Intl.DateTimeFormat(language, { weekday: "long" }).format(now)}` : day;
  const hello = profile.name ? t("home.hello", { greeting: t(greeting(now.getHours())), name: profile.name }) : t(greeting(now.getHours()));
  const waitingText = left ? t("home.waiting", { count: left.toLocaleString(language) }) : t("home.clear");

  const sections: Record<HomePart, ReactNode> = {
    capture: shows("capture") && <CaptureBox key={sample.count} sample={sample} language={language} worded={!!kind} placeholder={kind?.kind === "personal" ? t("capture.placeholder.personal") : undefined} onSave={onCapture} />,
    tasks: shows("tasks") && !(quiet && !tasks.length) && (
      <Part
        title={t("home.part.tasks")}
        action={
          plan.length > 0 && (
            <button type="button" className="button" onClick={() => onPlan(plan)}>
              <Sparkle aria-hidden />
              {t("home.plan")}
            </button>
          )
        }
      >
        {tasks.length === 0 && <p className="home-none">{t("home.noTasks")}</p>}
        <ul className="home-tasks">
          {tasks.slice(0, all ? MOST : SHOWN).map((task) => {
            const { id, title, host, item, block } = task;
            const done = ticked.has(id);
            const name = title || t("page.untitled");
            return (
              <li key={id} data-done={done ? "" : undefined}>
                <button type="button" role="checkbox" className="home-check" aria-checked={done} aria-label={t("home.finish", { title: name })} onClick={() => tick(task)}>
                  <Check aria-hidden weight="bold" />
                </button>
                <button type="button" className="home-task" onClick={() => (item ? onOpen(item.row.id) : onOpen(host.id, block!.block))}>
                  {name}
                </button>
                {item?.value && (
                  <small data-late={item.value.start.slice(0, 10) < dayId(now) ? "" : undefined} data-today={kind && item.value.start.slice(0, 10) === dayId(now) ? "" : undefined}>{dateLabel({ start: item.value.start }, language, now)}</small>
                )}
                <button type="button" className="home-from" data-page-link={host.id} onClick={() => onOpen(host.id)}>
                  <PageIcon value={host.icon} />
                  <span>{host.title || t("page.untitled")}</span>
                </button>
              </li>
            );
          })}
        </ul>
        {tasks.length > SHOWN && (
          <button type="button" className="home-more" aria-expanded={all} onClick={() => setAll(!all)}>
            {all ? t("home.less") : t("home.all", { count: tasks.length.toLocaleString(language) })}
          </button>
        )}
      </Part>
    ),
    upcoming: shows("upcoming") && !(quiet && !next.length) && (
      <Part title={t("home.part.upcoming")}>
        {next.length === 0 && <p className="home-none">{t("home.noUpcoming")}</p>}
        <ul className="home-coming">
          {next.slice(0, allNext ? MOST : SHOWN).map(({ key, ...item }) => (
            <ComingRow key={key} item={item} language={language} now={now} />
          ))}
        </ul>
        {next.length > SHOWN && (
          <button type="button" className="home-more" aria-expanded={allNext} onClick={() => setAllNext(!allNext)}>
            {allNext ? t("home.less") : t("home.all", { count: next.length.toLocaleString(language) })}
          </button>
        )}
      </Part>
    ),
    study: shows("study") && !(exam && kind?.role === "learn" && due.length < 2) && <Review space={space} now={now} language={language} onStudy={onStudy} />,
    week: shows("week") && weekend && (thisWeek.done > 0 || pagesMade(space, thisWeek.days[0]!.day, thisWeek.days[6]!.day).length > 0) && (
      <button type="button" className="home-week" onClick={onWeek}>
        <CalendarCheck aria-hidden />
        <span>
          <strong>{t("home.week")}</strong>
          {t("home.weekBody", { count: thisWeek.done.toLocaleString(language) })}
        </span>
        <ArrowRight aria-hidden />
      </button>
    ),
    recent: shows("recent") && <Cards title={t("home.part.recent")} language={language} space={space} pages={lastSeen(space, RECENT)} onOpen={onOpen} />,
    review: shows("review") && <Cards title={t("home.part.review")} language={language} space={space} pages={toReview(space, now)} onOpen={onOpen} detail={({ edited_at }) => t("home.untouched", { time: timeAgo(edited_at, language) })} />,
    notes: shows("notes") && <OpenNotes space={space} language={language} onNote={onNote} />,
  };
  // Bekleyen işler ile yaklaşanlar geniş ekranda yan yana durur; ikisinin yeri, önce gelenin yeridir.
  const isPair = (part: HomePart) => part === "tasks" || part === "upcoming";
  const pair = order.filter(isPair);
  const shown = isNew ? order.filter((part) => part === "capture") : order.filter((part) => part !== pair[1]);

  return (
    <div className="home" data-frond={frond ? "" : undefined} data-kind={kind?.kind}>
      {frond && <Frond activity={activity} today={today} language={language} />}
      <header className="home-top">
        {kind?.kind === "work" && <LeafCalendar now={now} language={language} />}
        <div className="home-hello">
          {profile.photo && <img src={profile.photo} alt="" />}
          <h1 tabIndex={-1}>{book ? date : hello}</h1>
          {plant && style === "canopy" && <Buddy />}
        </div>
        <p>{book ? `${hello}. ${waitingText}.` : `${day} · ${waitingText}`}</p>
        {exam && kind?.role === "learn" && <ExamStrip title={exam.row.title} days={exam.days} cards={due.reduce((sum, { count }) => sum + count, 0)} language={language} onOpen={() => (due.length ? onStudy((due.find((each) => each.exam) ?? due[0]!).page) : onOpen(exam.row.id))} />}
        {exam && kind?.role !== "learn" && (
          <button type="button" className="home-exam" onClick={() => onOpen(exam.row.id)}>
            <CalendarCheck aria-hidden />
            {t(exam.days === 0 ? "home.examToday" : exam.days === 1 ? "home.examTomorrow" : "home.exam", { title: exam.row.title, days: String(exam.days) })}
          </button>
        )}
      </header>
      {shown.map((part) => (
        <Fragment key={part}>
          {part === pair[0] ? (
            <div className="home-pair">
              {pair.map((each) => (
                <Fragment key={each}>{sections[each]}</Fragment>
              ))}
            </div>
          ) : (
            sections[part]
          )}
        </Fragment>
      ))}
      {onClear && <StarterLine onClear={onClear} />}
      {isNew && (
        <section className="home-new">
          <h2>{t("home.new.title")}</h2>
          <p>{t("home.new.body")}</p>
          <h3>{t("home.new.examples")}</h3>
          {(["event", "task", "budget"] as const).map((kind) => (
            <button key={kind} type="button" className="chip" onClick={() => setSample(({ count }) => ({ text: t(`home.example.${kind}`), count: count + 1 }))}>
              {t(`home.example.${kind}`)}
            </button>
          ))}
        </section>
      )}
      {event && <EventCard {...event} language={language} onClose={() => setEvent(undefined)} />}
    </div>
  );
}

/** Bugün tekrar edilecek kartlar; yoksa hiç görünmez. */
function Review({ space, now, language, onStudy }: { space: Workspace; now: Date; language: Language; onStudy: (page: string) => void }) {
  const t = useTranslate();
  const today = dayId(now);
  const due = duePages(space, today);
  if (!due.length) return null;
  return (
    <Part title={t("home.study", { count: due.reduce((sum, { count }) => sum + count, 0).toLocaleString(language) })}>
      <ul className="home-notes">
        {due.slice(0, SHOWN).map(({ page, count, exam }) => (
          <li key={page}>
            <button type="button" className="row icon-row" onClick={() => onStudy(page)}>
              <CardsIcon aria-hidden />
              <span className="row-title">{space.page(page)!.title || t("page.untitled")}</span>
              <small data-exam={exam ? "" : undefined}>
                {exam && `${leftText(t, exam, today)} · `}
                {t("home.studyPage", { count: count.toLocaleString(language) })}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </Part>
  );
}

/** İşaretlenen işler kısa süre üstü çizili durur; yeniden dokunulursa işaret kalkar. */
function useTicks(finish: (task: Task) => void) {
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const timers = useRef(new Map<string, { timer: number; run: () => void }>());
  const latest = useRef(finish);
  latest.current = finish;
  const drop = (id: string) => setTicked((old) => new Set([...old].filter((other) => other !== id)));
  // Sayfadan çıkılırsa bekleyen işaretler hemen yazılır.
  useEffect(() => {
    const waiting = timers.current;
    return () => {
      for (const { timer, run } of waiting.values()) {
        clearTimeout(timer);
        run();
      }
      waiting.clear();
    };
  }, []);
  const tick = (task: Task) => {
    const { id } = task;
    const pending = timers.current.get(id);
    if (pending) {
      clearTimeout(pending.timer);
      timers.current.delete(id);
      return drop(id);
    }
    if (ticked.has(id)) return;
    const run = () => latest.current(task);
    const timer = window.setTimeout(() => {
      timers.current.delete(id);
      run();
      // Liste yenilenene kadar işaretli kalır; aynı iş yeniden açılırsa yeniden işaretlenebilir.
      window.setTimeout(() => drop(id), 2 * TICK_MS);
    }, TICK_MS);
    timers.current.set(id, { timer, run });
    setTicked((old) => new Set(old).add(id));
  };
  return { ticked, tick };
}

function Part({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="home-part">
      <div className="home-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Yaklaşan kayıt: bir satır ya da bağlı takvimden bir etkinlik. */
interface Next {
  key: string;
  title: string;
  start: string;
  color: TagColor;
  from?: string;
  onOpen: (element: Element) => void;
}

function ComingRow({ item: { title, start, color, from, onOpen }, language, now }: { item: Omit<Next, "key">; language: Language; now: Date }) {
  const t = useTranslate();
  const [day, clock] = start.split("T") as [string, string | undefined];
  const date = dayDate(day);
  const away = (date.getTime() - now.getTime()) / 86_400_000;
  const name = away < 1.5 || away > 7 ? dayLabel(day, language, now) : new Intl.DateTimeFormat(language, { weekday: "long" }).format(date);
  return (
    <li>
      <button type="button" onClick={({ currentTarget }) => onOpen(currentTarget)}>
        <span className="home-leaf" style={{ "--tone": `var(--tag-${color}-fill)` } as React.CSSProperties} aria-hidden>
          <b>{date.getDate()}</b>
          {new Intl.DateTimeFormat(language, { month: "short" }).format(date)}
        </span>
        <span>
          <strong>{title}</strong>
          <small>
            {name}, {clock ? timeLabel(clock, language) : t("home.allDay")}
            {from && ` · ${from}`}
          </small>
        </span>
      </button>
    </li>
  );
}

/** Uzun süredir açılmamış notlardan her gün başka üçü. */
function toReview(space: Workspace, now: Date): Page[] {
  const old = space
    .livePages()
    .filter((page) => !isSample(page))
    .filter(({ kind, title, edited_at, template, parent }) => kind === "page" && title && !template && edited_at > 0 && now.getTime() - edited_at > REVIEW_AFTER && (parent === null || space.page(parent)?.kind !== "database"));
  const seed = dayId(now);
  const mix = (id: string) => [...(id + seed)].reduce((sum, char) => (Math.imul(sum, 31) + char.charCodeAt(0)) | 0, 7);
  return old.sort((a, b) => mix(a.id) - mix(b.id)).slice(0, REVIEWED);
}

function Cards({ title, language, space, pages, onOpen, detail }: { title: string; language: Language; space: Workspace; pages: Page[]; onOpen: (id: string) => void; detail?: (page: Page) => string }) {
  const t = useTranslate();
  const [starts, setStarts] = useState<Record<string, string>>({});
  const wanted = pages.map(({ id, edited_at }) => `${id}:${edited_at}`).join();
  useEffect(() => {
    let current = true;
    for (const { id } of pages) {
      void backend.pageStart(id).then(
        (lines) => current && setStarts((old) => ({ ...old, [id]: (lines ?? []).join(" ").slice(0, 160) })),
        () => {},
      );
    }
    return () => void (current = false);
  }, [wanted]);
  if (!pages.length) return null;
  return (
    <Part title={title}>
      <ul className="home-cards">
        {pages.map((page) => {
          const rows = page.kind === "database" ? space.children(page.id).length : 0;
          const about = detail?.(page);
          return (
            <li key={page.id}>
              <button type="button" onClick={() => onOpen(page.id)}>
                <PageIcon value={page.icon} />
                <strong>{page.title || t("page.untitled")}</strong>
                <span>{starts[page.id] || (rows ? t("home.rows", { count: String(rows) }) : "")}</span>
                <small>{about ?? timeAgo(page.edited_at, language)}</small>
              </button>
            </li>
          );
        })}
      </ul>
    </Part>
  );
}

function OpenNotes({ space, language, onNote }: { space: Workspace; language: Language; onNote: (page: string, note: string) => void }) {
  const t = useTranslate();
  const [notes, setNotes] = useState<RecentNote[]>([]);
  useEffect(() => {
    let current = true;
    void space.saver
      .flush()
      .then(() => backend.recentNotes())
      .then(
        (found) => current && setNotes(found ?? []),
        () => {},
      );
    return () => void (current = false);
  }, [space]);
  const shown = notes.filter(({ page }) => space.isLive(page) && !space.inTemplate(page));
  if (!shown.length) return null;
  return (
    <Part title={t("home.part.notes")}>
      <ul className="home-notes">
        {shown.map(({ id, page, text, created_at }) => (
          <li key={id}>
            <button type="button" className="row icon-row" onClick={() => onNote(page, id)}>
              <ChatCircleText aria-hidden />
              <span className="row-title">{text}</span>
              <small>
                {space.page(page)!.title || t("page.untitled")} · {timeAgo(created_at, language)}
              </small>
            </button>
          </li>
        ))}
      </ul>
    </Part>
  );
}
