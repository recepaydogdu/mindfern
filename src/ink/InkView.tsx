import {
  ArrowClockwise, ArrowCounterClockwise, ArrowsOutSimple, Check, Copy, DotsNine, DotsThree, Eraser, GridFour, Highlighter, Lasso, MagnifyingGlassMinus, MagnifyingGlassPlus, Palette, PencilSimple, PenNib, Pen as PenIcon, Plus, Rectangle, Rows, Ruler, Trash,
} from "@phosphor-icons/react";
import { type PointerEvent as ReactPointerEvent, type ReactElement, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Popover } from "../editor/Popover";
import { type MessageKey, useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { followPinch } from "../ui/pinch";
import { drawPaper, drawStroke, drawStrokes } from "./draw";
import type { Ink } from "./ink";
import {
  around, bottomOf, boxOf, copyStrokes, erasePart, eraseWhole, type InkColor, lassoed, LEAST_HEIGHT, MOST_HEIGHT, moved, newStroke, type Paper, PAPERS, type Pen, PENS, type Point, SIZE_RANGE, straightEnd, type Stroke, WIDTH,
} from "./model";
import { INK_TOOLS, PALETTE, readTools, storeTools, type Tool, type Tools, withColor } from "./tools";
import "../board/board.css";
import "./ink.css";
import { commandKey, mainKey, otherKey } from "../actions/modifier";

const NEAREST = 5;
const WIDEST = 980;
const COPY_BY = 18;
/** Alttaki çubuğun üstüne açılan kutunun kapladığı yer. */
const PANEL_HEIGHT = { pen: 194, eraser: 112, more: 190, color: 0 };

const PEN_ICONS: Record<Pen, ReactElement> = { ballpoint: <PenIcon />, fountain: <PenNib />, pencil: <PencilSimple />, highlighter: <Highlighter /> };
const PAPER_ICONS: Record<Paper, ReactElement> = { plain: <Rectangle />, lined: <Rows />, grid: <GridFour />, dots: <DotsNine /> };

interface Camera {
  /** 1: kâğıt alana tam sığar. */
  zoom: number;
  x: number;
  y: number;
}
type Panel = { name: "pen" | "eraser" | "more" | "color"; anchor: Anchor };

interface Props {
  page: Page;
  ink: Ink;
  space: Workspace;
  /** Yazının içinde duruyorsa. */
  inline?: { active: boolean; onActive: (active: boolean) => void; onOpen: () => void };
}

export function InkView({ page, ink, space, inline }: Props) {
  const t = useTranslate();
  useSyncExternalStore(ink.subscribe, () => ink.version);
  useSyncExternalStore(space.subscribe, () => space.version);
  const { now, chosen } = ink;
  const saved = space.setting(INK_TOOLS);
  const tools = readTools(saved);
  const setTools = (change: Partial<Tools>) => space.putSetting(INK_TOOLS, storeTools({ ...tools, ...change }));
  const latest = useRef(tools);
  latest.current = tools;
  const keeping = useRef<number>(undefined);
  /** Renk seçicide gezinirken her ara renk değil, yalnız durulan renk saklanır. */
  const keepColor = (color: InkColor) => {
    clearTimeout(keeping.current);
    keeping.current = window.setTimeout(() => space.putSetting(INK_TOOLS, storeTools({ ...latest.current, colors: withColor(latest.current.colors, color) })), 500);
  };
  const { tool } = tools;
  const editable = !page.locked;
  const active = editable && (!inline || inline.active);

  const surface = useRef<HTMLDivElement>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const live = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [camera, setCamera] = useState<Camera>({ zoom: 1, x: 0, y: 0 });
  const [theme, setTheme] = useState(0);
  const [panel, setPanel] = useState<Panel>();
  /** Taşınan seçimin kaydığı yer. */
  const [shift, setShift] = useState<Point>();
  const [loop, setLoop] = useState<Point[]>();
  const [hover, setHover] = useState<Point>();

  const fit = size.w ? (inline ? size.w : Math.min(size.w, WIDEST)) / WIDTH : 0;
  const scale = fit * camera.zoom;
  const paperHeight = inline ? now.height : fit ? Math.max(size.h / fit, bottomOf(now.strokes) + (0.7 * size.h) / fit) : 0;
  const settle = (next: Camera): Camera => {
    const by = fit * next.zoom;
    const [w, h] = [WIDTH * by, paperHeight * by];
    return { zoom: next.zoom, x: w <= size.w ? (size.w - w) / 2 : Math.min(0, Math.max(size.w - w, next.x)), y: h <= size.h ? 0 : Math.min(0, Math.max(size.h - h, next.y)) };
  };
  const seen = settle(camera);
  const place = (event: { clientX: number; clientY: number }): Point => {
    const { left, top } = surface.current!.getBoundingClientRect();
    return { x: (event.clientX - left - seen.x) / scale, y: (event.clientY - top - seen.y) / scale };
  };

  useLayoutEffect(() => {
    const element = surface.current!;
    const read = () => setSize({ w: element.clientWidth, h: element.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    // Renkler temadan gelir; tema değişince çizim yeniden boyanır.
    const observer = new MutationObserver(() => setTheme((count) => count + 1));
    observer.observe(document.documentElement, { attributes: true });
    return () => observer.disconnect();
  }, []);

  const colorOf = useCallback(
    (color: InkColor, pen: Pen) => realColor(surface.current!, color, pen),
    [],
  );
  const prepare = (canvas: HTMLCanvasElement) => {
    const ratio = devicePixelRatio || 1;
    const [w, h] = [Math.round(size.w * ratio), Math.round(size.h * ratio)];
    if (canvas.width !== w || canvas.height !== h) [canvas.width, canvas.height] = [w, h];
    const paint = canvas.getContext("2d");
    if (!paint) return undefined;
    paint.setTransform(1, 0, 0, 1, 0, 0);
    paint.clearRect(0, 0, w, h);
    paint.setTransform(ratio * scale, 0, 0, ratio * scale, ratio * seen.x, ratio * seen.y);
    return paint;
  };
  const port = scale ? { x: -seen.x / scale, y: -seen.y / scale, w: size.w / scale, h: size.h / scale } : undefined;
  const lifted = shift ? now.strokes.filter(({ id }) => chosen.has(id)) : undefined;
  useLayoutEffect(() => {
    if (!port) return;
    const paint = prepare(base.current!);
    if (!paint) return;
    // Kâğıdın çizgileri, renk karışımı desteklemeyen eski tarayıcı boyasına hazır değer ister.
    drawPaper(paint, now.paper, port, getComputedStyle(base.current!).color, scale);
    drawStrokes(paint, lifted ? now.strokes.filter(({ id }) => !chosen.has(id)) : now.strokes, port, colorOf);
  }, [now, size, scale, seen.x, seen.y, theme, !!shift]);

  /** Çizilmekte olan çizgi; React'i beklemeden boyanır. */
  const sketch = useRef<{ look: Pick<Stroke, "pen" | "color" | "size">; points: number[]; straight: boolean }>(undefined);
  const frame = useRef(0);
  const paintLive = () => {
    frame.current = 0;
    const paint = port && prepare(live.current!);
    if (!paint) return;
    if (lifted && shift) {
      paint.translate(shift.x, shift.y);
      drawStrokes(paint, lifted, { ...port!, x: port!.x - shift.x, y: port!.y - shift.y }, colorOf);
    }
    const line = sketch.current;
    if (line && line.points.length) drawStroke(paint, newStroke(line.look, [...line.points]), colorOf(line.look.color, line.look.pen));
  };
  const latestPaint = useRef(paintLive);
  latestPaint.current = paintLive;
  const askPaint = () => {
    if (!frame.current) frame.current = requestAnimationFrame(() => latestPaint.current());
  };
  useLayoutEffect(() => paintLive(), [size, scale, seen.x, seen.y, shift, theme]);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  // --- Kaydırma ve yakınlaştırma
  const zoomAt = (at: Point, factor: number) =>
    setCamera((old) => {
      const from = settle(old);
      const zoom = Math.max(1, Math.min(NEAREST, from.zoom * factor));
      const ratio = zoom / from.zoom;
      return settle({ zoom, x: at.x - (at.x - from.x) * ratio, y: at.y - (at.y - from.y) * ratio });
    });
  const zoomBy = (factor: number) => zoomAt({ x: size.w / 2, y: size.h / 2 }, factor);
  /** Tek parmakla ya da kalemle sürmekte olan işi bırakır. */
  const dropWork = useRef<() => void>(undefined);
  const moves = useRef({ wheel: (_: WheelEvent) => {}, pinch: (_: Event) => {}, fingers: (_from: Point, _to: Point, _factor: number) => {} });
  const pinched = useRef(1);
  moves.current = {
    wheel: (event) => {
      if (!active) return;
      const { left, top } = surface.current!.getBoundingClientRect();
      if (commandKey(event)) {
        event.preventDefault();
        return zoomAt({ x: event.clientX - left, y: event.clientY - top }, Math.exp(-event.deltaY / 200));
      }
      // Yakınlaşmamış alanın üstünde sayfa kayar.
      if (inline && camera.zoom === 1) return;
      event.preventDefault();
      setCamera((old) => settle({ zoom: old.zoom, x: settle(old).x - event.deltaX, y: settle(old).y - event.deltaY }));
    },
    pinch: (event) => {
      if (!active) return;
      event.preventDefault();
      const { scale: by, clientX, clientY } = event as unknown as { scale: number; clientX: number; clientY: number };
      if (event.type === "gesturestart") pinched.current = 1;
      else {
        const { left, top } = surface.current!.getBoundingClientRect();
        zoomAt({ x: clientX - left, y: clientY - top }, by / pinched.current);
        pinched.current = by;
      }
    },
    fingers: (from, to, factor) => {
      if (!active) return;
      setCamera((old) => {
        const now = settle(old);
        const zoom = Math.max(1, Math.min(NEAREST, now.zoom * factor));
        const ratio = zoom / now.zoom;
        return settle({ zoom, x: to.x - (from.x - now.x) * ratio, y: to.y - (from.y - now.y) * ratio });
      });
      // Yakınlaşmamış alanda iki parmak, içinde durduğu sayfayı kaydırır.
      if (inline && camera.zoom === 1) surface.current!.closest(".paper-scroll")?.scrollBy(0, from.y - to.y);
    },
  };
  useEffect(() => {
    const box = surface.current!;
    const wheel = (event: WheelEvent) => moves.current.wheel(event);
    const fingers = followPinch(box, { start: () => dropWork.current?.(), move: (...args) => moves.current.fingers(...args) });
    const pinch = (event: Event) => (fingers.touched ? event.preventDefault() : moves.current.pinch(event));
    const gestures = ["gesturestart", "gesturechange", "gestureend"];
    box.addEventListener("wheel", wheel, { passive: false });
    for (const name of gestures) box.addEventListener(name, pinch, { passive: false });
    return () => {
      fingers.stop();
      box.removeEventListener("wheel", wheel);
      for (const name of gestures) box.removeEventListener(name, pinch);
    };
  }, []);

  // --- Çizme, silme, seçme
  const picked = now.strokes.filter(({ id }) => chosen.has(id));
  const pickedBox = around(picked);
  const radius = tools.eraser.size / 2 / (fit || 1);
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button, [role=toolbar]")) return;
    if (event.button !== 0 || !editable) return;
    // Parmak sayfayı kaydırıyor olabilir; kapalı alan ancak dokunuş bitince açılır.
    if (!active && event.pointerType === "touch") return;
    event.preventDefault();
    if (!active) return inline?.onActive(true);
    const box = surface.current!;
    box.focus({ preventScroll: true });
    const start = place(event);
    const id = event.pointerId;
    box.setPointerCapture(id);
    let last = start;
    let onMove: (event: PointerEvent) => void;
    let onEnd: (done: boolean) => void;

    if (tool === "eraser") {
      const wipe = (to: Point) => {
        const next = (tools.eraser.whole ? eraseWhole : erasePart)(ink.now.strokes, last, to, radius);
        if (next !== ink.now.strokes) ink.show(next);
        last = to;
        setHover(to);
      };
      wipe(start);
      onMove = (event) => wipe(place(event));
      onEnd = (done) => (done ? ink.finish() : ink.cancel());
    } else if (tool === "lasso") {
      if (pickedBox && start.x >= pickedBox.x && start.x <= pickedBox.x + pickedBox.w && start.y >= pickedBox.y && start.y <= pickedBox.y + pickedBox.h) {
        let by = { x: 0, y: 0 };
        onMove = (event) => {
          const at = place(event);
          by = { x: at.x - start.x, y: at.y - start.y };
          setShift(by);
        };
        onEnd = (done) => {
          setShift(undefined);
          if (done && (by.x || by.y)) ink.change({ strokes: ink.now.strokes.map((stroke) => (ink.chosen.has(stroke.id) ? moved(stroke, by.x, by.y) : stroke)) });
        };
      } else {
        ink.choose([]);
        const line = [start];
        onMove = (event) => {
          line.push(place(event));
          setLoop([...line]);
        };
        onEnd = (done) => {
          setLoop(undefined);
          if (!done) return;
          const found = lassoed(ink.now.strokes, line);
          // Tek dokunuş, altındaki çizgiyi seçer.
          const under = line.length < 4 ? ink.now.strokes.findLast((stroke) => near(stroke, start)) : undefined;
          ink.choose(under ? [under.id] : found);
        };
      }
    } else {
      ink.choose([]);
      const look = { pen: tool, ...tools.pens[tool] };
      let straight = tools.ruler || event.shiftKey;
      let resting = 0;
      /** Kalem basılıyken bekleyince çizgi düzleşir. */
      const rest = () => {
        clearTimeout(resting);
        if (straight) return;
        resting = window.setTimeout(() => {
          const line = sketch.current;
          if (!line || Math.hypot(last.x - start.x, last.y - start.y) * scale < 24) return;
          straight = line.straight = true;
          line.points = [...line.points.slice(0, 3), last.x, last.y, line.points.at(-1)!];
          askPaint();
        }, 620);
      };
      const press = (event: { pressure: number; pointerType: string }) => (event.pointerType === "pen" && event.pressure ? event.pressure : 0.5);
      sketch.current = { look, points: [start.x, start.y, press(event)], straight };
      askPaint();
      onMove = (event) => {
        const line = sketch.current!;
        // Ekran yenilenmesi arasında biriken noktalar da alınır.
        const all = event.getCoalescedEvents?.() ?? [];
        for (const each of all.length ? all : [event]) {
          const at = place(each);
          if (straight) {
            const end = straightEnd(start, at);
            line.points = [...line.points.slice(0, 3), end.x, end.y, press(each)];
          } else if (Math.hypot(at.x - last.x, at.y - last.y) * scale > 0.7) {
            line.points.push(at.x, at.y, press(each));
            last = at;
            rest();
          }
        }
        askPaint();
      };
      onEnd = (done) => {
        clearTimeout(resting);
        const line = sketch.current;
        sketch.current = undefined;
        if (done && line) {
          const strokes = [...ink.now.strokes, newStroke(line.look, line.points)];
          // Yazının içindeki alan, çizim alta yaklaştıkça uzar.
          const wanted = inline ? Math.min(MOST_HEIGHT, Math.ceil(bottomOf(strokes) + 60)) : 0;
          ink.change({ strokes, ...(wanted > ink.now.height && { height: wanted }) });
        }
        askPaint();
      };
    }
    const move = (event: PointerEvent) => event.pointerId === id && onMove(event);
    const stop = (done: boolean) => {
      box.removeEventListener("pointermove", move);
      box.removeEventListener("pointerup", end);
      box.removeEventListener("pointercancel", end);
      dropWork.current = undefined;
      onEnd(done);
    };
    const end = (event: PointerEvent) => event.pointerId === id && stop(event.type === "pointerup");
    dropWork.current = () => stop(false);
    box.addEventListener("pointermove", move);
    box.addEventListener("pointerup", end);
    box.addEventListener("pointercancel", end);
  };

  const replace = (set: (stroke: Stroke) => Stroke, key?: string) => ink.change({ strokes: now.strokes.map((stroke) => (chosen.has(stroke.id) ? set(stroke) : stroke)) }, key);
  const duplicate = () => {
    const made = copyStrokes(picked, COPY_BY);
    ink.change({ strokes: [...now.strokes, ...made] });
    ink.choose(made.map(({ id }) => id));
  };
  const remove = () => ink.change({ strokes: now.strokes.filter(({ id }) => !chosen.has(id)) });
  const pick = (next: Tool) => {
    if (next !== "lasso") ink.choose([]);
    setTools({ tool: next });
    surface.current!.focus({ preventScroll: true });
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.target !== surface.current || !active) return;
    const { key, shiftKey, altKey } = event;
    const run = (job: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      job();
    };
    if (key === "Escape") {
      if (chosen.size) return run(() => ink.choose([]));
      if (inline) return run(() => inline.onActive(false));
      return;
    }
    if (mainKey(event) && !otherKey(event) && !altKey) {
      if (key.toLowerCase() === "a") run(() => (setTools({ tool: "lasso" }), ink.choose(now.strokes.map(({ id }) => id))));
      else if (key.toLowerCase() === "d" && chosen.size) run(duplicate);
      return;
    }
    if (commandKey(event) || altKey) return;
    if (chosen.size) {
      const step = shiftKey ? 24 : 4;
      const by = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[key];
      if (by) return run(() => replace((stroke) => moved(stroke, ...by), "nudge"));
      if (key === "Backspace" || key === "Delete") return run(remove);
    }
    const wanted = PENS[Number(key) - 1] ?? ({ e: "eraser", l: "lasso" } as Record<string, Tool>)[key.toLowerCase()];
    if (wanted) return run(() => pick(wanted));
    // Alan seçiliyken basılan tuş, içinde durduğu yazıya gitmesin.
    if (inline && (key.length === 1 || ["Backspace", "Delete", "Enter"].includes(key) || key.startsWith("Arrow"))) run(() => {});
  };
  const keys = useRef(onKey);
  keys.current = onKey;
  useEffect(() => {
    const box = surface.current!;
    const pressed = (event: KeyboardEvent) => keys.current(event);
    box.addEventListener("keydown", pressed);
    return () => box.removeEventListener("keydown", pressed);
  }, []);
  useEffect(() => {
    if (!active) ink.choose([]);
    else {
      surface.current!.focus({ preventScroll: true });
      // İmleç yazıda yanıp sönmeye devam etmesin.
      getSelection()?.removeAllRanges();
    }
  }, [active, ink]);

  // --- Çubuklar
  const openPanel = (name: Panel["name"], element: Element) => {
    const box = element.getBoundingClientRect();
    setPanel({ name, anchor: { x: box.left - 40, y: inline ? box.bottom + 8 : box.top - PANEL_HEIGHT[name] } });
  };
  const button = (id: string, icon: ReactElement, label: MessageKey, run: (element: HTMLElement) => void, more: { pressed?: boolean; disabled?: boolean; line?: string; danger?: boolean } = {}) => (
    <button
      key={id}
      type="button"
      className={more.danger ? "icon-button danger" : "icon-button"}
      aria-label={t(label)}
      title={t(label)}
      aria-pressed={more.pressed}
      disabled={more.disabled}
      onClick={(event) => run(event.currentTarget)}
    >
      {icon}
      {more.line && <i className="ink-line" style={{ background: more.line }} />}
    </button>
  );
  const choices = (color: InkColor | undefined, pen: Pen | undefined, onPick: (color: InkColor) => void) => (
    <div className="ink-colors" role="group" aria-label={t("ink.color")}>
      {[...PALETTE, ...tools.colors].map((each) => (
        <button key={each} type="button" aria-label={each.startsWith("#") ? each : t(each === "text" ? "ink.textColor" : (`color.${each}` as MessageKey))} title={each.startsWith("#") ? each : t(each === "text" ? "ink.textColor" : (`color.${each}` as MessageKey))} aria-pressed={each === color} style={{ background: cssColor(each, pen) }} onClick={() => onPick(each)} />
      ))}
      <label className="ink-own" title={t("ink.ownColor")}>
        <Plus aria-hidden />
        <input type="color" aria-label={t("ink.ownColor")} onChange={(event) => (onPick(event.target.value as InkColor), keepColor(event.target.value as InkColor))} />
      </label>
    </div>
  );
  const slider = (value: number, [least, most]: [number, number], onChange: (value: number) => void) => (
    <input type="range" className="slider" aria-label={t("ink.size")} min={least} max={most} step={0.5} value={value} style={{ "--filled": `${((value - least) / (most - least)) * 100}%` } as React.CSSProperties} onChange={(event) => onChange(Number(event.target.value))} />
  );
  const penOf = tool === "eraser" || tool === "lasso" ? undefined : tool;
  const setPen = (change: Partial<Tools["pens"][Pen]>) => penOf && setTools({ pens: { ...tools.pens, [penOf]: { ...tools.pens[penOf], ...change } } });
  const papers = (): MenuItem[] => PAPERS.map((paper) => ({ id: paper, icon: PAPER_ICONS[paper], label: t(`ink.paper.${paper}`), checked: paper === now.paper, run: () => ink.change({ paper }) }));
  const clear: MenuItem = { id: "clear", icon: <Trash />, label: t("ink.clear"), danger: true, run: () => now.strokes.length && ink.change({ strokes: [] }) };

  const bar = active && (
    <div className="board-bar ink-bar" role="toolbar" aria-label={t("ink.tools")}>
      {PENS.map((pen) => button(pen, PEN_ICONS[pen], `ink.pen.${pen}`, (element) => (tool === pen ? openPanel("pen", element) : pick(pen)), { pressed: tool === pen, line: cssColor(tools.pens[pen].color, pen) }))}
      {button("eraser", <Eraser />, "ink.eraser", (element) => (tool === "eraser" ? openPanel("eraser", element) : pick("eraser")), { pressed: tool === "eraser" })}
      {button("lasso", <Lasso />, "ink.lasso", () => pick("lasso"), { pressed: tool === "lasso" })}
      {button("ruler", <Ruler />, "ink.ruler", () => setTools({ ruler: !tools.ruler }), { pressed: tools.ruler })}
      <hr />
      {button("undo", <ArrowCounterClockwise />, "action.undo", () => ink.undo(), { disabled: !ink.steps.canUndo })}
      {button("redo", <ArrowClockwise />, "action.redo", () => ink.redo(), { disabled: !ink.steps.canRedo })}
      {!inline && (
        <>
          <hr />
          {button("out", <MagnifyingGlassMinus />, "action.zoomOut", () => zoomBy(1 / 1.25), { disabled: camera.zoom <= 1 })}
          {button("in", <MagnifyingGlassPlus />, "action.zoomIn", () => zoomBy(1.25), { disabled: camera.zoom >= NEAREST })}
        </>
      )}
      {button("more", inline ? <DotsThree /> : PAPER_ICONS[now.paper], inline ? "ink.more" : "ink.paper", (element) => openPanel("more", element))}
      {inline && (
        <button type="button" className="button ink-done" onClick={() => inline.onActive(false)}>
          <Check aria-hidden />
          {t("ink.done")}
        </button>
      )}
    </div>
  );
  const frameBox = pickedBox && scale ? { left: (pickedBox.x + (shift?.x ?? 0)) * scale + seen.x, top: (pickedBox.y + (shift?.y ?? 0)) * scale + seen.y, width: pickedBox.w * scale, height: pickedBox.h * scale } : undefined;

  return (
    <>
      <div
        ref={surface}
        className="ink"
        tabIndex={active || !inline ? 0 : -1}
        role="application"
        aria-label={t("block.ink")}
        data-ink={page.id}
        data-whole-focus={inline ? undefined : ""}
        data-tool={active ? tool : undefined}
        style={inline && { height: now.height * fit || now.height }}
        onPointerDown={onPointerDown}
        onClick={(event) => !active && editable && !(event.target as HTMLElement).closest("button") && inline?.onActive(true)}
        onPointerMove={(event) => tool === "eraser" && active && setHover(place(event))}
        onPointerLeave={() => setHover(undefined)}
        onDragStart={(event) => event.preventDefault()}
      >
        {!inline && scale > 0 && <i className="ink-paper" style={{ left: seen.x, width: WIDTH * scale }} />}
        <canvas ref={base} />
        <canvas ref={live} />
        {loop && (
          <svg className="ink-loop" aria-hidden>
            <path d={`M${loop.map(({ x, y }) => `${x * scale + seen.x} ${y * scale + seen.y}`).join("L")}Z`} />
          </svg>
        )}
        {hover && active && tool === "eraser" && <i className="ink-eraser" style={{ left: hover.x * scale + seen.x, top: hover.y * scale + seen.y, width: 2 * radius * scale, height: 2 * radius * scale }} />}
        {frameBox && <i className="ink-frame" style={frameBox} />}
        {frameBox && !shift && active && (
          <div className="board-bar board-pick" role="toolbar" aria-label={t("board.selection")} style={{ left: Math.max(70, Math.min(size.w - 70, frameBox.left + frameBox.width / 2)), top: frameBox.top > 60 ? frameBox.top - 54 : Math.min(size.h - 50, frameBox.top + frameBox.height + 10) }}>
            {button("color", <Palette />, "ink.color", (element) => { const box = element.getBoundingClientRect(); setPanel({ name: "color", anchor: { x: box.left, y: box.bottom + 8 } }); })}
            {button("copy", <Copy />, "page.duplicate", duplicate)}
            {button("delete", <Trash />, "board.delete", remove, { danger: true })}
          </div>
        )}
        {!now.strokes.length && !loop && (
          <p className="ink-empty">{t(!editable ? "ink.emptyLocked" : active ? "ink.empty" : "ink.touch")}</p>
        )}
        {inline && !active && (
          <button type="button" className="icon-button ink-open" aria-label={t("database.open")} title={t("database.open")} onClick={inline.onOpen}>
            <ArrowsOutSimple />
          </button>
        )}
      </div>
      {inline && editable && <Resize height={now.height} least={Math.min(MOST_HEIGHT, Math.max(LEAST_HEIGHT, Math.ceil(bottomOf(now.strokes) + 8)))} scale={fit} onChange={(height) => ink.change({ height }, "height")} />}
      {inline ? bar : <div className="board-feet ink-feet">{bar}</div>}
      {panel?.name === "pen" && penOf && (
        <Popover label={t(`ink.pen.${penOf}`)} anchor={panel.anchor} onClose={() => setPanel(undefined)}>
          <div className="ink-panel">
            <Sample look={{ pen: penOf, ...tools.pens[penOf] }} />
            {slider(tools.pens[penOf].size, SIZE_RANGE[penOf], (size) => setPen({ size }))}
            {choices(tools.pens[penOf].color, penOf, (color) => setPen({ color }))}
          </div>
        </Popover>
      )}
      {panel?.name === "eraser" && (
        <Popover label={t("ink.eraser")} anchor={panel.anchor} onClose={() => setPanel(undefined)}>
          <div className="ink-panel">
            <div className="segments" role="radiogroup" aria-label={t("ink.eraser")}>
              {[false, true].map((whole) => (
                <label key={String(whole)}>
                  <input type="radio" name="eraser" checked={whole === tools.eraser.whole} onChange={() => setTools({ eraser: { ...tools.eraser, whole } })} />
                  <span>{t(whole ? "ink.eraseWhole" : "ink.erasePart")}</span>
                </label>
              ))}
            </div>
            {slider(tools.eraser.size, SIZE_RANGE.eraser, (size) => setTools({ eraser: { ...tools.eraser, size } }))}
          </div>
        </Popover>
      )}
      {panel?.name === "color" && (
        <Popover label={t("ink.color")} anchor={panel.anchor} onClose={() => setPanel(undefined)}>
          <div className="ink-panel">{choices(picked[0]?.color, picked[0]?.pen, (color) => replace((stroke) => ({ ...stroke, color }), "color"))}</div>
        </Popover>
      )}
      {panel?.name === "more" && (
        <Menu
          label={t("ink.paper")}
          anchor={panel.anchor}
          onClose={() => setPanel(undefined)}
          items={[...papers(), "-", ...(inline ? [{ id: "open", icon: <ArrowsOutSimple />, label: t("database.open"), run: inline.onOpen }] : []), clear]}
        />
      )}
    </>
  );
}

const near = (stroke: Stroke, { x, y }: Point) => {
  const box = boxOf(stroke);
  return x >= box.x - 6 && x <= box.x + box.w + 6 && y >= box.y - 6 && y <= box.y + box.h + 6;
};
const variable = (color: InkColor, pen?: Pen) => (color === "text" ? "--text" : pen === "highlighter" ? `--marker-${color}` : `--tag-${color}-fill`);
const cssColor = (color: InkColor, pen?: Pen) => (color.startsWith("#") ? color : `var(${variable(color, pen)})`);
const realColor = (element: Element, color: InkColor, pen: Pen) => (color.startsWith("#") ? color : getComputedStyle(element).getPropertyValue(variable(color, pen)).trim());

const WAVE = Array.from({ length: 41 }, (_, i) => [12 + i * 5, 26 + 11 * Math.sin(i / 5), 0.5]).flat();
/** Kalemin nasıl yazdığını gösteren örnek çizgi. */
function Sample({ look }: { look: Pick<Stroke, "pen" | "color" | "size"> }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const element = canvas.current!;
    const paint = element.getContext("2d");
    if (!paint) return;
    paint.setTransform(2, 0, 0, 2, 0, 0);
    paint.clearRect(0, 0, element.width, element.height);
    drawStroke(paint, newStroke(look, WAVE), realColor(element, look.color, look.pen));
  }, [look.pen, look.color, look.size]);
  return <canvas ref={canvas} className="ink-sample" width={448} height={104} aria-hidden />;
}

/** Yazının içindeki alanın yüksekliğini değiştiren alt tutamaç. Çizilenin altından yukarı çıkmaz. */
function Resize({ height, least, scale, onChange }: { height: number; least: number; scale: number; onChange: (height: number) => void }) {
  const t = useTranslate();
  const set = (next: number) => onChange(Math.round(Math.max(least, Math.min(MOST_HEIGHT, next))));
  return (
    <div
      className="ink-resize"
      role="separator"
      aria-orientation="horizontal"
      aria-label={t("ink.height")}
      aria-valuenow={height}
      aria-valuemin={least}
      aria-valuemax={MOST_HEIGHT}
      tabIndex={0}
      onKeyDown={(event) => {
        const by = { ArrowUp: -20, ArrowDown: 20 }[event.key];
        if (!by) return;
        event.preventDefault();
        event.stopPropagation();
        set(height + by);
      }}
      onPointerDown={(event) => {
        event.preventDefault();
        const target = event.currentTarget;
        const from = event.clientY;
        target.setPointerCapture(event.pointerId);
        const move = (event: PointerEvent) => set(height + (event.clientY - from) / (scale || 1));
        const stop = () => {
          target.removeEventListener("pointermove", move);
          target.removeEventListener("pointerup", stop);
          target.removeEventListener("pointercancel", stop);
        };
        target.addEventListener("pointermove", move);
        target.addEventListener("pointerup", stop);
        target.addEventListener("pointercancel", stop);
      }}
    />
  );
}
