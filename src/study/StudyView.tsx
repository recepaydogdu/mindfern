import "../assistant/assistant.css";
import "./study.css";
import { ArrowLeft, CalendarBlank, Check, Exam, Plant, Repeat, Stop, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Commands } from "../commands";
import { DatePicker } from "../database/DatePicker";
import { dayId, dayLabel } from "../editor/dates";
import { asProblem, type Problem, Stopper } from "../assistant/chat";
import { Formatted } from "../assistant/Formatted";
import type { AssistantHost } from "../assistant/host";
import { CARDS_SYSTEM, tidyCards } from "../assistant/rewrite";
import type { StoredBlock, StoredContent } from "../editor/format";
import { useNow } from "../home/HomeView";
import { type Language, useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { Layer } from "../ui/Layer";
import type { ToastMessage } from "../ui/Toast";
import { useKeys } from "../ui/useKeys";
import { type Answer, answered, canTest, type Card, cardsOf, isDue, isMissed, learned, makeTest, type Progress, progressOf, type Question, saveStudy, shuffle, studyOf } from "./cards";
import { daysLeft, type Exam as ExamDay, examOf, forecast, isFinalLook, leftText, nextDay, pagesIn, planExam, readCards, readExam, saveAnswer, savePlan } from "./exam";

interface Props {
  space: Workspace;
  commands: Commands;
  page: Page;
  language: Language;
  /** Asistana soru hazırlatmak için; sayfa kilitliyse verilmez. */
  assistant?: AssistantHost;
  /** Onaylanan soruları sayfanın sonuna ekler. */
  onAdd: (blocks: StoredBlock[]) => Promise<void>;
  /** Başka bir sayfanın kartlarına geçer. */
  onStudy: (page: string) => void;
  say: (message: ToastMessage) => void;
  onClose: () => void;
}

/** Kartın kimliği yalnız kendi sayfasında tektir. */
type Held = Card & { page: string };
type Stage =
  | { name: "start" | "exam" }
  | { name: "cards"; queue: Held[]; total: number; open: boolean; missed: Held[] }
  | { name: "test"; questions: Question<Held>[]; at: number; picked?: number; wrong: Held[] }
  | { name: "end"; right: number; total: number; wrong: Held[]; test: boolean };
type Read = Awaited<ReturnType<typeof readCards>>;

const ANSWERS: Answer[] = ["forgot", "hard", "knew"];

/** Sayfadaki kartlarla çalışma ve sınav. Sınav günü olan sayfada, altındakilerin kartları da sorulur. */
export function StudyView({ space, commands, page, language, assistant, onAdd, onStudy, say, onClose }: Props) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState<Read>();
  /** Kendi kartı olmayan sayfanın altında kart var mı? */
  const [below, setBelow] = useState(false);
  const [added, setAdded] = useState(0);
  /** Asistanın hazırladığı sorular gösteriliyor. */
  const [making, setMaking] = useState(false);
  const [stage, setStage] = useState<Stage>({ name: "start" });
  const { id } = page;

  // Ekran gece yarısını geçerse gün de geçer.
  useNow();
  const today = dayId(new Date());
  const titleOf = useCallback((other: string) => space.page(other)?.title || t("page.untitled"), [space, t]);
  const own = readExam(page);
  const exam = examOf(space, id, today);
  const whole = exam?.page === id;
  const scope = (whole ? pagesIn(space, id, today) : [id]).join(" ");
  useEffect(() => {
    let current = true;
    void readCards(space, scope.split(" "), titleOf).then((found) => current && setRead(found));
    return () => void (current = false);
  }, [space, scope, titleOf, added]);

  const ready = !!read && scope.split(" ").every((each) => read.cards[each] || read.failed.includes(each));
  const unread = ready ? scope.split(" ").filter((each) => !read.cards[each]) : [];
  const failed = !whole && unread.length > 0;
  const cards = useMemo(() => (ready && !failed ? scope.split(" ").flatMap((page) => (read!.cards[page] ?? []).map((card): Held => ({ ...card, page }))) : undefined), [read, ready, failed, scope]);
  const plan = useMemo(() => exam && read && planExam(space, exam, today, read.cards), [space, space.version, exam?.page, exam?.day, exam?.from, today, read]);
  // Yeni yazılan ve günü kaçan kartların yeni günleri kaydedilir; ana sayfa onları oradan sayar.
  useEffect(() => {
    if (plan && ready) savePlan(space, plan, read!.gone);
  }, [plan, ready]);
  const progress = useMemo(() => progressOf(space, id), [space, space.version, id]);
  const recordOf = (card: Held): Progress | undefined => (plan ? plan[card.page]?.[card.id] : progress[card.id]);
  const empty = cards?.length === 0;
  useEffect(() => {
    if (exam || !empty) return;
    let current = true;
    const others = pagesIn(space, id, today).filter((other) => other !== id);
    if (others.length) void readCards(space, others, titleOf).then(({ cards }) => current && setBelow(Object.values(cards).some(({ length }) => length > 0)));
    return () => void (current = false);
  }, [space, id, !exam && empty]);

  const due = cards?.filter((card) => isDue(recordOf(card), today)) ?? [];
  const save = (card: Held, given: Answer) => {
    if (plan) return saveAnswer(space, plan, card.page, card.id, given, today, read!.gone);
    const old = progressOf(space, card.page);
    saveStudy(space, { [card.page]: { ...old, [card.id]: answered(old[card.id], given, today) } }, read!.gone);
  };
  const study = (chosen: Held[]) => setStage({ name: "cards", queue: shuffle(chosen), total: chosen.length, open: false, missed: [] });
  const begin = () => cards?.length && study(due.length ? due : cards);
  const test = () => setStage({ name: "test", questions: makeTest(cards!), at: 0, wrong: [] });
  const answer = (given: Answer) => {
    if (stage.name !== "cards" || !stage.open) return;
    const [card, ...rest] = stage.queue as [Held, ...Held[]];
    // Aynı turda ikinci kez sorulan kart basamak atlamaz; ilk yanıtı geçerlidir.
    const again = stage.missed.includes(card);
    if (!again || given === "forgot") save(card, given);
    const missed = given === "forgot" && !again ? [...stage.missed, card] : stage.missed;
    const queue = given === "forgot" ? [...rest, card] : rest;
    setStage(queue.length ? { ...stage, queue, open: false, missed } : { name: "end", right: stage.total - missed.length, total: stage.total, wrong: missed, test: false });
  };
  const pick = (choice: number) => {
    if (stage.name !== "test" || stage.picked !== undefined) return;
    const { card, choices } = stage.questions[stage.at]!;
    if (choice >= choices.length) return;
    const right = choices[choice] === card.back;
    // Yanlış bilinen kart bugün yeniden sorulur; doğrusu tekrar gününü değiştirmez.
    if (!right) save(card, "forgot");
    setStage({ ...stage, picked: choice, wrong: right ? stage.wrong : [...stage.wrong, card] });
  };
  const next = () => {
    if (stage.name !== "test" || stage.picked === undefined) return;
    const { questions, at, wrong } = stage;
    setStage(at + 1 < questions.length ? { ...stage, at: at + 1, picked: undefined } : { name: "end", right: questions.length - wrong.length, total: questions.length, wrong, test: true });
  };

  const setExam = (day?: string, found?: Read) => {
    const undo = commands.setExam(id, today, day, found?.cards, found?.gone);
    if (found) setRead(found);
    setStage({ name: "start" });
    // Basılan düğme ekrandan kalktı.
    box.current?.focus();
    if (!day) say({ text: t("exam.removed"), action: { label: t("action.undo"), run: undo } });
  };

  useKeys(box, (key) => {
    // Takvimin okları takvimindir.
    if (stage.name === "exam") return key.length === 1;
    const number = /^[1-9]$/.test(key) ? Number(key) - 1 : undefined;
    const go = key === " " || key === "Enter" || key === "ArrowRight";
    if (stage.name === "start") {
      if (go) begin();
    } else if (stage.name === "cards") {
      if (go && !stage.open) setStage({ ...stage, open: true });
      else if (stage.open && number !== undefined && ANSWERS[number]) answer(ANSWERS[number]);
    } else if (stage.name === "test") {
      if (go) next();
      else if (number !== undefined) pick(number);
    }
    // Boş yere basılan harf ve rakamlar da burada biter.
    return key.length === 1 || go;
  });

  const at = stage.name === "cards" ? stage.total - stage.queue.length : stage.name === "test" ? stage.at + (stage.picked === undefined ? 0 : 1) : undefined;
  const total = stage.name === "cards" ? stage.total : stage.name === "test" ? stage.questions.length : 0;
  /** Önceki turlarda bilinemeyip henüz öğrenilmemiş kartlar. */
  const missed = cards?.filter((card) => isMissed(recordOf(card))) ?? [];
  const percent = cards ? learned(cards, recordOf) : 0;
  const coming = plan && nextDay(whole ? plan : { [id]: plan[id] ?? {} }, today);
  /** Sınavdan önce sıradaki kartların günü; bugün biten bitmiştir. */
  const later = exam && coming && coming < exam.day && !due.length ? t("exam.done", { day: dayLabel(coming, language) }) : undefined;
  const fromOf = (card: Held) => (whole && scope.includes(" ") ? titleOf(card.page) : undefined);

  return (
    <Layer label={t("study.title")} className="study" onClose={onClose}>
      <div ref={box} tabIndex={-1} data-autofocus className="study-body">
        <header>
          {stage.name === "start" ? null : (
            <button type="button" className="icon-button" aria-label={t("study.back")} title={t("study.back")} onClick={() => setStage({ name: "start" })}>
              <ArrowLeft />
            </button>
          )}
          <strong>{page.title || t("page.untitled")}</strong>
          {at !== undefined && <span>{`${Math.min(at + (stage.name === "test" && stage.picked !== undefined ? 0 : 1), total)} / ${total}`}</span>}
          <button type="button" className="icon-button" aria-label={t("dialog.close")} title={t("dialog.close")} onClick={onClose}>
            <X />
          </button>
        </header>
        {at !== undefined && (
          <div className="study-line" aria-hidden>
            <i style={{ width: `${(at / total) * 100}%` }} />
          </div>
        )}
        <main>
          {failed && <p role="alert">{t("study.failed")}</p>}
          {whole && !ready && (
            <p role="status" className="study-reading">
              {t("exam.reading")}
            </p>
          )}
          {empty && !unread.length && !making && stage.name === "start" && <NoCards />}
          {!!cards?.length && !making && stage.name === "start" && (
            <div className="study-start">
              <h2>{t("study.count", { count: String(cards.length) })}</h2>
              <p>{due.length ? t("study.due", { count: String(due.length) }) : (later ?? t("study.noneDue"))}</p>
              <Learned percent={percent} />
              <div className="study-choices">
                <button type="button" className="button-main" onClick={begin}>
                  <Repeat aria-hidden />
                  {t(due.length ? "study.start" : "study.all")}
                </button>
                <button type="button" className="button" disabled={!canTest(cards)} onClick={test}>
                  <Exam aria-hidden />
                  {t("study.test")}
                </button>
                {missed.length > 0 && (
                  <button type="button" className="button" onClick={() => study(missed)}>
                    <Repeat aria-hidden />
                    {t("study.wrong", { count: String(missed.length) })}
                  </button>
                )}
              </div>
              {!canTest(cards) && <small>{t("study.testNeeds")}</small>}
            </div>
          )}
          {cards && !making && stage.name === "start" && (own || exam || (!space.inTemplate(id) && (cards.length > 0 || below))) && (
            <section className="study-exam">
              {(exam || own) && (
                <div>
                  <strong>
                    {!exam ? t("exam.over") : whole || daysLeft(exam, today) < 2 ? leftText(t, exam, today) : t("exam.part", { title: titleOf(exam.page), days: String(daysLeft(exam, today)) })}
                  </strong>
                  {exam && isFinalLook(exam, today) && <p>{t("exam.final")}</p>}
                  {unread.length > 0 && <p role="alert">{t("exam.unread", { count: String(unread.length) })}</p>}
                </div>
              )}
              <div className="study-choices">
                {exam && !whole && (
                  <button type="button" className="button" onClick={() => onStudy(exam.page)}>
                    {t("exam.whole")}
                  </button>
                )}
                <button type="button" className="button" onClick={() => setStage({ name: "exam" })}>
                  <CalendarBlank aria-hidden />
                  {t(exam && !whole ? "exam.own" : own ? "exam.change" : "exam.add")}
                </button>
                {own && (whole || !exam) && (
                  <button type="button" className="button" onClick={() => setExam()}>
                    {t("exam.remove")}
                  </button>
                )}
              </div>
            </section>
          )}
          {stage.name === "exam" && <ExamPick space={space} page={page} today={today} language={language} titleOf={titleOf} onSave={setExam} onCancel={() => (setStage({ name: "start" }), box.current?.focus())} />}
          {cards && stage.name === "start" && assistant && (
            <Maker space={space} page={page} making={making} onMaking={setMaking} assistant={assistant} onAdd={(blocks) => onAdd(blocks).then(() => setAdded(added + 1))} onClose={onClose} />
          )}
          {stage.name === "cards" && (
            <CardFace
              key={`${stage.queue[0]!.page} ${stage.queue[0]!.id} ${stage.queue.length}`}
              card={stage.queue[0]!}
              from={fromOf(stage.queue[0]!)}
              open={stage.open}
              onOpen={() => setStage({ ...stage, open: true })}
              onAnswer={answer}
            />
          )}
          {stage.name === "test" && <Ask key={stage.at} question={stage.questions[stage.at]!} from={fromOf(stage.questions[stage.at]!.card)} picked={stage.picked} last={stage.at === stage.questions.length - 1} onPick={pick} onNext={next} />}
          {stage.name === "end" && (
            <div className="study-start">
              <h2>{t(stage.wrong.length ? "study.done" : "study.perfect")}</h2>
              <p>{t(stage.test ? "study.score" : "study.known", { right: String(stage.right), total: String(stage.total) })}</p>
              {stage.wrong.length > 0 && <p>{t("study.soon")}</p>}
              {later && <p>{later}</p>}
              <Learned percent={percent} />
              <div className="study-choices">
                {stage.wrong.length > 0 && (
                  <button type="button" className="button" onClick={() => study(stage.wrong)}>
                    <Repeat aria-hidden />
                    {t("study.wrong", { count: String(stage.wrong.length) })}
                  </button>
                )}
                <button type="button" className="button-main" onClick={onClose}>
                  <Check aria-hidden />
                  {t("study.finish")}
                </button>
              </div>
            </div>
          )}
        </main>
      </div>
    </Layer>
  );
}

interface PickProps {
  space: Workspace;
  page: Page;
  today: string;
  language: Language;
  titleOf: (page: string) => string;
  onSave: (day: string, read: Read) => void;
  onCancel: () => void;
}

/** Sınavın günü seçilir; günlere düşen yük kaydedilmeden önce yazılır. */
function ExamPick({ space, page, today, language, titleOf, onSave, onCancel }: PickProps) {
  const t = useTranslate();
  const box = useRef<HTMLElement>(null);
  const [day, setDay] = useState(() => {
    const now = readExam(page)?.day;
    return now && now > today ? now : undefined;
  });
  const [read, setRead] = useState<Read>();
  const scope = pagesIn(space, page.id, today).join(" ");
  useEffect(() => box.current!.querySelector<HTMLElement>("[data-autofocus]")?.focus(), []);
  useEffect(() => {
    let current = true;
    void readCards(space, scope.split(" "), titleOf).then((found) => current && setRead(found));
    return () => void (current = false);
  }, [space, scope, titleOf]);
  const early = day !== undefined && day <= today;
  const load = useMemo(() => {
    if (!read || !day || early) return undefined;
    const exam: ExamDay = { page: page.id, day, from: today };
    const plan = planExam(space, exam, today, read.cards, true);
    return { ...forecast(exam, plan, studyOf(space), today), pages: Object.values(plan).filter((each) => Object.keys(each).length).length };
  }, [space, space.version, page.id, read, day, early, today]);
  const said = (count: number) => count.toLocaleString(language);
  return (
    <section ref={box} className="study-pick" aria-label={t("exam.pick")}>
      <h2>{t("exam.pick")}</h2>
      <DatePicker value={day && !early ? { start: day } : undefined} language={language} onChange={(next) => setDay(next?.start)} />
      <div role="status">
        {early && <p>{t("exam.early")}</p>}
        {day && !early && !read && <p>{t("exam.reading")}</p>}
        {load && (
          <p>
            <strong>{t("exam.sum", { pages: said(load.pages), cards: said(load.cards), days: said(load.days), new: said(load.fresh), most: said(load.most) })}</strong> {t("exam.more")}
          </p>
        )}
        {load && read!.failed.length > 0 && <p>{t("exam.unread", { count: said(read!.failed.length) })}</p>}
      </div>
      <div className="study-choices">
        <button type="button" className="button-main" disabled={!load?.cards} onClick={() => onSave(day!, read!)}>
          <Check aria-hidden />
          {t("exam.spread")}
        </button>
        <button type="button" className="button" onClick={onCancel}>
          {t("dialog.cancel")}
        </button>
      </div>
    </section>
  );
}

function Learned({ percent }: { percent: number }) {
  const t = useTranslate();
  return (
    <div className="study-learned">
      <div className="study-line" aria-hidden>
        <i style={{ width: `${percent}%` }} />
      </div>
      <small>{t("study.learned", { percent: String(percent) })}</small>
    </div>
  );
}

/** Sınavda kartın hangi sayfadan geldiği. */
function From({ title }: { title?: string }) {
  const t = useTranslate();
  return title === undefined ? null : <small>{t("exam.from", { title })}</small>;
}

function CardFace({ card, from, open, onOpen, onAnswer }: { card: Card; from?: string; open: boolean; onOpen: () => void; onAnswer: (answer: Answer) => void }) {
  const t = useTranslate();
  return (
    <>
      <div className="study-card" aria-live="polite">
        <From title={from} />
        <p>{card.front}</p>
        {open && <p className="study-answer">{card.back}</p>}
      </div>
      <div className="study-choices">
        {open ? (
          ANSWERS.map((answer, i) => (
            <button key={answer} type="button" className="button" data-answer={answer} onClick={() => onAnswer(answer)}>
              {t(`study.${answer}`)}
              <kbd>{i + 1}</kbd>
            </button>
          ))
        ) : (
          <button type="button" className="button-main" onClick={onOpen}>
            {t("study.show")}
            <kbd>{t("study.space")}</kbd>
          </button>
        )}
      </div>
    </>
  );
}

function Ask({ question: { card, choices }, from, picked, last, onPick, onNext }: { question: Question; from?: string; picked?: number; last: boolean; onPick: (choice: number) => void; onNext: () => void }) {
  const t = useTranslate();
  const done = picked !== undefined;
  const right = done && choices[picked] === card.back;
  return (
    <>
      <div className="study-card">
        <From title={from} />
        <p>{card.front}</p>
      </div>
      <ol className="study-options">
        {choices.map((choice, i) => (
          <li key={choice}>
            <button type="button" disabled={done} data-result={!done ? undefined : choice === card.back ? "right" : i === picked ? "wrong" : "other"} onClick={() => onPick(i)}>
              <kbd>{i + 1}</kbd>
              <span>{choice}</span>
              {done && choice === card.back && <Check weight="bold" aria-hidden />}
              {done && i === picked && !right && <X weight="bold" aria-hidden />}
            </button>
          </li>
        ))}
      </ol>
      <div className="study-choices" role="status">
        {done && (
          <>
            <span>{t(right ? "study.right" : "study.wrongOne")}</span>
            <button type="button" className="button-main" onClick={onNext}>
              {t(last ? "study.result" : "study.next")}
              <kbd>{t("study.space")}</kbd>
            </button>
          </>
        )}
      </div>
    </>
  );
}

/** Sayfadan soru hazırlatır; sorular önce gösterilir, onaylanınca sayfaya eklenir. */
function Maker({ space, page, making, onMaking, assistant, onAdd, onClose }: { space: Workspace; page: Page; making: boolean; onMaking: (on: boolean) => void; assistant: AssistantHost; onAdd: (blocks: StoredBlock[]) => Promise<void>; onClose: () => void }) {
  const t = useTranslate();
  const [state, setState] = useState<"writing" | "done" | "blank" | Problem>("writing");
  const [text, setText] = useState("");
  const stopper = useRef<Stopper>(undefined);
  useEffect(() => () => stopper.current?.stop(), []);
  const blocks = useMemo(() => assistant.blocks(tidyCards(text)), [assistant, text]);
  const make = async () => {
    const mine = new Stopper();
    stopper.current = mine;
    setText("");
    onMaking(true);
    setState("writing");
    try {
      const content = (await space.content(page.id)) as unknown as StoredContent | null;
      const written = await assistant.text(content?.blocks ?? []);
      if (!written.trim()) return setState("blank");
      const result = await assistant.write(CARDS_SYSTEM, `Page "${page.title}":\n"""\n${written}\n"""`, mine, (now) => mine.stopped || setText(now));
      if (mine.stopped) return;
      setText(result);
      setState("done");
    } catch (error) {
      if (mine.stopped) return;
      const { problem } = asProblem(error);
      if (problem === "other") console.error("Soru hazırlanamadı", error);
      setState(problem);
    }
  };
  const reset = () => {
    stopper.current?.stop();
    setText("");
    onMaking(false);
  };
  if (!making) {
    return (
      <button type="button" className="button study-make" onClick={() => void make()}>
        <Plant aria-hidden />
        {t("study.make")}
      </button>
    );
  }
  return (
    <section className="study-made" aria-label={t("study.make")}>
      {(state === "writing" || state === "done") && (
        <div className="formatted" tabIndex={0} role="group" aria-label={t("draft.text")}>
          <Formatted blocks={blocks} titleOf={() => t("editor.insideLink")} onPage={() => {}} onUrl={() => {}} />
          {state === "writing" && <span className="chat-wave" role="img" aria-label={t("assistant.working")} />}
        </div>
      )}
      {state !== "writing" && state !== "done" && (
        <p role="alert" className="problem">
          {t(state === "blank" ? "study.makeEmpty" : `assistant.problem.${state}`)}
        </p>
      )}
      <div className="study-choices">
        {state === "writing" ? (
          <button type="button" className="button" onClick={reset}>
            <Stop aria-hidden />
            {t("assistant.stop")}
          </button>
        ) : (
          <>
            {state === "done" && (
              <button type="button" className="button-main" disabled={!cardsOf(blocks, () => "").length} onClick={() => void onAdd(blocks).then(reset, () => setState("other"))}>
                <Check aria-hidden />
                {t("assistant.add")}
              </button>
            )}
            {state === "setup" ? (
              <button type="button" className="button" onClick={() => (onClose(), assistant.settings())}>
                {t("assistant.settings")}
              </button>
            ) : (
              <button type="button" className="button" onClick={() => void make()}>
                {t("assistant.retry")}
              </button>
            )}
            <button type="button" className="button" onClick={reset}>
              {t("dialog.cancel")}
            </button>
          </>
        )}
      </div>
    </section>
  );
}

function NoCards() {
  const t = useTranslate();
  return (
    <div className="study-start study-help">
      <h2>{t("study.none")}</h2>
      <p>{t("study.how")}</p>
      <dl>
        {(["question", "term", "toggle", "table"] as const).map((way) => (
          <div key={way}>
            <dt>{t(`study.how.${way}`)}</dt>
            <dd>{t(`study.how.${way}.example`)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
