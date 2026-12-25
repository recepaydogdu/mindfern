import "../assistant/assistant.css";
import "./study.css";
import { ArrowLeft, Check, Exam, Plant, Repeat, Stop, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { dayId } from "../editor/dates";
import { asProblem, type Problem, Stopper } from "../assistant/chat";
import { Formatted } from "../assistant/Formatted";
import type { AssistantHost } from "../assistant/host";
import { CARDS_SYSTEM, tidyCards } from "../assistant/rewrite";
import type { StoredBlock, StoredContent } from "../editor/format";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { Layer } from "../ui/Layer";
import { useKeys } from "../ui/useKeys";
import { type Answer, answered, canTest, type Card, cardsOf, isDue, learned, makeTest, type PageProgress, progressOf, type Question, saveProgress, shuffle } from "./cards";

interface Props {
  space: Workspace;
  page: Page;
  /** Asistana soru hazırlatmak için; sayfa kilitliyse verilmez. */
  assistant?: AssistantHost;
  /** Onaylanan soruları sayfanın sonuna ekler. */
  onAdd: (blocks: StoredBlock[]) => Promise<void>;
  onClose: () => void;
}

type Stage =
  | { name: "start" }
  | { name: "cards"; queue: Card[]; total: number; open: boolean; missed: Card[] }
  | { name: "test"; questions: Question[]; at: number; picked?: number; wrong: Card[] }
  | { name: "end"; right: number; total: number; wrong: Card[]; test: boolean };

const ANSWERS: Answer[] = ["forgot", "hard", "knew"];

/** Sayfadaki kartlarla çalışma ve sınav. */
export function StudyView({ space, page, assistant, onAdd, onClose }: Props) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const [cards, setCards] = useState<Card[]>();
  const [failed, setFailed] = useState(false);
  const [added, setAdded] = useState(0);
  /** Asistanın hazırladığı sorular gösteriliyor. */
  const [making, setMaking] = useState(false);
  const [progress, setProgress] = useState<PageProgress>(() => progressOf(space, page.id));
  const [stage, setStage] = useState<Stage>({ name: "start" });
  const { id } = page;

  useEffect(() => {
    let current = true;
    space.content(id).then(
      (content) => current && setCards(cardsOf((content as unknown as StoredContent | null)?.blocks ?? [], (other) => space.page(other)?.title || t("page.untitled"))),
      () => current && setFailed(true),
    );
    return () => void (current = false);
  }, [space, id, t, added]);

  const today = dayId(new Date());
  const due = cards?.filter((card) => isDue(progress[card.id], today)) ?? [];
  const save = (next: PageProgress) => {
    setProgress(next);
    saveProgress(space, id, cards!, next);
  };
  const study = (chosen: Card[]) => setStage({ name: "cards", queue: shuffle(chosen), total: chosen.length, open: false, missed: [] });
  const begin = () => cards?.length && study(due.length ? due : cards);
  const test = () => setStage({ name: "test", questions: makeTest(cards!), at: 0, wrong: [] });
  const answer = (given: Answer) => {
    if (stage.name !== "cards" || !stage.open) return;
    const [card, ...rest] = stage.queue as [Card, ...Card[]];
    // Aynı turda ikinci kez sorulan kart basamak atlamaz; ilk yanıtı geçerlidir.
    const again = stage.missed.includes(card);
    if (!again || given === "forgot") save({ ...progress, [card.id]: answered(progress[card.id], given, today) });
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
    if (!right) save({ ...progress, [card.id]: answered(progress[card.id], "forgot", today) });
    setStage({ ...stage, picked: choice, wrong: right ? stage.wrong : [...stage.wrong, card] });
  };
  const next = () => {
    if (stage.name !== "test" || stage.picked === undefined) return;
    const { questions, at, wrong } = stage;
    setStage(at + 1 < questions.length ? { ...stage, at: at + 1, picked: undefined } : { name: "end", right: questions.length - wrong.length, total: questions.length, wrong, test: true });
  };

  useKeys(box, (key) => {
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
  const missed = cards?.filter(({ id }) => progress[id]?.[0] === 0) ?? [];
  const percent = cards ? learned(cards, progress) : 0;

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
          {cards?.length === 0 && !making && <NoCards />}
          {!!cards?.length && !making && stage.name === "start" && (
            <div className="study-start">
              <h2>{t("study.count", { count: String(cards.length) })}</h2>
              <p>{due.length ? t("study.due", { count: String(due.length) }) : t("study.noneDue")}</p>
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
          {cards && stage.name === "start" && assistant && (
            <Maker space={space} page={page} making={making} onMaking={setMaking} assistant={assistant} onAdd={(blocks) => onAdd(blocks).then(() => setAdded(added + 1))} onClose={onClose} />
          )}
          {stage.name === "cards" && (
            <CardFace
              key={`${stage.queue[0]!.id} ${stage.queue.length}`}
              card={stage.queue[0]!}
              open={stage.open}
              onOpen={() => setStage({ ...stage, open: true })}
              onAnswer={answer}
            />
          )}
          {stage.name === "test" && <Ask key={stage.at} question={stage.questions[stage.at]!} picked={stage.picked} last={stage.at === stage.questions.length - 1} onPick={pick} onNext={next} />}
          {stage.name === "end" && (
            <div className="study-start">
              <h2>{t(stage.wrong.length ? "study.done" : "study.perfect")}</h2>
              <p>{t(stage.test ? "study.score" : "study.known", { right: String(stage.right), total: String(stage.total) })}</p>
              {stage.wrong.length > 0 && <p>{t("study.soon")}</p>}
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

function CardFace({ card, open, onOpen, onAnswer }: { card: Card; open: boolean; onOpen: () => void; onAnswer: (answer: Answer) => void }) {
  const t = useTranslate();
  return (
    <>
      <div className="study-card" aria-live="polite">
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

function Ask({ question: { card, choices }, picked, last, onPick, onNext }: { question: Question; picked?: number; last: boolean; onPick: (choice: number) => void; onNext: () => void }) {
  const t = useTranslate();
  const done = picked !== undefined;
  const right = done && choices[picked] === card.back;
  return (
    <>
      <div className="study-card">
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
