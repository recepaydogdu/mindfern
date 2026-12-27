type Point = { x: number; y: number };

interface Work {
  /** İkinci parmak değdi; birinci parmakla başlamış çizgi ya da taşıma bırakılır. */
  start: () => void;
  /** İki parmağın ortası `from`dan `to`ya gitti, araları `factor` katına çıktı. Yerler yüzeyin sol üst köşesindendir. */
  move: (from: Point, to: Point, factor: number) => void;
}

/**
 * Yüzeyde iki parmakla kaydırma ve yakınlaştırma. İkinci parmak değince olaylar yüzeyin kendi
 * dinleyicilerine gitmez; son parmak kalkana dek de gitmez, kalan parmak çizmeye başlamasın.
 */
export function followPinch(surface: HTMLElement, { start, move }: Work) {
  const touches = new Map<number, Point>();
  let on = false;
  /** Son işlenen yer. İki parmağın olayları ayrı ayrı gelir; ekran karesinde bir kez, ikisi birlikte işlenir. */
  let last: ReturnType<typeof pair> | undefined;
  let frame = 0;
  const flush = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    if (!on || !last || touches.size !== 2) return;
    const before = last;
    last = pair();
    // Yüzeyin kendisi de kaymış olabilir; iki yer de şimdiki köşesinden ölçülür.
    const { left, top } = surface.getBoundingClientRect();
    const inside = ({ x, y }: Point) => ({ x: x - left, y: y - top });
    move(inside(before.middle), inside(last.middle), last.apart / before.apart);
  };
  const read = (event: PointerEvent): Point => ({ x: event.clientX, y: event.clientY });
  const pair = () => {
    const [a, b] = [...touches.values()] as [Point, Point];
    return { middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, apart: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)) };
  };
  const down = (event: PointerEvent) => {
    if (event.pointerType !== "touch") return;
    // Kalkışı duyulmamış bir parmak kalmışsa yeni dokunuş onunla eşleşmesin.
    if (event.isPrimary) {
      touches.clear();
      on = false;
    }
    touches.set(event.pointerId, read(event));
    if (touches.size < 2) return;
    event.preventDefault();
    event.stopPropagation();
    if (!on) start();
    on = true;
    last = touches.size === 2 ? pair() : undefined;
  };
  const moved = (event: PointerEvent) => {
    if (!touches.has(event.pointerId)) return;
    touches.set(event.pointerId, read(event));
    if (!on) return;
    event.stopImmediatePropagation();
    frame ||= requestAnimationFrame(flush);
  };
  const up = (event: PointerEvent) => {
    if (!touches.has(event.pointerId)) return;
    flush();
    touches.delete(event.pointerId);
    if (!on) return;
    event.stopImmediatePropagation();
    last = touches.size === 2 ? pair() : undefined;
    if (!touches.size) on = false;
  };
  surface.addEventListener("pointerdown", down, true);
  addEventListener("pointermove", moved, true);
  addEventListener("pointerup", up, true);
  addEventListener("pointercancel", up, true);
  return {
    /** Parmak değiyor mu? WebKit iki parmağı ayrıca kendi olaylarıyla da bildirir; o zaman onlara bakılmaz. */
    get touched() {
      return touches.size > 0;
    },
    stop: () => {
      cancelAnimationFrame(frame);
      surface.removeEventListener("pointerdown", down, true);
      removeEventListener("pointermove", moved, true);
      removeEventListener("pointerup", up, true);
      removeEventListener("pointercancel", up, true);
    },
  };
}
