import { useMemo, useRef, useState } from "react";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import { useGroupName } from "./GroupHead";
import { useDatabase } from "./host";
import { groundOf } from "./menus";
import type { ChartMeasure, Field } from "./model";
import { monthName, moveMonth } from "./month";
import { type Group, groupRows, summarize } from "./query";
import type { ViewProps } from "./Table";
import { formatNumber } from "./values";

/** Halkada birbirinden ayırt edilebilen en çok dilim; kalanı "Diğer" olur. */
const SLICES = 6;
const MOST_BARS = 40;

export interface Part {
  key: string;
  name: string;
  value: number;
}

export const measureOf = (rows: Page[], measure: ChartMeasure, of: Field | undefined): number =>
  measure === "count" || !of ? rows.length : ((summarize(rows, of, measure) as number | undefined) ?? 0);

/** Yuvarlak eksen sayıları: 0, 20, 40 … */
export function ticks(low: number, high: number, count = 4): number[] {
  if (low === high) return [0, 1];
  const rough = (high - low) / count;
  const size = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((by) => by * size).find((by) => by >= rough)!;
  const list: number[] = [];
  for (let at = Math.floor(low / step); at * step < high + step * 0.999; at++) list.push(Number((at * step).toPrecision(12)));
  return list;
}

const MONTHLY = new Set(["date", "created", "edited"]);

/** Zaman çizgisinde tarihsizler nokta olmaz; satırı olmayan aylar da sıfır olarak yerini alır. */
export function everyMonth(parts: Part[], fill: boolean, language: string): Part[] {
  const dated = new Map(parts.filter(({ key }) => key).map((part) => [part.key, part]));
  const [first, last] = [[...dated.keys()][0], [...dated.keys()].at(-1)];
  if (!fill || !first) return [...dated.values()];
  const list: Part[] = [];
  for (let key = first; key <= last!; key = moveMonth(key, 1)) {
    // Yanlış yazılmış uzak bir yıl binlerce boş ay üretmesin.
    if (list.length > 600) return [...dated.values()];
    list.push(dated.get(key) ?? { key, name: monthName(key, language), value: 0 });
  }
  return list;
}

export function ChartView({ view, fields, rows }: ViewProps) {
  const t = useTranslate();
  const { language } = useDatabase();
  const nameOf = useGroupName();
  const by = groundOf(view, fields)!;
  const of = view.measure && view.measure !== "count" ? fields.find((field) => field.type === "number" && field.id === view.of) ?? fields.find((field) => field.type === "number") : undefined;
  const measure = of ? view.measure! : "count";
  const type = view.chart ?? "bar";
  const parts = useMemo(() => {
    const read = (group: Group): Part => ({ key: group.key, name: nameOf(group, by), value: measureOf(group.rows, measure, of) });
    const all = groupRows(rows, by, language)
      .filter((group) => group.rows.length || group.option)
      .map(read);
    return type === "line" && MONTHLY.has(by.type) ? everyMonth(all, measure !== "average", language) : all;
  }, [rows, by, of, measure, type, language]);
  const label = (value: number) => formatNumber(Number(value.toFixed(2)), language, of && !["bar", "stars"].includes(of.format ?? "") ? of.format : "grouped");
  const title = `${measure === "count" ? t("chart.count") : `${t(`chart.${measure}`)}: ${of!.name}`} / ${by.name}`;
  return (
    <figure className="chart" aria-label={title}>
      <figcaption>{title}</figcaption>
      {type === "ring" ? <Ring parts={parts} label={label} whole={measure !== "average"} /> : type === "line" ? <Lines parts={parts} label={label} /> : <Bars parts={parts} label={label} />}
    </figure>
  );
}

interface Props {
  parts: Part[];
  label: (value: number) => string;
}

/** Yatay çubuklar: uzun adlar ve sayılar yan yana okunur. */
function Bars({ parts, label }: Props) {
  const t = useTranslate();
  const [all, setAll] = useState(false);
  const shown = all ? parts : parts.slice(0, MOST_BARS);
  const low = Math.min(0, ...parts.map(({ value }) => value));
  const high = Math.max(0, ...parts.map(({ value }) => value));
  const span = high - low || 1;
  const zero = (-low / span) * 100;
  return (
    <>
      <table className="chart-bars">
        <tbody>
          {shown.map(({ key, name, value }) => (
            <tr key={key} title={`${name}: ${label(value)}`}>
              <th scope="row">{name}</th>
              <td>
                <i
                  data-minus={value < 0 ? "" : undefined}
                  style={{ insetInlineStart: `${value < 0 ? zero - (-value / span) * 100 : zero}%`, width: `${(Math.abs(value) / span) * 100}%` }}
                />
              </td>
              <td>{label(value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {parts.length > shown.length && (
        <button type="button" className="add-row" onClick={() => setAll(true)}>
          {t("view.more", { count: String(parts.length - shown.length) })}
        </button>
      )}
    </>
  );
}

const [WIDE, HIGH, LEFT, BOTTOM, TOP] = [760, 300, 64, 28, 14];

function Lines({ parts, label }: Props) {
  const [at, setAt] = useState<number>();
  const box = useRef<SVGSVGElement>(null);
  if (!parts.length) return null;
  const values = parts.map(({ value }) => value);
  const scale = ticks(Math.min(0, ...values), Math.max(0, ...values));
  const [low, high] = [scale[0]!, scale.at(-1)!];
  const x = (i: number) => (parts.length === 1 ? (LEFT + WIDE) / 2 : LEFT + 12 + (i * (WIDE - LEFT - 30)) / (parts.length - 1));
  const y = (value: number) => TOP + (1 - (value - low) / (high - low)) * (HIGH - TOP - BOTTOM);
  // Adlar üst üste binmesin diye sığan kadarı yazılır.
  const every = Math.ceil(parts.length / 7);
  const now = at === undefined ? undefined : parts[at];
  const move = (by: number) => setAt(Math.max(0, Math.min(parts.length - 1, (at ?? (by > 0 ? -1 : parts.length)) + by)));
  return (
    <div className="chart-line">
      <svg
        ref={box}
        viewBox={`0 0 ${WIDE} ${HIGH}`}
        tabIndex={0}
        role="img"
        aria-label={parts.map(({ name, value }) => `${name}: ${label(value)}`).join(", ")}
        onPointerMove={(event) => {
          const { left, width } = box.current!.getBoundingClientRect();
          const pointer = ((event.clientX - left) / width) * WIDE;
          setAt(parts.reduce((best, _, i) => (Math.abs(x(i) - pointer) < Math.abs(x(best) - pointer) ? i : best), 0));
        }}
        onPointerLeave={() => setAt(undefined)}
        onBlur={() => setAt(undefined)}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          move(event.key === "ArrowRight" ? 1 : -1);
        }}
      >
        {scale.map((value) => (
          <g key={value}>
            <line className="grid" x1={LEFT} x2={WIDE - 6} y1={y(value)} y2={y(value)} />
            <text x={LEFT - 8} y={y(value) + 4} textAnchor="end">
              {label(value)}
            </text>
          </g>
        ))}
        {parts.map(({ key, name }, i) =>
          i % every ? null : (
            <text key={key} x={x(i)} y={HIGH - 8} textAnchor="middle">
              {name.length > 14 ? `${name.slice(0, 13)}…` : name}
            </text>
          ),
        )}
        {at !== undefined && <line className="cross" x1={x(at)} x2={x(at)} y1={TOP} y2={HIGH - BOTTOM} />}
        <polyline points={values.map((value, i) => `${x(i)},${y(value)}`).join(" ")} />
        {values.map((value, i) => (parts.length <= 24 || i === at) && <circle key={parts[i]!.key} cx={x(i)} cy={y(value)} r={i === at ? 6 : 4} />)}
      </svg>
      {now && (
        <output className="chart-tip" style={{ left: `${(x(at!) / WIDE) * 100}%`, top: `${(y(now.value) / HIGH) * 100}%` }}>
          <b>{label(now.value)}</b> {now.name}
        </output>
      )}
    </div>
  );
}

function Ring({ parts, label, whole }: Props & { whole: boolean }) {
  const t = useTranslate();
  const [now, setNow] = useState<string>();
  const { language } = useDatabase();
  // Rengi, alanın seçeneklerindeki yeri belirler; süzgeç değişince öbür dilimlerin rengi değişmez.
  const positive = parts.map((part, i) => ({ ...part, slot: i + 1 })).filter(({ value }) => value > 0);
  const kept = positive.length > SLICES || positive.some(({ slot }) => slot > SLICES) ? positive.filter(({ slot }) => slot <= SLICES) : positive;
  const left = positive.filter((part) => !kept.includes(part));
  const slices = left.length ? [...kept, { key: "…", name: t("chart.other"), value: left.reduce((sum, { value }) => sum + value, 0), slot: 0 }] : kept;
  const total = slices.reduce((sum, { value }) => sum + value, 0);
  const round = 2 * Math.PI * 70;
  let from = 0;
  const middle = slices.find(({ key }) => key === now);
  return (
    <div className="chart-ring">
      <svg viewBox="0 0 200 200" aria-hidden>
        {slices.map(({ key, value, slot }) => {
          const length = (value / total) * round;
          const space = slices.length > 1 ? 2.5 : 0;
          const offset = -from;
          from += length;
          return (
            <circle
              key={key}
              cx={100}
              cy={100}
              r={70}
              data-now={key === now ? "" : undefined}
              style={{ stroke: slot ? `var(--chart-${slot})` : "var(--chart-other)" }}
              strokeDasharray={`${Math.max(0.5, length - space)} ${round}`}
              strokeDashoffset={offset}
              transform="rotate(-90 100 100)"
              onPointerEnter={() => setNow(key)}
              onPointerLeave={() => setNow(undefined)}
            />
          );
        })}
        {(whole || middle) && (
          <text x={100} y={107} textAnchor="middle">
            {label(middle?.value ?? total)}
          </text>
        )}
      </svg>
      <table>
        <tbody>
          {slices.map(({ key, name, value, slot }) => (
            <tr key={key} data-now={key === now ? "" : undefined} onPointerEnter={() => setNow(key)} onPointerLeave={() => setNow(undefined)}>
              <th scope="row">
                <i style={{ background: slot ? `var(--chart-${slot})` : "var(--chart-other)" }} />
                {name}
              </th>
              <td>{label(value)}</td>
              {whole && <td>{formatNumber(Math.round((value / total) * 100), language, "percent")}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
