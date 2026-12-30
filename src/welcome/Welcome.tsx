import "./welcome.css";
import { HardDrives } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import { type Language, useTranslate } from "../i18n";
import { Papers } from "../settings/Papers";
import { Styles } from "../settings/Styles";
import { SHELVES, type Shelf } from "../templates/library";
import { choosePaper, currentPaper, type Look } from "../theme/look";
import { SIZES } from "../settings/Appearance";
import type { Mode, ModeChoice } from "../theme/mode";
import { Segments } from "../ui/Controls";
import { Layer } from "../ui/Layer";
import { Buddy } from "./Buddy";
import { suggested } from "./startPage";
import { abilities } from "../shell/abilities";

type Step = "name" | "look" | "place";
const STEPS: Step[] = abilities.place ? ["name", "look", "place"] : ["name", "look"];
const MODES: ModeChoice[] = ["system", "light", "dark"];

interface Props {
  language: Language;
  look: Look;
  mode: ModeChoice;
  shownMode: Mode;
  onLook: (change: Partial<Look>) => void;
  onMode: (mode: ModeChoice) => void;
  /** Son adım bitti ya da ilk açılış atlandı. */
  onDone: (answers: { name: string; topics: Shelf[]; notesOnly: boolean; bringing: boolean; skipped: boolean }) => void;
}

/** İlk açılış: ad ve konular, görünüm, notların yeri. Uygulamayı ardından gelen `Meet` anlatır. */
export function Welcome({ language, look, mode, shownMode, onLook, onMode, onDone }: Props) {
  const t = useTranslate();
  const [at, setAt] = useState(0);
  const [name, setName] = useState("");
  const [topics, setTopics] = useState<Shelf[]>([]);
  const [notesOnly, setNotesOnly] = useState(false);
  const [bringing, setBringing] = useState(false);
  const step = STEPS[at]!;
  const form = useRef<HTMLFormElement>(null);
  // Yeni adım klavyeyle ve ekran okuyucuyla başından başlar.
  useEffect(() => form.current!.querySelector<HTMLElement>("input.field, h2")!.focus(), [at]);
  const done = (skipped: boolean) => onDone({ name: name.trim(), topics: notesOnly ? [] : topics, notesOnly, bringing, skipped });
  const next = () => (at < STEPS.length - 1 ? setAt(at + 1) : done(false));
  const templates = suggested(topics).map((template) => template.name[language === "tr" ? 0 : 1]);
  return (
    <Layer label={t("welcome.label")} className="box welcome" onClose={() => done(true)}>
      {/* Boş yere ya da bir kutuya tıklanınca odak formda kalır; Enter her adımda ilerletir. */}
      <form
        ref={form}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.target instanceof HTMLButtonElement) return;
          event.preventDefault();
          next();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          next();
        }}
      >
        <div className="welcome-step" key={step}>
          {step === "name" && look.buddy && <Buddy className="welcome-buddy" />}
          <h2 id="welcome-title" tabIndex={-1}>{t(`welcome.${step}`)}</h2>
          <p className="hint">{t(`welcome.${step}.help`)}</p>
          {step === "name" && (
            <>
              <input className="field" data-autofocus aria-labelledby="welcome-title" maxLength={60} placeholder={t("welcome.name.example")} value={name} onChange={({ target }) => setName(target.value)} />
              <div className="welcome-pair welcome-screen">
                <span id="welcome-screen">{t("screen.ask")}</span>
                <Segments labelId="welcome-screen" value={notesOnly ? "notes" : "all"} options={(["all", "notes"] as const).map((value) => ({ value, label: t(`screen.${value}`) }))} onChange={(value) => setNotesOnly(value === "notes")} />
              </div>
              <p className="hint" role="status">{t(notesOnly ? "screen.notes.help" : "screen.all.help")}</p>
              {/* Konular hazır şablon kurar; yalnız not isteyene sorulmaz. */}
              {!notesOnly && <>
              <h3 id="welcome-topics">{t("welcome.topics")}</h3>
              <div className="welcome-topics" role="group" aria-labelledby="welcome-topics">
                {SHELVES.map((topic) => (
                  <label key={topic}>
                    <input type="checkbox" checked={topics.includes(topic)} onChange={({ target }) => setTopics(SHELVES.filter((other) => (other === topic ? target.checked : topics.includes(other))))} />
                    <span>{t(`templates.${topic}`)}</span>
                  </label>
                ))}
              </div>
              <p className="hint" role="status">
                {templates.length ? t("welcome.templates", { names: new Intl.ListFormat(language).format(templates) }) : t("welcome.noTemplates")}
              </p>
              </>}
            </>
          )}
          {step === "look" && (
            <>
              <Styles value={look.style} onPick={(style) => onLook({ style })} />
              <div className="welcome-pair">
                <span id="welcome-mode">{t("settings.mode")}</span>
                <Segments labelId="welcome-mode" value={mode} options={MODES.map((value) => ({ value, label: t(`settings.mode.${value}`) }))} onChange={onMode} />
              </div>
              <div className="welcome-pair">
                <span id="welcome-size">{t("look.size")}</span>
                <Segments labelId="welcome-size" value={look.size} options={SIZES.map((value) => ({ value, label: t(`look.size.${value}`) }))} onChange={(size) => onLook({ size })} />
              </div>
              <Papers
                labelId="welcome-title"
                value={currentPaper(look, shownMode)}
                shownMode={shownMode}
                onPick={(id) => onLook(choosePaper(look, shownMode, id))}
              />
            </>
          )}
          {step === "place" && (
            <>
              <p className="welcome-place">
                <HardDrives aria-hidden />
                <span>
                  <strong>{t("welcome.here")}</strong>
                  {t("welcome.here.help")}
                </span>
              </p>
              <h3 id="welcome-bring">{t("welcome.bring")}</h3>
              <p className="hint">{t("welcome.bring.help")}</p>
              <Segments labelId="welcome-bring" value={bringing ? "yes" : "no"} options={(["no", "yes"] as const).map((value) => ({ value, label: t(`welcome.bring.${value}`) }))} onChange={(value) => setBringing(value === "yes")} />
              <p className="hint" role="status">{t(bringing ? "welcome.bring.next" : "welcome.bring.later")}</p>
            </>
          )}
        </div>
        <footer>
          <span className="welcome-count">{t("welcome.count", { at: String(at + 1), all: String(STEPS.length) })}</span>
          {at === 0 ? (
            <button type="button" className="button" onClick={() => done(true)}>
              {t("welcome.skip")}
            </button>
          ) : (
            <button type="button" className="button" onClick={() => setAt(at - 1)}>
              {t("welcome.back")}
            </button>
          )}
          <button type="submit" className="button-main">
            {t(at < STEPS.length - 1 ? "welcome.next" : "welcome.start")}
          </button>
        </footer>
      </form>
    </Layer>
  );
}
