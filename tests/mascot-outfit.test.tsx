import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, it } from "vitest";
import { Ferni } from "../src/map/Ferni";
import { Duo } from "../src/mascot/Duo";
import { BREATH, breath, DOZING, MOVES, seeking, talking } from "../src/mascot/moves";
import { type Pose, REST, rig } from "../src/mascot/rig";
import { type Mascot, MASCOT_AREAS, MASCOTS } from "../src/mascot/settings";

beforeAll(() => void ((globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true));

/** Her hareketten, nefesten, konuşmadan, aramadan, uykudan ve yana bakıştan duruşlar. */
const poses = (kind: Mascot): Partial<Pose>[] => [
  {},
  DOZING,
  ...Object.values(MOVES[kind]).flatMap(({ long, pose }) => Array.from({ length: 12 }, (_, i) => pose((long * i) / 11))),
  ...Array.from({ length: 12 }, (_, i) => [breath(kind, (BREATH * i) / 11), talking(kind, i * 0.2, i % 2 ? 1 : -1), seeking(kind, i * 0.17), { turn: i / 5.5 - 1, gaze: [i / 5.5 - 1, 0] as [number, number] }]).flat(),
];
const mount = (node: React.ReactNode) => {
  const place = document.body.appendChild(document.createElement("div"));
  const root = createRoot(place);
  act(() => root.render(node));
  return { place, svg: (kind: Mascot) => place.querySelector<SVGSVGElement>(`svg.${kind}`)!, done: () => (act(() => root.unmount()), place.remove()) };
};

it("kıyafet yokken çizim ve bütün hareketler eskisiyle harfi harfine aynıdır", () => {
  const { place, svg, done } = mount(<Duo cast={MASCOTS} motion="lively" moving={false} paused onPoke={() => {}} />);
  const seen = createHash("sha256").update(place.innerHTML);
  for (const kind of MASCOTS) {
    const draw = rig(kind, svg(kind));
    for (const pose of poses(kind)) {
      draw({ ...structuredClone(REST), ...pose });
      seen.update(svg(kind).outerHTML);
    }
  }
  // Kıyafetlerden önceki kodla alındı.
  expect(seen.digest("hex")).toBe("e8c9a285a82a46972b207614ba3395beb7240404bbbb6e6981feb1d34b835400");
  done();
});

/** "translate(x y) rotate(a)" ile kolun son noktası. */
const numbers = (text: string) => text.match(/-?[\d.]+/g)!.map(Number);

it("kitap her harekette elin yanındadır ve bir anda savrulmaz", () => {
  for (const area of ["learn", "teach"] as const) {
    const { svg, done } = mount(<Duo cast={MASCOTS} area={area} motion="lively" moving={false} paused />);
    const draw = rig("ferni", svg("ferni"));
    const at = () => {
      const [x, y, angle] = numbers(svg("ferni").querySelector('[data-part="held"]')!.getAttribute("transform")!);
      const [hx, hy] = numbers(svg("ferni").querySelector('[data-part="armR"]')!.getAttribute("d")!).slice(-2);
      return { x: x!, y: y!, angle: angle!, far: Math.hypot(x! - hx!, y! - hy!) };
    };
    for (const [name, { long, pose }] of Object.entries(MOVES.ferni)) {
      let last: ReturnType<typeof at> | undefined;
      for (let t = 0; t <= long; t += 1 / 60) {
        draw({ ...structuredClone(REST), ...pose(t) });
        const now = at();
        // Kitabın yarı boyu 16 birimdir, el de yarım kalınlık taşar: el hep kitaba değer.
        expect(now.far, `${name} ${t}`).toBeLessThan(19.5);
        expect(Math.abs(now.angle), `${name} ${t}`).toBeLessThan(80);
        if (last) expect(Math.abs(now.angle - last.angle), `${name} ${t}`).toBeLessThan(25);
        last = now;
      }
    }
    done();
  }
});

it("gözlük bakılan yana kayar, göz camın içinde kalır", () => {
  const { svg, done } = mount(<Duo cast={["ferni"]} area="learn" motion="lively" moving={false} paused />);
  const draw = rig("ferni", svg("ferni"));
  const part = (name: string) => svg("ferni").querySelector(`[data-part="${name}"]`)!;
  const lefts: number[] = [];
  for (const turn of [-1, -0.5, 0, 0.5, 1]) {
    draw({ ...structuredClone(REST), turn, gaze: [turn, 0] });
    const frames = part("glasses").getAttribute("d")!.split("M").filter((each) => each.endsWith("Z"));
    expect(frames).toHaveLength(2);
    lefts.push(numbers(frames[0]!)[0]!);
    ["eyeL", "eyeR"].forEach((eye, i) => {
      const xs = frames[i]!.match(/[HM](-?[\d.]+)/g)!.map((each) => Number(each.slice(1)));
      const x = Number(part(eye).getAttribute("cx"));
      expect(x).toBeGreaterThan(Math.min(...xs) - 9);
      expect(x).toBeLessThan(Math.max(...xs) + 9);
    });
  }
  expect(lefts).toEqual(lefts.toSorted((a, b) => a - b));
  done();
});

it("tek başına duran çizim de giyinir; kıyafetsizken eskisi gibidir", () => {
  for (const area of MASCOT_AREAS) {
    const { place, done } = mount(<Ferni happy area={area} />);
    expect(place.querySelector("svg.ferni")!.getAttribute("aria-hidden")).toBe("true");
    expect(place.querySelectorAll('[data-part="held"]')).toHaveLength(area === "work" ? 0 : 1);
    expect(place.querySelector('[data-part="armR"]')!.getAttribute("d")).toMatch(/^M/);
    done();
  }
  const { place, done } = mount(<Ferni happy={false} />);
  expect(place.querySelector("[data-part]")).toBeNull();
  done();
});
