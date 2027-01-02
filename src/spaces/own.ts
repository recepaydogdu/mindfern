import { HOME_HIDDEN, HOME_PARTS, type HomePart, readHomeHidden } from "../home/parts";
import { FEATURES, readHidden, screenOf, SIDEBAR_HIDDEN, SIDEBAR_PARTS, type SidebarPart, withNotesOnly } from "../shell/sidebarParts";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type Look, readLook } from "../theme/look";

/*
 * Alana özgü görünüm ve düzen. Ortak ayarlar yerinde durur; buradakiler yalnız kendi alanında onların üstüne gelir.
 * Hiçbiri yoksa ekran ortak ayarlardaki gibidir. Bu ayarlar yalnız buradan okunur ve yazılır.
 */
export const SPACE_KIND = "spaceKind";
export const SPACE_LOOK = "spaceLook";
export const SPACE_SIDEBAR = "spaceSidebar";
const LOOK = "look";

export const KINDS = ["work", "study", "personal", "blank"] as const;
export type Kind = (typeof KINDS)[number];
export type Role = "learn" | "teach";
export interface SpaceKind {
  kind: Kind;
  /** Yalnız `study` için; yazılmamışsa öğrenen. */
  role?: Role;
}

/** Alana özgü olanlar. Yazı boyu, hareket, açık ve koyu gibi kalanlar kişiye aittir, bütün alanlarda aynıdır. */
const LOOK_KEYS = ["style", "paper", "darkPaper", "ink", "font", "lines", "texture"] as const;
export type SpaceLook = Pick<Look, (typeof LOOK_KEYS)[number]>;
const isOwn = (key: string) => (LOOK_KEYS as readonly string[]).includes(key);

const pick = (from: object, wanted: (key: string) => boolean) => Object.fromEntries(Object.entries(from).filter(([key]) => wanted(key)));
const recordOf = (value: Json | undefined): Record<string, Json> => (typeof value === "object" && value && !Array.isArray(value) ? value : {});
export const ownPart = (look: Look) => pick(look, isOwn) as unknown as SpaceLook;
const DEFAULT = ownPart(readLook(null));

interface Layout {
  /** Yoksa ortak görünüm geçerlidir. Varsa yedi alanın hepsi yazılır; yoksa ortak renk araya karışırdı. */
  look?: SpaceLook;
  /** Kenar çubuğunda Daha fazlası'na toplananlar. */
  sidebar: readonly SidebarPart[];
  /** Ana sayfada kapalı başlayanlar ve bölümlerin sırası. */
  home: readonly HomePart[];
  order: readonly HomePart[];
}
/** Başta sırası verilenler, ardından kalanlar bilinen sırasıyla. "tasks" ile "upcoming" yan yana durur, araları açılmaz. */
const inOrder = (...first: HomePart[]) => [...first, ...HOME_PARTS.filter((part) => !first.includes(part))];

/** Türlerin hazır hâli. */
const LAYOUTS: Record<Exclude<Kind, "study"> | Role, Layout> = {
  work: {
    look: { ...DEFAULT, paper: "work" },
    sidebar: ["today", "assistant", "map", "create"],
    home: ["study", "recent", "review", "notes"],
    order: inOrder("tasks", "upcoming", "capture", "recent"),
  },
  learn: {
    look: { ...DEFAULT, paper: "study" },
    sidebar: ["today", "assistant", "templates", "create"],
    home: ["week", "recent", "review", "notes"],
    order: inOrder("study", "tasks", "upcoming", "capture", "recent"),
  },
  teach: {
    look: { ...DEFAULT, paper: "study" },
    sidebar: ["today", "assistant", "map", "create"],
    home: ["study", "week", "recent", "review"],
    order: inOrder("upcoming", "tasks", "capture", "recent"),
  },
  personal: {
    look: { ...DEFAULT, paper: "personal" },
    sidebar: ["assistant", "map", "templates", "create"],
    home: ["study", "week", "recent", "review", "notes"],
    order: inOrder("capture", "upcoming", "tasks", "recent"),
  },
  blank: { sidebar: ["today", "assistant", "map", "templates", "create"], home: [], order: HOME_PARTS },
};

/** Tanınmayan tür yok sayılır; `role` yalnız eğitimde okunur. */
export function readKind(value: Json | undefined): SpaceKind | undefined {
  const { kind: saved, role } = recordOf(value);
  const kind = KINDS.find((each) => each === saved);
  return kind && (kind === "study" ? { kind, role: role === "teach" ? "teach" : "learn" } : { kind });
}
export const kindValue = ({ kind, role = "learn" }: SpaceKind): Record<string, Json> => ({ v: 1, kind, ...(kind === "study" && { role }) });
const layoutFor = (value: Json | undefined): Layout | undefined => {
  const found = readKind(value);
  return found && LAYOUTS[found.kind === "study" ? found.role! : found.kind];
};

/** Yalnız geçerli olanlar; bozuk ya da tanınmayan değer, altındakini örtmez. */
function readOwn(value: Json | undefined): Partial<SpaceLook> {
  const saved = recordOf(value);
  const read = readLook(saved);
  return pick(ownPart(read), (key) => Object.hasOwn(saved, key) && saved[key] === read[key as keyof Look]);
}
/** Ekranda görünen: ortak görünüm, üstünde türün hazır görünümü, onun da üstünde bu alanda seçilen. */
export const mixLook = (shared: Json | undefined, kind: Json | undefined, own: Json | undefined): Look => ({ ...readLook(shared), ...layoutFor(kind)?.look, ...readOwn(own) });

type Read = Pick<Workspace, "setting">;
type Write = Pick<Workspace, "setting" | "putSetting">;
/** Kapalı alanın elindeki ortak ayar eskimiş olabilir; açık alanınki `shared` ile verilir. */
export const lookOf = (space: Read, shared: Read = space) => mixLook(shared.setting(LOOK), space.setting(SPACE_KIND), space.setting(SPACE_LOOK));

/** Yazar ve geri almayı verir. Önceden hiç yoksa `none` yazılır; okuyan onu yok sayar. */
function put(space: Write, id: string, value: NonNullable<Json>, none: NonNullable<Json>) {
  const before = space.setting(id) ?? none;
  space.putSetting(id, value);
  return () => space.putSetting(id, before);
}
const putOwn = (space: Write, look: SpaceLook) => put(space, SPACE_LOOK, { ...look }, {});

/** Değişikliği ikiye ayırır: alana özgü olan bu alana, kalanı ortak ayara. Ortak kayda ekrandaki renk değil, kendi eski hâli geri yazılır. */
export function changeLook(space: Write, change: Partial<Look>): () => void {
  const [own, personal] = [pick(change, isOwn), pick(change, (key) => !isOwn(key))];
  const undo = [
    ...(Object.keys(personal).length ? [put(space, LOOK, { ...recordOf(space.setting(LOOK)), ...personal }, {})] : []),
    ...(Object.keys(own).length ? [putOwn(space, { ...ownPart(lookOf(space)), ...own })] : []),
  ];
  return () => undo.forEach((run) => run());
}
/** Alan ilk hâline döner: türü varsa onunkine. Ortak kayıttaki renk öbür alanların olabilir, ona dokunulmaz. */
export function resetLook(space: Write): () => void {
  const undo = [put(space, LOOK, pick(recordOf(space.setting(LOOK)), isOwn), {}), putOwn(space, layoutFor(space.setting(SPACE_KIND))?.look ?? DEFAULT)];
  return () => undo.forEach((run) => run());
}
/** Başka alanda seçileni bu alana koyar. */
export const copyLook = (space: Write, look: Look) => putOwn(space, ownPart(look));

const ownSidebar = (space: Read) => {
  const saved = space.setting(SPACE_SIDEBAR);
  return Array.isArray(saved) ? saved : undefined;
};
/** `sidebarHidden` biçiminde. */
export const sidebarOf = (space: Read): Json | undefined => ownSidebar(space) ?? (layoutFor(space.setting(SPACE_KIND))?.sidebar as Json | undefined) ?? space.setting(SIDEBAR_HIDDEN);
/** Türü olmayan alanda seçim eskisi gibi ortaktır. */
export const changeSidebar = (space: Write, value: string[]): (() => void) =>
  put(space, ownSidebar(space) || readKind(space.setting(SPACE_KIND)) ? SPACE_SIDEBAR : SIDEBAR_HIDDEN, value, false);
/** "Her şey" ve "Yalnız not" seçimi. Türün gizlediğini kişi gizlememiştir: türü olan alanda "Her şey" onları da açar. */
export const changeScreen = (space: Write, notesOnly: boolean) => changeSidebar(space, !notesOnly && readKind(space.setting(SPACE_KIND)) ? [] : withNotesOnly(sidebarOf(space), notesOnly));
/** Ayarlar'da seçili görünen. Türü bütün özellikleri toplamışsa (Boş) ekran zaten yalnız nottur. */
export const screenIn = (space: Read) => {
  const hidden = readHidden(sidebarOf(space));
  return screenOf(sidebarOf(space)) ?? (foldsFeatures(space) && SIDEBAR_PARTS.every((part) => !FEATURES.includes(part) || hidden.has(part)) ? "notes" : undefined);
};
/** Türü olan alanda gizli özellikler Daha fazlası'nda bulunur; "Yalnız not"un öbür kısaltmaları geçerli olmaz. */
export const foldsFeatures = (space: Read) => {
  const hidden = sidebarOf(space);
  return !!readKind(space.setting(SPACE_KIND)) && Array.isArray(hidden) && FEATURES.some((part) => hidden.includes(part));
};
/** Türlerden önceki yedekte görünüm ve kenar çubuğu ortak ayardadır. Yedeğin geldiği alanın kendi ayarı olur: öbür alanlar değişmez. */
export function takeOldLook(space: Write, { look, sidebarHidden }: { look?: Json; sidebarHidden?: Json }) {
  if (Object.keys(recordOf(look)).some(isOwn)) putOwn(space, ownPart(readLook(look)));
  if (Array.isArray(sidebarHidden)) space.putSetting(SPACE_SIDEBAR, sidebarHidden);
}

export const homeHiddenOf = (space: Read) => {
  const saved = space.setting(HOME_HIDDEN);
  return readHomeHidden(Array.isArray(saved) ? saved : (layoutFor(space.setting(SPACE_KIND))?.home as Json | undefined));
};
export const homeOrderOf = (space: Read) => layoutFor(space.setting(SPACE_KIND))?.order ?? HOME_PARTS;
