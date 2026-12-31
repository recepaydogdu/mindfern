import { createHash } from "node:crypto";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, expect, it } from "vitest";
import { Duo } from "../src/mascot/Duo";
import { BREATH, breath, DOZING, MOVES, seeking, talking } from "../src/mascot/moves";
import { type Pose, REST, rig } from "../src/mascot/rig";
import { type Mascot, MASCOTS } from "../src/mascot/settings";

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
