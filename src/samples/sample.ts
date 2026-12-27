import type { Page } from "../store/types";

/** Sayfaya ya da satıra hiç dokunulmamış örnek mi (`mark.ts`)? */
export const isSample = (page: Page | undefined): boolean => (page?.style as { sample?: unknown } | null | undefined)?.sample === true;
