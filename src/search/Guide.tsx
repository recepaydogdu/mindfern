import { X } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { BOARD } from "../board/model";
import { DATABASE } from "../database/model";
import { useTranslate } from "../i18n";
import { INK } from "../ink/model";
import { Ferni } from "../map/Ferni";
import { Potto } from "../map/Potto";
import { isSample } from "../samples/mark";
import { SHEET } from "../sheet/model";
import { useDevice } from "../shell/device";
import { type What, WHATS } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type When, WHENS } from "./when";

const MASCOTS = { potto: Potto, ferni: Ferni };
export type Mascot = keyof typeof MASCOTS;
const LAST = "mascot";
let last: string | null = null;
/** Sıradaki maskot: bir Potto, bir Ferni gelir. Sıra yalnız bu cihazda tutulur. */
export function nextMascot(): Mascot {
  try {
    last = localStorage.getItem(LAST) ?? last;
  } catch {
    // Saklama kapalıysa sıra pencere kapanana kadar sürer.
  }
  const next = last === "potto" ? "ferni" : "potto";
  last = next;
  try {
    localStorage.setItem(LAST, next);
  } catch {
    // Yukarıdakiyle aynı.
  }
  return next;
}

/** Verilen yanıtlar. "any" bilmiyorum demektir; `undefined` daha sorulmadı. */
export interface Answers {
  when?: When | "any";
  what?: What | "any";
}

/** Bu defterde olan türler. Tablo, çizim ve ses sayfanın içinde de durabilir; onlara depo bakar. */
function useKinds(space: Workspace, ask: () => Promise<What[]>): What[] {
  const [held, setHeld] = useState<readonly What[]>([]);
  useEffect(() => {
    let current = true;
    ask().then(
      (found) => current && setHeld(found),
      (error) => console.error("Türler okunamadı", error),
    );
    return () => void (current = false);
  }, [ask]);
  return useMemo(() => {
    const here = new Set<What>(held);
    for (const page of space.livePages()) {
      if (isSample(page)) continue;
      if (page.kind === "page") here.add("page");
      else if (page.kind === BOARD) here.add("board");
      else if (page.kind === SHEET) here.add("sheet");
      else if (page.kind === INK) here.add("ink");
      else if (page.kind === DATABASE) {
        here.add("table");
        if (Array.isArray(page.views) && page.views.some((view) => (view as { type?: unknown } | null)?.type === "board")) here.add("cards");
      }
    }
    return WHATS.filter((what) => here.has(what));
  }, [space, space.version, held]);
}

interface Props {
  space: Workspace;
  /** Yalnız sayfaların içine bakınca bilinen türler. */
  held: () => Promise<What[]>;
  who: Mascot;
  answers: Answers;
  /** Düğmesine basılarak açıldı; o düğme kaybolduğu için odak ilk seçeneğe geçer. */
  opened: boolean;
  /** Listede çıkan sayfa sayısı; yanıt beklenirken `undefined`. */
  found?: number;
  onAnswer: (answers: Answers) => void;
  /** Sorular bitti; yazmaya ve listede gezmeye dönülür. */
  onDone: () => void;
  onClose?: () => void;
}

/** Aranan bulunmayınca iki kısa soru sorar; yanıtlar listeyi hemen daraltır. */
export function Guide({ space, held, who, answers, opened, found, onAnswer, onDone, onClose }: Props) {
  const t = useTranslate();
  const { touch } = useDevice();
  const kinds = useKinds(space, held);
  const { when, what } = answers;
  // O zamandan hiç sayfa yoksa türünü sormanın anlamı kalmaz.
  const next = when === undefined ? "when" : what === undefined && kinds.length > 1 && found !== 0 ? "what" : "done";
  // Yanıt gelene kadar soru yerinde durur; düğmeler iki kez değişmez.
  const shown = useRef<"when" | "what" | "done">(next);
  if (found !== undefined) shown.current = next;
  const step = shown.current;
  const box = useRef<HTMLDivElement>(null);
  /** Basılan düğme yerini yenisine bırakır; odak boşa düşmesin. */
  const pressed = useRef(opened);
  const answer = (next: Answers) => {
    pressed.current = true;
    onAnswer(next);
  };
  useEffect(() => {
    if (!pressed.current || found === undefined) return;
    pressed.current = false;
    const first = box.current?.querySelector<HTMLElement>(".guide-choices button");
    if (first) first.focus();
    // Telefonda yazı alanına dönmek klavyeyi açar, listeyi örter.
    else if (touch) box.current?.focus();
    else onDone();
  });

  const Drawn = MASCOTS[who];
  const answered = when !== undefined || what !== undefined;
  const none = step === "done" && found === 0;
  const question = step === "done" ? undefined : t(`guide.${step}`);
  const choices =
    step === "when"
      ? [...WHENS, "any" as const].map((id) => ({ id, label: t(id === "any" ? "guide.any" : `guide.when.${id}`), next: { ...answers, when: id } }))
      : step === "what"
        ? [...kinds, "any" as const].map((id) => ({ id, label: t(id === "any" ? "guide.any" : `guide.what.${id}`), next: { ...answers, what: id } }))
        : none
          ? [
              ...(when !== "any" ? [{ id: "when", label: t("guide.anyWhen"), next: { ...answers, when: "any" as const } }] : []),
              ...(what && what !== "any" ? [{ id: "what", label: t("guide.anyWhat"), next: { ...answers, what: "any" as const } }] : []),
            ]
          : [];
  return (
    <div ref={box} className="guide" role="group" aria-label={question ?? t("guide.label")} tabIndex={-1}>
      <Drawn happy={answered && !!found} />
      <div className="guide-talk">
        <p>
          {!answered && `${t(`guide.hello.${who}`)} `}
          {question ? <b>{question}</b> : none ? t("guide.none") : found ? t("guide.found") : ""}
        </p>
        <div className="guide-choices">
          {choices.map(({ id, label, next }) => (
            <button key={`${step} ${id}`} type="button" className="button" onClick={() => answer(next)}>
              {label}
            </button>
          ))}
        </div>
        {step === "when" && <small>{t("guide.whenHelp")}</small>}
        {answered && (
          <div className="guide-said">
            {when && when !== "any" && <Said label={t(`guide.when.${when}`)} onDrop={() => answer({ ...answers, when: undefined })} />}
            {what && what !== "any" && <Said label={t(`guide.what.${what}`)} onDrop={() => answer({ ...answers, what: undefined })} />}
          </div>
        )}
      </div>
      {onClose && (
        <button type="button" className="icon-button" aria-label={t("guide.close")} title={t("guide.close")} onClick={onClose}>
          <X />
        </button>
      )}
    </div>
  );
}

/** Verilmiş yanıt; basınca o soru yeniden sorulur. */
function Said({ label, onDrop }: { label: string; onDrop: () => void }) {
  const t = useTranslate();
  return (
    <button type="button" aria-label={t("guide.askAgain", { answer: label })} title={t("guide.askAgain", { answer: label })} onClick={onDrop}>
      {label}
      <X weight="bold" aria-hidden />
    </button>
  );
}
