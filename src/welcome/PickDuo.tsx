import { useEffect, useRef } from "react";
import { type Language, useTranslate } from "../i18n";
import { Duo, type DuoHandle } from "../mascot/Duo";
import { farewell, greeting, pickTalk } from "../mascot/lines";
import { hasDressed, setDressed } from "../mascot/memory";
import { castOf, type Mascot, mascotArea, type MascotSettings } from "../mascot/settings";
import type { Area } from "../scenes/draw";
import type { SpaceKind } from "../spaces/own";

/** Önce giyindikleri görünsün, sonra konuşsunlar. */
const DRESSING = 520;
/** Bu kadar dokunulmazsa laf atarlar; iki sözün arası en az `GAP`, en çok `MOST` kez. */
const IDLE = 25_000;
const GAP = 90_000;
const MOST = 3;

interface Props {
  settings: MascotSettings;
  choice: SpaceKind;
  area: Area;
  language: Language;
  moving: boolean;
  paused: boolean;
  onHush: () => void;
}

/** İlk ekranda sekmelerin yanında duran Potto ile Ferni: seçilen alana göre giyinir ve konuşurlar. */
export function PickDuo({ settings, choice, area, language, moving, paused, onHush }: Props) {
  const t = useTranslate();
  const duo = useRef<DuoHandle>(null);
  const cast = castOf(settings);
  const wear = mascotArea(choice);
  const quiet = settings.talk === "never";
  const latest = useRef({ cast, wear, language });
  latest.current = { cast, wear, language };
  /** Bu ekranda sözü söylenmiş alanlar. Açılışta seçili gelen alan susar. */
  const told = useRef(new Set<Area>());
  const before = useRef(area);
  const spoke = useRef({ at: Number.NEGATIVE_INFINITY, count: 0 });

  useEffect(() => {
    // Susturulunca alan aynı kalır: veda sözü ve nereden açılacağı kesilmez.
    if (before.current === area) return;
    before.current = area;
    duo.current?.hush();
    for (const who of latest.current.cast) duo.current?.act(who, "glad");
    if (quiet || told.current.has(area) || (area !== "blank" && hasDressed(area))) return;
    const timer = setTimeout(() => {
      const { cast, wear, language } = latest.current;
      told.current.add(area);
      // Alan açılınca kenar çubuğunda aynı söz yinelenmesin.
      if (area !== "blank") setDressed(area);
      duo.current?.say(wear ? pickTalk("dress", language, cast, undefined, wear) : greeting(area === "personal" ? "personal" : "blank", language, cast));
    }, DRESSING);
    return () => clearTimeout(timer);
  }, [area, quiet]);

  useEffect(() => {
    if (paused) return;
    let timer = 0;
    const wait = () => {
      clearTimeout(timer);
      if (quiet || spoke.current.count >= MOST) return;
      timer = window.setTimeout(() => {
        const { cast, wear, language } = latest.current;
        if (!duo.current?.talking() && !document.hidden) {
          spoke.current = { at: Date.now(), count: spoke.current.count + 1 };
          duo.current?.say(pickTalk("idle", language, cast, undefined, wear));
        }
        wait();
      }, Math.max(IDLE, spoke.current.at + GAP - Date.now()));
    };
    const moved = (event: Event) => {
      wait();
      if (event instanceof PointerEvent) duo.current?.look(event.clientX, event.clientY);
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel"] as const;
    wait();
    for (const name of events) addEventListener(name, moved, { passive: true });
    return () => {
      clearTimeout(timer);
      for (const name of events) removeEventListener(name, moved);
    };
  }, [paused, quiet]);

  const poke = (who: Mascot) => !quiet && duo.current?.say(pickTalk("click", language, cast, who, wear));
  const mute = () => {
    for (const who of cast) duo.current?.act(who, "shush");
    duo.current?.say(...farewell(language, cast, t("mascots.muted")));
    onHush();
  };
  return <Duo ref={duo} cast={cast} area={wear} motion={settings.motion} moving={moving} paused={paused} onPoke={poke} onMute={mute} className="pick-duo" />;
}
