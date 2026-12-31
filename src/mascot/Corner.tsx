import { useEffect, useMemo, useRef } from "react";
import { useTranslate } from "../i18n";
import type { Language } from "../i18n";
import { farewell, greeting, pickTalk } from "./lines";
import { deviceKeep, hasDressed, newcomer, setDressed } from "./memory";
import { Moments, PAUSE } from "./moments";
import { castOf, type Mascot, type MascotArea, type MascotSettings } from "./settings";
import { Duo, type DuoHandle, useFront } from "./Duo";

/** Üstte duran bir pencere ya da uyarı. Hatanın, onayın, silme haberinin yanında espri olmaz. */
export const interrupted = () => !!document.querySelector('dialog[open], .notice:not(.announcement), .shell [role="alert"]');

/** Yazmadan çalışılan yerler: tahta, el yazısı, hesap tablosu, zihin haritası. */
const DESKS = ".whiteboard, .ink, .sheet, .map";

interface Props {
  settings: MascotSettings;
  /** Çalışma alanının türü: kıyafet ve sözler. */
  area?: MascotArea;
  /** Kişisel alan: kıyafetleri yoktur, ilk açılışta bir kez karşılarlar. */
  greets?: boolean;
  language: Language;
  /** Uygulamanın "Canlandırmalar" ayarı. */
  moving: boolean;
  /** Üstlerinde başka bir pencere var ya da odak sayacı çalışıyor. */
  paused: boolean;
  /** Espri yeri değil ama kıpırdayabilirler. */
  quiet: boolean;
  onMute: () => void;
}

/** Kenar çubuğunun altındaki Potto ile Ferni: seni izler, ara verince laf atarlar. */
export function Corner({ settings, area, greets = false, language, moving, paused, quiet, onMute }: Props) {
  const t = useTranslate();
  const duo = useRef<DuoHandle>(null);
  const cast = useMemo(() => castOf(settings), [settings.who]);
  const moments = useRef<Moments>(undefined);
  moments.current ??= new Moments(settings, Date.now(), deviceKeep);
  const front = useFront();
  const awake = front && !paused;
  /** Bir kez söylenecek sözün alanı. */
  const once = area ?? (greets ? "personal" : undefined);
  const latest = useRef({ cast, area, once, language, quiet, settings });
  latest.current = { cast, area, once, language, quiet, settings };
  /** Susarken son sözlerini söylerler; ayar o an "hiç"e döner. */
  const leaving = useRef(false);

  useEffect(() => {
    moments.current!.set({ talk: settings.talk, night: settings.night }, Date.now());
    if (settings.talk === "never" && !leaving.current) duo.current?.hush();
    leaving.current = false;
  }, [settings.talk, settings.night]);
  useEffect(() => {
    if (front) moments.current!.came(Date.now());
    else moments.current!.left(Date.now());
  }, [front]);
  useEffect(() => {
    if (paused) return () => moments.current!.resumed(Date.now());
  }, [paused]);
  useEffect(() => {
    if (!paused && !quiet) return;
    duo.current?.hush();
    return () => moments.current!.hush(Date.now());
  }, [paused, quiet]);

  // İlk sözü günler sonra söyleseler de tanışılan gün bugündür.
  useEffect(() => void newcomer(), []);
  // Kıyafetini ilk kez giydikleri alanda bir kez ondan söz ederler; eski alanın yarım kalan sözü susar.
  useEffect(() => {
    moments.current!.dress(!!once && !hasDressed(once), Date.now());
    return () => duo.current?.hush();
  }, [once]);

  useEffect(() => {
    if (!awake) return;
    const judge = moments.current!;
    let timer = 0;
    let sleepy = 0;
    /** Sıradaki bakışın anı. */
    let looksAt = 0;
    let watched = 0;
    const speak = () => {
      const now = Date.now();
      const { cast, area, once, language, quiet } = latest.current;
      if (quiet || interrupted()) judge.hush(now);
      const moment = judge.due(now);
      if (moment) {
        judge.told(moment, now);
        if (moment === "dress") {
          // Öbür sekmede söylenmiş olabilir.
          if (!once || hasDressed(once)) return listen();
          setDressed(once);
          for (const who of cast) duo.current?.act(who, "glad");
        }
        duo.current?.say(moment === "dress" && !area ? greeting("personal", language, cast) : pickTalk(moment, language, cast, undefined, area));
      }
      listen();
    };
    // Kişi başından kalkınca uyuklarlar; ondan sonra çalışan hiçbir şey kalmaz.
    const rest = () => {
      const now = Date.now();
      if (!judge.dozing(now)) return void (sleepy = window.setTimeout(rest, 30_000));
      sleepy = 0;
      clearTimeout(timer);
      timer = 0;
      duo.current?.doze(true);
    };
    const wake = () => {
      judge.stirred(Date.now());
      if (sleepy) return;
      sleepy = window.setTimeout(rest, 30_000);
      duo.current?.doze(false);
      listen();
    };
    // Hiç konuşmayacaklarsa bakılacak bir şey yoktur.
    const listen = () => {
      if (latest.current.settings.talk === "never") return;
      const wait = judge.wait(Date.now());
      clearTimeout(timer);
      looksAt = Date.now() + wait;
      timer = window.setTimeout(speak, wait);
    };
    // Uyurken pencereden gidilmiş olabilir; dönen kişiyi uyanık karşılarlar.
    duo.current?.doze(false);
    listen();
    sleepy = window.setTimeout(rest, 30_000);

    const onMove = (event: PointerEvent) => {
      // Fare saniyede yüzlerce haber verebilir; gözlere yirmisi yeter.
      if (event.timeStamp - watched < 50) return;
      watched = event.timeStamp;
      wake();
      // Uzun bir çizgi ya da sürükleme de sürerken çalışmadır.
      if (event.buttons) work(event);
      duo.current?.look(event.clientX, event.clientY);
    };
    // Yalnız bir harfin yazıldığı bilinir; hangisi olduğuna bakılmaz.
    const onInput = (event: Event) => {
      const target = event.target as Element | null;
      wake();
      judge.typed(Date.now(), !!target?.closest?.(".paper [contenteditable=true]"));
      // Uzak bir bakış bekleniyorsa öne alınır; her harfte yeniden kurulmaz.
      if (looksAt > Date.now() + PAUSE + 1000) listen();
      duo.current?.hush();
      // İmlecin yerini sormak yazarken sayfayı yeniden ölçtürürdü; sayfanın ortasına bakmaları yeter.
      duo.current?.look(innerWidth * 0.6, innerHeight * 0.45);
    };
    const work = (event: Event) => {
      const target = event.target as Element | null;
      const desk = target?.closest?.(DESKS);
      // Basıp sürüklemek her yerde iştir (kart, takvim, satır); tuş ve kaydırma yalnız bu yerlerde.
      if (!desk && (!event.type.startsWith("pointer") || target?.closest?.(".sidebar"))) return;
      judge.worked(Date.now());
      if (desk) duo.current?.hush();
    };
    const onKey = (event: Event) => {
      wake();
      work(event);
    };
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("wheel", onKey, { passive: true });
    addEventListener("pointerdown", onKey, true);
    addEventListener("keydown", onKey, true);
    addEventListener("input", onInput, true);
    return () => {
      clearTimeout(timer);
      clearTimeout(sleepy);
      removeEventListener("pointermove", onMove);
      removeEventListener("wheel", onKey);
      removeEventListener("pointerdown", onKey, true);
      removeEventListener("keydown", onKey, true);
      removeEventListener("input", onInput, true);
    };
  }, [awake, settings.talk, once]);

  const poke = (who: Mascot) => {
    if (settings.talk === "never" || quiet || interrupted()) return;
    moments.current!.told("click", Date.now());
    duo.current?.say(pickTalk("click", language, cast, who, area));
  };
  return (
    <Duo
      ref={duo}
      cast={cast}
      area={area}
      motion={settings.motion}
      moving={moving}
      paused={paused}
      onPoke={poke}
      hushed={() => latest.current.quiet || interrupted()}
      onMute={() => {
        leaving.current = true;
        for (const who of cast) duo.current?.act(who, "shush");
        duo.current?.say(...farewell(language, cast, t("mascots.muted")));
        onMute();
      }}
    />
  );
}
