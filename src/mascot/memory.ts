/*
 * Potto ile Ferni'nin bu cihazda hatırladıkları: en son ne zaman konuştukları, söyledikleri sözlerin numaraları,
 * hangi alanın kıyafetini giydikleri ve kişiyle tanıştıkları gün.
 * Yazılanla ilgili hiçbir şey saklanmaz. Açık sekmeler aynı kaydı paylaştığı için her seferinde yeniden okunur.
 */

/** Saklama kapalıysa pencere kapanana kadar burada durur. */
const held = new Map<string, unknown>();

export function recall(key: string): unknown {
  if (held.has(key)) return held.get(key);
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
export function remember(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    held.delete(key);
  } catch {
    held.set(key, value);
  }
}

/** En son ne zaman konuştukları. */
export interface Told {
  at: number;
  /** Sonraki söze kadarki aranın en kısa ile en uzun arasındaki yeri, 0-1. */
  gap: number;
  /** Gece sözünün son söylendiği gece. */
  night?: string;
}
export interface Keep {
  read(): Told | undefined;
  write(told: Told): void;
}

const TOLD = "mascot-told";
export const deviceKeep: Keep = {
  read() {
    const kept = recall(TOLD) as Partial<Told> | null;
    if (!kept || typeof kept !== "object" || !Number.isFinite(kept.at)) return undefined;
    const gap = Number.isFinite(kept.gap) ? Math.min(1, Math.max(0, kept.gap!)) : 0;
    return { at: kept.at!, gap, ...(typeof kept.night === "string" && { night: kept.night }) };
  },
  write(told) {
    // Tanışılan gün, ilk söz yazılmadan önce belli olmalı.
    newcomer();
    remember(TOLD, told);
  },
};

const MET = "mascot-met";
/** Mindfern'i bu cihazda bugün mü tanıdı? Daha önce konuştukları biri yeni sayılmaz; bu yüzden ilk söz saklanmadan önce sorulur. */
export function newcomer(now = Date.now()): boolean {
  const today = new Date(now).toDateString();
  let met = recall(MET);
  if (typeof met !== "string") {
    met = recall(TOLD) || recall("mascot-said") ? "earlier" : today;
    remember(MET, met);
  }
  return met === today;
}

const DRESSED = "mascot-dressed";
const dressed = () => {
  const kept = recall(DRESSED);
  return Array.isArray(kept) ? (kept as unknown[]) : [];
};
/** Bu alanın kıyafetini giydiklerinde söz söylediler mi? */
export const hasDressed = (area: string) => dressed().includes(area);
export const setDressed = (area: string) => remember(DRESSED, [...dressed().filter((each) => each !== area), area]);
