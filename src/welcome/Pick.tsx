import "./pick.css";
import { ArrowRight, Moon, Sun } from "@phosphor-icons/react";
import { type KeyboardEvent, type MouseEvent, useEffect, useRef, useState } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import type { MascotSettings } from "../mascot/settings";
import { PAPER_OF } from "../scenes/draw";
import { ScenePlayer } from "../scenes/ScenePlayer";
import type { Role, SpaceKind } from "../spaces/own";
import type { Mode } from "../theme/mode";
import { Mark } from "../ui/Mark";
import { dropSecondPress } from "../ui/secondPress";
import { aboutOf, areaOf, CHOICES, ROLES } from "./choices";
import { PickDuo } from "./PickDuo";

interface Props {
  language: Language;
  shownMode: Mode;
  mascots: MascotSettings;
  moving: boolean;
  /** Üstünde başka bir pencere var. */
  covered: boolean;
  onLanguage: (language: Language) => void;
  onMode: () => void;
  /** Potto ile Ferni bir daha konuşmasın. */
  onHush: () => void;
  /** Alanı kurar. Kurulamadıysa kişiye söylenecek yazıyı döndürür; ekran açık kalır. */
  onStart: (choice: SpaceKind) => Promise<MessageKey | undefined>;
  onBring: () => void;
  onBackup: () => void;
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
/** Sınıfı kaldırıp yeniden koyar: hareket baştan oynar. */
const replay = (element: HTMLElement | null, name: string) => {
  if (!element) return;
  element.classList.remove(name);
  void element.offsetWidth;
  element.classList.add(name);
};

/** İlk açılıştaki tek ekran: Mindfern'i ne için kullanacaksın? */
export function Pick({ language, shownMode, mascots, moving, covered, onLanguage, onMode, onHush, onStart, onBring, onBackup }: Props) {
  const t = useTranslate();
  const [{ kind, role = "learn" }, setChoice] = useState<SpaceKind>({ kind: "work", role: "learn" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey>();
  const title = useRef<HTMLHeadingElement>(null);
  const band = useRef<HTMLElement>(null);
  const start = useRef<HTMLDivElement>(null);
  const area = areaOf({ kind, role });
  // Ekran okuyucu soruyla başlar; sekme tuşu oradan seçeneklere geçer.
  useEffect(() => title.current!.focus({ preventScroll: true }), []);

  const pick = (next: SpaceKind["kind"]) => {
    if (busy || next === kind) return;
    setChoice({ kind: next, role });
    setProblem(undefined);
    replay(band.current, "pick-sweep");
    replay(start.current, "pick-puff");
  };
  const pickRole = (next: Role) => {
    if (busy) return;
    setChoice({ kind, role: next });
    setProblem(undefined);
  };
  /** Oklar seçimi ve odağı birlikte taşır. */
  const arrows = <T extends string>(all: readonly T[], now: T, choose: (next: T) => void) => (event: KeyboardEvent<HTMLElement>) => {
    // Seçeneğin üstünde Enter başlatmaz; başlatan yalnız düğmedir.
    if (event.key === "Enter") return event.preventDefault();
    const step = STEPS[event.key];
    if (!step || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const next = all[(all.indexOf(now) + step + all.length) % all.length]!;
    choose(next);
    event.currentTarget.querySelector<HTMLElement>(`[data-choice="${next}"]`)?.focus();
  };
  /** Arka arkaya iki basış, ekran yenilenmeden de tek sayılır. */
  const begun = useRef(false);
  const begin = async ({ nativeEvent }: MouseEvent) => {
    if (begun.current) return;
    begun.current = true;
    setBusy(true);
    setProblem(undefined);
    const failed = await onStart(kind === "study" ? { kind, role } : { kind });
    if (!failed) return dropSecondPress(nativeEvent);
    begun.current = false;
    setProblem(failed);
    setBusy(false);
  };
  /** Notları ya da yedeği olana: geniş ekranda üstte, dar ekranda sayfanın sonunda. */
  const other = (place: string) => (
    <p className={`pick-other ${place}`}>
      <span>{t("pick.have")}</span>
      <button type="button" onClick={onBring}>
        {t("pick.bring")}
      </button>
      <button type="button" onClick={onBackup}>
        {t("pick.backup")}
      </button>
    </p>
  );

  return (
    <div className="pick" data-paper="fern" data-mode={shownMode}>
      <div className="pick-page">
        <header className="pick-head" data-tauri-drag-region>
          <span className="pick-brand">
            <Mark />
            Mindfern
          </span>
          {other("pick-above")}
          <div className="pick-prefs">
            {(["tr", "en"] as const).map((each) => (
              <button key={each} type="button" lang={each} aria-label={each === "tr" ? "Türkçe" : "English"} aria-pressed={language === each} onClick={() => onLanguage(each)}>
                {each.toUpperCase()}
              </button>
            ))}
            <button type="button" aria-label={t("action.toggleMode")} title={t("action.toggleMode")} onClick={onMode}>
              {shownMode === "dark" ? <Sun aria-hidden /> : <Moon aria-hidden />}
            </button>
          </div>
        </header>
        <main>
          <div className="pick-top">
            <div className="pick-ask">
              <h1 ref={title} id="pick-ask" tabIndex={-1}>
                {t("pick.ask")}
              </h1>
              <p>{t("pick.sub")}</p>
            </div>
            <div className="pick-tabs" role="radiogroup" aria-labelledby="pick-ask" onKeyDown={arrows(CHOICES, kind, pick)}>
              {CHOICES.map((each) => (
                <button key={each} type="button" role="radio" data-choice={each} data-paper={PAPER_OF[areaOf({ kind: each })]} data-mode={shownMode} aria-checked={each === kind} tabIndex={each === kind ? 0 : -1} onClick={() => pick(each)}>
                  <b>{t(`pick.${each}`)}</b>
                  <small>{t(aboutOf(each, role))}</small>
                </button>
              ))}
            </div>
            {mascots.show && <PickDuo settings={mascots} choice={{ kind, role }} area={area} language={language} moving={moving} paused={covered || busy} onHush={onHush} />}
          </div>
          <section ref={band} className="pick-band" data-area={area} data-paper={PAPER_OF[area]} data-mode={shownMode} aria-label={t("pick.preview")}>
            <ScenePlayer area={area} language={language} mode={shownMode} className="pick-stage">
              {kind === "study" && (
                <div className="pick-roles" role="radiogroup" aria-label={t("pick.role")} onKeyDown={arrows(ROLES, role, pickRole)}>
                  {ROLES.map((each) => (
                    <button key={each} type="button" role="radio" data-choice={each} aria-checked={each === role} tabIndex={each === role ? 0 : -1} onClick={() => pickRole(each)}>
                      {t(`pick.${each}`)}
                    </button>
                  ))}
                </div>
              )}
              <div ref={start} className="pick-start">
                <button type="button" className="pick-go" aria-disabled={busy || undefined} onClick={(event) => void begin(event)}>
                  {t(`pick.go.${kind}`)}
                  <ArrowRight weight="bold" aria-hidden />
                </button>
                <p role={problem && "alert"}>{t(problem ?? "pick.note")}</p>
              </div>
            </ScenePlayer>
          </section>
          {other("pick-below")}
        </main>
      </div>
    </div>
  );
}
