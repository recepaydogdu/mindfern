import "./board.css";
import {
  AlignBottomSimple,
  AlignCenterHorizontalSimple,
  AlignCenterVerticalSimple,
  AlignLeftSimple,
  AlignRightSimple,
  AlignTopSimple,
  ArrowClockwise,
  ArrowCounterClockwise,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Circle,
  Copy,
  CornersOut,
  Cursor,
  DotsThree,
  DownloadSimple,
  FileText,
  FlowArrow,
  GridFour,
  Hand,
  Image as ImageIcon,
  MagicWand,
  Minus,
  Note,
  ArrowsOutLineHorizontal,
  LineSegment,
  Palette,
  PencilSimple,
  Pencil,
  Plant,
  Plus,
  Rectangle,
  SelectionAll,
  Shapes,
  Stack,
  StackSimple,
  TextAa,
  TextT,
  Trash,
  TreeStructure,
} from "@phosphor-icons/react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { readPageLink, type StoredContent } from "../editor/format";
import type { EditorHost } from "../editor/host";
import { Popover } from "../editor/Popover";
import { type MessageKey, useTranslate } from "../i18n";
import { fileName } from "../export/markdown";
import { backend, fileUrl } from "../store/backend";
import { TAG_COLORS, type TagColor } from "../store/look";
import { errorKind, type Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { chooseFiles } from "../ui/files";
import { saveImage } from "../ui/images";
import { type Anchor, Menu, type MenuItem } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { followPinch } from "../ui/pinch";
import { useDevice } from "../shell/device";
import { type Align, ALIGNS, align, type Direction, DIRECTIONS, flow, outward, grid, outline } from "./arrange";
import type { Board } from "./board";
import { DATABASE } from "../database/model";
import { rowsOf } from "../database/compute";
import { type Camera, firstLook, fit, GRID, readCamera, toScreen, toWorld, ZOOM_STEP, zoomAt } from "./camera";
import { ArrowView, BoxView, curve } from "./ItemView";
import {
  type Arrow,
  around,
  arrowRoute,
  between,
  type Box,
  boxesOf,
  type BoxType,
  center,
  contains,
  copies,
  type Corner,
  type End,
  isArrow,
  isBoard,
  imageSize,
  isBox,
  isWritten,
  type Item,
  LEAST_SIDE,
  moved,
  overlaps,
  type Point,
  readItems,
  type Rect,
  resized,
  restack,
  route,
  routeRect,
  SHAPES,
  type Side,
  sidePoint,
  SIDES,
  type Size,
  SIZES,
  stroke,
  twins,
  withArrows,
  without,
} from "./model";
import { drawBoard } from "./png";
import { type Guide, snap } from "./snap";
import { commandKey, keyText, mainKey, otherKey } from "../actions/modifier";

type Tool = "select" | "hand" | "note" | "text" | "rect" | "oval" | "arrow" | "draw";
const TOOLS: { id: Tool; key: string; icon: ReactElement }[] = [
  { id: "select", key: "V", icon: <Cursor /> },
  { id: "hand", key: "H", icon: <Hand /> },
  { id: "note", key: "N", icon: <Note /> },
  { id: "text", key: "T", icon: <TextT /> },
  { id: "rect", key: "R", icon: <Rectangle /> },
  { id: "oval", key: "O", icon: <Circle /> },
  { id: "arrow", key: "A", icon: <FlowArrow /> },
  { id: "draw", key: "P", icon: <Pencil /> },
];
const FIRST_SIZE: Partial<Record<BoxType, { w: number; h: number }>> = {
  note: { w: 200, h: 100 },
  text: { w: 220, h: 32 },
  rect: { w: 180, h: 90 },
  oval: { w: 180, h: 110 },
  page: { w: 220, h: 56 },
};
const PULL = 4;
const NEAR = 6;
const REACH = 12;
const NOTE_GAP = 80;
const CLIPBOARD = "application/x-mindfern-board";
const CORNERS: readonly Corner[] = ["nw", "ne", "sw", "se"];
const IMAGES = "image/png,image/jpeg,image/gif,image/webp,image/avif,image/heic";
const ALIGN_ICONS: Record<Align, ReactElement> = {
  left: <AlignLeftSimple />,
  center: <AlignCenterHorizontalSimple />,
  right: <AlignRightSimple />,
  top: <AlignTopSimple />,
  middle: <AlignCenterVerticalSimple />,
  bottom: <AlignBottomSimple />,
};
const DIRECTION_ICONS: Record<Direction, ReactElement> = { right: <ArrowRight />, down: <ArrowDown />, left: <ArrowLeft />, up: <ArrowUp /> };

export type BoardHost = Pick<EditorHost, "openPage" | "linkable" | "notify" | "saveFile" | "assistant">;

interface Props {
  page: Page;
  board: Board;
  space: Workspace;
  host: BoardHost;
}

type Draft = { from: End; to: Point | { item: string }; other?: "from" | "to"; id?: string };
type Panel = { name: "menu" | "blank" | "color" | "arrange" | "layers" | "size" | "shape" | "all" | "page" | "outline"; anchor: Anchor };
interface Gesture {
  move: (event: PointerEvent) => void;
  /** `pulled`, imlecin gerçekten sürüklendiğini söyler. */
  end?: (pulled: boolean, event: PointerEvent) => void;
  cancel?: () => void;
}

export function BoardView({ page, board, space, host }: Props) {
  const t = useTranslate();
  useSyncExternalStore(board.subscribe, () => board.version);
  const { items, chosen } = board;
  const editable = !page.locked;
  const view = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState<Camera>();
  const [screen, setScreen] = useState({ w: 0, h: 0 });
  const [tool, setTool] = useState<Tool>("select");
  /** Bundan sonra çizilecek çizginin rengi ve kalınlığı. */
  const [pen, setPen] = useState<Pick<Box, "color" | "size">>({});
  const [holding, setHolding] = useState(false);
  const [grabbing, setGrabbing] = useState(false);
  const [editing, setEditing] = useState<string>();
  const [panel, setPanel] = useState<Panel>();
  const [marquee, setMarquee] = useState<Rect>();
  const [guides, setGuides] = useState<Guide[]>([]);
  const [draft, setDraft] = useState<Draft>();
  const [sketch, setSketch] = useState<{ type: BoxType; area?: Rect; line?: Point[] }>();
  const [pulling, setPulling] = useState(false);
  const boxes = useMemo(() => boxesOf(items), [items]);
  const double = useMemo(() => twins(items), [items]);
  const picked = items.filter(({ id }) => chosen.has(id));
  const pickedBoxes = picked.filter(isBox);

  // Kamera, sayfaya dönünce aynı yerde açılır.
  const { narrow, touch } = useDevice();
  /** Dar ekranın kendi seçtiği açılış. Kişi görünümü değiştirmedikçe kaydedilmez; aynı tahta geniş ekranda sığdırılmış açılır. */
  const chosenHere = useRef<Camera>(undefined);
  const latest = useRef(camera);
  latest.current = camera;
  // Geniş ekranın görünümü dar ekranda okunmaz; ikisi ayrı durur. Açıkken telefon yan çevrilse de yer değişmez.
  const [cameraKey] = useState(() => `${narrow ? "camera-narrow" : "camera"}:${page.id}`);
  useLayoutEffect(() => {
    const box = view.current!;
    const measure = () => setScreen({ w: box.clientWidth, h: box.clientHeight });
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    const size = { w: box.clientWidth, h: box.clientHeight };
    const area = around([...boxes.values()]);
    const kept = readCamera(space.setting(cameraKey));
    chosenHere.current = !kept && area && narrow ? firstLook(area, [...boxes.values()], size) : undefined;
    setCamera(kept ?? chosenHere.current ?? (area ? fit(area, size) : { x: Math.round(size.w / 2), y: Math.round(size.h / 2), z: 1 }));
    box.focus({ preventScroll: true });
    return () => watch.disconnect();
  }, [board]);
  const keepCamera = useRef(() => {});
  keepCamera.current = () => {
    const now = latest.current;
    const old = readCamera(space.setting(cameraKey));
    if (now && now !== chosenHere.current && !(old && old.x === now.x && old.y === now.y && old.z === now.z)) space.putSetting(cameraKey, { ...now });
  };
  useEffect(() => {
    const timer = setTimeout(() => keepCamera.current(), 500);
    return () => clearTimeout(timer);
  }, [camera]);
  useEffect(() => () => keepCamera.current(), []);

  /** Basılı tutulan işi bırakır. */
  const dropWork = useRef<() => void>(undefined);
  const gliding = useRef(0);
  /** Kamerayı kısa bir hareketle götürür. */
  const glide = (to: Camera) => {
    cancelAnimationFrame(gliding.current);
    const from = latest.current!;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off") return setCamera(to);
    const began = performance.now();
    const step = (now: number) => {
      const part = Math.min(1, Math.max(0, (now - began) / 280));
      const eased = 1 - (1 - part) ** 3;
      const mix = (key: keyof Camera) => from[key] + (to[key] - from[key]) * eased;
      setCamera(part === 1 ? to : { x: mix("x"), y: mix("y"), z: mix("z") });
      if (part < 1) gliding.current = requestAnimationFrame(step);
    };
    gliding.current = requestAnimationFrame(step);
  };
  useEffect(() => () => cancelAnimationFrame(gliding.current), []);
  const everything = (list = items) => {
    const places = boxesOf(list);
    return around([...places.values(), ...list.filter(isArrow).map((arrow) => routeRect(arrowRoute(arrow, places)))]);
  };
  const showAll = (list?: readonly Item[]) => {
    const area = everything(list);
    if (area) glide(fit(area, screen));
  };
  const zoomBy = (factor: number) => glide(zoomAt(latest.current!, { x: screen.w / 2, y: screen.h / 2 }, factor));

  useEffect(() => {
    const box = view.current!;
    const local = (event: MouseEvent): Point => {
      const { left, top } = box.getBoundingClientRect();
      return { x: event.clientX - left, y: event.clientY - top };
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      cancelAnimationFrame(gliding.current);
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 18 : 1;
      const [dx, dy] = [event.deltaX * unit, event.deltaY * unit];
      if (commandKey(event)) setCamera((now) => now && zoomAt(now, local(event), Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.01)));
      else setCamera((now) => now && { ...now, x: now.x - dx, y: now.y - dy });
    };
    // İzleme dörtgeninde iki parmakla kıstırma, WebKit'te ayrı olaylarla gelir.
    let before = 1;
    const fingers = followPinch(box, {
      start: () => (cancelAnimationFrame(gliding.current), dropWork.current?.()),
      move: (from, to, factor) =>
        setCamera((now) => {
          if (!now) return now;
          const next = zoomAt(now, from, factor);
          return { ...next, x: next.x + to.x - from.x, y: next.y + to.y - from.y };
        }),
    });
    const onPinch = (event: Event) => {
      event.preventDefault();
      if (fingers.touched) return;
      const { scale } = event as Event & { scale: number };
      if (event.type === "gesturestart") before = 1;
      else {
        const factor = scale / before;
        before = scale;
        setCamera((now) => now && zoomAt(now, local(event as MouseEvent), factor));
      }
    };
    box.addEventListener("wheel", onWheel, { passive: false });
    for (const name of ["gesturestart", "gesturechange", "gestureend"]) box.addEventListener(name, onPinch, { passive: false });
    return () => {
      fingers.stop();
      box.removeEventListener("wheel", onWheel);
      for (const name of ["gesturestart", "gesturechange", "gestureend"]) box.removeEventListener(name, onPinch);
    };
  }, []);

  // Tahta odaktayken menüdeki yakınlaştırma uygulamayı değil tahtayı büyütür.
  const zooms = useRef<(way: string) => void>(undefined);
  zooms.current = (way) => (way === "actualSize" ? showAll() : zoomBy(way === "zoomIn" ? ZOOM_STEP : 1 / ZOOM_STEP));
  useEffect(() => {
    const box = view.current!;
    const zoom = (event: Event) => (event.preventDefault(), zooms.current!((event as CustomEvent<string>).detail));
    box.addEventListener("board-zoom", zoom);
    return () => box.removeEventListener("board-zoom", zoom);
  }, []);

  const local = (event: { clientX: number; clientY: number }): Point => {
    const { left, top } = view.current!.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  };
  const place = (event: { clientX: number; clientY: number }) => toWorld(latest.current!, local(event));
  const itemAt = (event: { clientX: number; clientY: number }): string | undefined => {
    const found = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-item]")?.dataset.item;
    if (found && boxes.has(found)) return found;
    // Kutunun hemen yanına bırakılan ok da kutuya bağlanır.
    const point = place(event);
    return items.findLast((item) => isBox(item) && contains(item, point, REACH / latest.current!.z))?.id;
  };

  const stopEditing = () => {
    if (!editing) return;
    const item = board.items.find(({ id }) => id === editing);
    setEditing(undefined);
    // Boş bırakılan serbest metin görünmez kalırdı.
    if (item?.type === "text" && !item.text?.trim()) board.change(without(board.items, new Set([item.id])), { key: `text:${item.id}` });
    view.current?.focus({ preventScroll: true });
  };
  const write = useCallback(
    (id: string, text: string, height: number) =>
      board.change(
        board.items.map((item) => {
          if (item.id !== id) return item;
          const { text: _, ...rest } = item;
          const next = { ...rest, ...(text && { text }) } as Item;
          return isBox(next) ? { ...next, h: next.type === "text" ? Math.max(LEAST_SIDE, height) : Math.max(next.h, height) } : next;
        }),
        { key: `text:${id}` },
      ),
    [board],
  );
  /** Yazı boyutu ya da kutunun eni değişince yazı kutudan taşmasın. */
  const fitText = (ids: ReadonlySet<string>, key: string) =>
    requestAnimationFrame(() => {
      const heights = new Map<string, number>();
      for (const id of ids) {
        const text = world.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"] > .board-text`);
        if (text) heights.set(id, text.scrollHeight);
      }
      const next = board.items.map((item) => {
        const height = heights.get(item.id);
        if (height === undefined || !isBox(item)) return item;
        const h = item.type === "text" ? Math.max(LEAST_SIDE, height) : Math.max(item.h, height);
        return h === item.h ? item : { ...item, h };
      });
      if (next.some((item, i) => item !== board.items[i])) board.change(next, { key });
    });

  /** Basılı tutulan iş; Esc vazgeçer. */
  const track = (start: ReactPointerEvent, { move, end, cancel }: Gesture) => {
    let pulled = false;
    const onMove = (event: PointerEvent) => {
      if (!pulled && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) < PULL) return;
      pulled = true;
      event.preventDefault();
      move(event);
    };
    const stop = () => {
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerup", onUp);
      removeEventListener("pointercancel", onCancel);
      removeEventListener("blur", onCancel);
      removeEventListener("keydown", onKey, true);
      dropWork.current = undefined;
      setGuides([]);
      setPulling(false);
    };
    const onUp = (event: PointerEvent) => {
      stop();
      end?.(pulled, event);
    };
    const onCancel = () => {
      stop();
      board.cancel();
      cancel?.();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    };
    addEventListener("pointermove", onMove);
    addEventListener("pointerup", onUp);
    addEventListener("pointercancel", onCancel);
    addEventListener("blur", onCancel);
    addEventListener("keydown", onKey, true);
    dropWork.current = onCancel;
  };

  const pan = (start: ReactPointerEvent) => {
    cancelAnimationFrame(gliding.current);
    const from = latest.current!;
    setGrabbing(true);
    const stop = () => setGrabbing(false);
    track(start, { move: (event) => setCamera({ ...from, x: from.x + event.clientX - start.clientX, y: from.y + event.clientY - start.clientY }), end: stop, cancel: stop });
  };

  const add = (item: Item, edit = false) => {
    board.change([...board.items, item], { choose: [item.id] });
    if (edit) setEditing(item.id);
  };
  const newBox = (type: BoxType, area: Rect, more: Partial<Box> = {}): Box => ({ id: crypto.randomUUID(), type, ...area, ...(type === "note" && { color: "amber" as const }), ...more });
  const boxAround = (type: BoxType, point: Point): Rect => {
    const size = FIRST_SIZE[type]!;
    return { x: Math.round(point.x - size.w / 2), y: Math.round(point.y - size.h / 2), ...size };
  };
  const middle = () => toWorld(latest.current!, { x: screen.w / 2, y: screen.h / 2 });

  /** Oku çeker; bir kutunun üstüne bırakılınca bağlanır. */
  const pullArrow = (start: ReactPointerEvent, from: End, onDrop: (to: Draft["to"], event: PointerEvent) => void, more: Partial<Draft> = {}) =>
    track(start, {
      move: (event) => {
        const item = itemAt(event);
        const own = "item" in from && item === from.item;
        setDraft({ from, to: item && !own ? { item } : place(event), ...more });
      },
      end: (pulled, event) => {
        setDraft(undefined);
        const item = itemAt(event);
        if (!pulled || ("item" in from && item === from.item)) return;
        onDrop(item ? { item } : place(event), event);
      },
      cancel: () => setDraft(undefined),
    });
  const connect = (start: ReactPointerEvent, id: string) =>
    pullArrow(start, { item: id }, (to, event) => {
      const arrow = { id: crypto.randomUUID(), type: "arrow", from: { item: id }, to } as Arrow;
      if ("item" in to) return add(arrow);
      const note = newBox(SHAPES.includes(boxes.get(id)!.type as never) ? boxes.get(id)!.type : "note", boxAround("note", place(event)));
      board.change([...board.items, note, { ...arrow, to: { item: note.id } }], { choose: [note.id] });
      setEditing(note.id);
    });
  const moveEnd = (start: ReactPointerEvent, arrow: Arrow, side: "from" | "to") => {
    const fixed = arrow[side === "from" ? "to" : "from"];
    pullArrow(start, fixed, (to) => board.change(board.items.map((item) => (item.id === arrow.id ? { ...arrow, [side]: to } : item))), { other: side, id: arrow.id });
  };
  const resize = (start: ReactPointerEvent, box: Box, corner: Corner) => {
    const from = place(start);
    setPulling(true);
    track(start, {
      move: (event) => {
        const now = place(event);
        const keep = event.shiftKey || box.type === "image" || box.type === "draw";
        const next = resized(box, corner, { x: now.x - from.x, y: now.y - from.y }, keep);
        board.show(board.start.map((item) => (item.id === box.id ? { ...box, ...next } : item)));
      },
      end: () => {
        board.finish();
        if (isWritten(box)) fitText(new Set([box.id]), `resize:${box.id}`);
      },
    });
  };

  const moveChosen = (start: ReactPointerEvent, hit: string, single: boolean) => {
    const from = place(start);
    let base: { items: readonly Item[]; chosen: ReadonlySet<string>; others: Box[]; area?: Rect } | undefined;
    track(start, {
      move: (event) => {
        setPulling(true);
        if (!base) {
          let [list, ids] = [board.items, board.chosen];
          if (event.altKey) {
            const made = copies(withArrows(list, ids), { x: 0, y: 0 });
            list = [...list, ...made];
            ids = new Set(made.map(({ id }) => id));
          }
          const all = list.filter(isBox);
          base = { items: list, chosen: ids, others: all.filter(({ id }) => !ids.has(id)), area: around(all.filter(({ id }) => ids.has(id))) };
        }
        const now = place(event);
        const by = { x: now.x - from.x, y: now.y - from.y };
        // Shift ile yalnız bir eksende gider.
        const fixed = event.shiftKey ? (Math.abs(by.x) > Math.abs(by.y) ? "y" : "x") : undefined;
        if (fixed) by[fixed] = 0;
        let lines: Guide[] = [];
        if (base.area && !mainKey(event)) {
          const near = snap({ ...base.area, x: base.area.x + by.x, y: base.area.y + by.y }, base.others, NEAR / latest.current!.z);
          lines = near.guides.filter(({ axis }) => axis !== fixed);
          if (fixed !== "x") by.x += near.x;
          if (fixed !== "y") by.y += near.y;
        }
        setGuides(lines);
        board.show(moved(base.items, base.chosen, by));
      },
      end: (pulled) => {
        board.finish();
        if (base) board.choose(base.chosen);
        else if (!pulled && single) board.choose([hit]);
      },
    });
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (!camera || target.closest("textarea, input")) return;
    if (editing) stopEditing();
    view.current!.focus({ preventScroll: true });
    if (event.button === 1 || (event.button === 0 && (holding || tool === "hand" || !editable))) {
      event.preventDefault();
      return pan(event);
    }
    if (event.button !== 0) return;
    event.preventDefault();
    const hit = target.closest<HTMLElement>("[data-item]")?.dataset.item;
    const from = place(event);
    if (tool === "draw") {
      const line = [from];
      setSketch({ type: "draw", line });
      const done = () => setSketch(undefined);
      return track(event, {
        move: (now) => {
          for (const part of now.getCoalescedEvents?.() ?? [now]) line.push(place(part));
          setSketch({ type: "draw", line: [...line] });
        },
        end: () => {
          done();
          const made = stroke(line, pen);
          if (made) board.change([...board.items, made]);
        },
        cancel: done,
      });
    }
    if (tool === "arrow") {
      const start: End = hit && boxes.has(hit) ? { item: hit } : from;
      return pullArrow(event, start, (to) => {
        add({ id: crypto.randomUUID(), type: "arrow", from: start, to });
        setTool("select");
      });
    }
    if (tool !== "select") {
      const type = tool as BoxType;
      return track(event, {
        move: (now) => setSketch({ type, area: between(from, place(now)) }),
        end: (_, up) => {
          setSketch(undefined);
          const area = between(from, place(up));
          const drawn = Math.max(area.w, area.h) > LEAST_SIDE;
          const start = type === "text" ? { ...from, ...FIRST_SIZE.text! } : boxAround(type, from);
          add(newBox(type, drawn ? { ...area, w: Math.max(LEAST_SIDE, area.w), h: Math.max(LEAST_SIDE, area.h) } : start), true);
          setTool("select");
        },
        cancel: () => setSketch(undefined),
      });
    }
    if (hit) {
      const was = chosen.has(hit);
      if (event.shiftKey) {
        const next = new Set(chosen);
        if (was) next.delete(hit);
        else next.add(hit);
        board.choose(next);
        if (was) return;
      } else if (!was) board.choose([hit]);
      return moveChosen(event, hit, was && !event.shiftKey);
    }
    const kept = event.shiftKey ? [...chosen] : [];
    board.choose(kept);
    track(event, {
      move: (now) => {
        const area = between(from, place(now));
        setMarquee(area);
        const inside = items.filter((item) => {
          if (isBox(item)) return overlaps(item, area);
          const path = routeRect(arrowRoute(item, boxes));
          return path.x >= area.x && path.y >= area.y && path.x + path.w <= area.x + area.w && path.y + path.h <= area.y + area.h;
        });
        board.choose([...kept, ...inside.map(({ id }) => id)]);
      },
      end: () => setMarquee(undefined),
      cancel: () => setMarquee(undefined),
    });
  };

  const edit = (id: string) => {
    const item = items.find((each) => each.id === id);
    if (item?.type === "page") return host.openPage(item.page!);
    if (!editable || !item || (isBox(item) && !isWritten(item))) return;
    board.choose([id]);
    setEditing(id);
  };
  const onDoubleClick = (event: React.MouseEvent) => {
    const target = event.target as HTMLElement;
    if (tool !== "select" || target.closest("textarea, input")) return;
    const hit = target.closest<HTMLElement>("[data-item]")?.dataset.item;
    if (hit) edit(hit);
    else if (editable) add(newBox("note", boxAround("note", place(event))), true);
  };

  const remove = () => board.change(without(board.items, board.chosen));
  const duplicate = () => {
    const made = copies(withArrows(items, chosen), { x: GRID, y: GRID });
    if (made.length) board.change([...items, ...made], { choose: made.map(({ id }) => id) });
  };
  const stackTo = (front: boolean) => board.change(restack(items, chosen, front));
  const paint = (color: TagColor | undefined) =>
    board.change(
      items.map((item) => {
        if (!chosen.has(item.id)) return item;
        const { color: _, ...rest } = item;
        return { ...rest, ...(color && { color }) } as Item;
      }),
    );
  /** Seçili kutuya okla bağlı yeni bir kutu ekler. */
  const branch = (from: Box) => {
    const { type, color, size } = from;
    const shape = SHAPES.includes(type as never) ? type : "note";
    const area = { x: from.x + from.w + NOTE_GAP, y: from.y, ...FIRST_SIZE[shape]! };
    const all = board.items.filter(isBox);
    for (let hit = all.find((box) => overlaps(box, area)); hit; hit = all.find((box) => overlaps(box, area))) area.y = hit.y + hit.h + GRID;
    const note = newBox(shape, area, { color, size });
    const arrow: Arrow = { id: crypto.randomUUID(), type: "arrow", from: { item: from.id }, to: { item: note.id } };
    board.change([...board.items, note, arrow], { choose: [note.id] });
    setEditing(note.id);
    const now = latest.current!;
    const seen = toScreen(now, area);
    const by = { x: Math.min(0, screen.w - 60 - seen.x - seen.w), y: Math.min(0, screen.h - 110 - seen.y - seen.h) };
    if (by.x || by.y) glide({ ...now, x: now.x + by.x, y: now.y + by.y });
  };

  const addImages = async (files: readonly File[], at: Point) => {
    let { x, y } = at;
    for (const file of files) {
      try {
        const { id } = await saveImage(file);
        const image = new Image();
        image.src = fileUrl(id);
        await image.decode();
        const { w, h } = imageSize({ w: image.naturalWidth, h: image.naturalHeight });
        add(newBox("image", { x: x - w / 2, y: y - h / 2, w, h }, { file: id }));
        x += GRID;
        y += GRID;
      } catch (error) {
        host.notify(t(errorKind(error) === "invalid" ? "image.invalid" : "board.imageFailed"));
      }
    }
  };
  const exportImage = async () => {
    if (!items.length) return host.notify(t("board.nothing"));
    stopEditing();
    const blob = await drawBoard(board.items, world.current!, (id) => space.page(id)?.title || t("page.untitled"));
    const name = `${fileName(page.title, t("page.untitled"))}.png`;
    await backend.savePicture(blob, name);
    host.notify(t("file.saved", { name }));
  };
  const fromPage = async (id: string) => {
    const title = (other: string) => space.page(other)?.title || t("page.untitled");
    // Veritabanının satırları maddeler gibi dallanır.
    const rows = space.page(id)?.kind === DATABASE ? rowsOf(space, id) : undefined;
    const content = rows ? { v: 1, blocks: rows.map((row) => ({ id: row.id, type: "bullet", content: [{ text: title(row.id) }] })) } : await space.content(id);
    const made = outline(title(id), isBoard(content) ? null : (content as unknown as StoredContent | null), title);
    const now = everything();
    const next = now ? copies(made, { x: now.x + now.w + 120, y: now.y }) : made;
    const all = [...board.items, ...next];
    board.change(all, { choose: [] });
    showAll(all);
  };
  const arrangeAll = (way: Direction | "outward" | "grid") => {
    const every = new Set(items.map(({ id }) => id));
    const next = way === "outward" ? outward(items) : way === "grid" ? grid(items, every) : flow(items, every, way);
    board.change(next);
    showAll(next);
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    const { key, shiftKey, altKey } = event;
    const typing = (event.target as HTMLElement).closest("textarea, input");
    const one = pickedBoxes.length === 1 && picked.length === 1 ? pickedBoxes[0] : undefined;
    if (event.nativeEvent.isComposing) return;
    const run = (job: () => void) => {
      event.preventDefault();
      event.stopPropagation();
      job();
    };
    if (typing) {
      if (key === "Escape") run(stopEditing);
      else if (key === "Tab") run(() => (stopEditing(), one?.text && !shiftKey && branch(one)));
      return;
    }
    if (event.target !== event.currentTarget) return;
    if (key === " ") return run(() => setHolding(true));
    if (key === "Escape") {
      if (tool !== "select") return run(() => setTool("select"));
      if (chosen.size) return run(() => board.choose([]));
      return;
    }
    if (mainKey(event) && !otherKey(event) && !altKey) {
      if (key.toLowerCase() === "a" && editable) run(() => board.choose(items.map(({ id }) => id)));
      else if (key.toLowerCase() === "d" && editable && chosen.size) run(duplicate);
      return;
    }
    if (commandKey(event)) return;
    if (!editable) return;
    if (key === "]" || key === "[") return run(() => chosen.size && stackTo(key === "]"));
    if (altKey) return;
    const step = shiftKey ? 24 : 4;
    const by = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, [number, number]>)[key];
    if (by) return run(() => chosen.size && board.change(moved(items, chosen, { x: by[0], y: by[1] }), { key: "nudge" }));
    if (key === "Backspace" || key === "Delete") return run(() => chosen.size && remove());
    if (key === "Enter" && picked.length === 1) return run(() => edit(picked[0]!.id));
    if (key === "Tab" && one && !shiftKey) return run(() => branch(one));
    if ((key === "F10" && shiftKey) || key === "ContextMenu") {
      const area = around(pickedBoxes);
      const seen = area && toScreen(camera!, area);
      const { left, top } = view.current!.getBoundingClientRect();
      return run(() => setPanel({ name: chosen.size ? "menu" : "blank", anchor: { x: left + (seen?.x ?? screen.w / 2), y: top + (seen ? seen.y + seen.h : screen.h / 2) } }));
    }
    const wanted = !shiftKey && TOOLS.find((each) => each.key.toLowerCase() === key.toLowerCase());
    if (wanted) run(() => setTool(wanted.id));
  };

  // Kopyalama ve yapıştırma Düzen menüsünden de gelir; WebKit, seçili yazı yoksa önce izin sorar.
  const clip = useRef<Record<"copy" | "paste", (event: ClipboardEvent) => void>>(null!);
  const pasted = useRef({ text: "", count: 0 });
  clip.current = {
    copy: (event) => {
      if (!board.chosen.size) return;
      event.preventDefault();
      const list = withArrows(board.items, board.chosen);
      event.clipboardData!.setData(CLIPBOARD, JSON.stringify(list));
      event.clipboardData!.setData("text/plain", list.flatMap(({ text }) => (text ? [text] : [])).join("\n") || " ");
      pasted.current = { text: "", count: 0 };
      if (event.type === "cut" && editable) remove();
    },
    paste: (event) => {
      if (!editable) return;
      event.preventDefault();
      const data = event.clipboardData!;
      const own = data.getData(CLIPBOARD);
      const files = [...data.files].filter(({ type }) => type.startsWith("image/"));
      const text = data.getData("text/plain").trim();
      const linked = /\s/.test(text) ? undefined : readPageLink(text)?.page;
      if (own) {
        let list: Item[] = [];
        try {
          list = readItems(JSON.parse(own));
        } catch {
          return;
        }
        // Art arda yapıştırılanlar üst üste binmez.
        pasted.current = { text: own, count: pasted.current.text === own ? pasted.current.count + 1 : 1 };
        const by = pasted.current.count * GRID;
        const made = copies(list, { x: by, y: by });
        const area = around(made.filter(isBox));
        const corner = area && toScreen(latest.current!, area);
        const hidden = corner && !overlaps(corner, { x: 0, y: 0, ...screen });
        const [to, now] = [middle(), area && center(area)];
        const shown = hidden && now ? copies(made, { x: to.x - now.x, y: to.y - now.y }) : made;
        if (shown.length) board.change([...board.items, ...shown], { choose: shown.map(({ id }) => id) });
      } else if (files.length) void addImages(files, middle());
      else if (linked && linked !== page.id && host.linkable().some(({ id }) => id === linked)) add(newBox("page", boxAround("page", middle()), { page: linked }));
      else if (text) {
        const note = newBox("note", boxAround("note", middle()), { text });
        add(note);
        fitText(new Set([note.id]), `paste:${note.id}`);
      }
    },
  };
  useEffect(() => {
    const active = () => document.activeElement === view.current;
    const allow = (event: Event) => active() && event.preventDefault();
    const copy = (event: ClipboardEvent) => active() && clip.current.copy(event);
    const paste = (event: ClipboardEvent) => active() && clip.current.paste(event);
    const before = ["beforecopy", "beforecut", "beforepaste"];
    for (const name of before) document.addEventListener(name, allow);
    document.addEventListener("copy", copy);
    document.addEventListener("cut", copy);
    document.addEventListener("paste", paste);
    return () => {
      for (const name of before) document.removeEventListener(name, allow);
      document.removeEventListener("copy", copy);
      document.removeEventListener("cut", copy);
      document.removeEventListener("paste", paste);
    };
  }, []);

  const openPanel = (name: Panel["name"]) => (event: { currentTarget: Element }) => {
    const box = event.currentTarget.getBoundingClientRect();
    setPanel({ name, anchor: { x: box.left, y: box.bottom + 6 } });
  };
  const closePanel = () => setPanel(undefined);
  const command = (id: string, icon: ReactElement, label: MessageKey, run: () => void, more: Partial<Exclude<MenuItem, "-">> = {}): MenuItem => ({ id, icon, label: t(label), run, ...more });
  const menu = (): MenuItem[] => [
    ...(picked.length === 1 && (isArrow(picked[0]!) || isWritten(picked[0]!) || picked[0]!.type === "page")
      ? [command("edit", <PencilSimple />, isArrow(picked[0]!) ? "board.editLabel" : picked[0]!.type === "page" ? "board.openPage" : "board.editText", () => edit(picked[0]!.id))]
      : []),
    command("duplicate", <Copy />, "page.duplicate", duplicate, { detail: keyText("⌘D") }),
    command("front", <Stack />, "board.front", () => stackTo(true), { detail: "]" }),
    command("back", <StackSimple />, "board.back", () => stackTo(false), { detail: "[" }),
    "-",
    command("delete", <Trash />, "board.delete", remove, { danger: true }),
  ];
  const blank = (): MenuItem[] => [
    ...(editable
      ? [
          command("note", <Note />, "board.note", () => add(newBox("note", boxAround("note", place({ clientX: panel!.anchor.x, clientY: panel!.anchor.y }))), true)),
          command("all", <SelectionAll />, "menu.selectAll", () => board.choose(items.map(({ id }) => id)), { detail: keyText("⌘A") }),
          command("outline", <TreeStructure />, "board.outline", () => setPanel({ name: "outline", anchor: panel!.anchor })),
        ]
      : []),
    command("fit", <CornersOut />, "board.fit", () => showAll()),
    command("png", <DownloadSimple />, "board.png", () => void exportImage().catch(() => host.notify(t("export.failed")))),
  ];
  const pageMenu = (run: (id: string) => void): MenuItem[] =>
    host
      .linkable()
      .filter(({ id }) => id !== page.id)
      .map(({ id, title, icon }) => ({ id, icon: <PageIcon value={icon} />, label: title || t("page.untitled"), run: () => run(id) }));
  const swap = (set: (box: Box) => Box, key?: string) => board.change(items.map((item) => (chosen.has(item.id) && isBox(item) ? set(item) : item)), { key });
  const setSize = (size: Size) => {
    swap((box) => {
      const { size: _, ...rest } = box;
      return box.type === "draw" || isWritten(box) ? { ...rest, ...(size !== "m" && { size }) } : box;
    }, "size");
    fitText(chosen, "size");
  };

  const written = pickedBoxes.filter(isWritten);
  const shaped = pickedBoxes.filter(({ type }) => SHAPES.includes(type as never));
  const area = around([...pickedBoxes, ...picked.filter(isArrow).map((arrow) => routeRect(arrowRoute(arrow, boxes, double.has(arrow.id))))]);
  const frame = area && camera && toScreen(camera, area);
  // Ekran klavyesi açılınca tahta kısalır; yazılan kutu altında kalmasın.
  useEffect(() => {
    if (!touch || !editing || !frame) return;
    const by = Math.min(frame.y + frame.h - (screen.h - 16), frame.y - 16);
    if (by > 0) setCamera((now) => now && { ...now, y: now.y - by });
    // Kutunun kendisi oynayınca değil, yazmaya başlayınca ve klavye açılınca bakılır.
  }, [touch, editing, screen.h]);
  const single = picked.length === 1 ? picked[0]! : undefined;
  const singlePath = single && isArrow(single) && camera ? arrowRoute(single, boxes, double.has(single.id)) : undefined;
  const dot = (point: Point): React.CSSProperties => ({ left: point.x * camera!.z + camera!.x, top: point.y * camera!.z + camera!.y });
  const aimed = draft && "item" in draft.to ? draft.to.item : undefined;
  const drawn = draft && route("item" in draft.from ? boxes.get(draft.from.item)! : draft.from, "item" in draft.to ? boxes.get(draft.to.item)! : draft.to);
  const cursor = holding || tool === "hand" || !editable ? (grabbing ? "grabbing" : "grab") : tool === "select" ? "default" : "crosshair";
  const line = sketch?.line && stroke(sketch.line, pen);
  const sized = pickedBoxes.filter((box) => box.type === "draw" || isWritten(box));

  return (
    <>
    <div
      ref={view}
      className="whiteboard"
      tabIndex={0}
      role="application"
      aria-label={t("board.title")}
      data-cursor={cursor}
      data-board={page.id}
      data-whole-focus
      style={camera && ({ "--grid": `${GRID * (camera.z < 0.5 ? 4 : 1) * camera.z}px`, "--grid-x": `${camera.x}px`, "--grid-y": `${camera.y}px` } as React.CSSProperties)}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
      onKeyDown={onKeyDown}
      onKeyUp={(event) => event.key === " " && setHolding(false)}
      onBlur={(event) => {
        if (event.target === event.currentTarget) setHolding(false);
        // Pencere başka uygulamaya geçince de yazma biter; yazılan zaten kayıttadır.
        else if ((event.target as HTMLElement).closest("textarea, input") && !panel) stopEditing();
      }}
      onContextMenu={(event) => {
        if ((event.target as HTMLElement).closest("textarea, input")) return;
        event.preventDefault();
        const hit = (event.target as HTMLElement).closest<HTMLElement>("[data-item]")?.dataset.item;
        if (hit && editable && !chosen.has(hit)) board.choose([hit]);
        if (!hit) board.choose([]);
        setPanel({ name: hit && editable ? "menu" : "blank", anchor: { x: event.clientX, y: event.clientY } });
      }}
      onDragOver={(event) => event.dataTransfer.types.includes("Files") && event.preventDefault()}
      onDrop={(event) => {
        const files = [...event.dataTransfer.files];
        if (!files.length) return;
        event.preventDefault();
        if (editable) void addImages(files, place(event));
      }}
    >
      {camera && (
        <div ref={world} className="board-world" style={{ transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.z})` }}>
          {items.map((item) =>
            isArrow(item) ? (
              draft?.id === item.id ? null : (
                <ArrowView
                  key={item.id}
                  arrow={item}
                  from={"item" in item.from ? boxes.get(item.from.item) : undefined}
                  to={"item" in item.to ? boxes.get(item.to.item) : undefined}
                  twin={double.has(item.id)}
                  chosen={chosen.has(item.id)}
                  editing={editing === item.id}
                  onText={write}
                  onDone={stopEditing}
                />
              )
            ) : (
              <BoxView
                key={item.id}
                box={item}
                chosen={chosen.has(item.id)}
                aimed={aimed === item.id}
                editing={editing === item.id}
                page={item.page ? space.page(item.page) : undefined}
                onText={write}
              />
            ),
          )}
          {drawn && (
            <svg className="board-draft" aria-hidden>
              <path d={curve(drawn)} />
            </svg>
          )}
          {line && <BoxView box={{ ...line, id: "sketch" }} chosen={false} aimed={false} editing={false} onText={write} />}
          {sketch?.area && <div className="board-sketch" data-type={sketch.type} style={{ transform: `translate(${sketch.area.x}px, ${sketch.area.y}px)`, width: sketch.area.w, height: sketch.area.h }} />}
        </div>
      )}
      {camera && (
        <div className="board-over">
          {guides.map(({ axis, at, from, to }) => {
            const { x, y, w, h } = toScreen(camera, axis === "x" ? { x: at, y: from, w: 0, h: to - from } : { x: from, y: at, w: to - from, h: 0 });
            return <i key={`${axis}${at}`} className="board-guide" style={{ left: x, top: y, width: w || 1, height: h || 1 }} />;
          })}
          {marquee && (
            <i
              className="board-marquee"
              style={(({ x, y, w, h }) => ({ left: x, top: y, width: w, height: h }))(toScreen(camera, marquee))}
            />
          )}
          {frame && pickedBoxes.length > 0 && !(single && editing) && <i className="board-frame" style={{ left: frame.x, top: frame.y, width: frame.w, height: frame.h }} />}
          {editable && !pulling && !draft && single && isBox(single) && !editing && (
            <>
              {CORNERS.map((corner) => (
                <i
                  key={corner}
                  className="board-corner"
                  data-corner={corner}
                  style={dot({ x: corner.endsWith("w") ? single.x : single.x + single.w, y: corner.startsWith("n") ? single.y : single.y + single.h })}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (event.button === 0) resize(event, single, corner);
                  }}
                />
              ))}
              {SIDES.map((side: Side) => (
                <i
                  key={side}
                  className="board-dot"
                  data-side={side}
                  title={t("board.connect")}
                  style={dot(sidePoint(single, side))}
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    if (event.button === 0) connect(event, single.id);
                  }}
                />
              ))}
            </>
          )}
          {editable && !draft && !editing && single && isArrow(single) && singlePath &&
            (["from", "to"] as const).map((side) => (
              <i
                key={side}
                className="board-end"
                title={t("board.moveEnd")}
                style={dot(singlePath[side])}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  if (event.button === 0) moveEnd(event, single, side);
                }}
              />
            ))}
          {editable && frame && !pulling && !draft && !marquee && !editing && (
            <div
              className="board-bar board-pick"
              role="toolbar"
              aria-label={t("board.selection")}
              style={{
                left: Math.max(150, Math.min(screen.w - 150, frame.x + frame.w / 2)),
                top: frame.y > 128 ? frame.y - 72 : Math.min(screen.h - 130, Math.max(66, frame.y + frame.h + 28)),
              }}
              onPointerDown={(event) => event.stopPropagation()}
              onDoubleClick={(event) => event.stopPropagation()}
            >
              {picked.some(({ type }) => type !== "image") && <BarButton label={t("board.color")} onClick={openPanel("color")} icon={<Palette />} />}
              {sized.length > 0 && <BarButton label={t(written.length ? "board.size" : "board.thickness")} onClick={openPanel("size")} icon={written.length ? <TextAa /> : <LineSegment />} />}
              {shaped.length > 0 && <BarButton label={t("board.shape")} onClick={openPanel("shape")} icon={<Shapes />} />}
              {single && isArrow(single) && <BarButton label={t("board.editLabel")} onClick={() => edit(single.id)} icon={<PencilSimple />} />}
              {touch && single && !isArrow(single) && isWritten(single) && <BarButton label={t("board.editText")} onClick={() => edit(single.id)} icon={<PencilSimple />} />}
              {pickedBoxes.length > 1 && <BarButton label={t("board.arrange")} onClick={openPanel("arrange")} icon={<AlignLeftSimple />} />}
              <BarButton label={t("board.layers")} onClick={openPanel("layers")} icon={<Stack />} />
              <BarButton label={t("board.delete")} onClick={remove} icon={<Trash />} />
              {touch && <BarButton label={t("board.more")} onClick={openPanel("menu")} icon={<DotsThree weight="bold" />} />}
            </div>
          )}
        </div>
      )}
      {camera && !items.length && !sketch && (
        <div className="board-empty">
          <h2>{t("board.empty")}</h2>
          <p>{t(editable ? "board.emptyHelp" : "board.emptyLocked")}</p>
          {editable && (
            <button type="button" className="button" onPointerDown={(event) => event.stopPropagation()} onClick={openPanel("outline")}>
              <TreeStructure aria-hidden />
              {t("board.outline")}
            </button>
          )}
        </div>
      )}
      <div className="board-feet" onPointerDown={(event) => event.stopPropagation()} onDoubleClick={(event) => event.stopPropagation()}>
        {editable && tool === "draw" && (
          <div className="board-bar board-pens" role="toolbar" aria-label={t("board.pen")}>
            {[undefined, ...TAG_COLORS].map((color) => {
              const name = t(color ? `color.${color}` : "color.none");
              return <button key={color ?? "none"} type="button" className="board-pen" data-fill={color} aria-label={name} title={name} aria-pressed={pen.color === color} onClick={() => setPen((now) => ({ ...now, color }))} />;
            })}
            <hr />
            {SIZES.map((size) => (
              <BarButton key={size} label={t(`board.thickness.${size}`)} pressed={(pen.size ?? "m") === size} icon={<i className="board-thick" data-size={size} />} onClick={() => setPen((now) => ({ ...now, size: size === "m" ? undefined : size }))} />
            ))}
          </div>
        )}
        {editable && (
          <div className="board-bar" role="toolbar" aria-label={t("board.tools")}>
            {TOOLS.map(({ id, key, icon }) => (
              <BarButton key={id} label={`${t(`board.${id}`)} (${key})`} pressed={tool === id} icon={icon} onClick={() => (setTool(id), view.current!.focus({ preventScroll: true }))} />
            ))}
            <hr />
            <BarButton label={t("board.page")} icon={<FileText />} onClick={openPanel("page")} />
            <BarButton label={t("board.image")} icon={<ImageIcon />} onClick={() => void chooseFiles(IMAGES).then((files) => addImages(files, middle()))} />
            <hr />
            {host.assistant && <BarButton label={t("board.askDraw")} icon={<Plant />} onClick={() => host.assistant!.ask(undefined, `${t("board.drawOpening")} `)} />}
            <BarButton label={t("board.arrangeAll")} icon={<MagicWand />} disabled={items.length < 2} onClick={openPanel("all")} />
          </div>
        )}
        <div className="board-bar" role="toolbar" aria-label={t("board.view")}>
          {editable && (
            <>
              <BarButton label={t("action.undo")} icon={<ArrowCounterClockwise />} disabled={!board.canUndo} onClick={() => board.undo()} />
              <BarButton label={t("action.redo")} icon={<ArrowClockwise />} disabled={!board.canRedo} onClick={() => board.redo()} />
              <hr />
            </>
          )}
          <BarButton label={t("action.zoomOut")} icon={<Minus />} onClick={() => zoomBy(1 / ZOOM_STEP)} />
          <button type="button" className="board-zoom" title={t("board.actual")} onClick={() => zoomBy(1 / camera!.z)}>
            {Math.round((camera?.z ?? 1) * 100)}%
          </button>
          <BarButton label={t("action.zoomIn")} icon={<Plus />} onClick={() => zoomBy(ZOOM_STEP)} />
          <BarButton label={t("board.fit")} icon={<CornersOut />} disabled={!items.length} onClick={() => showAll()} />
          <BarButton label={t("board.png")} icon={<DownloadSimple />} disabled={!items.length} onClick={() => void exportImage().catch(() => host.notify(t("export.failed")))} />
        </div>
      </div>
    </div>
      {/* Pencereler tahtanın dışındadır; yoksa içlerindeki tıklama tahtaya da gider ve seçimi kaldırır. */}
      {panel?.name === "menu" && <Menu label={t("board.selection")} items={menu()} anchor={panel.anchor} onClose={closePanel} />}
      {panel?.name === "blank" && <Menu label={t("board.title")} items={blank()} anchor={panel.anchor} onClose={closePanel} />}
      {panel?.name === "layers" && <Menu label={t("board.layers")} items={menu().filter((item) => item !== "-" && ["front", "back"].includes(item.id))} anchor={panel.anchor} onClose={closePanel} />}
      {panel?.name === "size" && (
        <Menu
          label={t("board.size")}
          anchor={panel.anchor}
          items={SIZES.map((size) => ({ id: size, label: t(`board.size.${size}`), checked: sized.every((box) => (box.size ?? "m") === size), run: () => setSize(size) }))}
          onClose={closePanel}
        />
      )}
      {panel?.name === "shape" && (
        <Menu
          label={t("board.shape")}
          anchor={panel.anchor}
          items={SHAPES.map((shape) => ({
            id: shape,
            icon: TOOLS.find(({ id }) => id === shape)!.icon,
            label: t(`board.${shape}`),
            checked: shaped.every(({ type }) => type === shape),
            run: () => swap((box) => (SHAPES.includes(box.type as never) ? { ...box, type: shape } : box)),
          }))}
          onClose={closePanel}
        />
      )}
      {panel?.name === "arrange" && (
        <Menu
          label={t("board.arrange")}
          anchor={panel.anchor}
          items={[
            ...ALIGNS.map((to) => command(to, ALIGN_ICONS[to], `board.align.${to}`, () => board.change(align(items, chosen, to)))),
            "-",
            command("grid", <GridFour />, "board.grid", () => board.change(grid(items, chosen))),
            command("flow", <FlowArrow />, "board.flow", () => board.change(flow(items, chosen, "right"))),
          ]}
          onClose={closePanel}
        />
      )}
      {panel?.name === "all" && (
        <Menu
          label={t("board.arrangeAll")}
          anchor={panel.anchor}
          items={[
            ...DIRECTIONS.map((direction) => command(direction, DIRECTION_ICONS[direction], `board.flow.${direction}`, () => arrangeAll(direction))),
            command("outward", <ArrowsOutLineHorizontal />, "board.outward", () => arrangeAll("outward")),
            command("grid", <GridFour />, "board.grid", () => arrangeAll("grid")),
          ]}
          onClose={closePanel}
        />
      )}
      {(panel?.name === "page" || panel?.name === "outline") && (
        <Menu
          key={panel.name}
          searchable
          label={t(panel.name === "page" ? "board.page" : "board.outline")}
          anchor={panel.anchor}
          items={pageMenu((id) => (panel.name === "page" ? add(newBox("page", boxAround("page", middle()), { page: id })) : void fromPage(id).catch(() => host.notify(t("board.outlineFailed")))))}
          onClose={closePanel}
        />
      )}
      {panel?.name === "color" && (
        <Popover label={t("board.color")} anchor={panel.anchor} onClose={closePanel}>
          <div className="board-colors">
            {[undefined, ...TAG_COLORS].map((color) => {
              const name = t(color ? `color.${color}` : "color.none");
              return (
                <button
                  key={color ?? "none"}
                  type="button"
                  className="button-color"
                  data-fill={color}
                  aria-label={name}
                  title={name}
                  aria-pressed={picked.every((item) => item.color === color)}
                  onClick={() => {
                    paint(color);
                    closePanel();
                  }}
                />
              );
            })}
          </div>
        </Popover>
      )}
    </>
  );
}

function BarButton({ label, icon, pressed, disabled, onClick }: { label: string; icon: ReactElement; pressed?: boolean; disabled?: boolean; onClick: (event: React.MouseEvent<HTMLButtonElement>) => void }) {
  return (
    <button type="button" className="icon-button" aria-label={label} title={label} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      {icon}
    </button>
  );
}
