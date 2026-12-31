import { type RefObject, useEffect, useRef, useState } from "react";
import { type Language, useTranslate } from "../i18n";
import { farewell, type Moment, pickTalk } from "./lines";
import { castOf, type Mascot, type MascotArea, type MascotSettings } from "./settings";
import { Duo, type DuoHandle } from "./Duo";

/** Belirsinler, sonra söze girsinler. */
const HELLO = 450;
/** Yazarken laf atmazlar; yazı bu kadar durunca sonuç üstüne konuşurlar. */
const NONE_PAUSE = 900;
const FOUND_PAUSE = 1600;
/** Her harfte yeni bir kavga çıkmasın. */
const NONE_AGAIN = 15_000;
/** Bulunca her seferinde övünmezler. */
const FOUND_CHANCE = 0.4;
/** Yanıt çok çabuk gelse de arandığı görülsün. */
const SEEK_LEAST = 700;
/** Yaklaşık harf eni; yazının sonuna bakmaya yeter. */
const LETTER = 8.6;

interface Props {
  settings: MascotSettings;
  /** Çalışma alanının türü: kıyafet ve sözler. */
  area?: MascotArea;
  language: Language;
  moving: boolean;
  /** Bu açılışta sözü açan. */
  lead: Mascot;
  query: string;
  field: RefObject<HTMLInputElement | null>;
  /** `quiet`: arama yapılamadı ya da bir onay soruluyor. */
  state: "open" | "seeking" | "none" | "found" | "quiet";
  /** Sorulara verilen yanıtla bir şey bulundu. */
  answered: boolean;
  onMute: () => void;
}

/** Arama kutusunun üst kenarındaki maskotlar. Biri açılışta laf atar; aranan bulunamazsa öbürü de gelir, atışırlar. */
export function SearchDuo({ settings, area, language, moving, lead, query, field, state, answered, onMute }: Props) {
  const t = useTranslate();
  const duo = useRef<DuoHandle>(null);
  const all = castOf(settings);
  const [joined, setJoined] = useState(false);
  const cast = joined ? all : [lead];
  const foughtAt = useRef(Number.NEGATIVE_INFINITY);
  const praised = useRef(false);

  const say = (moment: Moment, from?: Mascot) => {
    const talk = pickTalk(moment, language, all, from, area);
    if (talk?.turns.some(({ who }) => who !== lead)) setJoined(true);
    duo.current?.say(talk);
  };

  useEffect(() => {
    if (!settings.search) return;
    const timer = setTimeout(() => say("open", lead), HELLO);
    return () => clearTimeout(timer);
    // Yalnız açılışta.
  }, []);

  useEffect(() => {
    if (state === "quiet") return duo.current?.hush();
    if (state !== "none" && state !== "found") return;
    const timer = setTimeout(
      () => {
        if (state === "none") {
          // Konuşmasalar da ikisi birlikte arar.
          setJoined(true);
          const now = performance.now();
          if (!settings.search || now - foughtAt.current < NONE_AGAIN) return;
          foughtAt.current = now;
          say("none");
        } else if (!answered) {
          if (praised.current || !settings.search) return;
          praised.current = true;
          if (Math.random() < FOUND_CHANCE) say("found");
        }
      },
      state === "none" ? NONE_PAUSE : FOUND_PAUSE,
    );
    return () => clearTimeout(timer);
  }, [state, query, settings.search, answered]);

  useEffect(() => {
    if (!answered) return;
    duo.current?.act("potto", "glad");
    duo.current?.act("ferni", "glad");
  }, [answered]);

  // Yazılanı gözleriyle izler, yanıt gelene kadar aranırlar.
  useEffect(() => {
    if (!query) return duo.current?.seek(false);
    const box = field.current?.getBoundingClientRect();
    if (box) duo.current?.look(Math.min(box.right, box.left + query.length * LETTER), box.top + box.height / 2);
    duo.current?.hush();
    duo.current?.seek(true);
  }, [query, field]);
  useEffect(() => {
    if (state === "seeking") return;
    const timer = setTimeout(() => duo.current?.seek(false), SEEK_LEAST);
    return () => clearTimeout(timer);
  }, [state, query]);

  useEffect(() => {
    let watched = 0;
    const onMove = (event: PointerEvent) => {
      if (event.timeStamp - watched < 50) return;
      watched = event.timeStamp;
      duo.current?.look(event.clientX, event.clientY);
    };
    addEventListener("pointermove", onMove, { passive: true });
    return () => removeEventListener("pointermove", onMove);
  }, []);

  return (
    <Duo
      ref={duo}
      cast={cast}
      area={area}
      apart
      motion={settings.motion}
      moving={moving}
      onPoke={(who) => settings.search && state !== "quiet" && say("click", who)}
      onMute={() => {
        setJoined(true);
        for (const who of cast) duo.current?.act(who, "shush");
        duo.current?.say(...farewell(language, all, t("mascots.mutedSearch")));
        onMute();
      }}
    />
  );
}
