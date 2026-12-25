import { getStroke } from "perfect-freehand";
import { type Box, boxOf, type Paper, type Stroke, WIDTH } from "./model";

type ColorOf = (color: Stroke["color"], pen: Stroke["pen"]) => string;

const round = (value: number) => Math.round(value * 100) / 100;

/** Noktalardan geçen yumuşak çizgi. */
function centerPath(points: readonly number[]): string {
  const [x, y] = points as [number, number];
  if (points.length < 9) return `M${round(x)} ${round(y)}L${round(points.at(-3)! + (points.length === 3 ? 0.01 : 0))} ${round(points.at(-2)!)}`;
  let path = `M${round(x)} ${round(y)}`;
  for (let i = 3; i < points.length - 3; i += 3) path += `Q${round(points[i]!)} ${round(points[i + 1]!)} ${round((points[i]! + points[i + 3]!) / 2)} ${round((points[i + 1]! + points[i + 4]!) / 2)}`;
  return `${path}L${round(points.at(-3)!)} ${round(points.at(-2)!)}`;
}

/** Kalınlığı basınca ve hıza göre değişen çizginin dış hattı. */
function outlinePath({ points, size, pen }: Pick<Stroke, "points" | "size" | "pen">): string {
  const list: [number, number, number][] = [];
  let pressed = false;
  for (let i = 0; i < points.length; i += 3) {
    list.push([points[i]!, points[i + 1]!, points[i + 2]!]);
    // Fare hep 0,5 bildirir; o zaman kalınlık hızdan çıkarılır.
    if (points[i + 2] !== 0.5) pressed = true;
  }
  const outline = getStroke(list, { size, thinning: pen === "fountain" ? 0.7 : 0.25, smoothing: 0.5, streamline: 0.35, simulatePressure: !pressed, last: true });
  if (!outline.length) return "";
  let path = `M${round(outline[0]![0]!)} ${round(outline[0]![1]!)}`;
  for (let i = 1; i < outline.length; i++) {
    const [[ax, ay], [bx, by]] = [outline[i]!, outline[(i + 1) % outline.length]!] as [number[], number[]];
    path += `Q${round(ax!)} ${round(ay!)} ${round((ax! + bx!) / 2)} ${round((ay! + by!) / 2)}`;
  }
  return `${path}Z`;
}

/** Dolma ve kurşun kalem dolgulu, ötekiler düz kalınlıkta çizgidir. */
export const isFilled = ({ pen }: Pick<Stroke, "pen">) => pen === "fountain" || pen === "pencil";
export const pathText = (stroke: Pick<Stroke, "points" | "size" | "pen">) => (isFilled(stroke) ? outlinePath(stroke) : centerPath(stroke.points));
export const OPACITY: Record<Stroke["pen"], number> = { ballpoint: 1, fountain: 1, pencil: 0.8, highlighter: 0.42 };

const paths = new WeakMap<Stroke, Path2D>();
function pathOf(stroke: Stroke): Path2D {
  let path = paths.get(stroke);
  if (!path) paths.set(stroke, (path = new Path2D(pathText(stroke))));
  return path;
}

const GRAIN = 64;
const grains = new Map<string, CanvasPattern>();
/** Kurşun kalemin pürüzlü dokusu. */
function grain(paint: CanvasRenderingContext2D, color: string): CanvasPattern | string {
  let found = grains.get(color);
  if (!found) {
    const tile = document.createElement("canvas");
    tile.width = tile.height = GRAIN;
    const brush = tile.getContext("2d")!;
    brush.fillStyle = color;
    let seed = 7;
    for (let y = 0; y < GRAIN; y++) {
      for (let x = 0; x < GRAIN; x++) {
        seed = (seed * 16_807) % 2_147_483_647;
        brush.globalAlpha = 0.45 + 0.55 * (seed / 2_147_483_647);
        brush.fillRect(x, y, 1, 1);
      }
    }
    found = paint.createPattern(tile, "repeat") ?? undefined;
    if (!found) return color;
    if (grains.size > 40) grains.clear();
    grains.set(color, found);
  }
  return found;
}

export function drawStroke(paint: CanvasRenderingContext2D, stroke: Stroke, color: string) {
  paint.globalAlpha = OPACITY[stroke.pen];
  if (isFilled(stroke)) {
    paint.fillStyle = stroke.pen === "pencil" ? grain(paint, color) : color;
    paint.fill(pathOf(stroke));
  } else {
    paint.strokeStyle = color;
    paint.lineWidth = stroke.size;
    paint.lineCap = stroke.pen === "highlighter" ? "butt" : "round";
    paint.lineJoin = "round";
    paint.stroke(pathOf(stroke));
  }
  paint.globalAlpha = 1;
}

/** Fosforlu kalem hep yazının altında kalır. */
export const inOrder = (strokes: readonly Stroke[]) => [...strokes.filter(({ pen }) => pen === "highlighter"), ...strokes.filter(({ pen }) => pen !== "highlighter")];

export function drawStrokes(paint: CanvasRenderingContext2D, strokes: readonly Stroke[], seen: Box, colorOf: ColorOf) {
  for (const stroke of inOrder(strokes)) {
    const box = boxOf(stroke);
    if (box.x > seen.x + seen.w || box.x + box.w < seen.x || box.y > seen.y + seen.h || box.y + box.h < seen.y) continue;
    drawStroke(paint, stroke, colorOf(stroke.color, stroke.pen));
  }
}

const GAP = 26;
export function drawPaper(paint: CanvasRenderingContext2D, paper: Paper, seen: Box, line: string, scale: number) {
  if (paper === "plain") return;
  const [left, right] = [Math.max(0, seen.x), Math.min(WIDTH, seen.x + seen.w)];
  const top = Math.max(GAP, Math.floor(seen.y / GAP) * GAP);
  const bottom = seen.y + seen.h;
  paint.strokeStyle = paint.fillStyle = line;
  // Yakınlaşınca da ince kalsın.
  paint.lineWidth = 1 / scale;
  paint.beginPath();
  if (paper === "dots") {
    for (let y = top; y <= bottom; y += GAP) {
      for (let x = Math.max(GAP / 2, Math.floor(left / GAP) * GAP + GAP / 2); x <= right; x += GAP) {
        paint.moveTo(x + 1.1, y);
        paint.arc(x, y, 1.1, 0, 2 * Math.PI);
      }
    }
    return paint.fill();
  }
  for (let y = top; y <= bottom; y += GAP) {
    paint.moveTo(left, y);
    paint.lineTo(right, y);
  }
  if (paper === "grid") {
    for (let x = Math.max(GAP / 2, Math.floor(left / GAP) * GAP + GAP / 2); x <= right; x += GAP) {
      paint.moveTo(x, seen.y);
      paint.lineTo(x, bottom);
    }
  }
  paint.stroke();
}

/** Dışa aktarılan çizim; `colorOf` renkleri gerçek değerine çevirir. */
export function toSvg(strokes: readonly Stroke[], height: number, colorOf: ColorOf): string {
  const lines = inOrder(strokes).map((stroke) => {
    const color = colorOf(stroke.color, stroke.pen);
    const look = isFilled(stroke) ? `fill="${color}"` : `fill="none" stroke="${color}" stroke-width="${stroke.size}" stroke-linejoin="round" stroke-linecap="${stroke.pen === "highlighter" ? "butt" : "round"}"`;
    return `<path d="${pathText(stroke)}" ${look} opacity="${OPACITY[stroke.pen]}"/>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH} ${Math.ceil(height)}">\n${lines.join("\n")}\n</svg>\n`;
}
