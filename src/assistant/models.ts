import type { backend, LocalModel } from "../store/backend";
import { asProblem, type Problem } from "./chat";

type Machine = Pick<(typeof backend)["assistant"], "sizes" | "load" | "stopLoad" | "remove" | "onLoad">;

/** Bu bilgisayarda çalışan modellerin indirilmesi. Ayarlar kapansa da indirme sürer. */
export class LocalModels {
  version = 0;
  list?: LocalModel[];
  /** İnen model ve yüzdesi. */
  loading?: { id: string; percent: number };
  problem?: Problem;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly machine: Machine) {
    machine
      .onLoad((percent) => {
        if (!this.loading) return;
        this.loading = { ...this.loading, percent };
        this.notify();
      })
      .catch((error) => console.error("İlerleme dinlenemedi", error));
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  async look() {
    this.list = await this.machine.sizes();
    this.notify();
  }

  /** İndirir; indiyse `true`. Durdurulan indirme sonra kaldığı yerden sürer. */
  async load(id: string): Promise<boolean> {
    if (this.loading) return false;
    this.loading = { id, percent: this.list?.find((model) => model.id === id)?.part ?? 0 };
    this.problem = undefined;
    this.notify();
    try {
      return await this.machine.load(id);
    } catch (error) {
      console.error("Model inmedi", error);
      const { problem } = asProblem(error);
      this.problem = problem === "full" || problem === "broken" ? problem : "slow";
      return false;
    } finally {
      this.loading = undefined;
      await this.look().catch(() => {});
      this.notify();
    }
  }
  stop = () => void this.machine.stopLoad().catch(() => {});
  async remove(id: string) {
    await this.machine.remove(id);
    await this.look();
  }
}
