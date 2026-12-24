import { useEffect, useRef } from "react";

/** Bir hücrenin ekrandaki boyu. Büyük pencerede hücre büyür, iş yükü artmaz. */
const CELL = 6;
const MOST_CELLS = 40_000;
const DROP_RADIUS = 5;
const DROP_DEPTH = 30;
/** Dalga her adımda bu kadar söner. */
const FADE = 0.955;
/** Işık ve gölge yazıyı okunmaz kılmayacak kadar hafif kalır (en çok 255). */
const SHADE = 7;
const MOST_SHADE = 46;
const STEP_MS = 1000 / 60;

/**
 * Ekranın üstündeki ince su yüzeyi. Dokunulan yere bir damla düşer, halkalar yayılıp söner.
 * Rengi temadan gelir: burada yalnız dalganın ışığı ve gölgesi çizilir. Dalga yokken hiç çalışmaz.
 */
export function Water({ on }: { on: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    const surface = canvas.current!;
    const paint = surface.getContext("2d");
    if (!on || !paint) return;
    let columns = 0;
    let rows = 0;
    let height = new Float32Array();
    let before = new Float32Array();
    let image = paint.createImageData(1, 1);
    let frame = 0;
    let last = 0;

    const resize = () => {
      const { width, height: tall } = surface.getBoundingClientRect();
      const cell = Math.max(CELL, Math.sqrt((width * tall) / MOST_CELLS));
      columns = surface.width = Math.max(8, Math.round(width / cell));
      rows = surface.height = Math.max(8, Math.round(tall / cell));
      height = new Float32Array(columns * rows);
      before = new Float32Array(columns * rows);
      image = paint.createImageData(columns, rows);
    };

    /** Her hücre komşularının ortalamasına çekilir; hızını korur, biraz söner. Kalan hareketi döndürür. */
    const step = () => {
      let motion = 0;
      for (let y = 1; y < rows - 1; y++) {
        for (let i = y * columns + 1, end = i + columns - 2; i < end; i++) {
          const around = height[i - 1]! + height[i + 1]! + height[i - columns]! + height[i + columns]!;
          before[i] = (around / 2 - before[i]!) * FADE;
          motion += Math.abs(before[i]!);
        }
      }
      [height, before] = [before, height];
      return motion;
    };

    const draw = () => {
      const { data } = image;
      for (let i = columns; i < height.length; i++) {
        // Işık sol üstten gelir: ona bakan yamaç aydınlanır, arkası gölgelenir.
        const slope = 2 * height[i]! - height[i - 1]! - height[i - columns]!;
        const shade = slope > 0 ? 255 : 0;
        data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = shade;
        data[i * 4 + 3] = Math.min(MOST_SHADE, Math.abs(slope) * SHADE);
      }
      paint.putImageData(image, 0, 0);
    };

    const tick = (time: number) => {
      // Hızlı ekranlarda da dalga aynı hızda yayılır.
      let motion = Number.POSITIVE_INFINITY;
      for (let n = 0; n < 3 && time - last >= STEP_MS * 0.9; n++) {
        motion = step();
        last += STEP_MS;
      }
      if (time - last > 100) last = time;
      if (motion < columns * rows * 0.01) {
        frame = 0;
        height.fill(0);
        before.fill(0);
        paint.clearRect(0, 0, columns, rows);
        return;
      }
      draw();
      frame = requestAnimationFrame(tick);
    };

    const drop = (event: PointerEvent) => {
      if (still.matches) return;
      const box = surface.getBoundingClientRect();
      const x = Math.round(((event.clientX - box.left) / box.width) * columns);
      const y = Math.round(((event.clientY - box.top) / box.height) * rows);
      for (let dy = -DROP_RADIUS; dy <= DROP_RADIUS; dy++) {
        for (let dx = -DROP_RADIUS; dx <= DROP_RADIUS; dx++) {
          const near = 1 - Math.hypot(dx, dy) / DROP_RADIUS;
          const [cx, cy] = [x + dx, y + dy];
          if (near > 0 && cx > 0 && cy > 0 && cx < columns - 1 && cy < rows - 1) {
            height[cy * columns + cx]! -= DROP_DEPTH * near;
          }
        }
      }
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };

    resize();
    const watch = new ResizeObserver(resize);
    watch.observe(surface);
    addEventListener("pointerdown", drop, true);
    return () => {
      cancelAnimationFrame(frame);
      watch.disconnect();
      removeEventListener("pointerdown", drop, true);
      paint.clearRect(0, 0, columns, rows);
    };
  }, [on]);
  return <canvas ref={canvas} className="water" aria-hidden />;
}
