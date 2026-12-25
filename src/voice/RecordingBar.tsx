import { useTranslate } from "../i18n";
import type { Recorder } from "./recorder";
import { RecordingTools, useRecorder } from "./VoiceBlock";

/** Kaydedilen blok ekranda değilken köşede duran gösterge. */
export function RecordingBar({ recorder, onOpen }: { recorder: Recorder; onOpen: () => void }) {
  const t = useTranslate();
  useRecorder(recorder);
  if (!recorder.busy || recorder.visible) return null;
  return (
    <section className="recording-bar" aria-label={t("voice.recording")}>
      <button type="button" className="recording-open" onClick={onOpen}>
        {t("voice.recording")}
      </button>
      <RecordingTools recorder={recorder} />
    </section>
  );
}
