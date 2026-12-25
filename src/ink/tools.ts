import { TAG_COLORS } from "../store/look";
import type { Json } from "../store/types";
import { type InkColor, isInkColor, type Pen, PENS, SIZE_RANGE } from "./model";

/** Ayarlarda saklanan kalem takımı. */
export const INK_TOOLS = "ink";
export type Tool = Pen | "eraser" | "lasso";
export interface Tools {
  tool: Tool;
  pens: Record<Pen, { size: number; color: InkColor }>;
  eraser: { whole: boolean; size: number };
  /** Düz çizgi çizer. */
  ruler: boolean;
  /** Kendi seçtiği renkler, yenisi başta. */
  colors: InkColor[];
}
const MOST_COLORS = 6;
const FIRST: Tools = {
  tool: "ballpoint",
  pens: { ballpoint: { size: 2.5, color: "text" }, fountain: { size: 6, color: "blue" }, pencil: { size: 3, color: "text" }, highlighter: { size: 20, color: "amber" } },
  eraser: { whole: false, size: 18 },
  ruler: false,
  colors: [],
};

const record = (value: unknown) => (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
export function readTools(value: unknown): Tools {
  const { tool, pens, eraser, ruler, colors } = record(value);
  const size = (value: unknown, name: Pen | "eraser", fallback: number) => (typeof value === "number" && Number.isFinite(value) ? Math.max(SIZE_RANGE[name][0], Math.min(SIZE_RANGE[name][1], value)) : fallback);
  return {
    tool: ([...PENS, "eraser", "lasso"] as const).find((each) => each === tool) ?? FIRST.tool,
    pens: Object.fromEntries(
      PENS.map((pen) => {
        const saved = record(record(pens)[pen]);
        return [pen, { size: size(saved.size, pen, FIRST.pens[pen].size), color: isInkColor(saved.color) ? saved.color : FIRST.pens[pen].color }];
      }),
    ) as Tools["pens"],
    eraser: { whole: record(eraser).whole === true, size: size(record(eraser).size, "eraser", FIRST.eraser.size) },
    ruler: ruler === true,
    colors: (Array.isArray(colors) ? colors : []).filter((color): color is InkColor => isInkColor(color) && color.startsWith("#")).slice(0, MOST_COLORS),
  };
}
export const storeTools = (tools: Tools) => tools as unknown as NonNullable<Json>;
export const withColor = (colors: InkColor[], color: InkColor) => (color.startsWith("#") ? [color, ...colors.filter((each) => each !== color)].slice(0, MOST_COLORS) : colors);
export const PALETTE: InkColor[] = ["text", ...TAG_COLORS.filter((name) => name !== "gray"), "gray"];
