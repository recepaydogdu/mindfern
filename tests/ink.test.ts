// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { pathText, toSvg } from "../src/ink/draw";
import { Ink } from "../src/ink/ink";
import { around, bottomOf, copyStrokes, emptyDrawing, erasePart, eraseWhole, lassoed, moved, newStroke, readInk, straightEnd, type Stroke, toStoredInk } from "../src/ink/model";
import { readTools } from "../src/ink/tools";

const line = (from: [number, number], to: [number, number], look: Partial<Stroke> = {}) => newStroke({ pen: "ballpoint", color: "text", size: 2, ...look }, [...from, 0.5, ...to, 0.5]);
const long = line([0, 100], [200, 100]);

describe("el yazısı", () => {
  it("silgi yalnız değdiği yeri keser", () => {
    const cut = erasePart([long], { x: 100, y: 80 }, { x: 100, y: 120 }, 10);
    expect(cut).toHaveLength(2);
    const [left, right] = cut.map((stroke) => around([stroke])!);
    expect(left!.x + left!.w).toBeGreaterThan(80);
    expect(left!.x + left!.w).toBeLessThan(93);
    expect(right!.x).toBeGreaterThan(107);
    expect(right!.x + right!.w).toBeCloseTo(201, 0);
    // Kesilen düz çizgi binlerce noktaya bölünmez.
    expect(cut[0]!.points.length).toBeLessThan(30);
  });

  it("silgi değmeyince ve bütün çizgi kipinde", () => {
    const all = [long, line([0, 300], [200, 300])];
    expect(erasePart(all, { x: 100, y: 200 }, { x: 110, y: 200 }, 10)).toBe(all);
    expect(eraseWhole(all, { x: 100, y: 200 }, { x: 110, y: 200 }, 10)).toBe(all);
    // Hızlı geçişte aradaki çizgi de silinir.
    expect(eraseWhole(all, { x: 100, y: 0 }, { x: 100, y: 200 }, 5)).toEqual([all[1]]);
    expect(erasePart([line([5, 5], [5, 5])], { x: 5, y: 5 }, { x: 5, y: 5 }, 10)).toEqual([]);
  });

  it("kement, taşıma ve çoğaltma", () => {
    const loop = [{ x: -10, y: 50 }, { x: 150, y: 50 }, { x: 150, y: 150 }, { x: -10, y: 150 }];
    const other = line([140, 100], [400, 100]);
    expect(lassoed([long, other], loop)).toEqual([long.id]);
    expect(moved(long, 5, -5).points).toEqual([5, 95, 0.5, 205, 95, 0.5]);
    const [copy] = copyStrokes([long], 10);
    expect(copy!.id).not.toBe(long.id);
    expect(bottomOf([long, moved(long, 0, 50)])).toBe(151);
  });

  it("cetvel yataya ve dikeye oturur", () => {
    expect(straightEnd({ x: 0, y: 0 }, { x: 100, y: 3 })).toEqual({ x: 100, y: 0 });
    expect(straightEnd({ x: 0, y: 0 }, { x: 3, y: 100 })).toEqual({ x: 0, y: 100 });
    expect(straightEnd({ x: 0, y: 0 }, { x: 100, y: 30 })).toEqual({ x: 100, y: 30 });
  });

  it("silme sürüklemesi tek adımda geri alınır; vazgeçince eski hâl döner", () => {
    let saved = 0;
    const ink = new Ink({ ...emptyDrawing, strokes: [long] }, () => saved++);
    ink.show([]);
    ink.show([]);
    expect(saved).toBe(0);
    ink.cancel();
    expect(ink.now.strokes).toEqual([long]);
    ink.show([]);
    ink.finish();
    expect([saved, ink.now.strokes.length]).toEqual([1, 0]);
    ink.change({ paper: "grid" });
    ink.undo();
    ink.undo();
    expect(ink.now).toEqual({ ...emptyDrawing, strokes: [long] });
    ink.redo();
    expect(ink.now.strokes).toEqual([]);
    ink.change({ height: 400 }, "height");
    ink.change({ height: 500 }, "height");
    ink.undo();
    expect(ink.now.height).toBe(emptyDrawing.height);
  });

  it("kayıt aynen geri okunur, bozuk çizgi atlanır", () => {
    const drawing = { strokes: [long, line([1, 2], [3, 4], { pen: "highlighter", color: "#a1b2c3", size: 20 })], paper: "dots" as const, height: 500 };
    expect(readInk(JSON.parse(JSON.stringify(toStoredInk(drawing))))).toEqual(drawing);
    const read = readInk({ v: 1, paper: "kötü", height: 9e9, strokes: [null, { pen: "ballpoint", points: [1, 2] }, { pen: "x", points: [1, 2, 3] }, { pen: "pencil", points: [1, 2, 0.5], size: 900, color: "url(x)" }] });
    expect(read).toMatchObject({ paper: "lined", height: 2400, strokes: [{ pen: "pencil", size: 12, color: "text" }] });
  });

  it("her kalem çizilir; resim olarak kaydedilir", () => {
    const strokes = (["ballpoint", "fountain", "pencil", "highlighter"] as const).map((pen) => line([10, 10], [90, 40], { pen }));
    for (const stroke of strokes) expect(pathText(stroke)).toMatch(/^M[\d.-]+ [\d.-]+/);
    const svg = toSvg(strokes, 200, () => "currentColor");
    expect(svg.match(/<path/g)).toHaveLength(4);
    expect(svg).not.toContain("NaN");
    // Fosforlu en altta.
    expect(svg.indexOf('stroke-linecap="butt"')).toBeLessThan(svg.indexOf('stroke-linecap="round"'));
  });

  it("kalem takımı bozuk ayarla da açılır", () => {
    expect(readTools(null).tool).toBe("ballpoint");
    expect(readTools({ tool: "eraser", pens: { pencil: { size: 99, color: "mor" } }, colors: ["#123456", "red", 5] })).toMatchObject({ tool: "eraser", pens: { pencil: { size: 12, color: "text" } }, colors: ["#123456"] });
  });
});
