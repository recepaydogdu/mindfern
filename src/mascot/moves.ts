import { mix, type Pose } from "./rig";
import type { Mascot } from "./settings";

const { sin, abs, PI } = Math;
type Key = [at: number, value: number, ease?: "back" | "out" | "in"];

const EASE = {
  io: (u: number) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
  in: (u: number) => u * u,
  out: (u: number) => 1 - (1 - u) ** 3,
  back: (u: number) => 1 + 2.7 * (u - 1) ** 3 + 1.7 * (u - 1) ** 2,
};
/** Anahtar kareler: [an, değer, buraya gelirken yumuşatma]. */
function at(keys: readonly Key[], t: number): number {
  if (t <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [b, w, ease] = keys[i]!;
    if (t >= b) continue;
    const [a, v] = keys[i - 1]!;
    return mix(v, w, EASE[ease ?? "io"]((t - a) / (b - a)));
  }
  return keys.at(-1)![1];
}
/** Vuruştan sonra sönen yay. */
const spring = (t: number, from: number, size: number, speed = 19, fade = 4) => (t < from ? 0 : size * Math.exp(-fade * (t - from)) * sin(speed * (t - from)));

/** Bir hareket: kaç saniye sürdüğü ve o andaki duruşu. */
interface Move {
  long: number;
  pose: (t: number) => Partial<Pose>;
}

/** Potto ölçülü davranır: eğilir, düşünür, filizini düzeltir. */
const POTTO = {
  /** Eli göğsünde, reverans. */
  bow: {
    long: 2.1,
    pose: (t) => {
      const u = at([[0, 0], [0.55, 1], [1.2, 1], [1.8, 0]], t);
      return { rot: 17 * u, squash: -0.05 * u, bend: 26 * u, rw: [4, -34, u], l: [-13 - 12 * u, 24 - 14 * u], open: 1 - 0.95 * u, mouth: [6, 6, 0] };
    },
  },
  /** Eli çenesinde, gözü yukarıda. */
  ponder: {
    long: 3,
    pose: (t) => {
      const u = at([[0, 0], [0.5, 1], [2.4, 1], [2.9, 0]], t);
      return { rw: [15, -31, u], turn: 0.35 * u, gaze: [0.7 * u, -1 * u], rot: -4 * u, brow: u, mouth: [mix(6, 3.5, u), mix(5, 1.5, u), 0], bend: 5 * sin(t * 2.4) * u };
    },
  },
  /** Filizini gevşetip yeniden kıvırır. */
  twirl: {
    long: 2,
    pose: (t) => ({ curl: at([[0, 1], [0.6, 0.62], [1.1, 1.06, "back"], [1.5, 1]], t), rw: [30, -112, at([[0, 0], [0.45, 1], [1.2, 1], [1.7, 0]], t)], gaze: [0.4, -0.9 * at([[0, 0], [0.3, 1], [1.4, 1], [1.8, 0]], t)], bend: spring(t, 0.7, 12), happy: t > 1.05 && t < 1.8 ? 1 : 0 }),
  },
  /** Yanındakine göz ucuyla bakar. */
  glance: {
    long: 2.2,
    pose: (t) => {
      const u = at([[0, 0], [0.3, 1], [1.7, 1], [2.1, 0]], t);
      return { turn: 0.9 * u, gaze: [0.8 * u, 0], brow: at([[0, 0], [0.8, 0], [1, 1], [1.7, 1], [1.9, 0]], t), mouth: [mix(6, 4, u), mix(5, 1, u), 0], rot: -3 * u };
    },
  },
  /** Dürtülünce irkilir, sonra toparlanır. */
  flinch: {
    long: 1.5,
    pose: (t) => ({ rot: -at([[0, 0], [0.09, 15, "out"], [0.6, 4], [1.2, 0]], t) + spring(t, 0.1, 6), y: -at([[0, 0], [0.1, 9, "out"], [0.24, 0, "in"]], t), squash: spring(t, 0.02, 0.14), open: at([[0, 1], [0.08, 1.35], [0.7, 1.2], [1.1, 1]], t), brow: at([[0, 0], [0.1, 1], [1, 1], [1.3, 0]], t), mouth: [3.5, 3, at([[0, 0], [0.08, 4], [0.6, 3], [0.9, 0]], t)], bend: spring(t, 0.05, 34), l: [-19, 8], r: [19, 8] }),
  },
} satisfies Record<string, Move>;

/** Ferni yerinde duramaz: zıplar, dürter, tepinir. */
const FERNI = {
  hop: {
    long: 1.35,
    pose: (t) => {
      const y = (from: number, high: number) => (t < from || t > from + 0.36 ? 0 : high * sin(((t - from) / 0.36) * PI));
      const up = y(0.18, 24) + y(0.66, 16);
      return { y: -up, squash: at([[0, 0], [0.13, -0.14], [0.22, 0.12], [0.5, 0], [0.56, -0.12], [0.68, 0.08], [0.95, 0], [1.03, -0.07], [1.2, 0]], t), l: [-15 - up * 0.3, 22 - up * 1.6], r: [15 + up * 0.3, 22 - up * 1.6], happy: up > 6 ? 1 : 0, bend: spring(t, 0.5, 16), mouth: [7, 6, up > 6 ? 4 : 0] };
    },
  },
  /** Solundakini iki kez dürter. */
  poke: {
    long: 1.5,
    pose: (t) => {
      const jab = at([[0, 0], [0.25, 0.45], [0.37, 1, "out"], [0.55, 0.45], [0.67, 1, "out"], [1, 0]], t);
      return { x: -9 * at([[0, 0], [0.25, 1], [0.8, 1], [1.2, 0]], t), rot: -11 * at([[0, 0], [0.3, 1], [0.8, 1], [1.2, 0]], t), turn: -at([[0, 0], [0.2, 1], [1, 1], [1.3, 0]], t), gaze: [-0.8, 0], lw: [-60 - 28 * jab, -58, at([[0, 0], [0.22, 1], [0.85, 1], [1.15, 0]], t)], mouth: [7, 5, t > 0.3 && t < 1.1 ? 4 : 0], brow: 0.6 };
    },
  },
  /** Sabırsızca ayağını vurur. */
  stomp: {
    long: 1.7,
    pose: (t) => {
      const u = at([[0, 0], [0.15, 1], [1.35, 1], [1.6, 0]], t);
      return { step: t * 15, walk: 1.1 * u, rot: 3.5 * sin(t * 15) * u, y: -abs(sin(t * 15)) * 3 * u, l: [-2 * u - 13 * (1 - u), mix(24, 10, u)], r: [2 * u + 13 * (1 - u), mix(24, 10, u)], mouth: [mix(6, 5, u), mix(5, -2, u), 0], brow: u, bend: 7 * sin(t * 15 + 1) * u };
    },
  },
  wave: {
    long: 1.9,
    pose: (t) => {
      const u = at([[0, 0], [0.25, 1, "back"], [1.45, 1], [1.8, 0]], t);
      return { rw: [72 + 9 * sin(t * 16), -104 + 3 * sin(t * 16 + 1), u], rot: 4 * u + 2 * sin(t * 16) * u, happy: u > 0.5 ? 1 : 0, mouth: [8, 6, 4 * u], bend: 6 * sin(t * 8) * u };
    },
  },
  /** Gerinip esner. */
  stretch: {
    long: 2.6,
    pose: (t) => {
      const u = at([[0, 0], [0.8, 1], [1.7, 1], [2, -0.25], [2.4, 0]], t);
      return { squash: 0.1 * u, lw: [-52, -124, Math.max(0, u)], rw: [52, -124, Math.max(0, u)], open: 1 - 0.95 * Math.max(0, u), mouth: [mix(6, 5, u), 5, 7 * Math.max(0, u)], bend: 8 * sin(t * 3) * u };
    },
  },
  flinch: {
    long: 1.1,
    pose: (t) => ({ y: -at([[0, 0], [0.13, 20, "out"], [0.3, 0, "in"]], t), squash: spring(t, 0.28, -0.16), rot: spring(t, 0.05, 12, 26), open: 1.3, mouth: [6, 3, 5], bend: spring(t, 0.1, 26, 26), l: [-20, -10], r: [20, -10] }),
  },
} satisfies Record<string, Move>;

/** İkisinin de yaptıkları. */
const SHARED = {
  glad: {
    long: 1.5,
    pose: (t) => {
      const jump = (from: number) => (t < from || t > from + 0.34 ? 0 : 17 * sin(((t - from) / 0.34) * PI));
      return { y: -jump(0.08) - jump(0.5), squash: spring(t, 0.42, -0.1) + spring(t, 0.84, -0.08), happy: 1, l: [-24, -20], r: [24, -20], mouth: [9, 6, 5], bend: spring(t, 0.1, 14, 14) };
    },
  },
  /** Elleriyle ağzını kapatır. */
  shush: { long: 2.4, pose: (t) => ({ open: at([[0, 1], [0.2, 1.25], [1.2, 1]], t), lw: [-5, -37, at([[0, 0], [0.25, 1, "back"], [1.9, 1], [2.3, 0]], t)], rw: [5, -37, at([[0, 0], [0.25, 1, "back"], [1.9, 1], [2.3, 0]], t)], squash: spring(t, 0.2, -0.05), brow: 0.8 }) },
} satisfies Record<string, Move>;

export const MOVES: Record<Mascot, Record<string, Move>> = { potto: { ...SHARED, ...POTTO }, ferni: { ...SHARED, ...FERNI } };
/** Kendiliğinden yaptıkları. Dürtme ve yan bakış yalnız ikisi birlikteyken olur. */
export const OWN: Record<Mascot, { alone: readonly string[]; together: readonly string[] }> = {
  potto: { alone: ["ponder", "twirl", "bow"], together: ["ponder", "twirl", "bow", "glance", "glance"] },
  ferni: { alone: ["hop", "stomp", "wave", "stretch"], together: ["hop", "stomp", "wave", "stretch", "poke", "poke"] },
};

/**
 * Bir nefes: gövde kabarır, yapraklar bir o yana bir bu yana salınır, sonra dururlar. Aradaki duruşta çizilecek bir şey
 * yoktur; pili asıl koruyan odur. İkisi aynı anda nefes almaz: Ferni sonra başlar.
 */
export const BREATH = 4.2;
export function breath(kind: Mascot, t: number): Partial<Pose> {
  const late = kind === "potto" ? 0 : 0.6;
  if (t <= late || t >= BREATH) return {};
  const u = (t - late) / (BREATH - late);
  // Uçlarında yavaşlar; başlarken ve biterken sıçramaz.
  const sway = 1.3 * sin(2 * PI * u) * sin(PI * u);
  return kind === "potto" ? { squash: 0.02 * sway, bend: 4.5 * sway } : { squash: 0.026 * sway, bend: -5.5 * sway };
}

/** Konuşan ağzın açılıp kapanması ve ellerin kişiye göre katılması. `side`: dinleyenin olduğu yan, yoksa 0. */
export function talking(kind: Mascot, t: number, side: number): Partial<Pose> {
  const said = abs(sin(t * 11)) * (0.55 + 0.45 * sin(t * 4.3));
  const into = at([[0, 0], [0.3, 1]], t);
  if (kind === "potto") return { mouth: [6, 5, 1 + 5 * Math.max(0, said)], turn: 0.55 * side, rot: 2.5 * sin(t * 2.2), rw: [50 + 5 * sin(t * 2.2), -64 - 5 * sin(t * 2.2 + 1), into], bend: 6 * sin(t * 2.2), brow: 0.7 };
  return { mouth: [7.5, 5, 2 + 6.5 * Math.max(0, said)], turn: 0.85 * side, rot: 7 * side * into + 2.5 * sin(t * 9), y: -abs(sin(t * 9)) * 3.5, l: [-17 + 3 * sin(t * 9), 2 - 14 * abs(sin(t * 4.5))], r: [17 + 3 * sin(t * 9), 2 - 14 * abs(sin(t * 4.5 + 1.2))], bend: 9 * sin(t * 9 + 1), brow: 0.5 };
}

/** Arama sürerken: Potto elini siper edip ufku tarar, Ferni bir o yana bir bu yana eğilip bakar. */
export function seeking(kind: Mascot, t: number): Partial<Pose> {
  if (kind === "potto") return { turn: 0.9 * sin(t * 3.2), gaze: [sin(t * 3.2), 0], rw: [24 + 5 * sin(t * 3.2), -62, 1], rot: 3 * sin(t * 3.2), brow: 0.8, mouth: [4, 2, 0], bend: -8 * Math.cos(t * 3.2) };
  return { turn: sin(t * 6), gaze: [sin(t * 6), 0.8], rot: 13 * sin(t * 6), squash: -0.09, y: -abs(sin(t * 6)) * 5, step: t * 12, walk: 0.7, mouth: [5, 1, 2], bend: -14 * Math.cos(t * 6) };
}

export const DOZING: Partial<Pose> = { open: 0, rot: 5, squash: -0.05, bend: 18, mouth: [4, 2, 0], l: [-10, 25], r: [10, 25] };
/** Kenardan ya da kutunun ardından belirme. */
export const RISE = { long: 0.75, y: (t: number) => at([[0, 175], [0.65, 0, "back"]], t) };
