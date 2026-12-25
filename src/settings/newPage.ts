import { newCover, PAGE_FONTS, readStyle, type PageStyle } from "../store/look";
import type { Json, Page } from "../store/types";

/** Boş açılan sayfaların görünüşü. */
export const NEW_PAGE = "newPage";
export interface NewPage extends Pick<PageStyle, "font" | "wide"> {
  cover: boolean;
}
export const ROWS_OPEN = "rowsOpen";
/** `false` ise "+" örnek sormaz, hep boş açar. */
export const SAMPLES = "samples";
export const ROWS = ["side", "follow", "page"] as const;
export type RowsOpen = (typeof ROWS)[number];
export const readRowsOpen = (value: Json | undefined): RowsOpen => ROWS.find((choice) => choice === value) ?? "side";

export function readNewPage(value: Json | undefined): NewPage {
  const { font, wide } = readStyle(value ?? null);
  return { font, wide, cover: typeof value === "object" && value !== null && (value as Record<string, unknown>).cover === true };
}

/** Sayfayla birlikte yazılacak değerler; öntanımlıysa hiçbiri. */
export const lookOfNew = ({ font, wide, cover }: NewPage): Partial<Pick<Page, "style" | "cover">> => ({
  ...((font !== PAGE_FONTS[0] || wide) && { style: { font, wide } }),
  ...(cover && { cover: newCover() as Json }),
});
