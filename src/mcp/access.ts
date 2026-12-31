import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";

/** İzin grupları, zararsızdan geri alınamaza doğru. */
export const GROUPS = ["read", "create", "edit", "draw", "bulk", "trash", "erase"] as const;
export type Group = (typeof GROUPS)[number];
export const LEVELS = ["always", "ask", "off"] as const;
export type Level = (typeof LEVELS)[number];
export type Levels = Record<Group, Level>;

/** Bağlı uygulama. Ayrı izni olmayan gruplar genel ayarı kullanır. */
export interface AppAccess {
  /** Uygulamanın kendi söylediği ad. */
  name: string;
  /** Notlara en son ulaştığı an. */
  seen?: number;
  /** Bağlantısı buradan kesildi: kaydı ya da uzantısı dursa da notlara ulaşamaz. */
  cut?: boolean;
  levels: Partial<Levels>;
}
export interface Access {
  /** Ana anahtar; kapalıyken hiçbir uygulama notlara ulaşamaz. */
  on: boolean;
  all: Levels;
  apps: Record<string, AppAccess>;
}

const each = (level: Level, more: Partial<Levels> = {}): Levels => ({ ...(Object.fromEntries(GROUPS.map((group) => [group, level])) as Levels), ...more });

/** Hazır düğmeler. Kalıcı silme hiçbirinde kendiliğinden "her zaman" olmaz. */
export const PRESETS = {
  free: each("always", { erase: "ask" }),
  ask: each("ask", { read: "always", erase: "off" }),
  read: each("off", { read: "always" }),
} as const;
export type Preset = keyof typeof PRESETS;

/** Uygulamanın kendi asistanı. Dışarıdan bağlananların anahtarına ve genel izinlerine bağlı değildir. */
export const ASSISTANT = "@assistant";

export const ACCESS = "access";
const isLevel = (value: unknown): value is Level => LEVELS.includes(value as Level);
const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const levelsIn = (value: unknown) => Object.fromEntries(GROUPS.flatMap((group) => (isLevel(record(value)[group]) ? [[group, record(value)[group]]] : []))) as Partial<Levels>;

/** Kayıtta olmayan ya da bozuk izin "sor" sayılır; kalıcı silme kapalı başlar. */
export function readAccess(space: Pick<Workspace, "setting">): Access {
  const saved = record(space.setting(ACCESS));
  return {
    on: saved.on === true,
    all: { ...PRESETS.ask, ...levelsIn(saved.all) },
    apps: Object.fromEntries(
      Object.entries(record(saved.apps)).map(([id, app]) => {
        const { name, seen, cut, levels } = record(app);
        return [id, { name: typeof name === "string" ? name : "", ...(typeof seen === "number" && { seen }), ...(cut === true && { cut }), levels: levelsIn(levels) }];
      }),
    ),
  };
}

export const writeAccess = (space: Workspace, access: Access) => space.putSetting(ACCESS, access as unknown as NonNullable<Json>);

export const levelsOf = (access: Access, app: string): Levels => (access.apps[app]?.cut ? each("off") : { ...(app === ASSISTANT ? PRESETS.ask : access.all), ...access.apps[app]?.levels });

/** Uygulamanın kaydını değiştirir; hiç görülmemişse adıyla ekler. */
export function changeApp(access: Access, id: string, name: string, change: Partial<AppAccess>): Access {
  const { cut, ...app } = { name, levels: {}, ...access.apps[id], ...change };
  return { ...access, apps: { ...access.apps, [id]: { ...app, ...(cut && { cut }) } } };
}

export const presetOf = (levels: Levels) => (Object.keys(PRESETS) as Preset[]).find((name) => GROUPS.every((group) => PRESETS[name][group] === levels[group]));
