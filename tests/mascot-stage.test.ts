import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BREATH, breath, MOVES } from "../src/mascot/moves";
import { PARTS, REST, shift } from "../src/mascot/rig";
import { MASCOTS } from "../src/mascot/settings";
import { type Mood, Stage } from "../src/mascot/stage";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame", "performance"] });
  let seed = 7;
  vi.spyOn(Math, "random").mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function scene(mood: Partial<Mood> = {}) {
  /** Ekranın değiştiği anlar. */
  const drawn = new Set<number>();
  const svgs = MASCOTS.map((kind) => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    for (const name of PARTS) {
      const part = svg.appendChild(document.createElementNS("http://www.w3.org/2000/svg", "path"));
      part.dataset.part = name;
      const write = part.setAttribute.bind(part);
      part.setAttribute = (...all) => (drawn.add(performance.now()), write(...all));
    }
    return { kind, svg };
  });
  const stage = new Stage(svgs, { still: false, lively: true, ...mood }, () => false);
  stage.start();
  const count = (ms: number) => {
    drawn.clear();
    vi.advanceTimersByTime(ms);
    return drawn.size;
  };
  const eye = (i: number, name: string) => svgs[i]!.svg.querySelector('[data-part="eyeL"]')!.getAttribute(name);
  /** Potto'nun sağ elinin yeri. */
  const arm = () => svgs[0]!.svg.querySelector('[data-part="armR"]')!.getAttribute("d")!.split(" ").slice(-2).map(Number);
  return { stage, count, drawn, eye, arm };
}
const MINUTES = 5 * 60_000;

it("canlıyken az, sakinken çok daha az çizer; ikisi de donup kalmaz", () => {
  const lively = scene().count(MINUTES);
  const calm = scene({ lively: false }).count(MINUTES);
  // Eskisi canlıda saniyede 14, sakinde 9 çiziyordu.
  expect(lively / 300).toBeLessThan(8);
  expect(calm).toBeLessThan(lively / 3);
  expect(calm / 300).toBeGreaterThan(0.5);
});

it("sakinken iki kıpırtı arasında hiçbir şey çalışmaz", () => {
  const { count, drawn } = scene({ lively: false });
  const frames = vi.spyOn(globalThis, "requestAnimationFrame");
  const timers = vi.spyOn(window, "setTimeout");
  count(MINUTES);
  expect(frames.mock.calls.length + timers.mock.calls.length).toBeLessThan(drawn.size * 1.6);
  const times = [...drawn].sort((a, b) => a - b);
  expect(Math.max(...times.map((at, i) => at - (times[i - 1] ?? at)))).toBeGreaterThan(3000);
});

it("hızlı hareket saniyede otuz kez çizilir", () => {
  const { stage, count } = scene({ lively: false });
  count(10_000);
  stage.act("ferni", "hop");
  expect(count(1000)).toBeGreaterThanOrEqual(26);
});

it("atlanan karelerde gözle görülecek bir kayma olmaz: her nefes ve oyun arada yakalanır", () => {
  // Duran yer ile hızlı yer arasındaki geçiş, hareketin kendisi önceden bilindiği için kaçmaz.
  expect(shift(MOVES.ferni.hop!.pose(0), MOVES.ferni.hop!.pose(2 / 30))).toBeGreaterThan(2);
  expect(shift(REST, {})).toBe(0);
  for (const kind of MASCOTS) {
    expect(shift(breath(kind, 0), breath(kind, BREATH))).toBeCloseTo(0);
    for (let t = 0; t < BREATH; t += 0.01) expect(shift(breath(kind, t), breath(kind, t + 0.01))).toBeLessThan(0.25);
  }
});

it("göz kırpar: kapanır, hemen yeniden açılır", () => {
  const { count, eye } = scene({ lively: false });
  let shut = 0;
  let longest = 0;
  let from = 0;
  for (let ms = 0; ms < 60_000; ms += 20) {
    count(20);
    const closed = eye(1, "visibility") === "hidden";
    if (closed && !from) (from = ms), shut++;
    if (!closed && from) (longest = Math.max(longest, ms - from)), (from = 0);
  }
  expect(shut).toBeGreaterThan(4);
  expect(longest).toBeLessThan(260);
});

it("fareye bakar, fare durunca yeniden sana döner", () => {
  const { stage, count, eye } = scene({ lively: false });
  count(1000);
  const before = Number(eye(0, "cx"));
  stage.look(900, 0);
  count(700);
  expect(Number(eye(0, "cx"))).toBeGreaterThan(before + 5);
  count(6000);
  expect(Number(eye(0, "cx"))).toBeCloseTo(before, 0);
});

it("uyuklayınca durur, uyanınca gözünü açar", () => {
  const { stage, count, eye } = scene();
  count(1000);
  stage.doze(true);
  count(1200);
  expect(eye(0, "visibility")).toBe("hidden");
  expect(vi.getTimerCount()).toBe(0);
  stage.doze(false);
  count(400);
  expect(eye(0, "visibility")).toBe("inherit");
});

it("söz bitince konuşanın kolu bir karede inmez", () => {
  const { stage, arm } = scene();
  vi.advanceTimersByTime(1000);
  let most = 0;
  for (let n = 0; n < 12; n++) {
    stage.talk("potto", 1500);
    vi.advanceTimersByTime(1400);
    let last = arm();
    for (let ms = 0; ms < 900; ms += 8) {
      vi.advanceTimersByTime(8);
      const now = arm();
      most = Math.max(most, Math.hypot(now[0]! - last[0]!, now[1]! - last[1]!));
      last = now;
    }
  }
  expect(most).toBeLessThan(18);
});
