import type { Language } from "../i18n";
import type { Region } from "../i18n/region";
import type { Json } from "../store/types";
import type { Look } from "../theme/look";
import type { ModeChoice } from "../theme/mode";
import type { CaptureTarget } from "./capture";

/** Hızlı not penceresi ile ana pencerenin konuştuğu olaylar. Notları yalnız ana pencere yazar. */
export interface QuickEvents {
  "quick-ready": null;
  "quick-setup": { language: Language; region: Region; look: Look; mode: ModeChoice; target: CaptureTarget; draft: string; space?: string };
  "quick-keep": { target: CaptureTarget; draft: string };
  "quick-save": { id: string; text: string; target: CaptureTarget };
  /** `page` yoksa eklenemedi. */
  "quick-saved": { id: string; page?: string; place?: string };
  "quick-open": { page: string };
}

/** Taslak ve son seçilen hedef. */
export const QUICK = "quick";
export const readQuick = (value: Json | undefined) => {
  const { target, draft } = (typeof value === "object" && value !== null ? value : {}) as { target?: unknown; draft?: unknown };
  return { target, draft: typeof draft === "string" ? draft : "" };
};
