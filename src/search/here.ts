import { BOARD } from "../board/model";
import { DATABASE } from "../database/model";
import { INK } from "../ink/model";
import { SHEET } from "../sheet/model";
import type { Hit, Narrow, Page, What } from "../store/types";
import type { Workspace } from "../store/workspace";
import { fold } from "../ui/fold";

/** En çok bu kadar sonuç gösterilir. */
const SHOWN = 50;

/** Sayfanın içine bakmadan bilinen türleri. İçindeki tabloyu, çizimi ve sesi yalnız depo bilir. */
export function kindsOf(page: Page): What[] {
  if (page.kind === "page") return ["page"];
  if (page.kind === BOARD) return ["board"];
  if (page.kind === SHEET) return ["sheet"];
  if (page.kind === INK) return ["ink"];
  if (page.kind !== DATABASE) return [];
  const cards = Array.isArray(page.views) && page.views.some((view) => (view as { type?: unknown } | null)?.type === "board");
  return cards ? ["table", "cards"] : ["table"];
}

/** Bağlantı yokken eldekilerde arama: başlıklar, günler ve sayfaların türü. Sırası `server/src/search.ts` ile aynıdır. */
export function searchHere(space: Workspace, wanted: string, narrow: Narrow = {}): Hit[] {
  const parts = fold(wanted).split(/\s+/).filter(Boolean);
  const { since = 0, until = Number.POSITIVE_INFINITY, what } = narrow;
  const within = (time: number) => time >= since && time < until;
  const timed = narrow.since !== undefined || narrow.until !== undefined;
  const at = (page: Page) => (timed && within(page.created_at) ? page.created_at : page.edited_at);
  return space
    .livePages()
    .filter((page) => !space.inTemplate(page.id) && parts.every((part) => fold(page.title).includes(part)))
    .filter((page) => (within(page.created_at) || within(page.edited_at)) && (!what || kindsOf(page).includes(what)))
    .sort((a, b) => at(b) - at(a))
    .slice(0, SHOWN)
    .map(({ id }) => ({ id, lines: [], cut: false, inside: false }));
}
