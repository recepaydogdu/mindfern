import { type ReactNode, useId } from "react";
import { BODY } from "./rig";
import type { Mascot, MascotArea } from "./settings";
import "./wear.css";

/*
 * Potto ile Ferni'nin kıyafetleri. Parçalar `Duo.tsx` içindeki çizimin aralarına girer: gövdenin ardına, gövdenin üstüne
 * (yüzün altına) ve ele. Gövdenin içindekiler onunla birlikte eğilir; eldekini ve gözlüğü `rig.ts` taşır.
 */
interface Wear {
  /** Gövdenin ardında. */
  behind?: ReactNode;
  /** Gövdenin biçimine göre kesilen kumaş. */
  cloth?: ReactNode;
  /** Kumaşın üstünde, kesilmeden. */
  over?: ReactNode;
  held?: ReactNode;
  glasses?: true;
}

type Color = "suit" | "suit-deep" | "shirt" | "shirt-edge" | "gold" | "gold-deep" | "red" | "red-deep" | "bag" | "bag-deep" | "wool" | "wool-deep" | "under" | "vest" | "vest-deep" | "piping";
const ink = (color: Color) => `var(--wear-${color})`;

const Fill = ({ d, color, edge, wide }: { d: string; color: Color; edge?: Color; wide?: number }) => (
  <path d={d} style={{ fill: ink(color), ...(edge && { stroke: ink(edge), strokeWidth: wide, strokeLinejoin: "round" }) }} />
);
const Line = ({ d, color, wide }: { d: string; color: Color; wide: number }) => <path d={d} style={{ fill: "none", stroke: ink(color), strokeWidth: wide, strokeLinecap: "round", strokeLinejoin: "round" }} />;
const Box = ({ x, y, w, h, r, color }: { x: number; y: number; w: number; h: number; r: number; color: Color }) => <rect x={x} y={y} width={w} height={h} rx={r} style={{ fill: ink(color) }} />;
/** Bir yanı çizilir, öbür yanı onun aynasıdır. */
const Both = ({ children }: { children: ReactNode }) => (
  <>
    {children}
    <g transform="scale(-1 1)">{children}</g>
  </>
);

/** Kumaşın üst kenarı ağzın altından geçer: yanlarda `side`, ortada `neck` yüksekliğinde; `half` yarı eni. */
const CUT = {
  potto: { side: -55, neck: -30.5, half: 38, steep: 0.86, sag: -4 },
  ferni: { side: -70, neck: -37.5, half: 56, steep: 0.84, sag: -3 },
} as const satisfies Record<Mascot, unknown>;
function hem(kind: Mascot, down = 0) {
  const { side, neck, half, steep, sag } = CUT[kind];
  const [top, mid] = [side + down, neck + down];
  return `M${-half} ${top}C${-half * steep} ${mid + sag} ${-half / 2} ${mid} 0 ${mid}C${half / 2} ${mid} ${half * steep} ${mid + sag} ${half} ${top}`;
}
const Fabric = ({ kind, color, edge }: { kind: Mascot; color: Color; edge: Color }) => (
  <>
    <Fill d={`${hem(kind)}V0H${-CUT[kind].half}Z`} color={color} />
    <Line d={hem(kind, 1.2)} color={edge} wide={2.6} />
  </>
);

/** Kapağı kolun ucundaki elin arkasında durur; ortası elin ötesine gelir. */
const Book = ({ cover, back }: { cover: Color; back: Color }) => (
  <>
    <Box x={-13} y={-16} w={27} h={33} r={3} color={back} />
    <Box x={-10} y={-13.5} w={25} h={28} r={1.5} color="shirt" />
    <Box x={-13} y={-16} w={25} h={30} r={3} color={cover} />
    <Box x={-7} y={-9} w={13} h={7} r={1.5} color="shirt" />
  </>
);

const STRAP = "M27-72C22-56 25-40 33-26";
const WEAR: Record<MascotArea, Record<Mascot, Wear>> = {
  /** Takım elbise: Potto kravatlı, Ferni papyonlu ve cep mendilli. */
  work: {
    potto: {
      cloth: (
        <>
          <Fabric kind="potto" color="suit" edge="suit-deep" />
          <Fill d="M-13-33.5H13L0-15Z" color="shirt" />
          <Both>
            <Fill d="M12-36.5L17.5-28.5L13-25L2.5-18H14L30-34V-44Z" color="suit-deep" />
          </Both>
        </>
      ),
      over: (
        <g transform="translate(0 -29.5) scale(1.02)">
          <Fill d="M-3 4H3L6 14.5L0 20L-6 14.5Z" color="gold" />
          <Fill d="M-5-1H5L3 5.5H-3Z" color="gold-deep" />
        </g>
      ),
    },
    ferni: {
      cloth: (
        <>
          <Fabric kind="ferni" color="suit" edge="suit-deep" />
          <Fill d="M-19-40.5H19L0-14Z" color="shirt" />
          <Both>
            <Fill d="M18-44.5L27-33.5L20-29.5L3-15H20L48-40V-52Z" color="suit-deep" />
          </Both>
          <Fill d="M29-30H41L39.5-24H30.5Z" color="gold" />
        </>
      ),
      over: (
        <g transform="translate(0 -33.5)">
          <Both>
            <Fill d="M1.5 0L14-7Q16.5 0 14 7Z" color="red" edge="red" wide={2} />
          </Both>
          <Box x={-3.6} y={-4.2} w={7.2} h={8.4} r={2.4} color="red-deep" />
        </g>
      ),
    },
  },
  /** Öğreniyorum: Potto'da sırt çantası, Ferni'de gözlük ve kitap. */
  learn: {
    potto: {
      behind: (
        <>
          <Box x={-50} y={-68} w={100} h={49} r={16} color="bag" />
          <Both>
            <Fill d="M37-44H49V-34A14 14 0 0 1 37-21Z" color="bag-deep" />
          </Both>
        </>
      ),
      cloth: (
        <Both>
          <Line d={STRAP} color="bag" wide={8} />
          <Line d={STRAP} color="bag-deep" wide={1.4} />
          <Box x={20.5} y={-37} w={11} h={5.5} r={1.5} color="shirt" />
        </Both>
      ),
    },
    ferni: { held: <Book cover="red" back="red-deep" />, glasses: true },
  },
  /** Öğretiyorum: Potto'da gözlük ve hırka, Ferni'de örgü yelek ve kitap. */
  teach: {
    potto: {
      cloth: (
        <>
          <Fabric kind="potto" color="wool" edge="wool-deep" />
          <Fill d="M-11-33.5H11L0-17Z" color="under" />
          <Line d="M-12-31.5L0-17.5L12-31.5" color="wool-deep" wide={3} />
        </>
      ),
      glasses: true,
    },
    ferni: {
      cloth: (
        <>
          <Fabric kind="ferni" color="vest" edge="vest-deep" />
          <Fill d="M-17-40.5H17L0-20Z" color="shirt" />
          <Line d="M-18-38.5L0-19L18-38.5" color="piping" wide={2.6} />
        </>
      ),
      over: (
        <Both>
          <Fill d="M0-36L15-40.5L17-33.5L7.5-28.5Z" color="shirt" edge="shirt-edge" wide={1} />
        </Both>
      ),
      held: <Book cover="bag" back="bag-deep" />,
    },
  },
};
export const wearOf = (kind: Mascot, area: MascotArea | undefined): Wear | undefined => area && WEAR[area][kind];

/** Gövdeye giyilen: kumaş gövdenin kenarında biter. */
export function Clothes({ kind, wear: { cloth, over } }: { kind: Mascot; wear: Wear }) {
  const id = useId();
  if (!cloth) return null;
  return (
    <>
      <clipPath id={id}>
        <path d={BODY[kind][0]![1]} />
      </clipPath>
      <g clipPath={`url(#${id})`}>{cloth}</g>
      {over}
    </>
  );
}
