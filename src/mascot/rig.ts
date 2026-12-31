import type { Mascot } from "./settings";

/*
 * Potto ile Ferni'nin iskeleti (`site/public/maskot.js` içindekinin küçük boy için olanı). Her kare yalnız verilen
 * duruştan çizilir. Birimler çizimin kendi birimidir: ayaklar 0'da, yukarısı eksidir.
 */
const RAD = Math.PI / 180;
const { sin, cos, min, max, abs, hypot, atan2, PI } = Math;
const f = (n: number) => n.toFixed(1);
export const mix = (a: number, b: number, by: number) => a + (b - a) * by;
/** `from` ile `to` arasında 0'dan 1'e yumuşak geçiş. */
const ease = (from: number, to: number, n: number) => {
  const u = min(1, max(0, (n - from) / (to - from)));
  return u * u * (3 - 2 * u);
};

type Point = [number, number];
/** Elin gideceği yer ve ne kadar gittiği (0: kendi hâlinde, 1: orada). */
type Reach = [number, number, number];

export interface Pose {
  x: number;
  y: number;
  /** Bütün gövdenin eğilmesi, derece. */
  rot: number;
  /** Eksi: uzar, artı değil; 0 kendi boyu. */
  squash: number;
  /** Yüzün yana dönmesi, -1 ile 1 arası. */
  turn: number;
  /** Yaprakların eğilmesi, derece. */
  bend: number;
  /** Potto'nun filizinin kıvrımı. */
  curl: number;
  /** Ellerin omuza göre yeri. */
  l: Point;
  r: Point;
  lw: Reach;
  rw: Reach;
  /** Ayakların sırayla kalkması. */
  step: number;
  walk: number;
  /** Gözlerin açıklığı; 0 kapalı. */
  open: number;
  happy: number;
  gaze: Point;
  brow: number;
  /** Ağız: yarı en, gülümseme, açıklık. */
  mouth: [number, number, number];
}
export const REST: Pose = { x: 0, y: 0, rot: 0, squash: 0, turn: 0, bend: 0, curl: 1, l: [-13, 24], r: [13, 24], lw: [0, 0, 0], rw: [0, 0, 0], step: 0, walk: 0, open: 1, happy: 0, gaze: [0, 0], brow: 0, mouth: [6, 5, 0] };

/** Bir duruştan öbürüne en çok kayan yerin yolu, çizim birimiyle. Sayılar, o değerin 1 değişince oynattığı yoldur. */
const REACHES = { x: 1, y: 1, rot: 1.7, squash: 100, turn: 9, bend: 1.3, curl: 70, step: 10, walk: 10, open: 9, happy: 9, brow: 7 };
export function shift(from: Partial<Pose>, to: Partial<Pose>): number {
  const [a, b] = [{ ...REST, ...from }, { ...REST, ...to }];
  let most = 0;
  for (const key of Object.keys(REACHES) as (keyof typeof REACHES)[]) most = max(most, abs(a[key] - b[key]) * REACHES[key]);
  for (const [key, by] of [["l", 1], ["r", 1], ["gaze", 5], ["mouth", 1]] as const) a[key].forEach((n, i) => (most = max(most, abs(n - b[key][i]!) * by)));
  // Elin gideceği yer, ancak oraya gittiği kadar görünür.
  for (const key of ["lw", "rw"] as const) most = max(most, abs(a[key][2] - b[key][2]) * 60, hypot(a[key][0] - b[key][0], a[key][1] - b[key][1]) * min(a[key][2], b[key][2]));
  return most;
}

const KIND = {
  potto: { leg: 20, hip: 13, face: -47, eye: 13, top: -82, shoulder: [31, -57], bone: 23, slide: 9, lens: 10.6, ear: 31 },
  ferni: { leg: 17, hip: 15, face: -54, eye: 16.5, top: -98, shoulder: [47, -62], bone: 25, slide: 13, lens: 13, ear: 46 },
} as const satisfies Record<Mascot, unknown>;

/** Gövdenin değişmeyen parçaları. */
export const BODY: Record<Mascot, readonly (readonly [string, string])[]> = {
  potto: [
    ["m-clay", "M-35-74H35L28.5-27A9 9 0 0 1 19.5-19H-19.5A9 9 0 0 1-28.5-27Z"],
    ["m-rim", "M-37-84H37A5 5 0 0 1 42-79V-74A5 5 0 0 1 37-69H-37A5 5 0 0 1-42-74V-79A5 5 0 0 1-37-84Z"],
  ],
  ferni: [
    ["m-jade", "M-41-92H41C62-62 50-16 19-16H-19C-50-16-62-62-41-92Z"],
    ["m-leaf", "M-41-101H41A7 7 0 0 1 48-94V-93A7 7 0 0 1 41-86H-41A7 7 0 0 1-48-93V-94A7 7 0 0 1-41-101Z"],
  ],
};

/** Ucuna doğru esneyen sap: noktalar ve yönleri. */
function stalk(x: number, y: number, heading: number, length: number, n: number, turn: (u: number) => number, bend: number) {
  const out: [number, number, number][] = [[x, y, heading]];
  const d = length / n;
  let h = heading;
  for (let i = 1; i <= n; i++) {
    const u = i / n;
    h += turn(u) / n + (bend * 2 * u) / n;
    x += cos(h * RAD) * d;
    y += sin(h * RAD) * d;
    out.push([x, y, h]);
  }
  return out;
}
function ribbon(points: [number, number, number][], a: number, b: number) {
  const side = (s: number) =>
    points.map(([x, y, h], i) => {
      const w = (mix(a, b, i / (points.length - 1)) / 2) * s;
      return `${f(x - sin(h * RAD) * w)} ${f(y + cos(h * RAD) * w)}`;
    });
  return `M${side(1).join("L")}A${f(b / 2)} ${f(b / 2)} 0 0 0 ${side(-1).reverse().join("L")}Z`;
}
function leaf(x: number, y: number, angle: number, long: number, wide: number) {
  const c = cos(angle * RAD);
  const s = sin(angle * RAD);
  const q = (a: number, b: number) => `${f(x + a * long * c - b * wide * s)} ${f(y + a * long * s + b * wide * c)}`;
  return `M${q(0, 0)}C${q(0.18, -0.62)} ${q(0.68, -0.62)} ${q(1, 0)}C${q(0.68, 0.5)} ${q(0.18, 0.5)} ${q(0, 0)}Z`;
}

/** Çizimin parçaları; adları `Figure` içindeki `data-part` ile aynıdır. */
export const PARTS = ["legs", "body", "back", "front", "stem", "eyeL", "eyeR", "shineL", "shineR", "line", "mouth", "armL", "armR"] as const;
/** Yalnız kıyafetle gelenler: eldeki kitap ve gözlük. */
const WORN = ["held", "glasses"] as const;
type Part = (typeof PARTS | typeof WORN)[number];

/** Verilen duruşu çizen işlevi döndürür. Değişmeyen parçaya yazılmaz; tarayıcı boşuna yeniden boyamaz. */
export function rig(kind: Mascot, svg: SVGSVGElement): (pose: Pose) => void {
  const K = KIND[kind];
  const parts = Object.fromEntries([...PARTS, ...WORN].map((name) => [name, svg.querySelector(`[data-part="${name}"]`)!])) as Record<Part, Element>;
  const holds = !!parts.held;
  const glasses = !!parts.glasses;
  const written = new Map<string, string>();
  const put = (part: Part, name: string, value: string) => {
    const key = `${part} ${name}`;
    if (written.get(key) === value) return;
    written.set(key, value);
    parts[part].setAttribute(name, value);
  };

  return (p) => {
    const a = p.rot * RAD;
    const sy = 1 + p.squash;
    const sx = 1 - p.squash * 0.7;
    // Gövdedeki bir noktanın sahnedeki yeri; kol ve bacak buradan tutunur.
    const B = (x: number, y: number): Point => {
      const u = x * sx;
      const v = (y + K.leg) * sy - K.leg;
      return [p.x + u * cos(a) - v * sin(a), p.y + u * sin(a) + v * cos(a)];
    };
    const [ox, oy] = B(0, 0);
    put("body", "transform", `matrix(${[cos(a) * sx, sin(a) * sx, -sin(a) * sy, cos(a) * sy, ox, oy].map((n) => n.toFixed(3)).join(" ")})`);

    if (kind === "potto") {
      const s = stalk(0, K.top + 4, -84, 118, 34, (u) => (u < 0.3 ? 60 : -(150 + 1080 * (u - 0.3)) * p.curl), p.bend);
      put("stem", "d", ribbon(s, 11, 9));
      put("front", "d", ([[5, -62], [9, 58]] as const).map(([i, t]) => leaf(s[i]![0], s[i]![1], s[i]![2] + t + p.bend * 0.25, 33, 21.8 * Math.sign(t))).join(""));
    } else {
      const fan = (list: readonly (readonly [number, number, number])[], by: number) => list.map(([x, h, z]) => leaf(x, K.top + 3, h + p.bend * by, z, z * 0.5)).join("");
      put("front", "d", fan([[-24, -158, 58], [24, -22, 58]], 0.7));
      put("back", "d", fan([[-14, -122, 68], [14, -58, 68], [0, -90, 74]], 1));
    }

    // Başın dönüşü, yüzü yana kaydırıp uzaktaki gözü daraltarak anlatılır.
    const fx = p.turn * K.slide;
    const fy = K.face;
    let d = "";
    ([-1, 1] as const).forEach((s, i) => {
      const x = fx + s * K.eye * (1 - abs(p.turn) * 0.14);
      const far = 1 - max(0, p.turn * -s) * 0.2;
      const plain = p.happy < 0.5 && p.open > 0.15;
      const eye = i ? "eyeR" : "eyeL";
      const shine = i ? "shineR" : "shineL";
      put(eye, "visibility", plain ? "inherit" : "hidden");
      put(shine, "visibility", plain ? "inherit" : "hidden");
      if (plain) {
        const [ex, ey] = [x + p.gaze[0] * 3.4, fy + p.gaze[1] * 3.2];
        put(eye, "cx", f(ex));
        put(eye, "cy", f(ey));
        put(eye, "rx", f(7 * far * (p.open > 1 ? mix(1, p.open, 0.5) : 1)));
        put(eye, "ry", f(8.6 * p.open));
        put(shine, "cx", f(ex + 1.8 + p.gaze[0] * 1.8));
        put(shine, "cy", f(ey - 3 * p.open + p.gaze[1] * 1.8));
        put(shine, "r", f(2.5 * min(1, p.open)));
      } else if (p.happy >= 0.5) d += `M${f(x - 5.5)} ${f(fy + 2)}Q${f(x)} ${f(fy - 7)} ${f(x + 5.5)} ${f(fy + 2)}`;
      else d += `M${f(x - 6)} ${f(fy + 1)}Q${f(x)} ${f(fy + 4.5)} ${f(x + 6)} ${f(fy + 1)}`;
      if (abs(p.brow) > 0.05) {
        const b = fy - 13 - max(0, i ? p.brow : p.brow * 0.15) * 7;
        d += `M${f(x - 5.5)} ${f(b)}Q${f(x)} ${f(b - 3)} ${f(x + 5.5)} ${f(b)}`;
      }
    });
    put("line", "d", d || "M0 0");
    const [w, smile, open] = p.mouth;
    const mx = fx * 1.12 + p.gaze[0];
    const my = fy + 8.5;
    put("mouth", "d", `M${f(mx - w)} ${f(my)}Q${f(mx)} ${f(my + smile)} ${f(mx + w)} ${f(my)}Q${f(mx)} ${f(my + smile + open * 2)} ${f(mx - w)} ${f(my)}Z`);

    if (glasses) {
      // Gözlük yüzle birlikte kayar, uzaktaki camı daralır; sapları gövdenin kenarında kalır.
      const y = fy - 2.6;
      const tall = 9.8;
      let frame = "";
      const inner = ([-1, 1] as const).map((s) => {
        const x = fx + s * K.eye * (1 - abs(p.turn) * 0.14);
        const w = K.lens * (1 - max(0, p.turn * -s) * 0.2);
        const [r, q] = [w * 0.76, tall * 0.8];
        frame += `M${f(x - w + r)} ${f(y - tall)}H${f(x + w - r)}Q${f(x + w)} ${f(y - tall)} ${f(x + w)} ${f(y - tall + q)}V${f(y + tall - q)}Q${f(x + w)} ${f(y + tall)} ${f(x + w - r)} ${f(y + tall)}H${f(x - w + r)}Q${f(x - w)} ${f(y + tall)} ${f(x - w)} ${f(y + tall - q)}V${f(y - tall + q)}Q${f(x - w)} ${f(y - tall)} ${f(x - w + r)} ${f(y - tall)}Z`;
        if (s * (x + s * w) < K.ear - 1) frame += `M${f(x + s * w)} ${f(y - 1)}L${s * K.ear} ${f(y - 3.5)}`;
        return x - s * w;
      });
      put("glasses", "d", `${frame}M${f(inner[0]!)} ${f(y - 2)}Q${f((inner[0]! + inner[1]!) / 2)} ${f(y - 5)} ${f(inner[1]!)} ${f(y - 2)}`);
    }

    let legs = "";
    const foot = p.turn < -0.4 ? [-1, -1] : p.turn > 0.4 ? [1, 1] : [-1, 1];
    [-1, 1].forEach((s, i) => {
      const h = B(s * K.hip, -K.leg - 3);
      const q = p.step + (i ? PI : 0);
      const x = p.x + s * K.hip + cos(q) * 6 * p.walk;
      const y = p.y - max(0, sin(q)) * 10 * p.walk - 3;
      legs += `M${f(h[0])} ${f(h[1])}Q${f((h[0] + x) / 2 + foot[i]! * 1.5)} ${f((h[1] + y) / 2)} ${f(x)} ${f(y)}h${foot[i]! * 7}`;
    });
    put("legs", "d", legs);

    // Kollar iki kemiktir; hedef uzaksa lastik gibi biraz uzar.
    ([[p.l, p.lw, -1], [p.r, p.rw, 1]] as const).forEach(([rest, reach, s], i) => {
      const S = B(s * K.shoulder[0], K.shoulder[1]);
      const H: Point = [mix(S[0] + rest[0], reach[0], reach[2]), mix(S[1] + rest[1], reach[1], reach[2])];
      const [dx, dy] = [H[0] - S[0], H[1] - S[1]];
      const D = max(1, hypot(dx, dy));
      const L = max(K.bone, D / 1.96);
      const u = Math.sqrt(max(0, L * L - (D * D) / 4));
      const side = -s * (dy >= 0 ? 1 : -1);
      const E: Point = [(S[0] + H[0]) / 2 - ((side * dy) / D) * u, (S[1] + H[1]) / 2 + ((side * dx) / D) * u];
      put(i ? "armR" : "armL", "d", `M${f(S[0])} ${f(S[1])}Q${f(mix((S[0] + H[0]) / 2, E[0], 1.25))} ${f(mix((S[1] + H[1]) / 2, E[1], 1.25))} ${f(H[0])} ${f(H[1])}`);
      if (!i || !holds) return;
      // Kitap, kolun uzandığı yönde elin ötesindedir; kol nereye giderse o da gider.
      const [x, y] = [H[0] + (dx / D) * 11, H[1] + (dy / D) * 11];
      // El gövdenin önüne gelince (ağzını kapatırken) yüzün altına iner; baş hizasını geçen el için bu kural yoktur.
      const front = (1 - ease(34, 52, abs(x - p.x))) * ease(-92, -66, H[1] - p.y);
      const tilt = (atan2(dy, dx) / RAD - 62) * 0.32 * (1 - front) + p.rot * 0.6 - 5;
      put("held", "transform", `translate(${f(x)} ${f(mix(y, max(y, p.y - 21), front))}) rotate(${f(tilt)})`);
    });
  };
}
