import { ArrowSquareOut, ArrowUUpLeft, GitBranch, PencilSimple, Plus, SquareSplitHorizontal } from "@phosphor-icons/react";
import { type ComponentProps, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type Ref, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react";
import { commandKey } from "../actions/modifier";
import { type Camera, toWorld, zoomAt } from "../board/camera";
import { useTranslate } from "../i18n";
import type { PreviewCard } from "../shell/LinkPreview";
import { PreviewCard as Preview, WAIT_MS } from "../shell/LinkPreview";
import { fileUrl } from "../store/backend";
import { loadImage } from "../ui/useFile";
import type { TagColor } from "../store/look";
import type { Json } from "../store/types";
import { PAGE_ICONS, readIcon } from "../ui/icons";
import { PageIcon } from "../ui/PageIcon";
import { followPinch } from "../ui/pinch";
import { useTyping } from "../ui/typing";
import { PLAIN_TYPING } from "../ui/plain";
import { arrowStep, blockOf, boundsOf, type Branch, DRAFT, firstOf, firstOpen, growTree, nudge, pathTo, type Place, placeAt, placeFor, type Places, placeTree, ROOT, shifted, sideAt, type Source, type Spot } from "./branches";
import { type Colors, DISC, type Drag, fiddleOf, fontSize, forgetWidths, forkOf, Labels, type Now, Painter, pickColors, readColors, type Scene, textInset } from "./paint";

/** Haritadan ayrılıp dönünce her şey bırakıldığı gibi bulunur. */
export interface Memory {
  open?: Set<string>;
  shown: Map<string, number>;
  sides: Map<string, Map<string, 1 | -1>>;
  colors: Map<string, TagColor>;
  camera?: Camera;
  scope: string;
  /** Dalların açılışı bir kez gösterilir. */
  met: boolean;
}
export const newMemory = (): Memory => ({ shown: new Map(), sides: new Map(), colors: new Map(), scope: ROOT, met: false });

export interface Handle {
  fit: () => void;
  zoom: (factor: number) => void;
  /** Sayfayı, üstündeki dalları açarak gösterir. */
  reveal: (id: string) => void;
  choose: (id: string) => void;
  /** Görünen düzende oynatılmış ne varsa eski yerine döndürür. */
  reset: () => void;
  /** Açık dalların tamamını ayrı bir yüzeye çizer. */
  picture: () => { canvas: HTMLCanvasElement; pages: number };
}

export interface Acts {
  open?: (id: string) => void;
  beside?: (id: string) => void;
  /** Yeni sayfanın kimliğini verir. */
  add: (parent: string, index: number, title: string) => string | undefined;
  canAdd: (parent: string) => boolean;
  rename?: (id: string, title: string) => void;
  canRename?: (id: string) => boolean;
  canCarry: (id: string) => boolean;
  canDrop: (id: string, over: string) => boolean;
  carry: (id: string, over: string) => void;
  /** ⌥ ve oklarla sıra değiştirme. */
  shift?: (id: string, key: string) => boolean;
  /** Oynatılan maddelerin yerini saklar; `undefined` olan eski yerine döner. */
  place?: (layout: string, places: ReadonlyMap<string, Place | undefined>, how: "drag" | "touch" | "keys" | "reset") => void;
  /** Dal açıldı ya da kapandı; anlatım bunu izler. */
  turned?: (id: string, open: boolean) => void;
  preview?: (id: string) => Promise<Omit<ComponentProps<typeof PreviewCard>, "box"> | undefined>;
}

interface Props {
  ref?: Ref<Handle>;
  source: Source;
  name: string;
  pageOf: (id: string) => { title: string; icon: Json } | undefined;
  parentOf: (id: string) => string | undefined;
  links: readonly (readonly [string, string])[];
  /** Aramada bulunanlar; öbürleri soluklaşır. */
  found?: ReadonlySet<string>;
  memory: Memory;
  acts: Acts;
  /** Düzenin adına göre elle oynatılmış maddeler. */
  placesOf?: (layout: string) => Places | undefined;
  /** Görünen düzende oynatılmış madde var mı? */
  onArranged?: (arranged: boolean) => void;
  label: string;
  /** Anlatımdaki küçük örnek: tekerlek ve düğmeler onda çalışmaz. */
  small?: boolean;
  sprout?: boolean;
  children?: ReactNode;
}

const PULL = 5;
/** Klavyeyle bir basışta oynatılan. */
const STEP = 20;
const HOLD_MS = 340;
const NARROW = 640;
const EDGE = 44;
const TURN_MS = 460;
const GROW_MS = 620;
const out = (t: number) => 1 - (1 - t) ** 3;
const soft = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
const part = (from: number, to: number, t: number) => from + (to - from) * t;
export const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.motion === "off";

interface Move {
  branch: Branch;
  x: [number, number];
  y: [number, number];
  grown: [number, number];
  wait: number;
}
interface Motion {
  start: number;
  long: number;
  total: number;
  moves: Move[];
  /** Ekranda yeri korunan dal; açılınca gözün altından kaymaz. */
  hold?: { branch: Branch; from: { x: number; y: number }; to: { x: number; y: number }; z: [number, number] };
}
interface Glide {
  start: number;
  long: number;
  from: Camera;
  to: Camera;
}
type Hit = { branch: Branch; knob: boolean };
type Draft = { parent: string; index: number };

export function BranchView({ ref, source, name, pageOf, parentOf, links, found, memory, acts, placesOf, onArranged, label, small = false, sprout = false, children }: Props) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const tools = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const inks = useRef<HTMLDivElement>(null);
  const ghost = useRef<HTMLDivElement>(null);
  const [screen, setScreen] = useState<{ w: number; h: number }>();
  const [colors, setColors] = useState<Colors>();
  const [icons, setIcons] = useState<ReadonlyMap<string, Path2D>>(new Map());
  const [pictures, setPictures] = useState<ReadonlyMap<string, HTMLImageElement>>(new Map());
  const [turn, setTurn] = useState(0);
  const [picked, setPicked] = useState<string>();
  const [cursor, setCursor] = useState<string>();
  const [draft, setDraft] = useState<Draft>();
  const [renaming, setRenaming] = useState<string>();
  const [carried, setCarried] = useState<{ id: string; over?: string; allowed: boolean; refused?: boolean }>();
  const [preview, setPreview] = useState<ComponentProps<typeof PreviewCard>>();
  const editing = draft ? DRAFT : renaming;

  const narrow = !!screen && screen.w < (small ? 480 : NARROW);
  const width = narrow ? screen!.w : 0;
  const scope = memory.scope === ROOT || pageOf(memory.scope) ? memory.scope : ROOT;
  /** Dar ekranın ve tek dalın düzeni ayrıdır; birinde oynatmak öbürünü bozmaz. */
  const layout = narrow ? `narrow ${scope}` : scope;
  const places = placesOf?.(layout);
  const redraw = () => setTurn((now) => now + 1);

  // Defterin ilk hâlinde ekrana sığan düzeyler açıktır.
  if (screen && !memory.open) memory.open = firstOpen(source, ROOT, narrow ? 24 : Math.max(24, ((screen.h - 150) / 30 / 0.62) * 2));

  const labels = useMemo(() => {
    if (!colors || !screen) return undefined;
    return new Labels(
      colors,
      ({ id, kind, inside }) => {
        if (kind === "root") return { text: id === ROOT ? name : pageOf(id)?.title || t("page.untitled") };
        if (kind === "more") return { text: t("map.more", { count: String(inside) }) };
        if (kind === "sprout") return { text: t(source.children(ROOT).length ? "map.addBranch" : "map.firstBranch") };
        if (kind === "draft") return { text: "", plain: true };
        const page = pageOf(id);
        return { text: page?.title || t("page.untitled"), icon: readIcon(page?.icon ?? null), plain: (page?.icon ?? null) === null };
      },
      narrow,
      width,
    );
  }, [colors, !screen, narrow, width, source, name, pageOf, t]);

  const built = useMemo(() => {
    if (!labels || !memory.open) return undefined;
    const list = growTree(source, { root: scope, open: memory.open, shown: memory.shown, draft, sprout: sprout && scope === ROOT });
    let sides = memory.sides.get(scope);
    if (!sides) memory.sides.set(scope, (sides = new Map()));
    placeTree(list, labels.size, { narrow, sides, places, width });
    pickColors(
      list[0]!.kids.flatMap(({ id, kind }) => {
        const icon = kind === "page" ? readIcon(pageOf(id)?.icon ?? null) : undefined;
        return kind === "page" ? [{ id, ...(icon && "name" in icon && { color: icon.color }) }] : [];
      }),
      memory.colors,
    );
    return { list, byId: new Map(list.map((branch) => [branch.id, branch])) };
  }, [labels, source, scope, draft, turn, sprout, places]);

  const arranged = useMemo(() => !!places?.size && !!built?.list.some((branch) => placeFor(places, branch)), [built, places]);
  useEffect(() => onArranged?.(arranged), [arranged]);

  const shownLinks = useMemo(() => {
    if (!built) return [];
    /** Kapalı dalın içindeki sayfayı, görünen en yakın üstü gösterir. */
    const seen = (id: string) => {
      for (let at: string | undefined = id; at !== undefined && at !== ROOT; at = parentOf(at)) {
        const branch = built.byId.get(at);
        if (branch) return branch;
      }
      return undefined;
    };
    const pairs = new Map<string, [Branch, Branch]>();
    for (const [from, to] of links) {
      const [a, b] = [seen(from), seen(to)];
      if (!a || !b || a === b || a.parent === b || b.parent === a || !a.depth || !b.depth) continue;
      if (!pairs.has(`${b.id} ${a.id}`)) pairs.set(`${a.id} ${b.id}`, [a, b]);
    }
    return [...pairs.values()];
  }, [built, links]);

  const lit = useMemo(() => {
    if (!found || !built) return undefined;
    const ids = new Set<string>([scope]);
    for (const id of found) for (let at: string | undefined = id; at !== undefined; at = parentOf(at)) {
      if (!built.byId.has(at)) continue;
      ids.add(at);
      break;
    }
    return ids;
  }, [found, built]);

  const work = useRef({
    camera: memory.camera,
    follow: !memory.camera,
    list: [] as Branch[],
    byId: new Map<string, Branch>(),
    gone: [] as Branch[],
    scene: undefined as Scene | undefined,
    motion: undefined as Motion | undefined,
    glide: undefined as Glide | undefined,
    slide: undefined as { x: number; y: number; at: number } | undefined,
    over: undefined as Hit | undefined,
    drag: undefined as Drag | undefined,
    pointer: { x: 0, y: 0 },
    keys: false,
    /** Bir sonraki yerleşimde ekrana getirilecek dal. */
    show: undefined as { id: string; whole?: boolean; center?: boolean } | undefined,
    bounds: { x: 0, y: 0, w: 1, h: 1 },
  }).current;
  const wake = useRef(() => {});

  const inset = narrow && !small ? { top: 66, bottom: picked === undefined ? 132 : 172, side: 16 } : small ? { top: 34, bottom: 26, side: 26 } : { top: 70, bottom: 92, side: 44 };
  /** `whole` değilse yazılar okunmaz olacak kadar uzaklaşılmaz; sığmayan harita kökünden başlar. */
  const fitted = (whole = false): Camera => {
    const { x, y, w, h } = work.bounds;
    if (narrow && !small) return { x: inset.side - x, y: inset.top - y, z: 1 };
    const z = Math.max(0.06, Math.min(small ? 1 : 1.25, (screen!.w - 2 * inset.side) / w, (screen!.h - inset.top - inset.bottom) / h));
    if (!whole && !small && z < 0.5) return { x: screen!.w / 2 - Math.max(x + (screen!.w / 2 - inset.side) / 0.62, Math.min(x + w - (screen!.w / 2 - inset.side) / 0.62, 0)) * 0.62, y: (screen!.h + inset.top - inset.bottom) / 2, z: 0.62 };
    return { x: screen!.w / 2 - (x + w / 2) * z, y: (screen!.h + inset.top - inset.bottom) / 2 - (y + h / 2) * z, z };
  };
  /** Harita bütünüyle ekranın dışına itilemez. */
  const clamp = (camera: Camera): Camera => {
    const { x, y, w, h } = work.bounds;
    const { z } = camera;
    const axis = (at: number, from: number, long: number, size: number, before: number, after: number, start: boolean) => {
      const [low, high] = start ? [size - after - (from + long) * z, before - from * z] : [160 - (from + long) * z, size - 160 - from * z];
      return low > high ? (start ? high : (low + high) / 2) : Math.max(low, Math.min(high, at));
    };
    return { x: axis(camera.x, x, w, screen!.w, inset.side, inset.side, narrow), y: axis(camera.y, y, h, screen!.h, inset.top, inset.bottom, narrow), z };
  };
  const latest = useRef({ clamp, fitted, lit, picked, cursor, editing, screen, small, narrow });
  latest.current = { clamp, fitted, lit, picked, cursor, editing, screen, small, narrow };

  const fly = (to: Camera, long = 420) => {
    work.slide = undefined;
    if (!work.camera || calm()) work.camera = to;
    else work.glide = { start: performance.now(), long, from: work.camera, to };
    wake.current();
  };

  // Ekran boyu, renkler ve yazı tipleri
  useLayoutEffect(() => {
    const element = box.current!;
    const measure = () => {
      const { clientWidth: w, clientHeight: h } = element;
      if (w && h) setScreen((now) => (now?.w === w && now.h === h ? now : { w, h }));
    };
    const read = () => {
      forgetWidths();
      setColors(readColors(element));
    };
    measure();
    read();
    const sizes = new ResizeObserver(measure);
    sizes.observe(element);
    const looks = new MutationObserver(read);
    looks.observe(document.documentElement, { attributes: true, attributeFilter: ["data-mode", "data-style", "data-paper", "style"] });
    let current = true;
    void document.fonts?.ready.then(() => current && read());
    return () => {
      current = false;
      sizes.disconnect();
      looks.disconnect();
    };
  }, []);

  // Yeni yerleşim: her dal eski yerinden yenisine gider, yeni dallar kıvrılarak açılır.
  useLayoutEffect(() => {
    if (!built || !labels || !screen) return;
    // Madde eldeyken harita yenilenirse elde tutulan eskimiştir.
    if (work.drag) dropWork.current?.();
    const before = work.byId;
    const { list, byId } = built;
    work.bounds = boundsOf(list);
    // Yazı tipi ya da boy açılış sürerken gelirse açılış baştan başlamaz, kaldığı yerden yeni yerlere sürer.
    const intro = !memory.met && !work.show;
    const begun = intro && work.motion ? work.motion.start : performance.now();
    const quiet = calm();
    const moves: Move[] = [];
    const reused = before.size > 0;
    const oldRoot = work.list[0]?.id;
    const scoped = reused && oldRoot !== list[0]!.id;
    let order = 0;
    for (const branch of list) {
      const old = scoped || intro ? undefined : before.get(branch.id);
      const parent = branch.parent && !scoped && !intro ? before.get(branch.parent.id) : undefined;
      if (old) moves.push({ branch, x: [old.cx, branch.x], y: [old.cy, branch.y], grown: [old.grown, 1], wait: 0 });
      else if (!reused && !intro) moves.push({ branch, x: [branch.x, branch.x], y: [branch.y, branch.y], grown: [1, 1], wait: 0 });
      else {
        const x = parent ? parent.cx + branch.x - branch.parent!.x : branch.x;
        const y = parent ? parent.cy + branch.y - branch.parent!.y : branch.y;
        const wait = !branch.depth ? 0 : intro || scoped ? (branch.depth - 1) * 260 + Math.min(260, order++ * 9) : Math.min(180, (branch.place - 1) * 16);
        moves.push({ branch, x: [x, branch.x], y: [y, branch.y], grown: [branch.kind === "draft" ? 1 : 0, 1], wait });
      }
    }
    // Kapanan dallar üstlerinin içine çekilir.
    work.gone = [];
    if (reused && !scoped && !quiet) {
      for (const branch of work.list) {
        if (byId.has(branch.id) || branch.kind === "draft") continue;
        const parent = branch.parent && byId.get(branch.parent.id);
        if (parent) branch.parent = parent;
        const [dx, dy] = parent ? [parent.x - parent.cx, parent.y - parent.cy] : [0, 0];
        work.gone.push(branch);
        moves.push({ branch, x: [branch.cx, branch.cx + dx], y: [branch.cy, branch.cy + dy], grown: [branch.grown, 0], wait: 0 });
      }
    }
    const show = small ? undefined : work.show;
    work.show = undefined;
    work.list = list;
    work.byId = byId;
    const previous = work.camera;
    if (!previous || work.follow || small || (!reused && !memory.camera) || scoped) {
      if (scoped || !previous || intro) work.camera = fitted();
      else fly(fitted());
    }
    let hold: Motion["hold"];
    const shown = show && byId.get(show.id);
    if (shown && work.camera && !scoped) {
      const camera = work.camera;
      const old = before.get(shown.id);
      const from = old ? { x: camera.x + old.cx * camera.z, y: camera.y + old.cy * camera.z } : { x: camera.x + shown.x * camera.z, y: camera.y + shown.y * camera.z };
      const area = boundsOf(show.whole ? list.filter((each) => each === shown || insideOf(each, shown)) : [shown]);
      const free = { w: screen.w - 2 * inset.side, h: screen.h - inset.top - inset.bottom };
      let z = narrow ? camera.z : Math.max(Math.min(camera.z, 0.62), Math.min(camera.z, free.w / area.w, free.h / area.h));
      if (show.center && !narrow) z = Math.max(z, 0.92);
      const to = show.center
        ? { x: screen.w / 2 - (shown.w / 2) * z, y: (screen.h + inset.top - inset.bottom) / 2 }
        : { ...from };
      // Açılan dal ekrana sığacak kadar kaydırılır, fazlası değil.
      const nudge = (at: number, start: number, long: number, low: number, high: number) => (long * z > high - low ? (show.center ? 0 : low - (at + start * z)) : Math.max(0, low - (at + start * z)) + Math.min(0, high - (at + (start + long) * z)));
      if (narrow) to.x = inset.side + (shown.x - work.bounds.x) * z;
      else to.x += nudge(to.x, area.x - shown.x, area.w, inset.side, screen.w - inset.side);
      const tall = area.h * z > free.h;
      to.y += tall && !narrow ? 0 : nudge(to.y, area.y - shown.y, area.h, inset.top, screen.h - inset.bottom);
      const wanted = clamp({ x: to.x - shown.x * z, y: to.y - shown.y * z, z });
      hold = { branch: shown, from, to: { x: wanted.x + shown.x * z, y: wanted.y + shown.y * z }, z: [camera.z, z] };
      work.glide = work.slide = undefined;
      work.follow = false;
    }
    if (!intro || quiet) memory.met = true;
    for (const { branch, x, y, grown } of moves) Object.assign(branch, { cx: x[0], cy: y[0], grown: grown[0] });
    const long = intro || scoped ? GROW_MS : TURN_MS;
    work.motion = { start: begun, long, total: long + Math.max(0, ...moves.map(({ wait }) => wait)), moves, hold };
    if (quiet) work.motion.total = 0;
    wake.current();
  }, [built]);
  useEffect(() => {
    if (!work.camera || !screen) return;
    if (work.follow) work.camera = fitted();
    else work.camera = clamp(work.camera);
    wake.current();
  }, [screen]);

  // Çizim: yalnız bir şey değişirken kare istenir.
  useEffect(() => {
    if (!labels || !built) return;
    work.scene = { list: built.list, gone: [], labels, narrow, links: shownLinks, icons, pictures, moving: false, arranged, colorOf: colorOf(memory.colors) };
    wake.current();
  }, [labels, built, shownLinks, icons, pictures, arranged]);
  useEffect(() => wake.current(), [picked, cursor, lit, editing]);

  useEffect(() => {
    const surface = canvas.current!;
    const pen = surface.getContext("2d");
    if (!pen) return;
    const painter = new Painter();
    let frame = 0;
    const tick = () => {
      frame = 0;
      const time = performance.now();
      const { scene, motion, glide, slide } = work;
      const { screen, picked, cursor, editing, lit } = latest.current;
      if (!scene || !screen || !work.camera) return;
      let busy = false;
      if (motion) {
        const since = time - motion.start;
        const done = since >= motion.total;
        for (const { branch, x, y, grown, wait } of motion.moves) {
          const at = done ? 1 : soft(Math.min(1, since / motion.long));
          branch.cx = part(x[0], x[1], at);
          branch.cy = part(y[0], y[1], at);
          branch.grown = done ? grown[1] : part(grown[0], grown[1], out(Math.max(0, Math.min(1, (since - wait) / motion.long))));
        }
        const { hold } = motion;
        if (hold) {
          const at = done ? 1 : soft(Math.min(1, since / motion.long));
          const z = part(hold.z[0], hold.z[1], at);
          work.camera = { x: part(hold.from.x, hold.to.x, at) - hold.branch.cx * z, y: part(hold.from.y, hold.to.y, at) - hold.branch.cy * z, z };
        }
        if (done) {
          memory.met = true;
          work.motion = undefined;
          work.gone = [];
        } else busy = true;
      }
      if (glide) {
        const at = Math.min(1, (time - glide.start) / glide.long);
        const e = soft(at);
        // Yakınlaşırken ekranın ortası yerinde kalsın diye boy oranla değişir.
        const z = glide.from.z * (glide.to.z / glide.from.z) ** e;
        const k = glide.to.z === glide.from.z ? e : (z - glide.from.z) / (glide.to.z - glide.from.z);
        work.camera = { x: part(glide.from.x, glide.to.x, k), y: part(glide.from.y, glide.to.y, k), z };
        if (at < 1) busy = true;
        else work.glide = undefined;
      }
      if (slide) {
        const gap = Math.min(40, time - slide.at);
        work.camera = latest.current.clamp({ ...work.camera, x: work.camera.x + slide.x * gap, y: work.camera.y + slide.y * gap });
        const slow = Math.exp(-gap / 320);
        Object.assign(slide, { x: slide.x * slow, y: slide.y * slow, at: time });
        if (Math.hypot(slide.x, slide.y) > 0.02) busy = true;
        else work.slide = undefined;
      }
      if (work.drag) busy = edgePan(screen) || busy;
      const scale = devicePixelRatio || 1;
      const { w, h } = screen;
      if (surface.width !== Math.round(w * scale) || surface.height !== Math.round(h * scale)) {
        surface.width = Math.round(w * scale);
        surface.height = Math.round(h * scale);
      }
      memory.camera = work.camera;
      const now: Now = { camera: work.camera, size: { w, h }, scale, picked, lit, editing, over: work.over?.branch, overKnob: work.over?.knob, drag: work.drag, focus: work.keys && tree.current?.contains(document.activeElement) ? cursor : undefined };
      const moving = !!work.motion;
      if (scene.moving !== moving || scene.gone !== work.gone) work.scene = { ...scene, moving, gone: work.gone };
      painter.paint(pen, work.scene!, now);
      settle();
      if (busy) wake.current();
    };
    /** Seçilenin araçları, yazı alanı ve ekran okuyucunun durduğu öğe dalla birlikte gider. */
    const settle = () => {
      const { x, y, z } = work.camera!;
      const { screen, picked, editing, cursor, narrow, small } = latest.current;
      const bar = tools.current;
      const branch = picked === undefined ? undefined : work.byId.get(picked);
      if (bar && branch && (!narrow || small)) {
        const { offsetWidth: w, offsetHeight: h } = bar;
        const [start, end] = [x + branch.cx * z, x + (branch.cx + branch.w) * z];
        const right = branch.side > 0;
        // Ucu boş dalın araçları adının yanında durur; açık dalınkiler kökten yana kayar, alt sayfaları örtmez.
        const gap = 16 + (branch.inside ? 48 * z : 0);
        const beside = right ? end + gap : start - gap - w;
        let left = branch.depth ? (right ? end - w : start) : (start + end - w) / 2;
        let top = y + (branch.cy - branch.h / 2) * z - h - 8;
        if (branch.depth && !branch.open && beside >= 10 && beside + w <= screen!.w - 10) [left, top] = [beside, y + branch.cy * z - h / 2];
        // Kökün altındaki dala gövde yukarıdan gelir; araçlar boş kalan alt yanda durur.
        else if (top < 58 || (branch.depth && branch.cy > branch.parent!.cy + 1)) top = y + (branch.cy + branch.h / 2) * z + 10;
        if (top + h > screen!.h - 6) top = y + (branch.cy - branch.h / 2) * z - h - 8;
        bar.style.transform = `translate(${Math.round(Math.max(10, Math.min(screen!.w - w - 10, left)))}px, ${Math.round(top)}px)`;
      } else if (bar) bar.style.transform = "";
      const written = editing === undefined ? undefined : work.byId.get(editing);
      if (field.current && written) {
        const from = written.depth === 1 && written.side < 0 ? 0 : textInset(written);
        const wide = Math.max(170, written.w - (written.depth === 1 ? 2 * DISC : 22)) + 16;
        Object.assign(field.current.style, { width: `${wide}px`, height: `${written.h - 2}px`, transform: `translate(${x + (written.cx + from - 4) * z}px, ${y + (written.cy - written.h / 2 + 1) * z}px) scale(${z})` });
      }
      const item = cursor === undefined ? undefined : work.byId.get(cursor);
      if (tree.current && item) tree.current.style.transform = `translate(${Math.max(0, Math.min(screen!.w - 40, x + item.cx * z))}px, ${Math.max(0, Math.min(screen!.h - 30, y + (item.cy - item.h / 2) * z))}px)`;
    };
    const edgePan = ({ w, h }: { w: number; h: number }) => {
      const { x, y } = work.pointer;
      const by = { x: x < EDGE ? 9 : x > w - EDGE ? -9 : 0, y: y < EDGE + 40 ? 9 : y > h - EDGE ? -9 : 0 };
      if (!by.x && !by.y) return false;
      work.camera = latest.current.clamp({ ...work.camera!, x: work.camera!.x + by.x, y: work.camera!.y + by.y });
      follow.current?.();
      return true;
    };
    wake.current = () => {
      frame ||= requestAnimationFrame(tick);
    };
    const free = () => {
      work.follow = false;
      work.glide = work.slide = undefined;
      if (work.motion) work.motion.hold = undefined;
      quit.current();
    };
    const wheel = (event: WheelEvent) => {
      if (latest.current.small || !work.camera) return;
      event.preventDefault();
      free();
      const place = surface.getBoundingClientRect();
      const at = { x: event.clientX - place.left, y: event.clientY - place.top };
      const next = commandKey(event) ? zoomAt(work.camera, at, Math.exp(-event.deltaY * 0.01)) : { ...work.camera, x: work.camera.x - event.deltaX, y: work.camera.y - event.deltaY };
      work.camera = latest.current.clamp(next);
      wake.current();
    };
    let before = 1;
    const gesture = (event: Event) => {
      if (latest.current.small || !work.camera) return;
      event.preventDefault();
      if (fingers.touched) return;
      const { scale, clientX, clientY } = event as MouseEvent & { scale: number };
      if (event.type === "gesturestart") {
        before = 1;
        return free();
      }
      const place = surface.getBoundingClientRect();
      work.camera = latest.current.clamp(zoomAt(work.camera, { x: clientX - place.left, y: clientY - place.top }, scale / before));
      before = scale;
      wake.current();
    };
    const GESTURES = ["gesturestart", "gesturechange", "gestureend"];
    surface.addEventListener("wheel", wheel, { passive: false });
    for (const each of GESTURES) surface.addEventListener(each, gesture, { passive: false });
    const fingers = followPinch(surface, {
      start: () => dropWork.current?.(),
      move: (from, to, factor) => {
        if (latest.current.small || !work.camera) return;
        free();
        const next = zoomAt(work.camera, from, factor);
        work.camera = latest.current.clamp({ ...next, x: next.x + to.x - from.x, y: next.y + to.y - from.y });
        wake.current();
      },
    });
    wake.current();
    return () => {
      cancelAnimationFrame(frame);
      surface.removeEventListener("wheel", wheel);
      for (const each of GESTURES) surface.removeEventListener(each, gesture);
      fingers.stop();
    };
  }, []);

  // Simgelerin yolları, bir kez çizilen görünmez kopyalarından okunur.
  const wantedIcons = useMemo(() => {
    const names = new Set<string>();
    const files = new Set<string>();
    for (const { id, kind } of built?.list ?? []) {
      const icon = readIcon(kind === "page" ? (pageOf(id)?.icon ?? null) : null);
      if ("name" in icon) names.add(icon.name);
      else if ("file" in icon) files.add(icon.file);
    }
    return { names: [...names].sort(), files: [...files].sort() };
  }, [built]);
  useLayoutEffect(() => {
    const next = new Map<string, Path2D>();
    for (const svg of inks.current!.querySelectorAll<SVGElement>("[data-icon]")) next.set(svg.dataset.icon!, new Path2D([...svg.querySelectorAll("path")].map((each) => each.getAttribute("d")).join("")));
    setIcons(next);
  }, [wantedIcons.names.join()]);
  useEffect(() => {
    let current = true;
    for (const file of wantedIcons.files) {
      if (pictures.has(file)) continue;
      void loadImage(fileUrl(file), file).then((image) => image && current && setPictures((now) => new Map(now).set(file, image)));
    }
    return () => void (current = false);
  }, [wantedIcons.files.join()]);

  /* --- İşler --- */
  const branchOf = (id: string | undefined) => (id === undefined ? undefined : built?.byId.get(id));
  const focusTree = (id: string) => {
    setCursor(id);
    // Öğe daha çizilmemiş olabilir; odak bir sonraki yerleşimde verilir.
    requestAnimationFrame(() => tree.current?.querySelector<HTMLElement>(`[data-branch="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));
  };
  const choose = (id: string | undefined, seen = true) => {
    hide();
    setPicked(id);
    if (id === undefined) return;
    focusTree(id);
    if (seen) bring(id);
  };
  /** Seçilen dal ekranın dışındaysa görünecek kadar kaydırır. */
  const bring = (id: string) => {
    const branch = branchOf(id);
    const { camera } = work;
    if (!branch || !camera || !screen) return;
    const { z } = camera;
    const left = camera.x + branch.x * z;
    const top = camera.y + (branch.y - branch.h / 2) * z;
    const by = {
      x: Math.max(0, inset.side - left) + Math.min(0, screen.w - inset.side - left - branch.w * z),
      y: Math.max(0, inset.top - top) + Math.min(0, screen.h - inset.bottom - top - branch.h * z),
    };
    if (by.x || by.y) {
      work.follow = false;
      fly(clamp({ ...camera, x: camera.x + by.x, y: camera.y + by.y }), 260);
    }
  };
  const setOpen = (id: string, open: boolean) => {
    const branch = branchOf(id);
    if (!branch || branch.kind !== "page" || branch.open === open || (open && !branch.inside)) return;
    hide();
    if (open) memory.open!.add(id);
    else {
      memory.open!.delete(id);
      // Kapanan dalın içinde kalan seçim, dalın kendisine geçer.
      if (picked && insideOf(branchOf(picked), branch)) choose(id, false);
    }
    work.show = { id, whole: open };
    redraw();
    acts.turned?.(id, open);
  };
  const showMore = (branch: Branch) => {
    const parent = branch.parent!;
    const now = parent.kids.filter(({ kind }) => kind === "page").length;
    memory.shown.set(parent.id, (memory.shown.get(parent.id) ?? firstOf(parent.depth)) + 24);
    work.show = { id: parent.id };
    redraw();
    const next = source.children(parent.id)[now];
    if (next) {
      setPicked(undefined);
      focusTree(next);
    }
  };
  const enter = (id: string) => {
    memory.scope = id;
    work.follow = true;
    setPicked(undefined);
    redraw();
    focusTree(id);
  };
  const leaveScope = () => {
    const from = scope;
    memory.scope = ROOT;
    work.follow = true;
    redraw();
    setPicked(from);
    focusTree(from);
  };
  const reveal = (id: string) => {
    if (!pageOf(id)) return;
    const path = pathTo(id, parentOf);
    if (scope !== ROOT && !path.includes(scope)) memory.scope = ROOT;
    [...path, id].forEach((each: string, i, all) => {
      const child = all[i + 1];
      if (child === undefined) return;
      if (each !== ROOT) memory.open!.add(each);
      const at = source.children(each).indexOf(child);
      if (at >= (memory.shown.get(each) ?? firstOf(i))) memory.shown.set(each, at + 1);
    });
    work.show = { id, center: true };
    work.follow = false;
    setPicked(id);
    redraw();
    focusTree(id);
  };
  const startDraft = (parent: string, index = source.children(parent).length) => {
    const branch = branchOf(parent);
    if (!branch || !acts.canAdd(parent)) return;
    hide();
    if (branch.depth) memory.open!.add(parent);
    setRenaming(undefined);
    setPicked(undefined);
    work.show = { id: DRAFT };
    setDraft({ parent, index });
  };
  const addInside = (id: string) => {
    if (id === scope || branchOf(id)?.kind === "page") startDraft(id);
  };
  const addBeside = (id: string) => {
    const branch = branchOf(id);
    if (branch?.kind !== "page" || !branch.parent) return;
    startDraft(branch.parent.id, source.children(branch.parent.id).indexOf(id) + 1);
  };
  const startRename = (id: string) => {
    if (branchOf(id)?.kind !== "page" || !acts.rename || acts.canRename?.(id) === false) return;
    hide();
    bring(id);
    setRenaming(id);
  };
  /** Yazılan adı kaydeder; `next` ardından yapılacak yeni eklemedir. */
  const finish = (text: string, next?: "beside" | "inside") => {
    const title = text.trim();
    if (draft) {
      setDraft(undefined);
      if (!title) return choose(draft.parent, false);
      const id = acts.add(draft.parent, draft.index, title);
      if (!id) return;
      later.current = { id, next, index: draft.index, parent: draft.parent };
      setPicked(id);
      focusTree(id);
      return;
    }
    if (!renaming) return;
    const id = renaming;
    setRenaming(undefined);
    if (title) acts.rename?.(id, title);
    choose(id, false);
  };
  // Kutu açık kalır. Taslak kaydedilmez: sayfa ancak kutu bitince açılır, yoksa ikinci kez açılırdı.
  useTyping(() => {
    const title = field.current?.value.trim();
    if (!draft && renaming && title && title !== pageOf(renaming)?.title) acts.rename?.(renaming, title);
  });
  const later = useRef<{ id: string; next?: "beside" | "inside"; index: number; parent: string }>(undefined);
  useEffect(() => {
    const made = later.current;
    if (!made || !built?.byId.has(made.id)) return;
    later.current = undefined;
    if (made.next === "beside") startDraft(made.parent, made.index + 1);
    else if (made.next === "inside") startDraft(made.id, 0);
  }, [built]);
  // Yazı alanı dal yerine otururken odaklanır; sayfa kendiliğinden kaymasın.
  useLayoutEffect(() => {
    if (editing === undefined) return;
    field.current?.focus({ preventScroll: true });
    field.current?.select();
  }, [editing, draft?.index, draft?.parent]);

  const carry = (id: string, over: string) => {
    if (!acts.canDrop(id, over)) return;
    if (over !== ROOT) memory.open!.add(over);
    if (over === ROOT) memory.sides.get(ROOT)?.delete(id);
    // Gözün baktığı yer bırakılan daldır; harita eski yerin ardından gitmez.
    work.show = { id: over, whole: over !== ROOT };
    acts.carry(id, over);
    redraw();
    setPicked(id);
    focusTree(id);
  };

  /* --- Fare ve parmak --- */
  const waiting = useRef(0);
  const hide = () => {
    clearTimeout(waiting.current);
    setPreview(undefined);
  };
  const quit = useRef(hide);
  quit.current = hide;
  useEffect(() => () => clearTimeout(waiting.current), []);
  const moved = useRef(false);
  const dropWork = useRef<() => void>(undefined);
  const follow = useRef<() => void>(undefined);
  const local = (event: { clientX: number; clientY: number }) => {
    const place = canvas.current!.getBoundingClientRect();
    return { x: event.clientX - place.left, y: event.clientY - place.top };
  };
  const hit = (event: { clientX: number; clientY: number; pointerType?: string }, slack = event.pointerType === "touch" ? 8 : 2, held?: ReadonlySet<Branch>): Hit | undefined => {
    if (!work.camera) return undefined;
    const at = toWorld(work.camera, local(event));
    const more = slack / work.camera.z;
    let best: Hit | undefined;
    let nearest = Infinity;
    for (const branch of work.list) {
      const { cx, cy, w, h, kind, open, inside, depth } = branch;
      if (held?.has(branch) || Math.abs(at.y - cy) > h + 20) continue;
      if (kind === "page" && inside && !open) {
        const { x, y, r } = fiddleOf(branch);
        // Yanındaki sayı da açar.
        const from = branch.side > 0 ? x - r : x - r - 34;
        if (at.x >= from - more && at.x <= from + 2 * r + 34 + more && Math.abs(at.y - (y - r)) <= Math.max(r + 5, h / 2 - 1) + more / 2) return { branch, knob: true };
      } else if (depth && open && branch.kids.length && !narrow) {
        const fork = forkOf(branch);
        if (Math.hypot(at.x - fork.x, at.y - fork.y) <= 11 + more) return { branch, knob: true };
      }
      const [dx, dy] = [Math.max(0, cx - 6 - at.x, at.x - cx - w - 6), Math.max(0, Math.abs(at.y - cy) - h / 2)];
      const far = Math.hypot(dx, dy);
      // Bitişik satırların arası boş yer sayılır; madde araya da bırakılabilir.
      if (held && acts.place && (depth > 1 || narrow) && Math.abs(at.y - cy) > h * 0.3) continue;
      if (far <= more && far < nearest) [best, nearest] = [{ branch, knob: false }, far];
    }
    return best;
  };
  const hover = (event: ReactPointerEvent) => {
    if (event.pointerType === "touch") return;
    const over = hit(event);
    if (over?.branch === work.over?.branch && over?.knob === work.over?.knob) return;
    const same = over?.branch === work.over?.branch;
    work.over = over;
    canvas.current!.style.cursor = !over || (over.branch.kind === "root" && small) ? "" : "pointer";
    wake.current();
    if (same && !over?.knob) return;
    hide();
    if (!over || over.knob || over.branch.kind !== "page" || !acts.preview || over.branch.id === picked) return;
    const { branch } = over;
    waiting.current = window.setTimeout(async () => {
      const seen = await acts.preview!(branch.id);
      if (!seen || work.over?.branch !== branch || !canvas.current || !work.camera) return;
      const place = canvas.current.getBoundingClientRect();
      const { x, y, z } = work.camera;
      setPreview({ ...seen, box: { left: place.left + x + branch.cx * z, top: place.top + y + (branch.cy - branch.h / 2) * z, bottom: place.top + y + (branch.cy + branch.h / 2) * z } });
    }, WAIT_MS + 160);
  };
  const settleGhost = (touch = byTouch.current) => {
    byTouch.current = touch;
    if (ghost.current) ghost.current.style.transform = `translate(${Math.max(8, Math.min(work.pointer.x + 14, screen!.w - ghost.current.offsetWidth - 8))}px, ${work.pointer.y + (touch ? -56 : 12)}px)`;
  };
  const byTouch = useRef(false);
  // Haber, sürükleme sürerken çıkar; ilk karesinde de parmağın yanındadır.
  useLayoutEffect(() => {
    if (carried) settleGhost();
  }, [carried]);
  const press = (start: ReactPointerEvent) => {
    work.keys = false;
    hide();
    if (start.button !== 0 || !work.camera) return;
    if (editing !== undefined) field.current?.blur();
    const touch = start.pointerType === "touch";
    const from = hit(start);
    const node = from && !from.knob && from.branch.kind === "page" && (acts.place || acts.canCarry(from.branch.id)) ? from.branch : undefined;
    const begun = work.camera;
    work.glide = work.slide = undefined;
    moved.current = false;
    let last = { x: start.clientX, y: start.clientY, time: start.timeStamp };
    let speed = { x: 0, y: 0 };
    let held: Spot[] = [];
    let grip = { x: 0, y: 0 };
    let far = 0;
    const lift = () => {
      if (!node) return;
      moved.current = true;
      setPicked(undefined);
      // Süren hareket biter; dal parmağın altında kaymaz.
      if (work.motion) for (const { branch, x, y, grown } of work.motion.moves) Object.assign(branch, { cx: x[1], cy: y[1], grown: grown[1] });
      work.motion = undefined;
      work.gone = [];
      if (acts.place) work.follow = false;
      held = blockOf(work.list, node).map((branch) => ({ branch, x: branch.cx, y: branch.cy, side: branch.side }));
      grip = toWorld(work.camera!, local({ clientX: start.clientX, clientY: start.clientY }));
      work.drag = { branch: node, block: new Set(held.map(({ branch }) => branch)), x: 0, y: 0, allowed: false };
      canvas.current!.style.cursor = "grabbing";
      setCarried({ id: node.id, allowed: false });
      drag(last.x, last.y);
      if (touch) navigator.vibrate?.(12);
    };
    /** Bırakılırsa ne olacağı: içine taşınır, taşınamaz ya da olduğu yerde kalır. */
    const refused = ({ over, allowed }: Drag) => !!over && !allowed && over.id !== node!.parent?.id && (over.kind === "page" || over.kind === "root") && acts.canCarry(node!.id);
    const drag = (clientX: number, clientY: number) => {
      work.pointer = local({ clientX, clientY });
      const at = toWorld(work.camera!, work.pointer);
      const old = work.drag!;
      const by = { x: at.x - grip.x, y: at.y - grip.y };
      far = Math.max(far, Math.hypot(clientX - start.clientX, clientY - start.clientY));
      const { x, y, side } = held[0]!;
      const { cx, w } = node!.parent!;
      for (const { branch, ...spot } of shifted(held, x + by.x, y + by.y, narrow ? side : sideAt(node!, x + by.x, { x: cx, w }, node!.side))) Object.assign(branch, { cx: spot.x, cy: spot.y, side: spot.side });
      const over = hit({ clientX, clientY }, 12, old.block)?.branch;
      const allowed = !!over && over.kind !== "more" && acts.canDrop(node!.id, over.id);
      if (old.over !== over || old.allowed !== allowed) setCarried({ id: node!.id, over: over?.kind === "page" || over?.kind === "root" ? over.id : undefined, allowed, refused: refused({ ...old, over, allowed }) });
      work.drag = { ...old, ...at, over, allowed };
      settleGhost(touch);
      wake.current();
    };
    follow.current = () => work.drag && drag(last.x, last.y);
    const timer = touch && node ? window.setTimeout(lift, HOLD_MS) : 0;
    const move = (event: PointerEvent) => {
      const dx = event.clientX - start.clientX;
      const dy = event.clientY - start.clientY;
      const gap = Math.max(1, event.timeStamp - last.time);
      speed = { x: part(speed.x, (event.clientX - last.x) / gap, 0.4), y: part(speed.y, (event.clientY - last.y) / gap, 0.4) };
      last = { x: event.clientX, y: event.clientY, time: event.timeStamp };
      if (work.drag) return drag(event.clientX, event.clientY);
      if (!moved.current && Math.hypot(dx, dy) < (touch ? 9 : PULL)) return;
      clearTimeout(timer);
      if (node && !touch) return lift();
      moved.current = true;
      if (small) return;
      work.follow = false;
      if (work.motion) work.motion.hold = undefined;
      work.camera = clamp({ ...begun, x: begun.x + dx, y: begun.y + dy });
      wake.current();
    };
    const stop = (event?: PointerEvent) => {
      clearTimeout(timer);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", stop);
      removeEventListener("pointercancel", cancel);
      removeEventListener("keydown", escape, true);
      dropWork.current = follow.current = undefined;
      const { drag } = work;
      work.drag = undefined;
      setCarried(undefined);
      wake.current();
      if (drag) {
        canvas.current!.style.cursor = "";
        const spots = held.map(({ branch }) => ({ branch, x: branch.cx, y: branch.cy, side: branch.side }));
        for (const { branch, side } of held) branch.side = side;
        if (event && drag.over && drag.allowed) carry(drag.branch.id, drag.over.id);
        else if (event && acts.place && far >= (touch ? 9 : PULL) && !refused(drag)) acts.place(layout, new Map([[drag.branch.id, placeAt(work.list, spots, narrow)]]), touch ? "touch" : "drag");
        // Bırakılmayan dal eski yerine döner.
        else work.motion = { start: performance.now(), long: TURN_MS, total: calm() ? 0 : TURN_MS, moves: spots.map(({ branch, x, y }) => ({ branch, x: [x, branch.x], y: [y, branch.y], grown: [1, 1], wait: 0 })) };
        wake.current();
      } else if (event && touch && moved.current && !small && event.timeStamp - last.time < 60 && Math.hypot(speed.x, speed.y) > 0.25 && !calm()) {
        work.slide = { ...speed, at: performance.now() };
      }
    };
    const cancel = () => stop();
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || !work.drag) return;
      event.preventDefault();
      event.stopPropagation();
      stop();
    };
    // İki parmak kalkınca gelen tıklama sayfa seçmesin.
    dropWork.current = () => ((moved.current = true), stop());
    addEventListener("pointermove", move);
    addEventListener("pointerup", stop);
    addEventListener("pointercancel", cancel);
    addEventListener("keydown", escape, true);
  };
  const click = (event: { clientX: number; clientY: number; altKey: boolean; detail: number; nativeEvent: MouseEvent }) => {
    if (moved.current) return;
    const over = hit({ clientX: event.clientX, clientY: event.clientY, pointerType: (event.nativeEvent as PointerEvent).pointerType });
    if (!over) return setPicked(undefined);
    const { branch, knob } = over;
    if (branch.kind === "sprout") return startDraft(ROOT);
    if (branch.kind === "more") return showMore(branch);
    if (branch.kind === "draft") return;
    if (knob) {
      setCursor(branch.id);
      return setOpen(branch.id, !branch.open);
    }
    if (branch.kind === "page" && acts.open) {
      if (event.altKey) return acts.beside?.(branch.id);
      if (event.detail === 2) return acts.open(branch.id);
    }
    if (small && branch.inside && !branch.open) return setOpen(branch.id, true);
    choose(branch.id);
  };

  /* --- Klavye --- */
  const onKey = (event: KeyboardEvent) => {
    const branch = branchOf(cursor) ?? built?.list[0];
    if (!branch || !built) return;
    const { key } = event;
    const { id } = branch;
    work.keys = true;
    if (event.shiftKey && !event.altKey && !commandKey(event) && key.startsWith("Arrow") && acts.place) {
      event.preventDefault();
      if (branch.kind !== "page") return;
      const way = key === "ArrowUp" || key === "ArrowLeft" ? -1 : 1;
      const by = key === "ArrowLeft" || key === "ArrowRight" ? { x: way * STEP, y: 0 } : { x: 0, y: way * (narrow ? branch.h : STEP) };
      hide();
      work.follow = false;
      work.show = { id };
      acts.place(layout, new Map([[id, nudge(built.list, branch, by, narrow)]]), "keys");
      return;
    }
    if (event.altKey && key.startsWith("Arrow")) {
      event.preventDefault();
      work.show = { id };
      if (branch.kind === "page" && acts.shift?.(id, key)) redraw();
      return;
    }
    if (commandKey(event)) return;
    if (key.startsWith("Arrow") || key === "Home" || key === "End") {
      event.preventDefault();
      const step = arrowStep(built.list, id, key, narrow);
      if (!step) return wake.current();
      if ("open" in step) return setOpen(step.open, true);
      if ("close" in step) return setOpen(step.close, false);
      const { kind } = built.byId.get(step.to)!;
      if (kind === "page" || kind === "root") return choose(step.to);
      setPicked(undefined);
      focusTree(step.to);
      return bring(step.to);
    }
    if (key === "Enter") {
      if (branch.kind === "sprout") startDraft(ROOT);
      else if (branch.kind === "more") showMore(branch);
      else if (event.shiftKey) addBeside(id);
      else if (branch.kind === "page") (event.altKey ? acts.beside : acts.open)?.(id);
      else startDraft(id);
    } else if (key === " ") {
      if (branch.kind === "more") showMore(branch);
      else if (branch.kind === "sprout") startDraft(ROOT);
      else setOpen(id, !branch.open);
      // Seçim yokken Sekme tuşu haritadan çıkar; klavye burada hapsolmaz.
    } else if (key === "Tab" && !event.shiftKey && picked === id) addInside(id);
    else if (key === "F2") startRename(id);
    else if (key === "ContextMenu" || (key === "F10" && event.shiftKey)) {
      choose(id);
      requestAnimationFrame(() => tools.current?.querySelector("button")?.focus());
    } else if (key === "Escape") {
      if (preview) hide();
      else if (picked !== undefined) setPicked(undefined);
      else if (scope !== ROOT) leaveScope();
      else return;
    } else return;
    event.preventDefault();
    event.stopPropagation();
  };

  useImperativeHandle(ref, () => ({
    fit: () => {
      work.follow = true;
      fly(fitted(true));
    },
    zoom: (factor) => {
      if (!work.camera || !screen) return;
      work.follow = false;
      fly(clamp(zoomAt(work.camera, { x: screen.w / 2, y: screen.h / 2 }, factor)), 220);
    },
    reveal,
    choose,
    reset: () => {
      if (places?.size) acts.place?.(layout, new Map([...places.keys()].map((id) => [id, undefined])), "reset");
    },
    picture: () => {
      for (const branch of work.list) Object.assign(branch, { cx: branch.x, cy: branch.y, grown: 1 });
      const list = work.list.filter(({ kind }) => kind === "page" || kind === "root" || kind === "more");
      const { x, y, w, h } = boundsOf(list);
      const side = 64;
      const size = { w: Math.ceil(w + 2 * side), h: Math.ceil(h + 2 * side + 34) };
      // Telefonların tuvali yaklaşık 16 milyon noktadan büyük olamaz.
      const scale = Math.min(2, 8000 / Math.max(size.w, size.h), Math.sqrt(16e6 / (size.w * size.h)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.floor(size.w * scale);
      canvas.height = Math.floor(size.h * scale);
      const pen = canvas.getContext("2d")!;
      new Painter().paint(pen, { ...work.scene!, list, gone: [], moving: false }, { camera: { x: side - x, y: side - y, z: 1 }, size, scale, picture: true });
      sign(pen, size, scale, labels!.colors);
      return { canvas, pages: list.filter(({ kind }) => kind === "page").length };
    },
  }));
  const list = built?.list ?? [];
  const stop = branchOf(cursor)?.id ?? list[0]?.id;
  const chosen = branchOf(picked);
  const target = branchOf(editing);
  const titleOf = (branch: Branch) =>
    branch.kind === "root" && branch.id === ROOT ? name : branch.kind === "more" ? t("map.more", { count: String(branch.inside) }) : branch.kind === "sprout" ? t(source.children(ROOT).length ? "map.addBranch" : "map.firstBranch") : branch.kind === "draft" ? t("map.newName") : pageOf(branch.id)?.title || t("page.untitled");
  const carriedPage = carried && pageOf(carried.id);

  return (
    <div ref={box} className="branches" data-small={small ? "" : undefined} data-narrow={narrow ? "" : undefined}>
      <canvas
        ref={canvas}
        aria-hidden
        onPointerMove={(event) => event.buttons === 0 && hover(event)}
        onPointerLeave={() => {
          hide();
          work.over = undefined;
          wake.current();
        }}
        onPointerDown={press}
        onClick={click}
        onContextMenu={(event) => {
          event.preventDefault();
          const over = hit(event);
          if (over?.branch.kind === "page" && !work.drag) choose(over.branch.id);
        }}
      />
      <div ref={inks} hidden aria-hidden>
        {wantedIcons.names.map((each) => {
          const [Icon] = PAGE_ICONS[each]!;
          return <Icon key={each} data-icon={each} weight="bold" />;
        })}
      </div>
      {/* Çizimin ekran okuyucudaki ve klavyedeki karşılığı. */}
      <div ref={tree} className="branch-tree" role="tree" aria-label={label} aria-describedby={small ? undefined : "map-keys"} onKeyDown={onKey}>
        {list.map((branch) => (
          <div
            key={branch.id}
            role="treeitem"
            data-branch={branch.id}
            tabIndex={branch.id === stop ? 0 : -1}
            aria-level={branch.depth + 1}
            aria-posinset={branch.place}
            aria-setsize={branch.siblings}
            aria-expanded={branch.kind === "page" && branch.inside ? branch.open : undefined}
            aria-selected={branch.id === picked}
            onFocus={() => {
              setCursor(branch.id);
              wake.current();
            }}
            onBlur={() => wake.current()}
            onClick={() => (branch.kind === "page" || branch.kind === "root" ? choose(branch.id) : branch.kind === "more" ? showMore(branch) : branch.kind === "sprout" && startDraft(ROOT))}
          >
            {titleOf(branch)}
          </div>
        ))}
      </div>
      {!small && (
        <p id="map-keys" hidden>
          {t("map.keys")}
        </p>
      )}
      {scope !== ROOT && !small && (
        <button type="button" className="map-scope" onClick={leaveScope}>
          <ArrowUUpLeft aria-hidden />
          {t("map.whole")}
        </button>
      )}
      {chosen && editing === undefined && !carried && (!small || acts.canAdd(chosen.id)) && (
        <div
          ref={tools}
          className="map-tools"
          role="toolbar"
          aria-label={titleOf(chosen)}
          onKeyDown={(event) => {
            const all = [...event.currentTarget.querySelectorAll("button")];
            const at = all.indexOf(event.target as HTMLButtonElement);
            if (event.key === "Escape") focusTree(chosen.id);
            else if (event.key === "ArrowRight") all[(at + 1) % all.length]!.focus();
            else if (event.key === "ArrowLeft") all.at(at - 1)!.focus();
            else return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {chosen.kind === "page" && acts.open && (
            <button type="button" className="map-tool" aria-keyshortcuts="Enter" onClick={() => acts.open!(chosen.id)}>
              <ArrowSquareOut aria-hidden />
              {t("map.open")}
            </button>
          )}
          {acts.canAdd(chosen.id) && (
            <button type="button" className="map-tool" aria-keyshortcuts="Tab" onClick={() => addInside(chosen.id)}>
              <Plus aria-hidden />
              {t(chosen.id === ROOT ? "map.addBranch" : "map.addPage")}
            </button>
          )}
          {chosen.kind === "page" && (
            <>
              {acts.beside && !narrow && <Tool label={t("page.openBeside")} icon={<SquareSplitHorizontal />} run={() => acts.beside!(chosen.id)} />}
              {chosen.inside > 0 && !small && <Tool label={t("map.onlyThis")} icon={<GitBranch />} run={() => enter(chosen.id)} />}
              {acts.rename && <Tool label={t("map.rename")} icon={<PencilSimple />} run={() => startRename(chosen.id)} />}
            </>
          )}
        </div>
      )}
      {target && editing !== undefined && (
        <input
          key={draft ? `${draft.parent} ${draft.index}` : editing}
          ref={field}
          className="map-name"
          data-main={target.depth === 1 ? "" : undefined}
          style={{ fontSize: labels && fontSize(target, narrow) }}
          aria-label={t("map.newName")}
          placeholder={t("map.newName")}
          defaultValue={draft ? "" : pageOf(editing)?.title}
          enterKeyHint="done"
          {...PLAIN_TYPING}
          onBlur={(event) => finish(event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.nativeEvent.isComposing) return;
            const { value } = event.currentTarget;
            if (event.key === "Enter") finish(value, event.shiftKey ? "beside" : undefined);
            else if (event.key === "Tab" && !event.shiftKey) finish(value, draft ? "inside" : undefined);
            else if (event.key === "Escape") {
              const back = draft?.parent ?? renaming!;
              setDraft(undefined);
              setRenaming(undefined);
              choose(back, false);
            } else return;
            event.preventDefault();
          }}
        />
      )}
      {carried && carriedPage && (!acts.place || carried.allowed || carried.refused) && (
        <div ref={ghost} className="map-ghost" data-allowed={carried.allowed ? "" : undefined} aria-hidden>
          <span className="icon-row">
            <PageIcon value={carriedPage.icon} />
            {carriedPage.title || t("page.untitled")}
          </span>
          <small>
            {carried.allowed && carried.over
              ? carried.over === ROOT
                ? t("map.toRoot")
                : t("map.into", { title: pageOf(carried.over)?.title || t("page.untitled") })
              : carried.over && carried.over !== carried.id
                ? t("map.notHere")
                : t("map.carry")}
          </small>
        </div>
      )}
      {preview && !small && <Preview key={preview.page.id} {...preview} />}
      {children}
    </div>
  );
}

const Tool = ({ label, icon, run }: { label: string; icon: ReactNode; run: () => void }) => (
  <button type="button" className="map-tool" aria-label={label} title={label} onClick={run}>
    {icon}
  </button>
);

const insideOf = (branch: Branch | undefined, above: Branch) => {
  for (let at = branch?.parent; at; at = at.parent) if (at.id === above.id) return true;
  return false;
};

/** Bütün alt dallar ana dallarının rengindedir. */
const colorOf =
  (known: ReadonlyMap<string, TagColor>) =>
  (branch: Branch): TagColor => {
    let main = branch;
    while (main.depth > 1) main = main.parent!;
    if (main.kind === "page") return known.get(main.id) ?? "green";
    return branch.kind === "draft" ? "green" : "gray";
  };

const MARK = "M206 164V196A22 22 0 0 1 184 218H72A22 22 0 0 1 50 196V72A22 22 0 0 1 72 50H164A42 42 0 0 1 206 92V96A33 33 0 0 1 140 96A12 12 0 0 1 152 84";
/** Resmin köşesindeki küçük imza. */
function sign(pen: CanvasRenderingContext2D, size: { w: number; h: number }, scale: number, colors: Colors) {
  pen.setTransform(scale, 0, 0, scale, 0, 0);
  pen.font = colors.fonts.main.replace("{size}", "15");
  pen.textAlign = "right";
  pen.textBaseline = "middle";
  pen.fillStyle = colors.quiet;
  pen.fillText("Mindfern", size.w - 28, size.h - 28);
  const wide = pen.measureText("Mindfern").width;
  pen.translate(size.w - 28 - wide - 27, size.h - 39);
  pen.scale(20 / 256, 20 / 256);
  pen.strokeStyle = colors.ink;
  pen.lineWidth = 24;
  pen.lineCap = pen.lineJoin = "round";
  pen.stroke(new Path2D(MARK));
}
