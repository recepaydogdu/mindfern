import { memo, type ReactNode } from "react";
import type { TagColor } from "../store/look";

const WIDTH = 1600;
const HEIGHT = 236;

/** Aynı sayıdan hep aynı diziyi üretir; çizim saklanmaz, her seferinde yeniden kurulur. */
function random(seed: number) {
  let state = seed >>> 0;
  return (from: number, to: number) => {
    state = (state + 0x6d2b79f5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), 1 | state);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return from + (((x ^ (x >>> 14)) >>> 0) / 2 ** 32) * (to - from);
  };
}
type Random = ReturnType<typeof random>;

const n = (value: number) => value.toFixed(1);

/** Bir noktadan verilen yöne uzanan, iki ucu sivri yaprak. */
function leaf(x: number, y: number, angle: number, length: number, fat = 0.3) {
  const [dx, dy] = [Math.cos(angle) * length, Math.sin(angle) * length];
  const side = (by: number) => `${n(x + dx * 0.4 - dy * by)} ${n(y + dy * 0.4 + dx * by)}`;
  return `M${n(x)} ${n(y)}Q${side(fat)} ${n(x + dx)} ${n(y + dy)}Q${side(-fat)} ${n(x)} ${n(y)}Z`;
}

/** Ucuna doğru incelen, kıvrılan bir eğrelti dalı. */
function frond(x: number, y: number, length: number, lean: number) {
  const pairs = Math.round(length / 9);
  let path = "";
  let angle = -Math.PI / 2 + lean * 0.3;
  for (let i = 0; i < pairs; i++) {
    const t = i / pairs;
    const size = length * 0.34 * Math.sin(Math.PI * (0.18 + 0.8 * t));
    path += leaf(x, y, angle - 1.05, size) + leaf(x, y, angle + 1.05, size) + leaf(x, y, angle, 14, 0.12);
    x += Math.cos(angle) * 9;
    y += Math.sin(angle) * 9;
    angle += (lean * 1.5) / pairs;
  }
  return path + leaf(x, y, angle, 12);
}

function ferns(pick: Random): ReactNode[] {
  return Array.from({ length: 26 }, (_, i) => (
    <path
      key={i}
      d={frond(i * 64 + pick(-24, 24), HEIGHT + 6, pick(90, 215), pick(-1, 1))}
      fill={i % 3 ? "var(--first)" : "var(--second)"}
      opacity={pick(0.45, 0.95)}
    />
  ));
}

function hills(pick: Random): ReactNode[] {
  const wave = (base: number, height: number) => {
    const [a, b] = [pick(0, 6), pick(0, 6)];
    let path = `M0 ${HEIGHT}`;
    for (let x = 0; x <= WIDTH; x += 20) {
      path += `L${x} ${n(base - height * (Math.sin(x / 190 + a) + 0.5 * Math.sin(x / 83 + b)))}`;
    }
    return `${path}L${WIDTH} ${HEIGHT}Z`;
  };
  return [
    <circle key="sun" cx={pick(560, 1040)} cy={pick(66, 96)} r={pick(26, 44)} fill="var(--second)" opacity={0.85} />,
    <path key="far" d={wave(142, 22)} fill="var(--first)" opacity={0.35} />,
    <path key="mid" d={wave(172, 17)} fill="var(--second)" opacity={0.45} />,
    <path key="near" d={wave(202, 12)} fill="var(--first)" opacity={0.85} />,
  ];
}

function leaves(pick: Random): ReactNode[] {
  return Array.from({ length: 60 }, (_, i) => (
    <path
      key={i}
      d={leaf((i % 20) * 82 + pick(0, 70), Math.floor(i / 20) * 78 + pick(10, 80), pick(0, 6.3), pick(28, 74), 0.36)}
      fill={pick(0, 1) < 0.6 ? "var(--first)" : "var(--second)"}
      opacity={pick(0.35, 0.9)}
    />
  ));
}

/** Kesilmiş ağaç halkaları. */
function rings(pick: Random): ReactNode[] {
  return Array.from({ length: 6 }, (_, tree) => {
    const [x, y, size] = [tree * 290 + pick(0, 150), pick(40, 220), pick(80, 170)];
    return Array.from({ length: Math.floor(size / 13) }, (_, i) => (
      <ellipse
        key={`${tree}-${i}`}
        cx={x + pick(-2, 2)}
        cy={y}
        rx={(i + 1) * 13}
        ry={(i + 1) * pick(11.5, 13)}
        fill="none"
        stroke={tree % 2 ? "var(--first)" : "var(--second)"}
        strokeWidth={pick(2, 5.5)}
        opacity={0.75}
      />
    ));
  }).flat();
}

const SCENES = [ferns, hills, leaves, rings];
export const SCENE_NAMES = ["ferns", "hills", "leaves", "rings"] as const;

/** Bu sayının hangi çizimi verdiği: `SCENE_NAMES` içindeki sırası. */
export const sceneOf = (seed: number) => Math.floor(random(seed)(0, SCENES.length));

export const CoverArt = memo(function CoverArt(props: { seed: number; first: TagColor; second: TagColor }) {
  const pick = random(props.seed);
  const scene = SCENES[Math.floor(pick(0, SCENES.length))]!;
  return (
    <svg
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      preserveAspectRatio="xMidYMax slice"
      aria-hidden
      className="cover-art"
      style={
        { "--first": `var(--tag-${props.first}-fill)`, "--second": `var(--tag-${props.second}-fill)` } as React.CSSProperties
      }
    >
      {scene(pick)}
    </svg>
  );
});
