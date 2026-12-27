import type { Camera } from "../board/camera";
import { type TagColor, TAG_COLORS } from "../store/look";
import type { PageIconValue } from "../ui/icons";
import { type Branch, INDENT, NARROW_START, ROOT } from "./branches";

type Pen = CanvasRenderingContext2D;
type Line = number[];

/** Ana dalların renk sırası; yan yana duranlar birbirinden uzak tonlardır. */
export const BRANCH_COLORS: readonly TagColor[] = ["green", "amber", "blue", "red", "teal", "purple", "orange", "pink"];

/** Ana dala renk seçer: simgesinin rengi boştaysa o, değilse sıradaki. */
export function pickColors(mains: readonly { id: string; color?: TagColor }[], known: Map<string, TagColor>) {
  const used = new Map<TagColor, number>(BRANCH_COLORS.map((color) => [color, 0]));
  for (const { id } of mains) if (known.has(id)) used.set(known.get(id)!, (used.get(known.get(id)!) ?? 0) + 1);
  for (const { id, color } of mains) {
    if (known.has(id)) continue;
    const least = Math.min(...used.values());
    const next = color && color !== "gray" && used.get(color) === least ? color : BRANCH_COLORS.find((each) => used.get(each) === least)!;
    known.set(id, next);
    used.set(next, least + 1);
  }
}

export interface Tone {
  /** Ana dal, alt dallar ve en ince dallar. */
  stems: [string, string, string];
  leaf: string;
  text: string;
  wash: string;
}
export interface Colors {
  text: string;
  quiet: string;
  paper: string;
  ink: string;
  onInk: string;
  wash: string;
  tones: Record<TagColor, Tone>;
  fonts: { root: string; main: string; page: string };
}

/** Çizim yüzeyi CSS değişkenlerini bilmez; renkleri ve yazıları hesaplanmış hâlleriyle alırız. */
export function readColors(near: HTMLElement): Colors {
  const probe = document.createElement("i");
  // Azaltılmış harekette her öğenin çok kısa bir geçişi vardır; o sürerken hep önceki renk okunur.
  probe.style.setProperty("transition", "none", "important");
  near.append(probe);
  const read = (value: string) => {
    probe.style.color = value;
    return getComputedStyle(probe).color;
  };
  const font = (family: string, weight: string) => {
    probe.style.fontFamily = `var(${family})`;
    probe.style.fontWeight = `var(${weight})`;
    const { fontFamily, fontWeight } = getComputedStyle(probe);
    return `${fontWeight || 500} {size}px ${fontFamily || "sans-serif"}`;
  };
  const tone = (color: TagColor): Tone => {
    const fill = `var(--tag-${color}-fill)`;
    return {
      stems: [read(fill), read(`color-mix(in srgb, ${fill} 88%, var(--paper))`), read(`color-mix(in srgb, ${fill} 74%, var(--paper))`)],
      leaf: read(`color-mix(in srgb, ${fill} 62%, var(--paper))`),
      text: read(`var(--tag-${color})`),
      wash: read(`color-mix(in srgb, ${fill} 17%, var(--paper))`),
    };
  };
  const colors: Colors = {
    text: read("var(--text)"),
    quiet: read("var(--text-2)"),
    paper: read("var(--paper)"),
    ink: read("var(--ink)"),
    onInk: read("var(--on-ink)"),
    wash: read("var(--wash-strong)"),
    tones: Object.fromEntries(TAG_COLORS.map((color) => [color, tone(color)])) as Record<TagColor, Tone>,
    fonts: { root: font("--font-display", "--heading-weight"), main: font("--font-display", "--heading-weight"), page: font("--font-text", "--text-weight") },
  };
  probe.remove();
  return colors;
}

export const FONT = { root: 24, main: 18.5, page: 15 };
const NARROW_FONT = { root: 21, main: 18, page: 16 };
export const DISC = 16;
const ICON = 17;
const fontName = (branch: Branch) => (branch.depth === 0 ? "root" : branch.depth === 1 ? "main" : "page");
export const fontSize = (branch: Branch, narrow: boolean) => (narrow ? NARROW_FONT : FONT)[fontName(branch)];
/** Adın, kutusunun sol kenarına uzaklığı. */
export const textInset = (branch: Branch) => (branch.depth === 0 ? 26 : branch.depth === 1 ? (branch.side > 0 ? 2 * DISC + 9 : 0) : ICON + 6);
/** Dal, alt sayfanın adının altından; ana dalda ortasından geçer. */
export const lineOf = (branch: Branch) => (branch.depth > 1 ? Math.min(12.5, branch.h / 2 - 2) : 0);

let ruler: Pen | null | undefined;
const widths = new Map<string, number>();
const measure = (text: string, font: string) => {
  const key = `${font}\n${text}`;
  let width = widths.get(key);
  if (width === undefined) {
    ruler ??= document.createElement("canvas").getContext("2d");
    if (ruler) ruler.font = font;
    width = ruler?.measureText(text).width ?? text.length * 8;
    if (widths.size > 6000) widths.clear();
    widths.set(key, width);
  }
  return width;
};
export const forgetWidths = () => widths.clear();
/** Sığmayan adın sonu üç nokta olur. */
export function shorten(text: string, font: string, most: number): string {
  if (measure(text, font) <= most) return text;
  const letters = [...text];
  let [low, high] = [1, letters.length];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (measure(`${letters.slice(0, middle).join("")}…`, font) <= most) low = middle;
    else high = middle - 1;
  }
  return `${letters.slice(0, low).join("").trimEnd()}…`;
}

export interface Words {
  text: string;
  icon?: PageIconValue;
  /** Simgesi seçilmemiş sayfa bir yaprakla gösterilir. */
  plain?: boolean;
}

/** Her dalın yazısı ve kutusunun boyu. */
export class Labels {
  private readonly texts = new Map<string, string>();
  constructor(
    readonly colors: Colors,
    readonly words: (branch: Branch) => Words,
    readonly narrow: boolean,
    private readonly width: number,
  ) {}
  font = (branch: Branch, scale = 1) => this.colors.fonts[fontName(branch)].replace("{size}", String(fontSize(branch, this.narrow) * scale));
  text = (branch: Branch) => this.texts.get(branch.id) ?? "";
  size = (branch: Branch) => {
    const { narrow } = this;
    const { depth, kind } = branch;
    const room = narrow ? this.width - 24 - (depth && NARROW_START + (depth - 1) * INDENT) - 60 : Infinity;
    const most = Math.max(70, Math.min(depth === 0 ? 300 : depth === 1 ? 230 : 236, room - (depth ? 34 : 52)));
    const text = shorten(this.words(branch).text.replace(/\s+/g, " "), this.font(branch), most);
    this.texts.set(branch.id, text);
    const wide = kind === "draft" ? Math.min(190, most) : measure(text, this.font(branch));
    const h = depth === 0 ? (narrow ? 50 : 58) : depth === 1 ? (narrow ? 50 : 46) : narrow ? 44 : 33;
    return { w: Math.ceil(wide + (depth === 0 ? 52 : depth === 1 ? 2 * DISC + 9 : ICON + 6)), h };
  };
}

/* --- Biçimler --- */

const curve = (x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number, n: number, line: Line = []): Line => {
  for (let i = line.length ? 1 : 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    line.push(a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3);
  }
  return line;
};

/** Baştan uca incelen dolgulu şerit. */
function ribbon(path: Path2D, line: Line, from: number, to: number) {
  const count = line.length / 2;
  if (count < 2) return;
  const left: Line = [];
  const right: Line = [];
  for (let i = 0; i < count; i++) {
    const [a, b] = [Math.max(0, i - 1), Math.min(count - 1, i + 1)];
    const dx = line[2 * b]! - line[2 * a]!;
    const dy = line[2 * b + 1]! - line[2 * a + 1]!;
    const far = Math.hypot(dx, dy) || 1;
    const half = (from + (to - from) * (i / (count - 1))) / 2;
    const [x, y] = [line[2 * i]!, line[2 * i + 1]!];
    left.push(x - (dy / far) * half, y + (dx / far) * half);
    right.push(x + (dy / far) * half, y - (dx / far) * half);
  }
  path.moveTo(left[0]!, left[1]!);
  for (let i = 2; i < left.length; i += 2) path.lineTo(left[i]!, left[i + 1]!);
  const [ex, ey] = [line.at(-2)!, line.at(-1)!];
  const turn = Math.atan2(left.at(-1)! - ey, left.at(-2)! - ex);
  path.arc(ex, ey, to / 2, turn, turn - Math.PI, true);
  for (let i = right.length - 2; i >= 0; i -= 2) path.lineTo(right[i]!, right[i + 1]!);
  path.closePath();
}

/** Çizginin başından `part` kadarı. */
function cut(line: Line, part: number): Line {
  if (part >= 1) return line;
  const last = (line.length / 2 - 1) * Math.max(0, part);
  const whole = Math.floor(last);
  const out = line.slice(0, 2 * whole + 2);
  const rest = last - whole;
  const [i, j] = [2 * whole, 2 * whole + 2];
  if (rest > 0.001) out.push(line[i]! + (line[j]! - line[i]!) * rest, line[i + 1]! + (line[j + 1]! - line[i + 1]!) * rest);
  return out;
}

/** Açılmamış eğrelti filizi: ucu içine kıvrılan sap. `heading` geldiği yöndür. */
function crozier(x: number, y: number, heading: number, radius: number, turn: 1 | -1, line: Line = []): Line {
  const cx = x + Math.cos(heading + (turn * Math.PI) / 2) * radius;
  const cy = y + Math.sin(heading + (turn * Math.PI) / 2) * radius;
  const start = heading - (turn * Math.PI) / 2;
  for (let i = 1; i <= 44; i++) {
    const t = i / 44;
    const r = radius * (1 - 0.84 * t);
    const angle = start + turn * t * Math.PI * 3.3;
    line.push(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
  }
  return line;
}

export function leaf(path: Path2D, x: number, y: number, angle: number, long: number, wide: number) {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const at = (a: number, b: number): [number, number] => [x + a * long * c - b * wide * s, y + a * long * s + b * wide * c];
  path.moveTo(x, y);
  path.bezierCurveTo(...at(0.2, -0.62), ...at(0.7, -0.6), ...at(1, 0));
  path.bezierCurveTo(...at(0.7, 0.5), ...at(0.2, 0.52), x, y);
}

/** Üst dalın çatallandığı nokta. */
export const forkOf = (branch: Branch) => ({
  x: branch.side > 0 || branch.depth === 0 ? branch.cx + branch.w + (branch.depth ? 9 : 0) : branch.cx - 9,
  y: branch.cy + lineOf(branch),
});
const spineOf = (branch: Branch) => (branch.depth === 0 ? branch.cx + 22 : branch.depth === 1 ? branch.cx + DISC : branch.cx + 7);

function stemLine(branch: Branch, narrow: boolean): Line {
  const parent = branch.parent!;
  const y = branch.cy + lineOf(branch);
  const { side, depth } = branch;
  if (narrow) {
    const from = spineOf(parent);
    const start = depth === 1 ? branch.cx + 2 : branch.cx - 1;
    const line = curve(from, y - 22, from, y - 5, from + 6, y, start, y, 12);
    if (depth > 1) line.push(branch.cx + branch.w, y);
    return line;
  }
  const inner = side > 0 ? branch.cx : branch.cx + branch.w;
  if (depth === 1) {
    const from = parent.cx + parent.w / 2 + side * (parent.w / 2 - 22);
    const to = inner + side * DISC;
    const dx = to - from;
    return curve(from, parent.cy, from + dx * 0.36, parent.cy + (y - parent.cy) * 0.06, to - dx * 0.5, y, to, y, 26);
  }
  const from = side > 0 ? parent.cx + parent.w + 9 : parent.cx - 9;
  const top = parent.cy + lineOf(parent);
  const dx = inner - side * 5 - from;
  const line = curve(from, top, from + dx * 0.52, top, from + dx * 0.42, y, from + dx, y, 14);
  line.push(inner + (side * branch.w) / 2, y, inner + side * branch.w, y);
  return line;
}

const weightOf = (branch: Branch): [number, number] => {
  if (branch.depth === 1) return [Math.min(17, 8 + 1.5 * Math.sqrt(branch.inside)), 5.5];
  if (branch.depth === 2) return [4.6, branch.inside ? 2.6 : 1.7];
  return branch.depth === 3 ? [2.9, 1.5] : [2.2, 1.3];
};
const shade = (branch: Branch) => Math.min(2, Math.max(0, branch.depth - 1)) as 0 | 1 | 2;

export interface Drag {
  branch: Branch;
  /** Birlikte giden dalların tamamı. */
  block: ReadonlySet<Branch>;
  x: number;
  y: number;
  over?: Branch;
  allowed: boolean;
}
export interface Scene {
  list: readonly Branch[];
  /** Kapanan dalın, içeri çekilirken çizilenleri. */
  gone: readonly Branch[];
  labels: Labels;
  narrow: boolean;
  colorOf: (branch: Branch) => TagColor;
  links: readonly (readonly [Branch, Branch])[];
  icons: ReadonlyMap<string, Path2D>;
  pictures: ReadonlyMap<string, HTMLImageElement>;
  /** Yerler değişiyor mu? Durunca biçimler saklanır, kaydırma ucuzlar. */
  moving: boolean;
  /** Oynatılmış madde varsa bir dal başka adın altından geçebilir; adların çevresi açılır. */
  arranged: boolean;
}
export interface Now {
  camera: Camera;
  size: { w: number; h: number };
  scale: number;
  picked?: string;
  over?: Branch;
  /** Üstünde durulan yer dalı açıp kapatan uçtur. */
  overKnob?: boolean;
  focus?: string;
  lit?: ReadonlySet<string>;
  drag?: Drag;
  editing?: string;
  /** Resim olarak kaydediliyor: seçim ve düğmeler çizilmez. */
  picture?: boolean;
}

/** Bundan çok bağlantı boşta çizilirse ağ örer; o zaman yalnız seçilenin bağlantıları görünür. */
const QUIET_LINKS = 60;

export class Painter {
  private kept: { scene: Scene; stems: [string, Path2D][]; leaves: [string, Path2D][]; arcs: Path2D } | undefined;
  private readonly glyph = (() => {
    const path = new Path2D();
    leaf(path, -7, 5, -0.62, 17, 9.5);
    return path;
  })();

  paint(pen: Pen, scene: Scene, now: Now) {
    const { camera, size, scale, lit, picked } = now;
    const { colors } = scene.labels;
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    if (now.picture) {
      pen.fillStyle = colors.paper;
      pen.fillRect(0, 0, size.w, size.h);
    } else pen.clearRect(0, 0, size.w, size.h);
    pen.translate(camera.x, camera.y);
    pen.scale(camera.z, camera.z);
    pen.lineCap = "round";
    pen.lineJoin = "round";
    pen.globalAlpha = 1;

    const shapes = scene.moving || now.drag ? this.shape(scene, now.drag?.allowed ? now.drag.block : undefined) : this.kept?.scene === scene ? this.kept : (this.kept = this.shape(scene));
    const own = picked === undefined ? [] : scene.links.filter(([a, b]) => a.id === picked || b.id === picked);
    const hovered = own.length || !now.over || now.over.depth === 0 ? own : scene.links.filter(([a, b]) => a === now.over || b === now.over);
    pen.strokeStyle = colors.ink;
    const idle = !hovered.length && !lit && !scene.moving && !scene.narrow && scene.links.length <= QUIET_LINKS;
    if (idle) {
      pen.setLineDash([1, 5.5]);
      pen.lineWidth = 1.5;
      pen.globalAlpha = 0.28 * Math.min(1, 24 / scene.links.length);
      pen.stroke(shapes.arcs);
      pen.setLineDash([]);
    }
    pen.globalAlpha = lit ? 0.3 : 1;
    for (const [color, path] of shapes.leaves) {
      pen.fillStyle = color;
      pen.fill(path);
    }
    for (const [color, path] of shapes.stems) {
      pen.fillStyle = color;
      pen.fill(path);
    }
    pen.globalAlpha = 1;
    if (hovered.length && !lit) this.ownLinks(pen, scene, hovered);
    if (now.drag) this.carried(pen, scene, now.drag);

    const [left, top] = [-camera.x / camera.z - 60, -camera.y / camera.z - 40];
    const [right, bottom] = [left + size.w / camera.z + 120, top + size.h / camera.z + 80];
    const linked = new Set(hovered.flat());
    // Elde tutulan dal öbürlerinin üstünden geçer.
    const held = now.drag?.block;
    const groups = held ? [scene.gone, scene.list.filter((each) => !held.has(each)), scene.list.filter((each) => held.has(each))] : [scene.gone, scene.list];
    for (const group of groups) {
      for (const branch of group) {
        const { cx, cy, w, h } = branch;
        if (cx > right || cx + w < left || cy - h > bottom || cy + h < top) continue;
        this.label(pen, scene, now, branch, linked.has(branch) && !lit, idle || hovered.length > 0 || scene.arranged || !!held);
      }
    }
    pen.globalAlpha = 1;
  }

  /** Başka dala bırakılmak üzere olanın eski bağı çizilmez. */
  private shape(scene: Scene, apart?: ReadonlySet<Branch>) {
    const { list, gone, narrow, labels: { colors }, colorOf } = scene;
    const stems = new Map<string, Path2D>();
    const leaves = new Map<string, Path2D>();
    const pathOf = (group: Map<string, Path2D>, color: string) => {
      let path = group.get(color);
      if (!path) group.set(color, (path = new Path2D()));
      return path;
    };
    // İnce dallar önce çizilir; kalın dal hepsinin üstünden geçer.
    const order = [...gone, ...list].filter((branch) => !apart?.has(branch) && branch.depth > 0 && branch.grown > 0.002 && branch.kind !== "sprout").sort((a, b) => b.depth - a.depth);
    for (const branch of order) {
      const tone = colors.tones[colorOf(branch)];
      const path = pathOf(stems, tone.stems[shade(branch)]);
      const whole = stemLine(branch, narrow);
      const line = cut(whole, branch.grown);
      const [from, to] = weightOf(branch);
      if (branch.grown < 1 && line.length >= 4) {
        const heading = Math.atan2(line.at(-1)! - line.at(-3)!, line.at(-2)! - line.at(-4)!);
        const size = (branch.depth === 1 ? 17 : 9) * Math.min(1, (1 - branch.grown) * 2.2);
        if (size > 0.6) crozier(line.at(-2)!, line.at(-1)!, heading, size, branch.side > 0 ? -1 : 1, line);
      }
      ribbon(path, line, narrow ? (branch.depth === 1 ? 4 : 1.8) : from, narrow && branch.depth === 1 ? 4 : to);
      if (branch.depth === 1 && !narrow) this.pinnae(pathOf(leaves, tone.leaf), whole, branch.grown, from);
      if (branch.inside && !branch.open && branch.kind === "page") this.fiddlehead(path, branch, narrow);
    }
    if (narrow) {
      for (const branch of list) {
        // Oynatılmış madde sırasından başka satırda durabilir; sap en alttakine kadar iner.
        const last = branch.kids.filter((kid) => kid.grown > 0.05 && kid.kind !== "sprout").sort((a, b) => b.cy - a.cy)[0];
        if (!last) continue;
        const x = spineOf(branch);
        const top = branch.cy + lineOf(branch) + (branch.depth ? 0 : branch.h / 2 - 4);
        const bottom = last.cy + lineOf(last) - 20;
        const color = branch.depth ? colors.tones[colorOf(branch)].stems[shade(branch)] : colors.ink;
        if (bottom > top) {
          const line = curve(x, top, x, top + 9, x, bottom - 9, x, top + (bottom - top) * Math.min(1, last.grown), 24);
          if (!branch.depth) this.pinnae(pathOf(leaves, colors.tones.green.leaf), line, last.grown, 6, 13);
          ribbon(pathOf(stems, color), line, branch.depth ? 3.6 - Math.min(1.6, branch.depth * 0.6) : 8, branch.depth ? 2 : 4);
        }
      }
    }
    const arcs = new Path2D();
    for (const [a, b] of scene.moving ? [] : scene.links) arc(arcs, a, b, narrow);
    return { scene, stems: [...stems], leaves: [...leaves], arcs };
  }

  /** Ana dalın üstündeki karşılıklı yaprakçıklar; uca doğru küçülür. */
  private pinnae(path: Path2D, line: Line, grown: number, thick: number, most?: number) {
    const count = line.length / 2 - 1;
    let length = 0;
    for (let i = 2; i < line.length; i += 2) length += Math.hypot(line[i]! - line[i - 2]!, line[i + 1]! - line[i - 1]!);
    const pairs = most ? Math.min(240, Math.round((length * 0.9) / 22)) : Math.max(5, Math.min(24, Math.round((length * 0.62) / 10)));
    for (let i = 0; i < pairs; i++) {
      const u = i / (pairs - 1);
      const t = most ? 0.05 + 0.9 * u : 0.24 + 0.62 * u;
      const open = Math.min(1, Math.max(0, (grown - t) * 5));
      if (!open) continue;
      const at = Math.min(count - 1, Math.floor(t * count));
      const rest = t * count - at;
      const x = line[2 * at]! + (line[2 * at + 2]! - line[2 * at]!) * rest;
      const y = line[2 * at + 1]! + (line[2 * at + 3]! - line[2 * at + 1]!) * rest;
      const heading = Math.atan2(line[2 * at + 3]! - line[2 * at + 1]!, line[2 * at + 2]! - line[2 * at]!);
      // Eğrelti yaprağı gibi: dipte kısa başlar, hemen uzar, uca doğru küçülür.
      const swell = u < 0.18 ? 0.62 + (0.38 * u) / 0.18 : 1 - 0.8 * ((u - 0.18) / 0.82);
      const long = ((most ?? 13 + thick * 0.72) * swell + 3) * open;
      for (const side of [-1, 1]) leaf(path, x, y, heading + side * (1.24 - 0.22 * u), long, Math.min(6.4, long * 0.36));
    }
  }

  private fiddlehead(path: Path2D, branch: Branch, narrow: boolean) {
    const at = fiddleOf(branch);
    const size = at.r * Math.max(0, branch.grown * 5 - 4);
    if (size < 1.5) return;
    const way = narrow ? 1 : branch.side;
    const line: Line = branch.depth === 1 ? [at.x - way * 9, at.y, at.x - way * 4, at.y, at.x, at.y] : [way > 0 ? branch.cx + branch.w - 1 : branch.cx + 1, at.y, at.x - way * 2, at.y, at.x, at.y];
    crozier(at.x, at.y, way > 0 ? 0 : Math.PI, size, way > 0 ? -1 : 1, line);
    ribbon(path, line, branch.depth === 1 ? 4.6 : 2.6, branch.depth === 1 ? 2.2 : 1.4);
  }

  private ownLinks(pen: Pen, scene: Scene, own: readonly (readonly [Branch, Branch])[]) {
    const path = new Path2D();
    for (const [a, b] of own) arc(path, a, b, scene.narrow);
    pen.setLineDash([6, 5]);
    pen.lineWidth = 1.8;
    pen.strokeStyle = scene.labels.colors.ink;
    pen.stroke(path);
    pen.setLineDash([]);
  }

  /** Taşınan dal: bırakılırsa bağlanacağı yere uzanan filiz ve parmağın altındaki adı. */
  private carried(pen: Pen, { labels, colorOf, narrow }: Scene, { branch, x, y, over, allowed }: Drag) {
    const { colors } = labels;
    if (!over || !allowed) return;
    const tone = colors.tones[over.depth ? colorOf(over) : colorOf(branch)];
    const way = x >= over.cx + over.w / 2 ? 1 : -1;
    const from = narrow ? spineOf(over) : way > 0 ? over.cx + over.w : over.cx;
    const start = over.cy + (narrow ? over.h / 2 - 6 : lineOf(over));
    const dx = x - from;
    const path = new Path2D();
    ribbon(path, narrow ? curve(from, start, from, y, from, y, x, y, 14) : curve(from, start, from + dx * 0.5, start, x - dx * 0.5, y, x, y, 18), 6, 2.4);
    pen.fillStyle = tone.stems[0];
    pen.fill(path);
  }

  /** Defterin adından çıkan küçük filiz. */
  private crown(pen: Pen, x: number, y: number, colors: Colors, grown: number) {
    const stem = new Path2D();
    const line = curve(x - 5, y, x - 6, y - 10, x - 3, y - 18, x - 3, y - 18 - 7 * grown, 10);
    crozier(line.at(-2)!, line.at(-1)!, -Math.PI / 2, 3 + 5.5 * grown, 1, line);
    ribbon(stem, line, 4.4, 2.2);
    const leaves = new Path2D();
    leaf(leaves, x - 5, y - 7, -2.62, 16 * grown, 7.5 * grown);
    leaf(leaves, x - 4, y - 11, -0.42, 14 * grown, 6.5 * grown);
    pen.fillStyle = colors.tones.green.stems[1];
    pen.fill(leaves);
    pen.fillStyle = colors.ink;
    pen.fill(stem);
  }

  private label(pen: Pen, scene: Scene, now: Now, branch: Branch, linked: boolean, crossed: boolean) {
    const { labels, narrow } = scene;
    const { colors } = labels;
    const { cx, cy, w, h, depth, side, kind, grown } = branch;
    const z = now.camera.z;
    const picked = now.picked === branch.id && !now.picture;
    const over = now.over === branch && !now.picture;
    const target = now.drag?.allowed && now.drag.over === branch;
    const seen = depth === 0 ? 1 : Math.min(1, Math.max(0, (grown - 0.62) / 0.3));
    if (!seen) return;
    const faint = (now.lit && !now.lit.has(branch.id)) || (now.drag?.allowed && now.drag.block.has(branch)) ? 0.26 : 1;
    pen.globalAlpha = seen * faint;
    const tone = colors.tones[scene.colorOf(branch)];

    if (depth === 0) {
      const r = Math.min(h / 2, 29);
      pen.beginPath();
      pen.roundRect(cx, cy - h / 2, w, h, r);
      pen.fillStyle = colors.ink;
      pen.fill();
      if (!narrow && branch.id === ROOT) this.crown(pen, cx + w / 2, cy - h / 2 + 2, colors, scene.moving ? Math.min(1, branch.kids[0]?.grown ?? 1) : 1);
      if (picked || target || now.focus === branch.id) ring(pen, cx - 5, cy - h / 2 - 5, w + 10, h + 10, r + 5, colors.ink, z);
      pen.font = labels.font(branch);
      pen.textAlign = "center";
      pen.textBaseline = "middle";
      pen.fillStyle = colors.onInk;
      pen.fillText(labels.text(branch), cx + w / 2, cy + 1);
      return;
    }

    const box = { x: cx - (depth === 1 ? 5 : 6), y: depth === 1 ? cy - h / 2 + 2 : cy - 14, w: w + (depth === 1 ? 14 : 12), h: depth === 1 ? h - 4 : 28 };
    if (depth === 1 && side < 0) box.x -= 4;
    if ((picked || over || target || linked) && now.editing !== branch.id) {
      pen.beginPath();
      pen.roundRect(box.x, box.y, box.w, box.h, depth === 1 ? 21 : 9);
      pen.fillStyle = tone.wash;
      pen.fill();
    }
    if (picked && now.editing !== branch.id) {
      pen.strokeStyle = tone.stems[0];
      pen.lineWidth = 1.5 / z;
      pen.stroke();
    }
    if (target || (now.focus === branch.id && !now.picture)) ring(pen, box.x - 1, box.y - 1, box.w + 2, box.h + 2, depth === 1 ? 22 : 10, target ? tone.stems[0] : colors.ink, z);

    const { icon, plain } = labels.words(branch);
    const middle = depth === 1 ? { x: side > 0 ? cx + DISC : cx + w - DISC, y: cy } : { x: cx + ICON / 2, y: cy - 1 };
    if (kind === "sprout") {
      pen.setLineDash([5, 5]);
      const line = stemLine(branch, narrow);
      pen.beginPath();
      line.forEach((_, i) => i % 2 === 0 && pen.lineTo(line[i]!, line[i + 1]!));
      pen.strokeStyle = colors.ink;
      pen.lineWidth = 2.4;
      pen.globalAlpha = seen * faint * 0.55;
      pen.stroke();
      pen.setLineDash([]);
      pen.globalAlpha = seen * faint;
    }
    if (depth === 1) {
      pen.beginPath();
      pen.arc(middle.x, middle.y, DISC, 0, Math.PI * 2);
      pen.fillStyle = kind === "sprout" ? colors.paper : tone.stems[0];
      pen.fill();
      if (kind === "sprout") {
        pen.strokeStyle = colors.ink;
        pen.lineWidth = 2;
        pen.stroke();
        pen.beginPath();
        pen.moveTo(middle.x - 6, cy);
        pen.lineTo(middle.x + 6, cy);
        pen.moveTo(middle.x, cy - 6);
        pen.lineTo(middle.x, cy + 6);
        pen.stroke();
      }
    }
    if (kind !== "sprout" && kind !== "more" && z * ICON > 6) this.icon(pen, scene, icon, plain || kind === "draft", middle.x, middle.y, depth === 1 ? 19 : ICON, depth === 1 ? colors.paper : tone.stems[0]);

    if (now.editing === branch.id || kind === "draft") return;
    const shown = labels.text(branch);
    const size = fontSize(branch, narrow);
    // Uzaktan bakınca ana dalların adı büyür, ince dallarınki yerini bir çizgiye bırakır.
    const larger = depth === 1 && FONT.page * z < 5.2 ? Math.min(2, Math.max(1, 11.5 / (size * z))) : 1;
    if (depth > 1 && size * z < 5.2) {
      pen.globalAlpha *= 0.28;
      pen.fillStyle = colors.text;
      pen.fillRect(cx + textInset(branch), cy - 3, w - textInset(branch), 6);
      return;
    }
    pen.font = labels.font(branch, larger);
    pen.textBaseline = "middle";
    pen.textAlign = depth === 1 && side < 0 ? "right" : "left";
    const x = depth === 1 && side < 0 ? cx + w - 2 * DISC - 9 : cx + textInset(branch);
    if (crossed || larger > 1) {
      pen.strokeStyle = picked || over || target || linked ? tone.wash : colors.paper;
      pen.lineWidth = 4;
      pen.strokeText(shown, x, cy);
    }
    pen.fillStyle = kind === "more" ? tone.text : kind === "sprout" ? colors.ink : depth > 2 ? colors.quiet : colors.text;
    pen.fillText(shown, x, cy + (depth === 1 ? 1 : 0));

    if (branch.inside && !branch.open && kind === "page") {
      const at = fiddleOf(branch);
      const way = narrow ? 1 : side;
      if (now.overKnob && over) {
        pen.beginPath();
        pen.arc(at.x, at.y - at.r, at.r + 6, 0, Math.PI * 2);
        pen.strokeStyle = tone.stems[0];
        pen.lineWidth = 1.5;
        pen.stroke();
      }
      pen.font = labels.colors.fonts.page.replace("{size}", depth === 1 ? "14" : "12.5");
      pen.textAlign = way > 0 ? "left" : "right";
      pen.fillStyle = tone.text;
      if (z > 0.42) pen.fillText(String(branch.inside), at.x + way * (at.r + 6), at.y - at.r + 1);
    } else if (branch.open && branch.kids.length && !narrow && !now.picture && (over || picked) && !now.drag) {
      const at = forkOf(branch);
      pen.beginPath();
      pen.arc(at.x, at.y, 7.5, 0, Math.PI * 2);
      pen.fillStyle = now.overKnob && over ? tone.stems[0] : colors.paper;
      pen.fill();
      pen.strokeStyle = tone.stems[0];
      pen.lineWidth = 1.8;
      pen.stroke();
      pen.beginPath();
      pen.moveTo(at.x - 3.2, at.y);
      pen.lineTo(at.x + 3.2, at.y);
      pen.strokeStyle = now.overKnob && over ? colors.paper : tone.text;
      pen.stroke();
    }
  }

  private icon(pen: Pen, { icons, pictures }: Scene, icon: PageIconValue | undefined, plain: boolean | undefined, x: number, y: number, size: number, color: string) {
    if (icon && "emoji" in icon) {
      pen.font = `${size * 0.92}px sans-serif`;
      pen.textAlign = "center";
      pen.textBaseline = "middle";
      pen.fillStyle = color;
      pen.fillText(icon.emoji, x, y + 1);
      return;
    }
    const picture = icon && "file" in icon ? pictures.get(icon.file) : undefined;
    if (picture) {
      pen.save();
      pen.beginPath();
      pen.roundRect(x - size / 2, y - size / 2, size, size, size / 4);
      pen.clip();
      pen.drawImage(picture, x - size / 2, y - size / 2, size, size);
      pen.restore();
      return;
    }
    const drawn = !plain && icon && "name" in icon ? icons.get(icon.name) : undefined;
    const scale = drawn ? size / 256 : size / 19;
    pen.save();
    pen.translate(x, y);
    pen.scale(scale, scale);
    if (drawn) pen.translate(-128, -128);
    pen.fillStyle = color;
    pen.fill(drawn ?? this.glyph);
    pen.restore();
  }
}
const ring = (pen: Pen, x: number, y: number, w: number, h: number, r: number, color: string, z: number) => {
  pen.beginPath();
  pen.roundRect(x, y, w, h, r);
  pen.strokeStyle = color;
  pen.lineWidth = 2 / Math.min(1, z);
  pen.stroke();
};

/** Kapalı dalın ucundaki kıvrım: değdiği yer ve yarıçapı. */
export const fiddleOf = (branch: Branch) => {
  const main = branch.depth === 1;
  const r = main ? 12 : 8.5;
  const away = main ? 21 : 13;
  return { x: branch.side > 0 ? branch.cx + branch.w + away : branch.cx - away, y: branch.cy + (main ? 11 : lineOf(branch)), r };
};

/** İki sayfa arasındaki bağlantı: dalların dışından dolanan ince yay. */
function arc(path: Path2D, a: Branch, b: Branch, narrow: boolean) {
  const end = (branch: Branch) => {
    // Kapalı dalın filizi ve sayısı da adının parçasıdır.
    const more = 3 + (branch.inside && !branch.open && branch.kind === "page" ? 2 * fiddleOf(branch).r + (branch.depth === 1 ? 38 : 32) : 0);
    return branch.side > 0 ? branch.cx + branch.w + more : branch.cx - more;
  };
  if (narrow || a.side === b.side) {
    const way = narrow ? 1 : a.side;
    const [x1, x2] = [end(a), end(b)];
    const far = (way > 0 ? Math.max(x1, x2) : Math.min(x1, x2)) + way * (narrow ? 26 : 34 + Math.min(64, Math.abs(a.cy - b.cy) * 0.18));
    path.moveTo(x1, a.cy);
    path.bezierCurveTo(far, a.cy, far, b.cy, x2, b.cy);
    return;
  }
  // Karşı yandaki sayfaya, kökün üstünden ya da altından geçilir.
  const over = a.cy + b.cy < 0 ? -1 : 1;
  const [x1, x2] = [a.cx + a.w / 2, b.cx + b.w / 2];
  const lift = over * (40 + Math.abs(x1 - x2) * 0.16);
  const [y1, y2] = [a.cy + over * 13, b.cy + over * 13];
  path.moveTo(x1, y1);
  path.bezierCurveTo(x1 + (x2 - x1) * 0.2, y1 + lift, x2 - (x2 - x1) * 0.2, y2 + lift, x2, y2);
}
