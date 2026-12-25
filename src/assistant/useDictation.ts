import { useEffect, useRef, useState } from "react";
import { backend } from "../store/backend";
import { openMicrophone, problemOf, type VoiceProblem } from "../voice/recorder";
import { decode, toPcm } from "../voice/sound";
import type { Speech } from "../voice/speech";

/** Soruyu yazmak yerine söyleme. Ses saklanmaz, bu bilgisayarda yazıya çevrilir. */
export function useDictation(speech: Speech | undefined, onText: (text: string) => void, onProblem: (problem: VoiceProblem | "noModel" | "noSpeech") => void) {
  const [phase, setPhase] = useState<"idle" | "listening" | "writing">("idle");
  const media = useRef<MediaRecorder>(undefined);
  const closed = useRef(false);
  const drop = () => media.current?.stream.getTracks().forEach((track) => track.stop());
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      drop();
    };
  }, []);

  const start = async () => {
    if (phase !== "idle" || !speech) return;
    if (!(await speech.look().catch(() => false))) return onProblem("noModel");
    try {
      const stream = await openMicrophone();
      if (closed.current) return stream.getTracks().forEach((track) => track.stop());
      const parts: Blob[] = [];
      const recorder = new MediaRecorder(stream);
      media.current = recorder;
      recorder.ondataavailable = ({ data }) => void parts.push(data);
      recorder.onstop = async () => {
        drop();
        if (closed.current) return;
        setPhase("writing");
        try {
          const pcm = toPcm(await decode(await new Blob(parts, { type: recorder.mimeType }).arrayBuffer()));
          const said = await backend.speech.write(pcm, speech.language);
          const text = said.map((part) => part.text.trim()).join(" ").trim();
          if (closed.current) return;
          if (text) onText(text);
          else onProblem("noSpeech");
        } catch (error) {
          console.error("Söylenen yazıya çevrilemedi", error);
          onProblem("failed");
        } finally {
          setPhase("idle");
        }
      };
      recorder.start();
      setPhase("listening");
    } catch (error) {
      console.error("Mikrofon açılamadı", error);
      drop();
      onProblem(problemOf(error));
    }
  };
  return { phase, start, stop: () => media.current?.state === "recording" && media.current.stop() };
}
