import type { Json } from "../store/types";

export type Mascot = "potto" | "ferni";
export const MASCOTS: readonly Mascot[] = ["potto", "ferni"];

/**
 * Çalışma alanının türü: kıyafetleri ve söze kattıkları buna göredir. Kişisel, boş ve türü olmayan alanda yoktur;
 * orada her zamanki hâlleriyle dururlar.
 */
export const MASCOT_AREAS = ["work", "learn", "teach"] as const;
export type MascotArea = (typeof MASCOT_AREAS)[number];
/** Alanın türünden: Eğitim'de öğrenmek ile öğretmek ayrı giyinir. */
export function mascotArea(space: { kind: string; role?: string } | undefined): MascotArea | undefined {
  if (space?.kind === "study") return space.role === "teach" ? "teach" : "learn";
  return space?.kind === "work" ? "work" : undefined;
}

/** Her seçeneğin ilki öntanımlıdır. */
export const MASCOT_CHOICES = {
  who: ["both", "potto", "ferni"],
  motion: ["lively", "calm"],
  talk: ["seldom", "never", "often"],
} as const;

/** Potto ile Ferni'nin ayarları; bütün çalışma alanlarında aynıdır. */
export interface MascotSettings {
  show: boolean;
  who: (typeof MASCOT_CHOICES.who)[number];
  motion: (typeof MASCOT_CHOICES.motion)[number];
  /** Kenar çubuğunda ne sıklıkta konuştukları. Arama ayrıdır. */
  talk: (typeof MASCOT_CHOICES.talk)[number];
  search: boolean;
  night: boolean;
}

export const MASCOTS_SETTING = "mascots";

export function readMascots(value: Json | undefined): MascotSettings {
  const saved = (typeof value === "object" && value ? value : {}) as Record<string, unknown>;
  const one = <K extends keyof typeof MASCOT_CHOICES>(key: K) =>
    ((MASCOT_CHOICES[key] as readonly unknown[]).includes(saved[key]) ? saved[key] : MASCOT_CHOICES[key][0]) as MascotSettings[K];
  return { show: saved.show !== false, who: one("who"), motion: one("motion"), talk: one("talk"), search: saved.search !== false, night: saved.night !== false };
}

export const castOf = ({ who }: Pick<MascotSettings, "who">): readonly Mascot[] => (who === "both" ? MASCOTS : [who]);
