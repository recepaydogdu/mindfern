import type { StoredBlock } from "../editor/format";
import type { backend } from "../store/backend";
import { errorKind } from "../store/types";
import type { VoicePlace } from "./recorder";
import { decode, toPcm } from "./sound";

type Machine = (typeof backend)["speech"];

export type SpeechProblem = "noSpeech" | "missing" | "unreadable" | "offline" | "full" | "failed";
export interface SpeechPart {
  at: number;
  text: string;
}
export interface Job extends VoicePlace {
  file: string;
  phase: "loading" | "reading" | "writing";
  percent: number;
}

/** Ses modelini yönetir ve sesleri sırayla yazıya çevirir. */
export class Speech {
  /** Model bu bilgisayarda mı? Bakılana kadar bilinmez. */
  ready?: boolean;
  /** Modelin bayt olarak boyu. */
  size = 0;
  /** İniyorsa yüzde kaçı indi. */
  loading?: number;
  job?: Job;
  version = 0;
  /** Seçilen konuşma dili; boşsa sesten anlaşılır. */
  language = "";
  /** Çevrilen her parça beklemeden buraya gelir. */
  onPart: (place: VoicePlace, part: SpeechPart) => void = () => {};
  /** Çeviri bitince; yarıda hata olduysa `false`. */
  onEnd: (whole: boolean) => void = () => {};
  onProblem: (problem: SpeechProblem) => void = () => {};

  private readonly listeners = new Set<() => void>();
  private stopped = false;
  private heard: SpeechPart[] = [];

  constructor(private readonly machine: Machine) {}

  /** Son indirme neden olmadı? Ayarlar penceresi bildirimin üstünü örttüğü için orada da yazılır. */
  loadProblem?: "full" | "offline";

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  /** İlerleme bildirimlerini dinler ve modelin durumuna bakar. */
  open(): () => void {
    const stops = [
      this.machine.onLoad((percent) => {
        if (this.loading === undefined) return;
        this.loading = percent;
        if (this.job?.phase === "loading") this.job.percent = percent;
        this.notify();
      }),
      this.machine.onPart((percent, part) => {
        if (this.job?.phase !== "writing") return;
        this.job.percent = percent;
        if (part) this.take(part);
        this.notify();
      }),
    ];
    void this.look().catch(() => {});
    for (const stop of stops) stop.catch((error) => console.error("İlerleme dinlenemedi", error));
    return () => stops.forEach((stop) => void stop.then((run) => run(), () => {}));
  }

  /** Yeni parçayı verir. Daha önce verilen ve modelin yinelediği cümle atlanır. */
  private take(part: SpeechPart) {
    const last = this.heard.at(-1);
    if (!this.job || (last && (part.at <= last.at || isEcho(part, last)))) return;
    this.heard.push(part);
    const { page, block } = this.job;
    this.onPart({ page, block }, part);
  }

  async look() {
    const { ready, size } = await this.machine.model();
    this.ready = ready;
    this.size = size;
    this.notify();
    return ready;
  }

  /** Modeli indirir. İndiyse `true`; durdurulduysa ya da inemediyse `false`. */
  async load(): Promise<boolean> {
    if (this.loading !== undefined) return false;
    this.loading = 0;
    this.loadProblem = undefined;
    this.notify();
    try {
      return await this.machine.load();
    } catch (error) {
      console.error("Ses modeli inmedi", error);
      this.loadProblem = errorKind(error) === "full" ? "full" : "offline";
      this.onProblem(this.loadProblem);
      return false;
    } finally {
      this.loading = undefined;
      await this.look().catch(() => {});
      this.notify();
    }
  }
  async remove() {
    await this.machine.remove();
    await this.look();
  }

  stop() {
    this.stopped = true;
    if (this.loading !== undefined) void this.machine.stopLoad();
    if (this.job?.phase === "writing") void this.machine.stop();
  }

  /** Sesi yazıya çevirir; model yoksa önce indirir. Bir seferde tek ses çevrilir. */
  async write(place: VoicePlace, file: string): Promise<void> {
    if (this.job) return;
    this.stopped = false;
    const step = (phase: Job["phase"], percent = 0) => {
      this.job = { ...place, file, phase, percent };
      this.notify();
    };
    let whole = false;
    step("reading");
    try {
      if (!(await this.look())) {
        step("loading");
        if (!(await this.load())) return;
        step("reading");
      }
      const bytes = await this.machine.sound(file).catch(() => null);
      if (!bytes) return this.onProblem("missing");
      const sound = await decode(bytes).catch((error) => console.error("Ses açılamadı", error));
      if (!sound) return this.onProblem("unreadable");
      if (this.stopped) return;
      step("writing");
      this.heard = [];
      // Bildirimi ulaşmamış parça kalmışsa şimdi verilir.
      for (const part of await this.machine.write(toPcm(sound), this.language)) this.take(part);
      whole = true;
      if (!this.heard.length && !this.stopped) this.onProblem("noSpeech");
    } catch (error) {
      console.error("Ses yazıya çevrilemedi", error);
      this.onProblem("failed");
    } finally {
      this.onEnd(whole);
      this.job = undefined;
      this.notify();
    }
  }
}

/** Model sessizlikte aynı cümleyi yineleyebilir; arka arkaya aynı olanların ilki kalır. */
const isEcho = (part: SpeechPart, last: SpeechPart) => part.text.trim().toLowerCase() === last.text.trim().toLowerCase();

/** Yazılan parçalar, başında sesin o anına giden bağlantıyla. */
export const partBlocks = (block: string, parts: SpeechPart[], clock: (seconds: number) => string): StoredBlock[] =>
  parts.map(({ at, text }) => ({
    id: crypto.randomUUID(),
    type: "text",
    content: [{ text: clock(at), link: `mindfern://time/${block}/${Math.floor(at)}` }, { text: ` ${text}` }],
  }));
