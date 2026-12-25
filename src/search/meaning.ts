import { backend } from "../store/backend";
import type { Hit } from "../store/types";

type Machine = (typeof backend)["meaning"];

export type MeaningProblem = "full" | "broken" | "offline" | "memory" | "failed" | "removeFailed";

/** Rust tarafının söylediği neden. */
const reason = (error: unknown) => (error as { kind?: string } | null)?.kind;

/** Bundan kısa sorunun anlamına bakılmaz. */
export const SHORTEST = 3;
/** Listede gösterilen en çok yakın sayfa. */
export const NEAR_SHOWN = 6;

/** Anlamına göre aramanın modeli ve hazırlığı. Arama kutusu kapansa da indirme sürer. */
export class Meaning {
  /** Model bu bilgisayarda mı? Bakılana kadar bilinmez. */
  ready?: boolean;
  /** Modelin bayt olarak boyu. */
  size = 0;
  /** İniyorsa yüzde kaçı indi. */
  loading?: number;
  /** Sayfalar hazırlanıyorsa yüzdesi. */
  preparing?: number;
  problem?: MeaningProblem;
  version = 0;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly machine: Machine) {
    const lost = (error: unknown) => console.error("İlerleme dinlenemedi", error);
    machine
      .onLoad((percent) => {
        if (this.loading === undefined) return;
        this.loading = percent;
        this.notify();
      })
      .catch(lost);
    machine
      .onPrepare((percent) => {
        if (!this.ready && percent !== null) return;
        this.preparing = percent ?? undefined;
        this.notify();
        // Hazırlık bitti ya da yarıda kaldı; nedenini Rust bilir.
        if (percent === null) void this.look().catch(() => {});
      })
      .catch(lost);
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  /** Duruma bakar; model varsa yeni yazılanlar da arkada hazırlanır. */
  async look() {
    const state = await this.machine.state();
    this.ready = state.ready;
    this.size = state.size;
    this.preparing = state.preparing ?? undefined;
    if (state.ready) this.problem = state.problem === null ? undefined : state.problem === "memory" ? "memory" : "failed";
    this.notify();
  }

  /** Modeli indirir. Durdurulan indirme sonra kaldığı yerden sürer. */
  async load() {
    if (this.loading !== undefined) return;
    this.loading = 0;
    this.problem = undefined;
    this.notify();
    let problem: MeaningProblem | undefined;
    try {
      await this.machine.load();
    } catch (error) {
      console.error("Anlam modeli inmedi", error);
      const kind = reason(error);
      problem = kind === "full" || kind === "broken" ? kind : "offline";
    }
    this.loading = undefined;
    await this.look().catch(() => {});
    if (problem) this.problem = problem;
    this.notify();
  }
  stop = () => void this.machine.stopLoad().catch(() => {});

  async remove() {
    try {
      await this.machine.remove();
      this.problem = undefined;
      this.preparing = undefined;
      await this.look();
    } catch (error) {
      console.error("Anlam modeli kaldırılamadı", error);
      this.problem = "removeFailed";
      this.notify();
    }
  }

  /** Soruya anlamca yakın sayfalar; `skip` zaten bulunanlardır. */
  async near(query: string, skip: string[]): Promise<Hit[]> {
    try {
      const hits = await this.machine.search(query, skip);
      if (this.problem === "memory" || this.problem === "failed") {
        this.problem = undefined;
        this.notify();
      }
      return hits;
    } catch (error) {
      // Model tam o sırada kaldırıldıysa sorun yoktur.
      if (reason(error) === "stopped") return [];
      console.error("Anlamına göre aranamadı", error);
      this.problem = reason(error) === "memory" ? "memory" : "failed";
      this.notify();
      return [];
    }
  }
}

let shared: Meaning | undefined;
/** Uygulamada tek bir tane vardır; ilk arandığında kurulur. */
export const sharedMeaning = () => (shared ??= new Meaning(backend.meaning));
