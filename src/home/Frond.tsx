import { useMemo } from "react";
import { type Language, useTranslate } from "../i18n";
import type { Activity } from "./activity";
import { yearWeeks } from "./activity";

type Point = [number, number];

const WEEKS = 53;
const STEPS = 160;
const LEAST_LEAF = 9;
const MOST_LEAF = 104;
const CURL = 34;
/** Sapın, yılın başında bile görünen kısmı. */
const SEEDLING = 90;
const FULL = 400;
const BOTTOM = 560;

/** Aşağıdan yukarı hafifçe eğilen sap ve ucundaki kıvrım. */
function stem(height: number): { points: Point[]; straight: number } {
  const straight = Math.round(STEPS * 0.7);
  const lean = (share: number) => 124 + 24 * Math.sin(share * 1.9) - share * 8;
  const reach = height / FULL;
  const points: Point[] = [];
  for (let step = 0; step <= straight; step++) {
    const share = step / straight;
    points.push([lean(share * reach), BOTTOM - share * height]);
  }
  const [topX, topY] = points[straight]!;
  for (let step = 1; step <= STEPS - straight; step++) {
    const share = step / (STEPS - straight);
    const turn = share * Math.PI * 2.5;
    const radius = CURL * (1 - share * 0.72);
    points.push([topX + CURL - radius * Math.cos(turn), topY - radius * Math.sin(turn)]);
  }
  return { points, straight };
}

const round = (value: number) => value.toFixed(1);

function leaf([x, y]: Point, angle: number, length: number, side: number): string {
  const width = length * 0.048 + 1.4;
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const at = (along: number, across: number) => `${round(x + cos * along - sin * across)} ${round(y + sin * along + cos * across)}`;
  return `M${at(0, 0)}C${at(length * 0.3, -width * 1.5)} ${at(length * 0.75, -width)} ${at(length, side * -4)}C${at(length * 0.7, width)} ${at(length * 0.3, width * 1.2)} ${at(0, 0)}Z`;
}

/** Haftaların yaprakları; en çok yazılan haftanınki en uzundur. */
export function drawFrond(weeks: number[]): { stem: string; leaves: string[]; top: number } {
  const height = SEEDLING + (FULL - SEEDLING) * Math.min(1, weeks.length / WEEKS);
  const { points, straight } = stem(height);
  const most = Math.log1p(Math.max(1, ...weeks));
  const leaves = weeks.map((written, at) => {
    const share = 0.09 + (0.8 * at) / Math.max(1, weeks.length - 0.5);
    const here = Math.min(straight - 1, Math.round(share * straight));
    const [from, to] = [points[here]!, points[here + 1]!];
    const side = at % 2 ? 1 : -1;
    const along = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const shape = Math.sin(Math.PI * (0.16 + share * 0.66)) ** 0.8;
    const length = written ? Math.max(LEAST_LEAF * 2, (28 + (MOST_LEAF - 28) * (Math.log1p(written) / most)) * shape) : LEAST_LEAF;
    return leaf(from, along + side * 1.1, length, side);
  });
  return { stem: `M${points.map((point) => point.map(round).join(" ")).join("L")}`, leaves, top: BOTTOM - height - CURL - 6 };
}

/** Yılın eğreltisi: her yaprak bir hafta, boyu o hafta yazılanlar. Yıl ilerledikçe uzar. */
export function Frond({ activity, today, language }: { activity: Activity; today: string; language: Language }) {
  const t = useTranslate();
  const weeks = useMemo(() => yearWeeks(activity, today), [activity, today]);
  const drawn = useMemo(() => drawFrond(weeks), [weeks]);
  const written = weeks.filter(Boolean).length;
  const year = today.slice(0, 4);
  return (
    <figure className="frond">
      <svg viewBox={`0 ${round(drawn.top)} 262 ${round(BOTTOM + 4 - drawn.top)}`} role="img" aria-label={t("frond.label", { year, count: written.toLocaleString(language) })}>
        {drawn.leaves.map((path, at) => (
          <path key={at} d={path} />
        ))}
        <path className="frond-stem" d={drawn.stem} />
      </svg>
      <figcaption>{t("frond.about", { year })}</figcaption>
    </figure>
  );
}
