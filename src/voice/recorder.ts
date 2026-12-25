import { MAX_FILE_SIZE } from "../store/backend";
import { loudness, packPeaks } from "./sound";

/** Kaydın gideceği yer. */
export interface VoicePlace {
  page: string;
  block: string;
}
/** Kurtarma kopyasının yanında duran bilgi. */
export interface VoiceAbout extends VoicePlace {
  name: string;
  type: string;
}
export interface Recorded {
  bytes: Blob;
  about: VoiceAbout;
  seconds: number;
  peaks: string;
}

export type VoiceProblem = "denied" | "noMicrophone" | "unsupported" | "failed";
export type Phase = "idle" | "starting" | "recording" | "paused" | "saving";

interface Machine {
  microphone: () => Promise<MediaStream>;
  keep: (part: Blob, about?: VoiceAbout) => Promise<void>;
}

/** Kurtarma kopyasına yazma aralığı. Uygulama kapanırsa en çok bu kadarı kaybolur. */
const KEEP_EVERY = 5000;
const LOOK_EVERY = 100;
export const SHOWN = 40;
/** Kulağın duyduğuna yakın ölçek; fısıltı da çizgide görünür. */
const heard = (level: number) => Math.max(0, Math.min(1, (20 * Math.log10(level + 1e-6) + 60) / 48));
/** Konuşmaya yeter; dosya sınırına yaklaşık 100 dakika sığar. */
const BITS = 32_000;
/** Son parça da sığsın diye sınırdan önce durulur. */
const FULL = MAX_FILE_SIZE - 400_000;

/** Önce her uygulamada açılan biçim. */
const TYPES = ["audio/mp4", "audio/webm;codecs=opus", "audio/webm"];
export const extensionOf = (type: string) => (type.startsWith("audio/mp4") ? "m4a" : "weba");

/** `getUserMedia` hatasının türü. */
export function problemOf(error: unknown): VoiceProblem {
  const name = (error as { name?: unknown } | null)?.name;
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "noMicrophone";
  return typeof MediaRecorder === "undefined" ? "unsupported" : "failed";
}

/** Yankı giderme kapalıdır; hoparlörden gelen ders ya da toplantı sesi de kayda girsin. */
export const openMicrophone = () =>
  navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } });

/** Uygulamanın tek ses kaydedicisi. */
export class Recorder {
  phase: Phase = "idle";
  place?: VoicePlace;
  seconds = 0;
  /** Son saniyelerin ses düzeyleri, 0-1. */
  levels: number[] = [];
  version = 0;
  /** Kayıt bitince sesi sayfaya koyar; konulana kadar beklenir. */
  onDone: (done: Recorded) => Promise<void> = async () => {};
  /** Dosya sınırına gelindi ya da mikrofon kesildi. */
  onCut: (why: "full" | "lost") => void = () => {};

  private readonly listeners = new Set<() => void>();
  private readonly shown = new Map<string, number>();
  private media?: MediaRecorder;
  private ending?: Promise<void>;

  constructor(private readonly machine: Machine) {}

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };
  private notify() {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  is = (block: string) => this.phase !== "idle" && this.place?.block === block;
  get busy() {
    return this.phase !== "idle";
  }
  /** Kaydedilen blok ekranda mı? Değilse kabuk yüzen göstergeyi gösterir. */
  get visible() {
    return !!this.place && !!this.shown.get(this.place.block);
  }
  show(block: string) {
    this.shown.set(block, (this.shown.get(block) ?? 0) + 1);
    this.notify();
    return () => {
      const left = this.shown.get(block)! - 1;
      if (left) this.shown.set(block, left);
      else this.shown.delete(block);
      this.notify();
    };
  }

  /** Kaydı başlatır; başlatamazsa nedenini döndürür. */
  async start(place: VoicePlace, name: string): Promise<VoiceProblem | undefined> {
    if (this.busy) return;
    this.phase = "starting";
    this.place = place;
    this.seconds = 0;
    this.levels = [];
    this.notify();
    let stream: MediaStream | undefined;
    let audio: AudioContext | undefined;
    try {
      stream = await this.machine.microphone();
      audio = new AudioContext();
      const { output, look } = level(audio, stream);
      const type = TYPES.find((each) => MediaRecorder.isTypeSupported(each)) ?? "";
      const media = new MediaRecorder(output, { ...(type && { mimeType: type }), audioBitsPerSecond: BITS });
      const about: VoiceAbout = { ...place, name: `${name}.${extensionOf(media.mimeType || type)}`, type: media.mimeType || type };
      await audio.resume();
      this.run(media, stream, audio, look, about);
      return;
    } catch (error) {
      console.error("Kayıt başlamadı", error);
      stream?.getTracks().forEach((track) => track.stop());
      void audio?.close();
      this.reset();
      return problemOf(error);
    }
  }

  private run(media: MediaRecorder, stream: MediaStream, audio: AudioContext, look: () => number, about: VoiceAbout) {
    const parts: Blob[] = [];
    const all: number[] = [];
    let size = 0;
    let since = performance.now();
    let before = 0;
    let keeping = Promise.resolve();
    const elapsed = () => before + (this.phase === "recording" ? (performance.now() - since) / 1000 : 0);
    const cut = (why: "full" | "lost") => {
      if (this.phase !== "recording" && this.phase !== "paused") return;
      this.onCut(why);
      void this.finish();
    };
    media.ondataavailable = ({ data }) => {
      if (!data.size) return;
      const first = !parts.length;
      parts.push(data);
      size += data.size;
      keeping = keeping.then(() => this.machine.keep(data, first ? about : undefined)).catch((error) => console.error("Kurtarma kopyası yazılamadı", error));
      if (size > FULL) cut("full");
    };
    media.onpause = () => (before += (performance.now() - since) / 1000);
    media.onresume = () => (since = performance.now());
    media.onerror = () => cut("lost");
    stream.getAudioTracks()[0]?.addEventListener("ended", () => cut("lost"));
    const looking = setInterval(() => {
      if (this.phase !== "recording") return;
      const now = look();
      all.push(now);
      this.levels = all.slice(-SHOWN).map(heard);
      this.seconds = elapsed();
      this.notify();
    }, LOOK_EVERY);
    let settle = () => {};
    this.ending = new Promise((done) => (settle = done));
    media.onstop = async () => {
      clearInterval(looking);
      stream.getTracks().forEach((track) => track.stop());
      void audio.close();
      await keeping;
      try {
        if (size) await this.onDone({ bytes: new Blob(parts, { type: about.type }), about, seconds: this.seconds, peaks: packPeaks(all) });
      } finally {
        this.reset();
        settle();
      }
    };
    this.media = media;
    media.start(KEEP_EVERY);
    since = performance.now();
    this.phase = "recording";
    this.notify();
  }

  pause() {
    if (this.phase !== "recording") return;
    this.media!.pause();
    this.phase = "paused";
    this.notify();
  }
  resume() {
    if (this.phase !== "paused") return;
    this.media!.resume();
    this.phase = "recording";
    this.notify();
  }
  /** Kaydı bitirir; ses sayfaya yerleşince döner. */
  finish(): Promise<void> {
    if (this.phase === "recording" || this.phase === "paused") {
      this.phase = "saving";
      this.notify();
      this.media!.stop();
    }
    return this.ending ?? Promise.resolve();
  }

  private reset() {
    this.phase = "idle";
    this.place = undefined;
    this.media = undefined;
    this.ending = undefined;
    this.levels = [];
    this.notify();
  }
}

/** Uğultuyu keser, kısık ve yüksek konuşmayı birbirine yaklaştırır; ses düzeyini de ölçer. */
function level(audio: AudioContext, stream: MediaStream) {
  const low = new BiquadFilterNode(audio, { type: "highpass", frequency: 80 });
  const even = new DynamicsCompressorNode(audio, { threshold: -32, knee: 20, ratio: 4, attack: 0.005, release: 0.2 });
  const meter = new AnalyserNode(audio, { fftSize: 2048 });
  const end = new MediaStreamAudioDestinationNode(audio, { channelCount: 1 });
  new MediaStreamAudioSourceNode(audio, { mediaStream: stream }).connect(low).connect(even).connect(meter).connect(end);
  const samples = new Float32Array(meter.fftSize);
  return {
    output: end.stream,
    look: () => {
      meter.getFloatTimeDomainData(samples);
      return loudness(samples);
    },
  };
}
