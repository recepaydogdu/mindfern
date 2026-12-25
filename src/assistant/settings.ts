import type { Target } from "../store/backend";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";

/** Soruların gidebileceği yerler. */
export const KINDS = ["local", "ollama", "lmstudio", "address", "anthropic", "openai", "google", "openrouter", "groq", "mistral", "deepseek", "xai", "together"] as const;
export type Kind = (typeof KINDS)[number];
/** Kullanıcının kendi anahtarıyla kullandığı, internetteki hizmetler. */
export const CLOUDS: readonly Kind[] = ["anthropic", "openai", "google", "openrouter", "groq", "mistral", "deepseek", "xai", "together"];
/** Bütün araçların ve uzun notların bir istekte verilebildiği yerler. Groq'un ücretsiz hakkı dakikada 8.000 parçadır, bizim araçların hepsi tek başına bunu aşar. */
export const isRoomy = (kind: Kind | undefined) => !!kind && kind !== "groq" && CLOUDS.includes(kind);

/** Kullanıcının kendi yazdığı yeniden yazma komutu. */
export interface OwnCommand {
  id: string;
  name: string;
  prompt: string;
}

export interface AssistantSettings {
  /** Seçilene kadar asistan çalışmaz. */
  kind?: Kind;
  size: string;
  url: string;
  /** Her yerin kendi model seçimi. */
  models: Partial<Record<Kind, string>>;
  /** Her sohbette aklında tutacağı yazı. */
  instruction: string;
  /** Kapalıysa asistan notlara ulaşamaz, yalnız sorulanı yanıtlar. */
  notes: boolean;
  commands: OwnCommand[];
}

const KEY = "assistant";
const text = (value: unknown) => (typeof value === "string" ? value : "");
const record = (value: unknown) => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

export function readSettings(space: Workspace): AssistantSettings {
  const saved = record(space.setting(KEY));
  const models = record(saved.models);
  return {
    kind: KINDS.find((kind) => kind === saved.kind),
    size: text(saved.size),
    url: text(saved.url),
    models: Object.fromEntries(KINDS.flatMap((kind) => (text(models[kind]) ? [[kind, text(models[kind])]] : []))),
    instruction: text(saved.instruction),
    notes: saved.notes !== false,
    commands: (Array.isArray(saved.commands) ? saved.commands : []).map(record).flatMap(({ id, name, prompt }) => (text(id) && text(name) && text(prompt) ? [{ id: text(id), name: text(name), prompt: text(prompt) }] : [])),
  };
}

export const writeSettings = (space: Workspace, change: Partial<AssistantSettings>) =>
  // `undefined` alanlar kayda girmez.
  space.putSetting(KEY, JSON.parse(JSON.stringify({ ...readSettings(space), ...change })) as NonNullable<Json>);

export const targetOf = ({ kind = "local", url, size }: AssistantSettings): Target => ({ kind, url, size });

/** Soru sorulacak kadar ayar yapılmış mı? */
export const isReady = (settings: AssistantSettings) => !!settings.kind && canUse(settings, settings.kind);
/** Panelden doğrudan geçilebilen, kurulmuş yer. */
export const canUse = ({ size, url, models }: AssistantSettings, kind: Kind) => (kind === "local" ? !!size : !!models[kind] && (kind !== "address" || !!url));

/** Hizmetin son yanıtta bildirdiği günlük hak. */
export interface Allowance {
  kind: Kind;
  limit: number;
  left: number;
  /** Tamamının geri geleceği an. */
  full: number;
}
const USAGE = "assistantUsage";
export const writeAllowance = (space: Workspace, allowance: Allowance) => space.putSetting(USAGE, { ...allowance });
export function readAllowance(space: Workspace, kind: Kind | undefined, now = Date.now()): Allowance | undefined {
  const saved = record(space.setting(USAGE));
  const { limit, left, full } = saved as Partial<Allowance>;
  if (!kind || saved.kind !== kind || typeof limit !== "number" || typeof left !== "number" || typeof full !== "number" || limit <= 0) return undefined;
  return { kind, limit, left: full <= now ? limit : Math.min(limit, Math.max(0, left)), full };
}
