import { type ComponentProps, type CSSProperties, type Ref, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import { readingTime, type Talk } from "./lines";
import { Clothes, wearOf } from "./Outfit";
import { BODY, type Pose, REST, rig } from "./rig";
import { type Mascot, type MascotArea, MASCOTS, type MascotSettings } from "./settings";
import { Stage } from "./stage";
import "./mascot.css";

const REDUCED = "(prefers-reduced-motion: reduce)";
/** Sistem ya da uygulama hareketi azaltmak istiyor. */
function useReduced(): boolean {
  const query = () => typeof matchMedia === "function" && !!matchMedia(REDUCED)?.matches;
  const [reduced, setReduced] = useState(query);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(REDUCED);
    const read = () => setReduced(media.matches);
    media.addEventListener?.("change", read);
    return () => media.removeEventListener?.("change", read);
  }, []);
  return reduced;
}

/** Pencere önde mi? Arkadayken hiçbir zamanlayıcı ve canlandırma çalışmaz. */
export function useFront(): boolean {
  const query = () => !document.hidden && document.hasFocus();
  const [front, setFront] = useState(query);
  useEffect(() => {
    const read = () => setFront(query());
    read();
    addEventListener("focus", read);
    addEventListener("blur", read);
    document.addEventListener("visibilitychange", read);
    return () => {
      removeEventListener("focus", read);
      removeEventListener("blur", read);
      document.removeEventListener("visibilitychange", read);
    };
  }, []);
  return front;
}

export interface DuoHandle {
  /** Sözü baştan söyler; süren söz varsa yerine geçer. */
  say: (talk: Talk | undefined, note?: string) => void;
  hush: () => void;
  look: (x: number, y: number, long?: number) => void;
  seek: (on: boolean) => void;
  act: (who: Mascot, move: string) => void;
  doze: (on: boolean) => void;
  talking: () => boolean;
}

interface Props {
  ref?: Ref<DuoHandle>;
  /** Sahnede duranlar. */
  cast: readonly Mascot[];
  /** Çalışma alanının türü; kıyafetleri ona göredir. */
  area?: MascotArea;
  motion: MascotSettings["motion"];
  /** Uygulamanın "Canlandırmalar" ayarı. */
  moving: boolean;
  /** Üstlerinde başka pencere var ya da ekranda değiller: kıpırdamadan beklerler. */
  paused?: boolean;
  /** Yan yana değil, iki uçta dururlar. */
  apart?: boolean;
  onPoke?: (who: Mascot) => void;
  onMute?: () => void;
  /** Söz söylenirken ara sıra sorulur; araya bir uyarı girdiyse susarlar. */
  hushed?: () => boolean;
  className?: string;
}

/** Potto ile Ferni'nin sahnesi ve baloncukları. Yalnız süstür: ekran okuyucuya hiçbir şey söylemez, odak almaz. */
export function Duo({ ref, cast, area, motion, moving, paused = false, apart = false, onPoke, onMute, hushed, className = "" }: Props) {
  const t = useTranslate();
  const place = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage>(undefined);
  const reduced = useReduced();
  const front = useFront();
  const still = reduced || !moving;
  const mood = { still, lively: motion === "lively", apart };
  /** Söylenen söz ve sıranın kimde olduğu. */
  const [speech, setSpeech] = useState<{ talk: Talk; at: number; note?: string }>();
  const latest = useRef({ hushed, speech, mood });
  latest.current = { hushed, speech, mood };

  const drawn = cast.join(" ");
  const present = useRef<readonly string[]>([]);
  // Yalnız yeni gelen belirir; öbürü yerinde kalır.
  useLayoutEffect(() => {
    const svgs = MASCOTS.flatMap((kind) => {
      const svg = place.current!.querySelector<SVGSVGElement>(`svg.${kind}`);
      return svg ? [{ kind, svg }] : [];
    });
    const before = present.current;
    const made = new Stage(svgs, latest.current.mood, (kind) => !before.includes(kind));
    present.current = drawn.split(" ");
    stage.current = made;
    return () => made.stop();
    // Kıyafet değişince parçalar da değişir; iskelet yenilerine tutunur.
  }, [drawn, area]);
  useEffect(() => stage.current?.set({ still, lively: motion === "lively", apart }), [still, motion, apart, drawn, area]);
  useEffect(() => {
    if (front && !paused) stage.current?.start();
    else {
      stage.current?.stop();
      setSpeech(undefined);
    }
  }, [front, paused, drawn, area]);

  const turn = speech?.talk.turns[speech.at];
  const end = speech && speech.at >= speech.talk.turns.length;
  useEffect(() => {
    if (!speech) return stage.current?.talk(undefined);
    const long = turn ? readingTime(turn.text) : speech.note !== undefined ? 2600 : 900;
    // Ağız, söz okunurken değil söylenirken oynar.
    stage.current?.talk(turn?.who, Math.min(long - 300, 500 + 45 * (turn?.text.length ?? 0)));
    const done = setTimeout(() => setSpeech((now) => (now !== speech ? now : end ? undefined : { ...speech, at: speech.at + 1 })), long);
    const watch = setInterval(() => latest.current.hushed?.() && setSpeech(undefined), 400);
    return () => {
      clearTimeout(done);
      clearInterval(watch);
    };
  }, [speech, turn, end]);

  const say = useCallback((talk: Talk | undefined, note?: string) => setSpeech(talk && { talk, at: 0, note }), []);
  useImperativeHandle(
    ref,
    () => ({
      say,
      hush: () => setSpeech(undefined),
      look: (x, y, long) => stage.current?.look(x, y, long),
      seek: (on) => stage.current?.seek(on),
      act: (who, move) => stage.current?.act(who, move),
      doze: (on) => stage.current?.doze(on),
      talking: () => !!latest.current.speech,
    }),
    [say],
  );

  // Şakanın önceki sözü de görünür kalır; daha eskisi gider.
  const last = speech && Math.min(speech.at, speech.talk.turns.length - 1);
  const shown = speech ? speech.talk.turns.slice(Math.max(0, last! - 1), last! + 1) : [];
  const from = Math.max(0, (last ?? 0) - 1);
  return (
    <div ref={place} className={`duo ${className}`} aria-hidden data-many={cast.length > 1 ? "" : undefined}>
      <div className="duo-says" onClick={() => setSpeech(undefined)}>
        {shown.map(({ who, text }, i) => (
          <div key={`${speech!.talk.id} ${from + i}`} className="duo-bubble" data-who={who} data-old={i < shown.length - 1 ? "" : undefined}>
            <span>{text}</span>
            {i === shown.length - 1 && speech!.note && <small>{speech!.note}</small>}
            {onMute && i === shown.length - 1 && speech!.note === undefined && (
              <button
                type="button"
                tabIndex={-1}
                title={t("mascots.muteHint")}
                // Yazma alanındaki odak yerinde kalsın.
                onPointerDown={(event) => event.preventDefault()}
                onMouseDown={(event) => event.preventDefault()}
                onClick={(event) => {
                  event.stopPropagation();
                  onMute();
                }}
              >
                {t("mascots.mute")}
              </button>
            )}
          </div>
        ))}
      </div>
      <div className="duo-cast">
        {MASCOTS.filter((kind) => cast.includes(kind)).map((kind) => (
          <Figure
            key={kind}
            kind={kind}
            area={area}
            onPoke={
              onPoke &&
              (() => {
                stage.current?.act(kind, "flinch");
                onPoke(kind);
              })
            }
          />
        ))}
      </div>
    </div>
  );
}

const GLAD: Pose = { ...REST, happy: 1, l: [-28, -18], r: [28, -18], mouth: [8, 6, 5] };
/** Duran çizim: kıyafetiyle tek başına; bir zamanlayıcısı yoktur. */
export function Standing({ kind, area, happy = false }: { kind: Mascot; area?: MascotArea; happy?: boolean }) {
  const svg = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => rig(kind, svg.current!)(happy ? GLAD : REST), [kind, area, happy]);
  return <Figure ref={svg} kind={kind} area={area} happy={happy} aria-hidden />;
}

/** Çizimin yeri; içini `rig.ts` doldurur. */
function Figure({ ref, kind, area, happy, onPoke, ...rest }: { ref?: Ref<SVGSVGElement>; kind: Mascot; area?: MascotArea; happy?: boolean; onPoke?: () => void } & Pick<ComponentProps<"svg">, "aria-hidden">) {
  const wear = wearOf(kind, area);
  const part = (name: string, className: string) => <path data-part={name} className={className} />;
  return (
    <svg ref={ref} {...rest} className={`mascot ${kind}`} viewBox="-86 -172 172 174" data-happy={happy ? "" : undefined} style={{ "--turn": kind === "potto" ? 0 : 1 } as CSSProperties}>
      {part("legs", "m-limb")}
      <g data-part="body">
        {wear?.behind}
        {kind === "potto" ? (
          <>
            {part("front", "m-leaf")}
            {part("stem", "m-stem")}
          </>
        ) : (
          <>
            {part("front", "m-leaf-2")}
            {part("back", "m-leaf")}
          </>
        )}
        <g className={onPoke && "m-poke"} onPointerDown={onPoke && ((event) => event.preventDefault())} onMouseDown={onPoke && ((event) => event.preventDefault())} onClick={onPoke}>
          {BODY[kind].map(([className, d]) => (
            <path key={className} className={className} d={d} />
          ))}
          {wear && <Clothes kind={kind} wear={wear} />}
        </g>
        <ellipse data-part="eyeL" className="m-ink" />
        <ellipse data-part="eyeR" className="m-ink" />
        <circle data-part="shineL" className="m-shine" />
        <circle data-part="shineR" className="m-shine" />
        {part("line", "m-line")}
        {wear?.glasses && part("glasses", "m-glasses")}
        {part("mouth", "m-mouth")}
      </g>
      {wear?.held && <g data-part="held">{wear.held}</g>}
      {part("armL", "m-limb")}
      {part("armR", "m-limb")}
    </svg>
  );
}
