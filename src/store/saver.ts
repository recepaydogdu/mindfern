import { SAVING } from "../shell/abilities";
import { type ErrorKind, errorKind, type Op } from "./types";

export type SaveStatus = { state: "saved" } | { state: "pending" } | { state: "failed"; kind: ErrorKind };

export const SAVE_DELAY = SAVING.delay;
/** Hiç durmadan yazılsa bile en geç bu kadar sonra kaydedilir. */
export const SAVE_LIMIT = SAVING.limit;
export const RETRY_DELAY = 5000;

/** Değişiklikleri sırayla biriktirir ve yazar. Yazılamayan hiçbir şeyi atmaz. */
export class Saver {
  status: SaveStatus = { state: "saved" };
  private queue: Op[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  private waitingSince = 0;
  private running: Promise<void> | undefined;
  private rejected = false;
  private waiting = false;

  constructor(
    private readonly write: (ops: Op[]) => Promise<void>,
    private readonly onStatus: () => void = () => {},
    /** Yazmadan hemen önce sorulur: açık sayfadaki yazılar ancak o an çevrilir. */
    private readonly collect: () => Op[] = () => [],
  ) {}

  /** Birazdan `collect` ile alınacak bir değişiklik var. */
  touch() {
    if (!this.waiting && !this.queue.length) this.waitingSince = Date.now();
    this.waiting = true;
    this.wake();
  }

  push(ops: Op[]) {
    if (!ops.length) return;
    if (!this.queue.length && !this.waiting) this.waitingSince = Date.now();
    for (const op of ops) this.add(op);
    this.wake();
  }

  private wake() {
    if (this.status.state === "failed" && !this.rejected) return; // yeniden deneme zaten kurulu
    if (this.status.state !== "pending") this.setStatus({ state: "pending" });
    this.schedule(Math.min(SAVE_DELAY, Math.max(0, this.waitingSince + SAVE_LIMIT - Date.now())));
  }

  /** Bekleyen her şeyi hemen yazar. Hepsi diske yazıldıysa true döner. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    this.take();
    while (this.running || this.queue.length) {
      this.running ??= this.writeQueue().finally(() => {
        this.running = undefined;
      });
      await this.running;
      if (this.status.state === "failed" && !this.rejected) return false;
      this.take();
    }
    return true;
  }

  /** Kaydı hiç kabul edilmeyecek değişiklik uyarısını kapatır. */
  dismiss() {
    if (!this.rejected) return;
    this.rejected = false;
    this.setStatus({ state: this.queue.length ? "pending" : "saved" });
  }

  private take() {
    if (!this.waiting) return;
    this.waiting = false;
    for (const op of this.collect()) this.add(op);
  }

  private add(op: Op) {
    const last = this.queue.at(-1);
    if (op.op === "put" && last?.op === "put" && last.table === op.table && last.id === op.id) {
      this.queue[this.queue.length - 1] = { ...last, set: { ...last.set, ...op.set } };
      return;
    }
    if (op.op === "content") {
      // Aynı sayfanın bekleyen eski içeriğini yazmaya gerek yok; silmenin önüne geçilmez.
      for (let i = this.queue.length - 1; i >= 0 && this.queue[i]!.op !== "erase"; i--) {
        const old = this.queue[i]!;
        if (old.op === "content" && old.id === op.id) {
          this.queue[i] = op;
          return;
        }
      }
    }
    this.queue.push(op);
  }

  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), delay);
  }

  private async writeQueue() {
    const batch = this.queue;
    this.queue = [];
    if (!batch.length) return;
    let left = batch;
    try {
      try {
        await this.write(batch);
        left = [];
      } catch (error) {
        if (errorKind(error) !== "invalid") throw error;
        // Kurala uymayan tek değişiklik, arkasındaki sağlam değişiklikleri durdurmasın.
        while (left.length) {
          try {
            await this.write([left[0]!]);
          } catch (one) {
            if (errorKind(one) !== "invalid") throw one;
            console.error("Değişiklik reddedildi", (one as { message?: string }).message);
            this.rejected = true;
          }
          left = left.slice(1);
        }
      }
    } catch (error) {
      const newer = this.queue;
      this.queue = left;
      for (const op of newer) this.add(op);
      this.rejected = false;
      this.setStatus({ state: "failed", kind: errorKind(error) });
      this.schedule(RETRY_DELAY);
      return;
    }
    this.waitingSince = Date.now();
    if (this.rejected) this.setStatus({ state: "failed", kind: "invalid" });
    else this.setStatus({ state: this.queue.length ? "pending" : "saved" });
  }

  private setStatus(status: SaveStatus) {
    this.status = status;
    this.onStatus();
  }
}
