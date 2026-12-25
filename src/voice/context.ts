import { createContext } from "react";
import type { Recorder, VoicePlace } from "./recorder";
import type { Speech } from "./speech";

/** Sesli not bloğunun kabuktan istedikleri. */
export interface Voice {
  recorder: Recorder;
  speech: Speech;
  start: (place: VoicePlace) => void;
  /** Sesi yazıya çevirir; model yoksa önce sorar. */
  write: (place: VoicePlace, file: string) => void;
}
export const VoiceContext = createContext<Voice | null>(null);
