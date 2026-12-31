import type { Language } from "../i18n";
import type { SpaceKind } from "../spaces/own";
import type { Space } from "../store/types";

/* Örnek defterin dört alanı, adları ve adresleri. Asıl uygulama da buradan okur; bu dosya örneğin kodunu çağırmaz. */

/** Alanın kimliği aynı zamanda `sample.rs`in tanıdığı sözcük ve İngilizce adresteki değerdir. */
export const AREAS = ["work", "study", "teach", "personal"] as const;
export type Area = (typeof AREAS)[number];

const ABOUT: Record<Area, { tr: string; en: string; address: string; icon: { name: string; color: string }; kind: SpaceKind }> = {
  work: { tr: "İş", en: "Work", address: "is", icon: { name: "briefcase", color: "blue" }, kind: { kind: "work" } },
  study: { tr: "Eğitim", en: "Study", address: "egitim", icon: { name: "school", color: "teal" }, kind: { kind: "study", role: "learn" } },
  teach: { tr: "Öğretmen", en: "Teaching", address: "egitim-ogretmen", icon: { name: "book", color: "teal" }, kind: { kind: "study", role: "teach" } },
  personal: { tr: "Kişisel", en: "Personal", address: "kisisel", icon: { name: "home", color: "orange" }, kind: { kind: "personal" } },
};
export const kindOf = (area: Area): SpaceKind => ABOUT[area].kind;
/** Kişinin alanına uyan örnek; türü yoksa ya da "Kendim kurarım" ise yok. */
export const areaFor = (own: SpaceKind | undefined): Area | undefined => AREAS.find((area) => kindOf(area).kind === own?.kind && kindOf(area).role === own?.role);
export const areaList = (language: Language): Space[] => AREAS.map((id, i) => ({ id, name: ABOUT[id][language], icon: ABOUT[id].icon, first: i === 0 }));
export const isArea = (id: string): id is Area => (AREAS as readonly string[]).includes(id);

/** /ornek/?alan=kisisel, /try/?space=personal */
const queryOf = (area: Area, language: Language): [name: string, value: string] => (language === "tr" ? ["alan", ABOUT[area].address] : ["space", area]);
/** Adreste yazan alan; yoksa ya da tanınmıyorsa İş. */
export function areaIn(search: string, language: Language): Area {
  const asked = new URLSearchParams(search);
  return AREAS.find((area) => asked.get(queryOf(area, language)[0]) === queryOf(area, language)[1]) ?? "work";
}
/** Aynı adresin öbür alandaki hâli; kalanına dokunulmaz. */
export function withArea(address: string, area: Area, language: Language): string {
  const next = new URL(address);
  next.searchParams.set(...queryOf(area, language));
  return next.href;
}
