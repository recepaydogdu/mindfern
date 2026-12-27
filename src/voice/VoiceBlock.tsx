import "./voice.css";
import { DownloadSimple, Microphone, Pause, Plant, Play, Stop, TextAlignLeft, Timer } from "@phosphor-icons/react";
import { type CSSProperties, use, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { HostContext } from "../editor/host";
import { addTimeNote, clock, Missing, Tool, usePlayer } from "../editor/media";
import type { Editor } from "../editor/schema";
import { useTranslate } from "../i18n";
import { fileUrl } from "../store/backend";
import { useFile } from "../ui/useFile";
import { Draft, type DraftJob } from "../assistant/Draft";
import { toStored } from "../editor/format";
import { VoiceContext } from "./context";
import { type Recorder, SHOWN } from "./recorder";
import { readPeaks } from "./sound";

const NEVER = () => () => {};

export function useRecorder(recorder: Recorder | undefined) {
  const version = () => recorder?.version ?? 0;
  useSyncExternalStore(recorder?.subscribe ?? NEVER, version, version);
}

/** Kayıt sürerken görünen ses düzeyi, süre ve düğmeler. */
export function RecordingTools({ recorder, onNote }: { recorder: Recorder; onNote?: () => void }) {
  const t = useTranslate();
  const { phase, seconds, levels } = recorder;
  const paused = phase === "paused";
  const waiting = phase === "starting" || phase === "saving";
  return (
    <>
      <i className="voice-dot" data-on={phase === "recording" || undefined} aria-hidden />
      <span role="timer" className="voice-time">
        {clock(seconds)}
      </span>
      <span className="voice-level" aria-hidden>
        {Array.from({ length: SHOWN }, (_, i) => (
          <i key={i} style={{ "--level": levels.at(i - SHOWN) ?? 0 } as CSSProperties} />
        ))}
      </span>
      {onNote && (
        <button type="button" className="icon-button" disabled={waiting} aria-label={t("voice.noteAt", { time: clock(seconds) })} title={t("voice.noteAt", { time: clock(seconds) })} onClick={onNote}>
          <Timer />
        </button>
      )}
      <button type="button" className="icon-button" disabled={waiting} aria-label={t(paused ? "voice.resume" : "voice.pause")} title={t(paused ? "voice.resume" : "voice.pause")} onClick={() => (paused ? recorder.resume() : recorder.pause())}>
        {paused ? <Microphone weight="fill" /> : <Pause weight="fill" />}
      </button>
      <button type="button" className="button voice-end" disabled={waiting} onClick={() => void recorder.finish()}>
        <Stop weight="fill" aria-hidden />
        {t(phase === "saving" ? "voice.saving" : "voice.finish")}
      </button>
    </>
  );
}

function EmptyVoice({ block, editor }: { block: string; editor: Editor }) {
  const editable = editor.isEditable;
  const t = useTranslate();
  const voice = use(VoiceContext);
  const host = use(HostContext);
  const recorder = voice?.recorder;
  useRecorder(recorder);
  const mine = !!recorder?.is(block);
  useEffect(() => (mine ? recorder!.show(block) : undefined), [mine, recorder, block]);
  if (mine) {
    return (
      <div className="voice" role="group" aria-label={t("voice.recording")} contentEditable={false}>
        <RecordingTools recorder={recorder!} onNote={editable ? () => addTimeNote(editor, block, recorder!.seconds) : undefined} />
      </div>
    );
  }
  return (
    <div className="voice" contentEditable={false}>
      <button
        type="button"
        className="button-main voice-start"
        disabled={!editable || !voice || !host?.pageId || recorder?.busy}
        onClick={() => voice!.start({ page: host!.pageId!, block })}
      >
        <Microphone weight="fill" aria-hidden />
        {t("voice.start")}
      </button>
      <span className="voice-hint">{t(recorder?.busy ? "voice.other" : "voice.hint")}</span>
    </div>
  );
}

const SPEEDS = [1, 1.25, 1.5, 2];
/** Seçilen hız, açılan sonraki seslerde de geçerlidir. */
let lastSpeed = 1;

interface Props {
  block: { id: string; props: { file: string; name: string; seconds: number; peaks: string } };
  editor: Editor;
}

function Player({ block, editor }: Props) {
  const t = useTranslate();
  const host = use(HostContext);
  const voice = use(VoiceContext);
  const { file, name, seconds, peaks } = block.props;
  const player = useRef<HTMLAudioElement>(null);
  const { key, lost, offline, onError } = useFile(file);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState(0);
  const [length, setLength] = useState(seconds);
  const [speed, setSpeed] = useState(lastSpeed);
  const [summary, setSummary] = useState<DraftJob>();
  const speech = voice?.speech;
  const version = () => speech?.version ?? 0;
  useSyncExternalStore(speech?.subscribe ?? NEVER, version, version);
  const job = speech?.job?.block === block.id ? speech.job : undefined;
  const play = () => {
    const audio = player.current!;
    audio.playbackRate = speed;
    void Promise.resolve(audio.play()).catch((error) => console.error("Ses çalınamadı", error));
  };
  const seek = (to: number) => {
    player.current!.currentTime = to;
    setNow(to);
  };
  usePlayer(block.id, (to) => {
    if (!player.current) return;
    seek(to);
    player.current.scrollIntoView({ block: "nearest", behavior: "smooth" });
    player.current.parentElement!.scrollIntoView({ block: "nearest", behavior: "smooth" });
    play();
  });
  // Saniyede birkaç kez gelen bildirim yetmez; çubuk akıcı ilerlesin.
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function step() {
      if (player.current) setNow(player.current.currentTime);
      frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  if (lost) return <Missing name={name} offline={offline} />;
  const bars = readPeaks(peaks);
  const share = length ? Math.min(1, now / length) : 0;
  return (
    <div className="voice" data-wide contentEditable={false}>
      <audio
        key={key}
        ref={player}
        src={fileUrl(file)}
        preload="metadata"
        onLoadedMetadata={({ currentTarget: { duration } }) => Number.isFinite(duration) && duration > 0 && setLength(duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setNow(0);
        }}
        onError={onError}
      />
      <button type="button" className="voice-play" aria-label={t(playing ? "voice.stopPlaying" : "voice.play")} title={t(playing ? "voice.stopPlaying" : "voice.play")} onClick={() => (playing ? player.current!.pause() : play())}>
        {playing ? <Pause weight="fill" /> : <Play weight="fill" />}
      </button>
      <div className="voice-body">
        <span className="voice-name">{name || t("file.unnamed")}</span>
        <label className="voice-track" style={{ "--share": share } as CSSProperties}>
          <span className="voice-bars" data-flat={!bars.length || undefined} aria-hidden>
            {bars.map((bar, i) => (
              <i key={i} data-past={(i + 0.5) / bars.length <= share || undefined} style={{ "--level": bar } as CSSProperties} />
            ))}
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(length, 0.1)}
            step={0.1}
            value={now}
            aria-label={t("voice.position")}
            aria-valuetext={clock(now)}
            onChange={(event) => seek(Number(event.target.value))}
          />
        </label>
        <div className="voice-tools">
          <span className="voice-time">
            {clock(now)} / {clock(length)}
          </span>
          <button
            type="button"
            aria-label={t("voice.speed", { speed: speed.toLocaleString(host?.language) })}
            title={t("voice.speed", { speed: speed.toLocaleString(host?.language) })}
            onClick={() => {
              const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!;
              lastSpeed = next;
              setSpeed(next);
              player.current!.playbackRate = next;
            }}
          >
            {speed.toLocaleString(host?.language)}×
          </button>
          {editor.isEditable && (
            <Tool
              label={t("voice.noteAt", { time: clock(now) })}
              Icon={Timer}
              onClick={() => {
                player.current!.pause();
                addTimeNote(editor, block.id, now);
              }}
            />
          )}
          <Tool label={t("file.save")} Icon={DownloadSimple} onClick={() => host?.saveFile(file, name)} />
          {editor.isEditable && voice && host?.pageId && !job && (
            <button type="button" disabled={!!speech!.job} title={speech!.job ? t("speech.other") : undefined} onClick={() => voice.write({ page: host.pageId!, block: block.id }, file)}>
              <TextAlignLeft aria-hidden />
              {t("speech.write")}
            </button>
          )}
          {editor.isEditable && host?.assistant && !job && written(editor, block.id) && (
            <button
              type="button"
              onClick={({ currentTarget }) => {
                const { left, bottom } = currentTarget.getBoundingClientRect();
                setSummary({ name: "recording", after: block.id, blocks: transcript(editor, block.id), anchor: { x: left, y: bottom + 6 } });
              }}
            >
              <Plant aria-hidden />
              {t("speech.summary")}
            </button>
          )}
          {summary && <Draft editor={editor} job={summary} onClose={() => setSummary(undefined)} />}
          {job && (
            <span className="voice-job" role="status">
              {job.phase === "reading" ? t("speech.reading") : t(job.phase === "loading" ? "speech.loading" : "speech.writing", { percent: String(job.percent) })}
              <button type="button" aria-label={t("speech.stop")} title={t("speech.stop")} onClick={() => speech!.stop()}>
                <Stop weight="fill" />
              </button>
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

/** Bloğun, sesin zaman bağıyla başlayan bir satır olup olmadığı. */
const isPart = (block: { content?: unknown } | undefined, voice: string) => {
  const [first] = (Array.isArray(block?.content) ? block.content : []) as { type: string; href?: string }[];
  return first?.type === "link" && !!first.href?.startsWith(`mindfern://time/${voice}/`);
};
const written = (editor: Editor, voice: string) => transcript(editor, voice).length > 0;
/** Sesin altındaki yazıya çevrilmiş satırlar; araya özet gibi başka yazı girmiş olabilir. */
function transcript(editor: Editor, voice: string) {
  const parent = editor.getParentBlock(voice);
  const list = parent ? parent.children : editor.document;
  return toStored(list.filter((block) => isPart(block, voice)) as never).blocks;
}

/** Dosyası yoksa kaydedici, varsa oynatıcı. */
export function VoiceBlock({ block, editor }: Props) {
  if (!block.props.file) return <EmptyVoice block={block.id} editor={editor} />;
  return <Player key={block.props.file} block={block} editor={editor} />;
}
