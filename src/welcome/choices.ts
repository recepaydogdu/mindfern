import type { MessageKey } from "../i18n";
import type { Area } from "../scenes/draw";
import type { Kind, Role, SpaceKind } from "../spaces/own";
import type { Json } from "../store/types";

/** Ekrandaki sıra. */
export const CHOICES = ["work", "study", "personal", "blank"] as const satisfies readonly Kind[];
export const ROLES = ["learn", "teach"] as const satisfies readonly Role[];

/** Seçimin sahneleri; eğitimin iki yarısı ayrıdır. */
export const areaOf = ({ kind, role = "learn" }: SpaceKind): Area => (kind === "study" ? role : kind);

const ABOUT: Record<Area, MessageKey> = { work: "pick.work.about", learn: "pick.study.about", teach: "pick.teach.about", personal: "pick.personal.about", blank: "pick.blank.about" };
/** Seçeneğin altındaki kısa satır; eğitimde seçili yarısınınki. */
export const aboutOf = (kind: Kind, role: Role): MessageKey => ABOUT[areaOf({ kind, role })];

const NAMES: Record<Area, MessageKey> = { work: "pick.work", learn: "pick.study.name", teach: "pick.teach.name", personal: "pick.personal", blank: "pick.blank.name" };
/** Alana verilen ad. */
export const nameOf = (choice: SpaceKind): MessageKey => NAMES[areaOf(choice)];

const ICONS: Record<Area, Json> = {
  work: { name: "briefcase", color: "blue" },
  learn: { name: "school", color: "teal" },
  teach: { name: "school", color: "teal" },
  personal: { name: "home", color: "orange" },
  blank: { name: "notebook", color: "green" },
};
export const iconOf = (choice: SpaceKind): Json => ICONS[areaOf(choice)];

/** Aynı adda alan varsa sonuna sayı gelir: "İş 2". */
export function freeName(name: string, taken: readonly string[]): string {
  const used = new Set(taken.map((each) => each.toLocaleLowerCase()));
  for (let i = 1; ; i++) {
    const wanted = i === 1 ? name : `${name} ${i}`;
    if (!used.has(wanted.toLocaleLowerCase())) return wanted;
  }
}
