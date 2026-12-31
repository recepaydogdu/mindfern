import type { ReactNode } from "react";
import { Dragged, fit, Icon, Move, type Pair, type Sheet, Struck, Text, Tick, Title, titleY, widthOf, wrap } from "./draw";

/* Sahnelerde görünen sayfalar: pano, takvim, tablo, ana sayfa. Yerler sayfanın eninden hesaplanır. */

/** Örneklerin günü sabittir: 14 Ocak 2027, Perşembe. */
export const TODAY: Pair = ["14 Ocak, Perşembe", "Thursday, January 14"];
export const DAYS: Pair[] = [["Pzt", "Mon"], ["Sal", "Tue"], ["Çar", "Wed"], ["Per", "Thu"], ["Cum", "Fri"], ["Cmt", "Sat"], ["Paz", "Sun"]];
export const dayName = (n: number): Pair => (n === 13 ? ["dün", "yesterday"] : n === 14 ? ["bugün", "today"] : n === 15 ? ["yarın", "tomorrow"] : [`${n} Oca`, `Jan ${n}`]);

export type Card = { name: Pair; note: Pair; day?: number; /** Buraya kaç sütun soldan sürüklendi. */ from?: string; after?: number; pop?: number };
const COLUMNS: [Pair, string][] = [[["Yapılacak", "To do"], ""], [["Sürüyor", "In progress"], "half"], [["Bitti", "Done"], "full"]];

export function Tabs({ sheet, names }: { sheet: Sheet; names: Pair[] }) {
  const y = titleY(sheet) + (sheet.narrow ? 26 : 32);
  let x = sheet.pad;
  return (
    <>
      <path className="s-line" d={`M${sheet.pad} ${y + 9}H${sheet.w - sheet.pad}`} />
      {names.map((name, i) => {
        const text = sheet.t(name);
        const here = x;
        const w = Math.round(widthOf(text, 14));
        x += w + 20;
        return (
          <g key={text}>
            <Text x={here} y={y} kind={i ? "s-mid-text s-tab" : "s-tab s-link"}>
              {text}
            </Text>
            {!i && <rect className="s-ink" x={here} y={y + 7} width={w + 2} height="2.5" />}
          </g>
        );
      })}
    </>
  );
}
export const VIEWS: Pair[] = [["Pano", "Board"], ["Tablo", "Table"], ["Takvim", "Calendar"]];

export function Board({ sheet, title, tabs = VIEWS, columns }: { sheet: Sheet; title: Pair; tabs?: Pair[]; columns: Card[][] }) {
  const { narrow, t, w, pad } = sheet;
  const gap = narrow ? 8 : 14;
  const width = Math.round((w - 2 * pad - 2 * gap) / 3);
  const tall = narrow ? 72 : 62;
  const top = titleY(sheet) + (narrow ? 58 : 66);
  const size = narrow ? 12.8 : 14;
  const card = ({ name, note, day }: Card, x: number, y: number) => {
    const lines = wrap(t(name), size * 1.06, width - (narrow ? 14 : 24)).slice(0, narrow ? 3 : 2);
    const under = [day && t(dayName(day)), t(note)].filter(Boolean).join(" · ");
    const one = !narrow && lines.length > 1 ? fit(t(name), size * 1.06, width - 24) : null;
    return (
      <>
        <rect className="s-card" x={x + 0.5} y={y + 0.5} width={width - 1} height={tall - 1} />
        {(one ? [one] : lines).map((line, i) => (
          <Text key={line} x={x + (narrow ? 8 : 12)} y={y + (narrow ? 18 : 26) + i * (narrow ? 14 : 16)} kind="s-name">
            {line}
          </Text>
        ))}
        <Text x={x + (narrow ? 8 : 12)} y={y + tall - (narrow ? 9 : 14)} kind="s-small s-2">
          {fit(under, narrow ? 11.5 : 12.5, width - (narrow ? 12 : 24))}
        </Text>
      </>
    );
  };
  const moving: ReactNode[] = [];
  const still = columns.map((cards, i) => {
    const x = pad + i * (width + gap);
    return (
      <g key={i}>
        {cards.filter((each) => each.from).map((each) => <Move key={t(each.name)} move="flash" after={each.after! + 1.1}><rect className="s-over" x={x} y={top - 22} width={width} height={narrow ? 236 : 262} /></Move>)}
        <circle className={`s-dot${COLUMNS[i]![1] && ` s-${COLUMNS[i]![1]}`}`} cx={x + 7} cy={top - 10} r={narrow ? 4.5 : 5.5} />
        {COLUMNS[i]![1] === "half" && <path className="s-half-fill" d={`M${x + 7} ${top - (narrow ? 14.5 : 15.5)}a${narrow ? 4.5 : 5.5} ${narrow ? 4.5 : 5.5} 0 0 1 0 ${narrow ? 9 : 11}z`} />}
        <Text x={x + (narrow ? 16 : 20)} y={top - 5} kind="s-head">
          {t(COLUMNS[i]![0])}
        </Text>
        <Text x={x + (narrow ? 20 : 27) + Math.round(widthOf(t(COLUMNS[i]![0]), narrow ? 12.5 : 13.5) * 1.16)} y={top - 5} kind="s-head s-2 s-light">
          {cards.length}
        </Text>
        {cards.map((each, k) => {
          const y = top + 6 + k * (tall + 8);
          if (!each.from) return each.pop === undefined ? <g key={k}>{card(each, x, y)}</g> : <Move key={k} move="pop" after={each.pop}>{card(each, x, y)}</Move>;
          moving.push(<Dragged key={`${i}.${k}`} x={x} y={y} w={width} h={tall} after={each.after!} from={each.from}>{card(each, x, y)}</Dragged>);
          return null;
        })}
      </g>
    );
  });
  return (
    <>
      <Title sheet={sheet}>{t(title)}</Title>
      <Tabs sheet={sheet} names={tabs} />
      {still}
      {moving}
    </>
  );
}

export type Happening = { day: number; name: Pair; time: Pair; color: string; from?: string; after?: number; drop?: number };
/** Ay. Dar olanda olaylar renkli çizgidir, adları altta sıralanır. */
export function Month({ sheet, title, events }: { sheet: Sheet; title: Pair; events: Happening[] }) {
  const { narrow, t, w, pad } = sheet;
  const top = titleY(sheet) + (narrow ? 44 : 84);
  const cell = { w: (w - 2 * pad) / 7, h: narrow ? 30 : 66 };
  const slot = narrow ? 6 : 21;
  const seen: Record<number, number> = {};
  const lines = Array.from({ length: 6 }, (_, i) => `M${pad} ${top + 20 + i * cell.h}h${w - 2 * pad}`).join("") + Array.from({ length: 8 }, (_, i) => `M${(pad + i * cell.w).toFixed(1)} ${top}v${20 + 5 * cell.h}`).join("");
  const moving: ReactNode[] = [];
  const list = events.filter(({ day }) => day >= 14).slice(0, 3);
  const under = top + 20 + 5 * cell.h;
  return (
    <>
      <Title sheet={sheet}>{t(title)}</Title>
      <Tabs sheet={sheet} names={[["Takvim", "Calendar"], ["Tablo", "Table"]]} />
      {!narrow && (
        <Text x={pad} y={top - 12} kind="s-bold">
          {t(["Ocak 2027", "January 2027"])}
        </Text>
      )}
      <rect className="s-raised-flat" x={pad + 4 * cell.w} y={top + 20} width={3 * cell.w} height={cell.h} />
      <rect className="s-raised-flat" x={pad} y={top + 20 + cell.h} width={7 * cell.w} height={4 * cell.h} />
      <path className="s-line" d={`M${pad} ${top}h${w - 2 * pad}${lines}`} />
      {DAYS.map((name, i) => (
        <Text key={i} x={pad + i * cell.w + 6} y={top + 14} kind="s-small s-2">
          {t(name)}
        </Text>
      ))}
      {Array.from({ length: 31 }, (_, i) => i + 1).map((n) => {
        const [x, y] = [pad + ((n + 3) % 7) * cell.w, top + 20 + Math.floor((n + 3) / 7) * cell.h];
        return (
          <g key={n}>
            {n === 14 && <circle className="s-ink" cx={x + 14} cy={y + 12} r="10" />}
            <Text x={x + 14} y={y + 16.5} kind={`s-day${n === 14 ? " s-on-ink" : ""}`}>
              {n}
            </Text>
          </g>
        );
      })}
      {events.map((each) => {
        const { day, name, color, from, after, drop } = each;
        const k = (seen[day] = (seen[day] ?? -1) + 1);
        const [x, y] = [pad + ((day + 3) % 7) * cell.w, top + 20 + Math.floor((day + 3) / 7) * cell.h + (narrow ? 18 : 24) + k * slot];
        const event = narrow ? (
          <rect className={`s-c-${color}`} x={x + 4} y={y} width={cell.w - 8} height="4.5" rx="2" />
        ) : (
          <>
            <rect className="s-event" x={x + 4} y={y} width={cell.w - 8} height="19" />
            <rect className={`s-c-${color}`} x={x + 4} y={y} width="3" height="19" />
            <Text x={x + 11} y={y + 13.5} kind="s-event-name">
              {fit(t(name), 11.5, cell.w - 27)}
            </Text>
          </>
        );
        const key = `${day}.${k}`;
        if (from) {
          moving.push(<Dragged key={key} x={x} y={y - 1} w={cell.w} h={slot} after={after!} from={from}>{event}</Dragged>);
          return null;
        }
        return drop === undefined ? <g key={key}>{event}</g> : <Move key={key} move="drop" after={drop}>{event}</Move>;
      })}
      {narrow &&
        list.map(({ day, name, time, drop }, i) => {
          const row = <Coming sheet={sheet} x={pad} y={under + 10 + i * 40} w={w - 2 * pad} day={day} name={name} when={time} low />;
          return drop === undefined ? <g key={i}>{row}</g> : <Move key={i} move="pop" after={drop + 0.1}>{row}</Move>;
        })}
      {moving}
    </>
  );
}

/** "Yaklaşanlar"dan bir satır: günün yaprağı, ad ve saat. */
export function Coming({ sheet, x, y, w, day, name, when, fresh, low }: { sheet: Sheet; x: number; y: number; w: number; day: number; name: Pair; when: Pair; fresh?: boolean; low?: boolean }) {
  const { t } = sheet;
  const h = low ? 40 : 46;
  const leaf = low ? 32 : 38;
  const ink = fresh ? "s-on-field" : undefined;
  return (
    <>
      {fresh ? <rect className="s-field" x={x - 8} y={y} width={w + 16} height={h} /> : <path className="s-line" d={`M${x} ${y + h - 0.5}h${w}`} />}
      <rect className={fresh ? "s-leaf s-ink" : "s-leaf s-field"} x={x} y={y + (h - leaf) / 2} width={leaf} height={leaf} />
      <Text x={x + leaf / 2} y={y + h / 2 + 1} kind={`s-leaf-day ${fresh ? "s-on-ink" : "s-on-field"}`}>
        {day}
      </Text>
      <Text x={x + leaf / 2} y={y + h / 2 + 12} kind={`s-leaf-month ${fresh ? "s-on-ink" : "s-on-field"}`}>
        {t(["Oca", "Jan"])}
      </Text>
      <Text x={x + leaf + 12} y={y + h / 2 - 2} kind={`s-bold ${ink ?? ""}`.trim()}>
        {fit(t(name), 14.5, w - leaf - 14)}
      </Text>
      <Text x={x + leaf + 12} y={y + h / 2 + 14} kind={`s-small ${ink ?? "s-2"}`}>
        {t(when)}
      </Text>
    </>
  );
}

export const Section = ({ sheet, x, y, w, children }: { sheet: Sheet; x: number; y: number; w: number; children: Pair }) => (
  <>
    <Text x={x} y={y} kind="s-section">
      {sheet.t(children)}
    </Text>
    {sheet.area === "work" && <rect className="s-ink" x={x} y={y + 7} width={w} height="2" />}
  </>
);
export const TASK = 38;
export function Task({ sheet, x, y, w, name, from, fresh }: { sheet: Sheet; x: number; y: number; w: number; name: Pair; from: Pair; fresh?: boolean }) {
  const { t, narrow } = sheet;
  const place = fit(t(from), 12.5, w * (narrow ? 0.34 : 0.36));
  return (
    <>
      {fresh ? <rect className="s-field" x={x - 8} y={y} width={w + 16} height={TASK} /> : <path className="s-line" d={`M${x} ${y + TASK - 0.5}h${w}`} />}
      <Tick x={x} y={y + 10} />
      <Text x={x + 28} y={y + 24} kind={fresh ? "s-on-field" : undefined}>
        {fit(t(name), 14.5, w - 50 - widthOf(place, 12.5))}
      </Text>
      <Text x={x + w} y={y + 24} kind={`s-end s-small ${fresh ? "s-on-field" : "s-2"}`}>
        {place}
      </Text>
    </>
  );
}

/** Ana sayfanın başı: tarih, selam ve İş'te yaprak takvim. */
export function Hello({ sheet, waiting, evening }: { sheet: Sheet; waiting: number; evening?: boolean }) {
  const { t, narrow, area, pad } = sheet;
  const tear = area === "work" ? (narrow ? 66 : 82) : 0;
  const y = titleY(sheet);
  const box = { w: tear - 16, h: narrow ? 48 : 60, y: narrow ? 14 : 28 };
  const hi = evening ? ["İyi akşamlar.", "Good evening."] : ["Günaydın.", "Good morning."];
  return (
    <>
      {tear > 0 && (
        <>
          <rect className="s-card" x={pad + 0.5} y={box.y + 0.5} width={box.w} height={box.h} />
          <rect className="s-late" x={pad} y={box.y} width={box.w + 1} height={narrow ? 16 : 20} />
          <Text x={pad + box.w / 2} y={box.y + (narrow ? 12 : 14.5)} kind="s-month">
            {t(["Ocak", "January"])}
          </Text>
          <Text x={pad + box.w / 2} y={box.y + (narrow ? 41 : 51)} kind="s-date">
            14
          </Text>
        </>
      )}
      <Title sheet={sheet} x={pad + tear}>
        {t(TODAY)}
      </Title>
      <Text x={pad + tear} y={y + (narrow ? 18 : 24)} kind="s-small s-2">
        {t([`${hi[0]} ${waiting} iş bekliyor.`, `${hi[1]} ${waiting} ${waiting > 1 ? "tasks" : "task"} waiting.`])}
      </Text>
    </>
  );
}

export type Column = { name: Pair; part: number; align?: "mid" | "end"; wide?: boolean };
type Spot = { x: number; y: number; w: number; mid: number };
/** Çizgili tablo. `cell` o gözün içini verilen yere çizer; `wide` sütun dar olanda görünmez. */
export function Table({ sheet, y, columns, rows, row = sheet.narrow ? 38 : 42, cell, now, pop }: { sheet: Sheet; y: number; columns: Column[]; rows: number; row?: number; cell: (r: number, c: number, spot: Spot) => ReactNode; now?: number; pop?: number }) {
  const { narrow, t, w, pad } = sheet;
  const shown = columns.map((each, i) => ({ ...each, i })).filter((each) => !narrow || !each.wide);
  const total = shown.reduce((sum, { part }) => sum + part, 0);
  const wide = w - 2 * pad;
  let x = pad;
  const spots = shown.map((each) => {
    const spot = { ...each, x, w: (each.part / total) * wide };
    x += spot.w;
    return spot;
  });
  const place = ({ x, w, align }: (typeof spots)[number]) => (align === "mid" ? x + w / 2 : align === "end" ? x + w - 10 : x + 10);
  const bottom = y + 34 + rows * row;
  return (
    <>
      <rect className="s-raised-flat" x={pad} y={y} width={wide} height={bottom - y} />
      {now !== undefined && <rect className="s-now-row" x={pad} y={y + 34 + now * row} width={wide} height={row} />}
      <path className="s-line" d={`M${pad} ${y}h${wide}${Array.from({ length: rows + 1 }, (_, i) => `M${pad} ${y + 34 + i * row}h${wide}`).join("")}M${pad} ${y}V${bottom}${spots.map((each) => `M${(each.x + each.w).toFixed(1)} ${y}V${bottom}`).join("")}`} />
      {spots.map((each) => (
        <Text key={each.i} x={place(each)} y={y + 21.5} kind={`s-small s-2 s-bold${each.align ? ` s-${each.align}` : ""}`}>
          {fit(t(each.name), narrow ? 12 : 13, each.w - 8)}
        </Text>
      ))}
      {Array.from({ length: rows }, (_, r) => {
        const inside = spots.map((each) => <g key={each.i}>{cell(r, each.i, { x: place(each), y: y + 34 + r * row + row / 2 + 5, w: each.w - 14, mid: each.x + each.w / 2 })}</g>);
        return pop === undefined ? <g key={r}>{inside}</g> : <Move key={r} move="pop" after={pop + Math.floor(r / 2) * 0.1}>{inside}</Move>;
      })}
    </>
  );
}

/** Renkli etiket. */
export const Tag = ({ x, y, color, children }: { x: number; y: number; color: string; children: string }) => (
  <>
    <rect className={`s-tag s-c-${color}`} x={x - 1} y={y - 15} width={Math.round(widthOf(children, 12.5) * 1.06) + 16} height="20" />
    <Text x={x + 7} y={y - 0.5} kind="s-small">
      {children}
    </Text>
  </>
);

export { Icon, Struck, Tick };
