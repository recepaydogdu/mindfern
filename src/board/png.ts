import { fileUrl } from "../store/backend";
import { curve, head } from "./ItemView";
import { around, arrowRoute, type Box, boxesOf, isArrow, isBox, type Item, routeRect, strokePath, twins } from "./model";

const EDGE = 48;
const MOST_SIDE = 8000;

/** Yazıyı kutunun enine göre satırlara böler; sığmayan uzun sözcük ortadan bölünür. */
export function wrap(text: string, width: number, measure: (text: string) => number): string[] {
  return text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    let line = "";
    for (const word of paragraph.split(/(?<=\s)/)) {
      if (measure((line + word).trimEnd()) <= width) {
        line += word;
        continue;
      }
      if (line) lines.push(line.trimEnd());
      line = "";
      for (const letter of word) {
        if (line && measure(line + letter) > width) {
          lines.push(line);
          line = "";
        }
        line += letter;
      }
    }
    return [...lines, line.trimEnd()];
  });
}

const loadImage = (file: string) =>
  new Promise<HTMLImageElement | undefined>((done) => {
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => done(image);
    image.onerror = () => done(undefined);
    image.src = fileUrl(file);
  });

/** Tahtayı resme çevirir. Renkler ve yazı tipleri ekrandaki öğelerden okunur. */
export async function drawBoard(items: readonly Item[], world: HTMLElement, pageTitle: (id: string) => string): Promise<Blob> {
  const boxes = boxesOf(items);
  const double = twins(items);
  const routes = new Map(items.filter(isArrow).map((arrow) => [arrow.id, arrowRoute(arrow, boxes, double.has(arrow.id))]));
  const area = around([...boxes.values(), ...[...routes.values()].map(routeRect)])!;
  const scale = Math.min(2, MOST_SIDE / (Math.max(area.w, area.h) + 2 * EDGE));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil((area.w + 2 * EDGE) * scale);
  canvas.height = Math.ceil((area.h + 2 * EDGE) * scale);
  const paint = canvas.getContext("2d")!;
  paint.scale(scale, scale);
  paint.fillStyle = getComputedStyle(world.closest(".whiteboard")!).backgroundColor;
  paint.fillRect(0, 0, canvas.width, canvas.height);
  paint.translate(EDGE - area.x, EDGE - area.y);
  paint.lineCap = paint.lineJoin = "round";
  const images = new Map(await Promise.all(items.flatMap((item) => (item.type === "image" ? [loadImage(item.file!).then((image) => [item.id, image] as const)] : []))));
  await document.fonts.ready;

  const write = (style: CSSStyleDeclaration, text: string, box: Pick<Box, "x" | "y" | "w" | "h">, centered: boolean) => {
    const line = Number.parseFloat(style.lineHeight);
    const [side, top] = [Number.parseFloat(style.paddingLeft), Number.parseFloat(style.paddingTop)];
    paint.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    paint.fillStyle = style.color;
    paint.textBaseline = "middle";
    paint.textAlign = centered ? "center" : "left";
    const lines = wrap(text, box.w - 2 * side, (part) => paint.measureText(part).width);
    const start = centered ? box.y + (box.h - lines.length * line) / 2 : box.y + top;
    lines.forEach((part, i) => paint.fillText(part, centered ? box.x + box.w / 2 : box.x + side, start + (i + 0.5) * line));
  };
  const stroke = (element: Element, path: string) => {
    const style = getComputedStyle(element);
    paint.strokeStyle = style.stroke;
    paint.lineWidth = Number.parseFloat(style.strokeWidth);
    paint.stroke(new Path2D(path));
  };

  for (const item of items) {
    const element = world.querySelector<HTMLElement>(`[data-item="${CSS.escape(item.id)}"]`);
    if (!element) continue;
    if (isArrow(item)) {
      const path = routes.get(item.id)!;
      const line = element.querySelector(".stroke")!;
      stroke(line, curve(path));
      stroke(line, head(path));
      const label = element.querySelector<HTMLElement>(".board-label");
      if (!label || !item.text) continue;
      const style = getComputedStyle(label);
      const [w, h] = [label.offsetWidth, label.offsetHeight];
      const place = { x: path.middle.x - w / 2, y: path.middle.y - h / 2, w, h };
      paint.fillStyle = style.backgroundColor;
      paint.fillRect(place.x, place.y, w, h);
      paint.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      paint.fillStyle = style.color;
      paint.textAlign = "center";
      paint.textBaseline = "middle";
      paint.fillText(item.text, path.middle.x, path.middle.y);
      continue;
    }
    if (!isBox(item)) continue;
    const { x, y, w, h, type } = item;
    const style = getComputedStyle(element);
    if (type === "draw") {
      paint.save();
      paint.translate(x, y);
      stroke(element.querySelector(".stroke")!, strokePath(item));
      paint.restore();
      continue;
    }
    paint.beginPath();
    if (type === "oval") paint.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, 2 * Math.PI);
    else paint.roundRect(x, y, w, h, Number.parseFloat(style.borderTopLeftRadius) || 0);
    const image = images.get(item.id);
    if (image) {
      paint.save();
      paint.clip();
      paint.drawImage(image, x, y, w, h);
      paint.restore();
      continue;
    }
    if (type !== "text") {
      paint.fillStyle = style.backgroundColor;
      paint.fill();
      if (Number.parseFloat(style.borderTopWidth)) {
        paint.strokeStyle = style.borderTopColor;
        paint.lineWidth = Number.parseFloat(style.borderTopWidth);
        paint.stroke();
      }
    }
    const text = element.querySelector<HTMLElement>(".board-text, .board-page-card");
    if (text) write(getComputedStyle(text), type === "page" ? pageTitle(item.page!) : (item.text ?? ""), item, type !== "text" && type !== "note");
  }
  return new Promise((done, fail) => canvas.toBlob((blob) => (blob ? done(blob) : fail(new Error("Resim çizilemedi"))), "image/png"));
}
