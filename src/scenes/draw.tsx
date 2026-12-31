import type { ReactNode } from "react";

/*
 * Sahnelerin çizim parçaları. Yalnız SVG ve sınıf adı kullanır; satır içi stil yoktur, çünkü sitenin güvenlik kuralı onu engeller.
 * Çizimin duran hâli son karesidir. Hareket yalnız oraya nasıl gelindiğini gösterir ve scenes.css'te, `data-play` altındadır.
 * Sınıf adları `s-` ile başlar: uygulamanın kendi kuralları sahneye karışmaz.
 */

export const AREAS = ["work", "learn", "teach", "personal", "blank"] as const;
export type Area = (typeof AREAS)[number];
/** Türkçesi ve İngilizcesi; tek yazıysa ikisinde aynıdır. */
export type Pair = readonly [tr: string, en: string] | string;
export type SceneLanguage = "tr" | "en";
export const say = (language: SceneLanguage, text: Pair) => (typeof text === "string" ? text : text[language === "en" ? 1 : 0]);

/** Her alanın renk takımı. */
export const PAPER_OF = { work: "work", learn: "study", teach: "study", personal: "personal", blank: "fern" } as const satisfies Record<Area, string>;

/** Çizimin boyu ve dili. Dar olan telefonda görünür, yazısı okunur kalsın diye ayrıca dizilir. */
export interface Sheet {
  area: Area;
  language: SceneLanguage;
  narrow: boolean;
  /** Uygulamada açık ya da koyu. Sitede verilmez, renkleri sitenin kendi teması seçer. */
  mode?: "light" | "dark";
  t: (text: Pair) => string;
  /** Sayfanın eni, boyu ve kenar boşluğu. */
  w: number;
  h: number;
  pad: number;
}
export const WIDE = { w: 960, h: 600, side: 210 };
export const NARROW = { w: 380, h: 400, top: 44 };
export function sheetOf(area: Area, language: SceneLanguage, narrow: boolean, mode?: Sheet["mode"]): Sheet {
  const round = area === "personal";
  const size = narrow ? { w: NARROW.w - (round ? 14 : 0), h: NARROW.h - NARROW.top - (round ? 7 : 0), pad: 18 } : { w: WIDE.w - WIDE.side - (round ? 9 : 0), h: WIDE.h - (round ? 18 : 0), pad: 38 };
  return { area, language, narrow, mode, t: (text) => say(language, text), ...size };
}

/** Yazının yaklaşık eni; satır bölmek ve kısaltmak için yeter. */
export function widthOf(text: string, size: number): number {
  let sum = 0;
  for (const c of text) sum += /[ıiİIlj.,:;'’!|]/.test(c) ? 0.32 : c === " " ? 0.25 : /[tfr()\-/]/.test(c) ? 0.4 : /[mwMW%]/.test(c) ? 0.86 : /[A-ZÇĞÖŞÜ]/.test(c) ? 0.68 : 0.56;
  return sum * size;
}
export function wrap(text: string, size: number, most: number): string[] {
  const lines = [""];
  for (const word of text.split(" ")) {
    const last = lines.at(-1)!;
    if (last && widthOf(`${last} ${word}`, size) > most) lines.push(word);
    else lines[lines.length - 1] = last ? `${last} ${word}` : word;
  }
  return lines;
}
export function fit(text: string, size: number, most: number): string {
  if (widthOf(text, size) <= most) return text;
  let short = text;
  while (short && widthOf(`${short}…`, size) > most) short = short.slice(0, -1);
  return `${short.trimEnd()}…`;
}

const join = (...names: (string | false | undefined)[]) => names.filter(Boolean).join(" ") || undefined;
/** Gecikme sınıfı: saniyenin onda biri. */
export const at = (seconds: number) => `t${Math.round(seconds * 10)}`;

/** Sırası gelince oynayan parça. `move` scenes.css'teki hareketlerden biridir. */
export const Move = ({ move, after, also, children }: { move: string; after: number; also?: string; children: ReactNode }) => <g className={join(`s-${move}`, at(after), also)}>{children}</g>;

export const Text = ({ x, y, kind, children }: { x: number; y: number; kind?: string; children: ReactNode }) => (
  <text className={kind} x={x} y={y}>
    {children}
  </text>
);

/** Yazılıyormuş gibi açılan satır: zeminin rengindeki örtü kendi eni kadar sağa kayar, sonunda görünmez. */
export function Typed({ x, y, size, kind, after, slow, ground = "s-paper", rich, children }: { x: number; y: number; size: number; kind?: string; after: number; slow?: string; ground?: string; rich?: ReactNode; children: string }) {
  const top = Math.round(y - size * 0.95);
  const tall = Math.round(size * 1.28);
  return (
    <>
      <Text x={x} y={y} kind={kind}>
        {rich ?? children}
      </Text>
      <Move move="type" after={after} also={slow}>
        <rect className={ground} x={x - 1} y={top} width={Math.round(widthOf(children, size) * 1.04) + 4} height={tall} />
        <path className={join("s-caret", "s-in", at(after))} d={`M${x} ${top}v${tall}`} />
      </Move>
    </>
  );
}

/** İşaret kutusu. `after` varsa kutu o anda işaretlenir. */
export function Tick({ x, y, done, after }: { x: number; y: number; done?: boolean; after?: number }) {
  const mark = (
    <>
      <rect className="s-done" x={x} y={y} width="18" height="18" />
      <path className="s-check" d={`M${x + 5} ${y + 9.4}l2.8 2.8 5.4-6`} />
    </>
  );
  return (
    <>
      {(!done || after !== undefined) && <rect className="s-edge" x={x + 0.75} y={y + 0.75} width="16.5" height="16.5" />}
      {done && (after === undefined ? mark : <Move move="ticked" after={after}>{mark}</Move>)}
    </>
  );
}

/** Bitince üstü çizilen ve solan yazı. */
export function Struck({ x, y, after, children }: { x: number; y: number; after?: number; children: string }) {
  const struck = (
    <Text x={x} y={y} kind="s-3 s-struck">
      {children}
    </Text>
  );
  if (after === undefined) return struck;
  return (
    <>
      <Move move="in" after={after}>
        {struck}
      </Move>
      <Move move="out" after={after}>
        <Text x={x} y={y}>
          {children}
        </Text>
      </Move>
    </>
  );
}

/** Eski değer gider, yenisi gelir. */
export const Change = ({ x, y, kind, was, after, children }: { x: number; y: number; kind?: string; was: string; after: number; children: string }) => (
  <>
    <Move move="out" after={after}>
      <Text x={x} y={y} kind={kind}>
        {was}
      </Text>
    </Move>
    <Move move="in" after={after + 0.1}>
      <Text x={x} y={y} kind={kind}>
        {children}
      </Text>
    </Move>
  </>
);

const ARROW = "M0 0v17l4.3-4 2.8 6.4 3-1.300-2.800-6.300h5.900z";
/** Hedefe gidip basan imleç. `from` nereden geldiğini söyleyen sınıftır; `next`, bir öncekinin bıraktığı yerden başlar. */
export const Hand = ({ x, y, after, from = "", next, brief }: { x: number; y: number; after: number; from?: string; next?: boolean; brief?: boolean }) => (
  <Move move={brief ? "brief" : "hand"} after={after} also={join(from, next && "s-next")}>
    <path className="s-hand-shape" d={ARROW.replace("M0 0", `M${x} ${y}`)} />
  </Move>
);
/** Eski yerinden sürüklenerek gelen parça ve onu taşıyan imleç. Uzaklık parçanın kendi boyunun yüzdesidir; iki en için de aynıdır. */
export const Dragged = ({ x, y, w, h, after, from, children }: { x: number; y: number; w: number; h: number; after: number; from: string; children: ReactNode }) => (
  <>
    <Move move="drag" after={after} also={from}>
      <rect className="s-lift" x={x} y={y} width={w} height={h} />
      {children}
    </Move>
    <Move move="carry" after={after} also={from}>
      <rect className="s-none" x={x} y={y} width={w} height={h} />
      <path className="s-hand-shape" d={ARROW.replace("M0 0", `M${Math.round(x + w * 0.58)} ${Math.round(y + Math.min(h * 0.5, h - 20))}`)} />
    </Move>
  </>
);

/** 18 birimlik karede tek çizgilik simgeler. */
const ICONS = {
  home: "M3 8.500 9 3l6 5.500V15H11v-4H7v4H3z",
  dots: "M4 9h.01M9 9h.01M14 9h.01",
  grid: "M3 3h5v5H3zM10 3h5v5h-5zM3 10h5v5H3zM10 10h5v5h-5z",
  map: "M9 9 4 4M9 9l5-4M9 9l-4 5M9 9l5 5M9 7.500a1.500 1.500 0 1 0 .01 0",
  sun: "M9 6a3 3 0 1 0 .01 0M9 1.500V3M9 15v1.500M1.500 9H3M15 9h1.500M3.700 3.700l1 1M13.300 13.300l1 1M3.700 14.300l1-1M13.300 4.700l1-1",
  list: "M8 5h7M8 9h7M8 13h7M3 5l1 1 2-2M3 9l1 1 2-2M3 13l1 1 2-2",
  people: "M7 9a2.500 2.500 0 1 0-.01 0M2.500 14.500c.8-5 8.200-5 9 0M12 4.200a2.500 2.500 0 0 1 0 4.600M13.500 11c1.200.7 1.800 2 2 3.500",
  board: "M3 3.500h12v11H3zM7 3.500v11M11 3.500v11M3 7h12",
  calendar: "M3 4h12v11H3zM3 7.500h12M6 2.500V5M12 2.500V5",
  book: "M9 5C7 3.500 5 3.500 2.500 4v10c2.500-.5 4.500-.5 6.500 1 2-1.500 4-1.500 6.500-1V4C13 3.500 11 3.500 9 5zM9 5v10",
  pencil: "M3 15l1-4 8-8 3 3-8 8zM10.500 4.500l3 3",
  easel: "M3 4h12v8H3zM9 4V2.500M6.500 12 5 15.500M11.500 12l1.500 3.500",
  note: "M15 9v6H3V3h6M7 11l1-3 5.500-5.500 2 2L10 10z",
  check: "M3 10l3.500 3.500L15 5",
  plane: "M15.500 9.500 10 8 7.500 2.500H6L7 8H4L2.500 6h-1l1 3.500-1 3.500h1L4 11h3l-1 5.500h1.500L10 11l5.500-.5z",
  wallet: "M3 5h12v9.500H3zM3 5V4c4 0 7-1 10-1v2M11 9.700h1.500",
  compass: "M9 2.500a6.500 6.500 0 1 0 .01 0M11.500 6.500 10 10l-3.500 1.500L8 8z",
  find: "M8 3.500a4.500 4.500 0 1 0 .01 0M11.500 11.500 15 15",
  down: "M5 7l4 4 4-4",
  right: "M7 4.500 11.500 9 7 13.500",
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({ x, y, name, kind }: { x: number; y: number; name: IconName; kind?: string }) => <path className={join("s-icon", kind)} transform={`translate(${x} ${y})`} d={ICONS[name]} />;

/* Kenar çubuğu */
const BARS: Record<Area, { name: Pair; more: [IconName, Pair]; pages: [id: string, icon: IconName, name: Pair][] }> = {
  work: { name: ["İş", "Work"], more: ["grid", ["Şablonlar", "Templates"]], pages: [["tasks", "list", ["Bu haftanın işleri", "This week's tasks"]], ["meeting", "people", ["Pazartesi toplantısı", "Monday meeting"]], ["project", "board", ["Yeni katalog", "New catalogue"]], ["calendar", "calendar", ["Takvim", "Calendar"]]] },
  learn: { name: ["Eğitim", "Study"], more: ["map", ["Zihin haritası", "Mind map"]], pages: [["notes", "book", ["İktisat ders notu", "Economics notes"]], ["homework", "pencil", ["Ödevler ve sınavlar", "Assignments and exams"]], ["calendar", "calendar", ["Takvim", "Calendar"]], ["plan", "easel", ["Tarih sunumu planı", "History presentation plan"]]] },
  teach: { name: ["Eğitim", "Teaching"], more: ["grid", ["Şablonlar", "Templates"]], pages: [["lessons", "calendar", ["Ders planı", "Lesson plan"]], ["class", "people", ["Sınıf listesi", "Class list"]], ["topic", "book", ["Kuvvet ve hareket", "Force and motion"]], ["todo", "list", ["Yapılacaklar", "To-dos"]]] },
  personal: { name: ["Kişisel", "Personal"], more: ["sun", ["Bugün", "Today"]], pages: [["diary", "note", ["Günlük", "Journal"]], ["calendar", "calendar", ["Takvim", "Calendar"]], ["habits", "check", ["Alışkanlıklar", "Habits"]], ["trip", "plane", ["Kapadokya planı", "Lisbon plan"]], ["budget", "wallet", ["Aylık bütçe", "Monthly budget"]]] },
  blank: { name: ["Defterim", "My notebook"], more: ["dots", ["Daha fazlası", "More"]], pages: [["start", "compass", ["Buradan başla", "Start here"]]] },
};
export const pageName = (area: Area, id: string): Pair => BARS[area].pages.find(([each]) => each === id)![2];

const MARK = "M206 164V196A22 22 0 0 1 184 218H72A22 22 0 0 1 50 196V72A22 22 0 0 1 72 50H164A42 42 0 0 1 206 92V96A33 33 0 0 1 140 96A12 12 0 0 1 152 84M86 178H146";
const Brand = ({ x, y, name }: { x: number; y: number; name: string }) => (
  <>
    <path className="s-mark" transform={`translate(${x} ${y}) scale(.09)`} d={MARK} />
    <Text x={x + 32} y={y + 18} kind="s-brand">
      {name}
    </Text>
    <Icon x={x + 38 + Math.round(widthOf(name, 20))} y={y + 3} name="down" kind="s-thin" />
  </>
);

/** Uygulamanın penceresi: kenar çubuğu ve `open` sayfası. `then`, sahnenin ortasında ana sayfaya geçişin anıdır. */
export function Frame({ sheet, open, waiting = 0, then, children }: { sheet: Sheet; open: string; waiting?: number; then?: number; children: ReactNode }) {
  const { area, narrow, mode, t, w, h } = sheet;
  const { name, more, pages } = BARS[area];
  const paper = PAPER_OF[area];
  const main = narrow ? { x: area === "personal" ? 7 : 0, y: NARROW.top } : { x: WIDE.side, y: area === "personal" ? 9 : 0 };
  const row = area === "personal" ? 33 : 32;
  const first = 108;
  const rows: [string, IconName, Pair, number][] = [["home", "home", ["Ana sayfa", "Home"], first], ["more", "dots", ["Daha fazlası", "More"], first + row], ...(area === "blank" ? [] : [["extra", ...more, first + 2 * row] as [string, IconName, Pair, number]])];
  const heading = first + rows.length * row;
  rows.push(...pages.map(([id, icon, label], i) => [id, icon, label, heading + 34 + i * row] as [string, IconName, Pair, number]));
  /** Açık olan satır: sayfanın renginde bir dil. */
  const here = (y: number) => (
    <>
      {area === "blank" ? <path className="s-here-line" d={`M208.500 ${y + 6}v${row - 12}`} /> : <rect className="s-here" x={area === "work" ? 0 : 8} y={y} width={area === "work" ? 211 : 194} height={row} />}
      {area === "work" && <rect className="s-ink" x="0" y={y} width="5" height={row} />}
    </>
  );
  const label = ([id, icon, text, y]: (typeof rows)[number], kind?: string) => (
    <g key={id} className={join("s-row", kind)}>
      <Icon x={17} y={y + row / 2 - 9} name={icon} kind={icon === "dots" ? "s-dots" : undefined} />
      <Text x={44} y={y + row / 2 + 5}>
        {fit(t(text), 14.5, 138)}
      </Text>
      {id === "home" && waiting > 0 && (
        <Text x={194} y={y + row / 2 + 5} kind="s-end s-small">
          {waiting}
        </Text>
      )}
    </g>
  );
  const last = then === undefined ? open : "home";
  return (
    <svg className={join("s-draw-box", narrow ? "s-narrow" : "s-wide")} viewBox={narrow ? `0 0 ${NARROW.w} ${NARROW.h}` : `0 0 ${WIDE.w} ${WIDE.h}`} data-paper={paper} data-mode={mode} aria-hidden="true">
      <rect className="s-side" width={narrow ? NARROW.w : WIDE.w} height={narrow ? NARROW.h : WIDE.h} />
      <g className="s-bar">
        {narrow ? (
          <Brand x={12} y={11} name={t(name)} />
        ) : (
          <>
            <Brand x={14} y={22} name={t(name)} />
            <rect className="s-find" x="14" y="62" width="182" height="31" />
            <Icon x={22} y={69} name="find" kind="s-thin" />
            <Text x={48} y={82} kind="s-small">
              {t(["Ara", "Search"])}
            </Text>
            <Text x={16} y={heading + 25} kind="s-small s-bold">
              {t(["Sayfalar", "Pages"])}
            </Text>
            {rows.filter(([id]) => id !== last && (then === undefined || id !== open)).map((each) => label(each))}
            {then !== undefined && rows.filter(([id]) => id === open || id === "home").map((each) => label(each))}
            {then !== undefined && <Move move="out" after={then}>{here(rows.find(([id]) => id === open)![3])}{label(rows.find(([id]) => id === open)!, "s-now")}</Move>}
            {then === undefined ? rows.filter(([id]) => id === last).map((each) => <g key={each[0]}>{here(each[3])}{label(each, "s-now")}</g>) : <Move move="in" after={then}>{here(first)}{label(rows[0]!, "s-now")}</Move>}
          </>
        )}
      </g>
      {area === "blank" && <path className="s-line" d={narrow ? `M0 ${NARROW.top - 0.5}h${NARROW.w}` : `M${WIDE.side - 0.5} 0v${WIDE.h}`} />}
      <svg x={main.x} y={main.y} width={w} height={h}>
        <rect className={join("s-paper", area === "personal" && "s-page")} width={w} height={h} />
        {children}
      </svg>
    </svg>
  );
}

/** Sayfa adı ve altında kalan ilk boş yer. */
const TITLE: Record<Area, number> = { work: 28, learn: 31, teach: 31, personal: 37, blank: 40 };
export const titleSize = ({ area, narrow }: Sheet) => (narrow ? Math.round(TITLE[area] * 0.8) : TITLE[area]);
export function Title({ sheet, x = sheet.pad, children }: { sheet: Sheet; x?: number; children: string }) {
  return (
    <Text x={x} y={titleY(sheet)} kind="s-title">
      {children}
    </Text>
  );
}
export const titleY = (sheet: Sheet) => (sheet.narrow ? 16 : 30) + Math.round(titleSize(sheet) * 0.86);

/** Pencerenin üstünde açılan kutu. */
export const Box = ({ x, y, w, h, children }: { x: number; y: number; w: number; h: number; children: ReactNode }) => (
  <>
    <rect className="s-shade" x={x + 4} y={y + 10} width={w - 8} height={h} />
    <rect className="s-raised" x={x} y={y} width={w} height={h} />
    {children}
  </>
);
