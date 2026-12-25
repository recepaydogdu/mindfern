/** Dalganın çubuk sayısı. */
export const BARS = 72;
/** Yazıya çeviren modelin istediği hız: saniyede 16.000 örnek. */
export const RATE = 16_000;

/** Ses düzeylerini `BARS` çubuğa indirir; her çubuk 0 ile z arasında bir harftir (36 basamak). */
export function packPeaks(levels: ArrayLike<number>): string {
  if (!levels.length) return "";
  const bars = Array.from({ length: BARS }, (_, bar) => {
    const from = Math.floor((bar * levels.length) / BARS);
    const to = Math.max(from + 1, Math.floor(((bar + 1) * levels.length) / BARS));
    let most = 0;
    for (let i = from; i < to; i++) most = Math.max(most, levels[i]!);
    return most;
  });
  const top = Math.max(...bars, 0.02);
  return bars.map((bar) => Math.round((bar / top) * 35).toString(36)).join("");
}

export const readPeaks = (text: string): number[] => (/^[\da-z]+$/.test(text) ? [...text].map((letter) => parseInt(letter, 36) / 35) : []);

/** Ses dosyasını tek kanallı, 16 kHz örneklere açar. */
export async function decode(bytes: ArrayBuffer): Promise<Float32Array> {
  const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
  const mono = new Float32Array(sound.length);
  for (let channel = 0; channel < sound.numberOfChannels; channel++) {
    const samples = sound.getChannelData(channel);
    for (let i = 0; i < mono.length; i++) mono[i]! += samples[i]! / sound.numberOfChannels;
  }
  return mono;
}

/** Saniyede on kez ses düzeyi. */
export function levelsOf(sound: Float32Array): number[] {
  const step = RATE / 10;
  return Array.from({ length: Math.ceil(sound.length / step) }, (_, i) => loudness(sound.subarray(i * step, (i + 1) * step)));
}

export function loudness(samples: Float32Array): number {
  let sum = 0;
  for (const value of samples) sum += value * value;
  return Math.sqrt(sum / Math.max(1, samples.length));
}

/** Rust'ın beklediği 16 bitlik örnekler. */
export const toPcm = (sound: Float32Array): Uint8Array =>
  new Uint8Array(Int16Array.from(sound, (value) => Math.max(-1, Math.min(1, value)) * 32767).buffer);
