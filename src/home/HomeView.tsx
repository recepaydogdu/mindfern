import "./home.css";
import { ArrowRight, CalendarCheck, Cards as CardsIcon, Check, ChatCircleText, Sparkle } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { dateLabel, timeLabel } from "../database/values";
import { dayDate, dayId, dayLabel } from "../editor/dates";
import type { Documents } from "../editor/documents";
import type { Commands } from "../commands";
import { type Language, useTranslate } from "../i18n";
import { readRecent } from "../shell/places";
import { backend, fileUrl } from "../store/backend";
import { readCover } from "../store/look";
import type { OpenTask, Page, RecentNote } from "../store/types";
import type { Workspace } from "../store/workspace";
import { CoverArt } from "../ui/CoverArt";
import { readIcon } from "../ui/icons";
import { duePages } from "../study/cards";
import { PageIcon } from "../ui/PageIcon";
import { timeAgo } from "../ui/time";
import { ACTIVITY, readActivity, readWeek } from "./activity";
import { type Coming, isCounted, type Item, nextExam, planDay, type Plan, readItems, upcoming, waiting } from "./agenda";
import { CaptureBox } from "./CaptureBox";
import { homesOf } from "./capture";
import type { HomePart } from "./parts";
import type { Kind } from "./understand";

const SHOWN = 5;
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
export function useOpenTasks(space: Workspace, active: boolean): OpenTask[] {
  const [tasks, setTasks] = useState<OpenTask[]>([]);
  // Yalnız yazılan ya da çöpe giden sayfa listeyi değiştirebilir; ayarlar ve kayıt durumu değil.
  let stamp = 0;
  if (active) for (const { edited_at, style } of space.livePages()) stamp += edited_at + (style ? 1 : 0);
  useEffect(() => {
    if (!active) return;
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
  }, [space, active, stamp]);
  return useMemo(() => tasks.filter(({ host }) => space.isLive(host) && !space.inTemplate(host) && isCounted(space.page(host))), [space, tasks, stamp]);
}

/** Bekleyen her iş; ana sayfa ile kenar çubuğundaki sayı aynı listeden gelir. */
export function listTasks(space: Workspace, blocks: OpenTask[], items: Item[], now: Date): Task[] {
  return [
    ...waiting(items, now, homesOf(space).task).map((item) => ({ id: item.row.id, title: item.row.title, host: item.database, item })),
    ...blocks.map((block) => ({ id: `${block.page} ${block.block}`, title: block.text, host: space.page(block.host)!, block })),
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
  onCapture: (text: string, kind: Kind | undefined) => Promise<boolean>;
  onOpen: (id: string, block?: string) => void;
  onNote: (page: string, note: string) => void;
  onPlan: (plan: Plan) => void;
  onWeek: () => void;
  onStudy: (page: string) => void;
}

const greeting = (hour: number) => (hour < 5 ? "home.night" : hour < 12 ? "home.morning" : hour < 18 ? "home.day" : hour < 23 ? "home.evening" : "home.night");

export function HomeView({ space, commands, documents, language, blocks, hidden, onCapture, onOpen, onNote, onPlan, onWeek, onStudy }: Props) {
  const t = useTranslate();
  const now = useNow();
  const [all, setAll] = useState(false);
  const [sample, setSample] = useState({ text: "", count: 0 });
  const items = useMemo(() => readItems(space), [space, space.version]);
  const tasks = listTasks(space, blocks, items, now);
  const coming = upcoming(items, now);
  const exam = nextExam(coming, now);
  const plan = planDay(items, now, homesOf(space).task);
  const { ticked, tick } = useTicks((task) => (task.block ? void documents.setTodo(task.block.page, task.block.block, true) : void commands.setDone(task.item!.row.id, true)));
  const left = tasks.length - tasks.filter(({ id }) => ticked.has(id)).length;
  const shows = (part: HomePart) => !hidden.has(part);
  const isNew = space.livePages().length === 0;
  const weekend = [0, 6].includes(now.getDay());
  const day = new Intl.DateTimeFormat(language, { day: "numeric", month: "long" }).format(now);
  const weekday = new Intl.DateTimeFormat(language, { weekday: "long" }).format(now);

  return (
    <div className="home">
      <header>
        <p>{t(greeting(now.getHours()))}</p>
        <h1>{day}</h1>
        <p>
          {weekday} · {left ? t("home.waiting", { count: left.toLocaleString(language) }) : t("home.clear")}
        </p>
        {exam && (
          <button type="button" className="home-exam" onClick={() => onOpen(exam.row.id)}>
            <CalendarCheck aria-hidden />
            {t(exam.days === 0 ? "home.examToday" : exam.days === 1 ? "home.examTomorrow" : "home.exam", { title: exam.row.title, days: String(exam.days) })}
          </button>
        )}
      </header>
      {shows("capture") && <CaptureBox key={sample.count} sample={sample} language={language} onSave={onCapture} />}
      {isNew ? (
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
      ) : (
        <>
          <div className="home-pair">
            {shows("tasks") && (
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
                          <small data-late={item.value.start.slice(0, 10) < dayId(now) ? "" : undefined}>{dateLabel({ start: item.value.start }, language, now)}</small>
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
                  <button type="button" className="home-more" onClick={() => setAll(!all)}>
                    {all ? t("home.less") : t("home.all", { count: tasks.length.toLocaleString(language) })}
                  </button>
                )}
              </Part>
            )}
            {shows("upcoming") && (
              <Part title={t("home.part.upcoming")}>
                {coming.length === 0 && <p className="home-none">{t("home.noUpcoming")}</p>}
                <ul className="home-coming">
                  {coming.slice(0, SHOWN).map((item) => (
                    <ComingRow key={item.row.id} item={item} language={language} now={now} onOpen={() => onOpen(item.row.id)} />
                  ))}
                </ul>
              </Part>
            )}
          </div>
          {shows("study") && <Review space={space} now={now} language={language} onStudy={onStudy} />}
          {shows("week") && weekend && (
            <button type="button" className="home-week" onClick={onWeek}>
              <CalendarCheck aria-hidden />
              <span>
                <strong>{t("home.week")}</strong>
                {t("home.weekBody", { count: readWeek(readActivity(space.setting(ACTIVITY)), now, 0, () => false).done.toLocaleString(language) })}
              </span>
              <ArrowRight aria-hidden />
            </button>
          )}
          {shows("recent") && <Cards title={t("home.part.recent")} space={space} pages={readRecent(space).slice(0, RECENT)} onOpen={onOpen} />}
          {shows("review") && <Cards title={t("home.part.review")} space={space} pages={toReview(space, now)} onOpen={onOpen} detail={({ edited_at }) => t("home.untouched", { time: timeAgo(edited_at, language) })} />}
          {shows("notes") && <OpenNotes space={space} language={language} onNote={onNote} />}
        </>
      )}
    </div>
  );
}

/** Bugün tekrar edilecek kartlar; yoksa hiç görünmez. */
function Review({ space, now, language, onStudy }: { space: Workspace; now: Date; language: Language; onStudy: (page: string) => void }) {
  const t = useTranslate();
  const due = duePages(space, dayId(now));
  if (!due.length) return null;
  return (
    <Part title={t("home.study", { count: due.reduce((sum, { count }) => sum + count, 0).toLocaleString(language) })}>
      <ul className="home-notes">
        {due.slice(0, SHOWN).map(({ page, count }) => (
          <li key={page}>
            <button type="button" className="row icon-row" onClick={() => onStudy(page)}>
              <CardsIcon aria-hidden />
              <span className="row-title">{space.page(page)!.title || t("page.untitled")}</span>
              <small>{t("home.studyPage", { count: count.toLocaleString(language) })}</small>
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

function ComingRow({ item: { row, database, value }, language, now, onOpen }: { item: Coming; language: Language; now: Date; onOpen: () => void }) {
  const t = useTranslate();
  const [day, clock] = value.start.split("T") as [string, string | undefined];
  const date = dayDate(day);
  const icon = readIcon(database.icon);
  const away = (date.getTime() - now.getTime()) / 86_400_000;
  const name = away < 1.5 || away > 7 ? dayLabel(day, language, now) : new Intl.DateTimeFormat(language, { weekday: "long" }).format(date);
  return (
    <li>
      <button type="button" onClick={onOpen}>
        <span className="home-leaf" style={{ borderColor: `var(--tag-${"name" in icon ? icon.color : "gray"}-fill)` }} aria-hidden>
          <b>{date.getDate()}</b>
          {new Intl.DateTimeFormat(language, { month: "short" }).format(date)}
        </span>
        <span>
          <strong>{row.title || t("page.untitled")}</strong>
          <small>
            {name}, {clock ? timeLabel(clock, language) : t("home.allDay")}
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
    .filter(({ kind, title, edited_at, template, parent }) => kind === "page" && title && !template && edited_at > 0 && now.getTime() - edited_at > REVIEW_AFTER && (parent === null || space.page(parent)?.kind !== "database"));
  const seed = dayId(now);
  const mix = (id: string) => [...(id + seed)].reduce((sum, char) => (Math.imul(sum, 31) + char.charCodeAt(0)) | 0, 7);
  return old.sort((a, b) => mix(a.id) - mix(b.id)).slice(0, REVIEWED);
}

function Cards({ title, space, pages, onOpen, detail }: { title: string; space: Workspace; pages: Page[]; onOpen: (id: string) => void; detail?: (page: Page) => string }) {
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
          const cover = readCover(page.cover);
          const rows = page.kind === "database" ? space.children(page.id).length : 0;
          return (
            <li key={page.id}>
              <button type="button" data-plain={cover ? undefined : ""} onClick={() => onOpen(page.id)}>
                {cover && <span className="home-cover" aria-hidden>{"seed" in cover ? <CoverArt {...cover} /> : <img src={fileUrl(cover.file)} alt="" loading="lazy" draggable={false} />}</span>}
                <PageIcon value={page.icon} />
                <strong>{page.title || t("page.untitled")}</strong>
                <span>{detail?.(page) ?? (starts[page.id] || (rows ? t("home.rows", { count: String(rows) }) : ""))}</span>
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
