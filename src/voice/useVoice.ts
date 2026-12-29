import { hourStyle } from "../i18n/region";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { Documents } from "../editor/documents";
import { clock } from "../editor/media";
import type { Translate } from "../i18n";
import { backend } from "../store/backend";
import { errorKind, type Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import type { ToastMessage } from "../ui/Toast";
import type { Voice } from "./context";
import { openMicrophone, type Recorded, Recorder, type VoiceAbout, type VoicePlace } from "./recorder";
import { decode, levelsOf, packPeaks, RATE } from "./sound";
import { partBlocks, Speech } from "./speech";

/** Yazıya çevrilecek konuşmanın dili; yoksa sesten anlaşılır. */
export const SPEECH_LANGUAGE = "speechLanguage";

interface Needs {
  space: Workspace;
  documents: Documents;
  language: string;
  t: Translate;
  say: (message: ToastMessage) => void;
  openPage: (id: string, block?: string) => void;
  createPage: (title: string) => string;
  /** Sayfa şu an ekranda mı? */
  isShown: (id: string) => boolean;
}

const isAbout = (value: unknown): value is VoiceAbout =>
  typeof value === "object" && value !== null && ["page", "block", "name", "type"].every((key) => typeof (value as Record<string, unknown>)[key] === "string");

/** Ses kaydını ve yazıya çevirmeyi sayfalara bağlar. */
export function useVoice(needs: Needs) {
  const latest = useRef(needs);
  latest.current = needs;
  const recorder = useMemo(() => new Recorder({ microphone: openMicrophone, keep: backend.voice.keep }), []);
  const speech = useMemo(() => new Speech(backend.speech), []);
  /** Modeli indirmek için onay bekleyen ses. */
  const [asking, setAsking] = useState<{ place: VoicePlace; file: string }>();
  useSyncExternalStore(recorder.subscribe, () => recorder.phase, () => recorder.phase);

  const tools = useMemo(() => {
    const live = (id: string) => latest.current.space.isLive(id);
    /** Bloğu yerine koyar; yeri silinmişse sayfanın sonuna, sayfa da yoksa yeni sayfaya. */
    const settle = async ({ page, block }: VoicePlace, name: string, props: Record<string, Json>): Promise<VoicePlace> => {
      const { documents, createPage } = latest.current;
      if (live(page) && (await documents.update(page, block, props))) return { page, block };
      const place = { page: live(page) ? page : createPage(name.replace(/\.\w+$/, "")), block: crypto.randomUUID() };
      await documents.append(place.page, [{ id: place.block, type: "audio", props }]);
      return place;
    };
    const store = async (bytes: Blob, about: VoiceAbout, seconds: number, peaks: string) => {
      const { id } = await backend.addFile(new File([bytes], about.name, { type: about.type }));
      const place = await settle(about, about.name, { file: id, name: about.name, seconds: Math.round(seconds * 10) / 10, peaks });
      // Kurtarma kopyası, sayfa diske yazılmadan silinmez.
      if (await latest.current.space.saver.flush()) await backend.voice.drop();
      return place;
    };
    /** Önceki açılıştan yarım kalan kaydı sayfasına koyar. */
    const recover = async (): Promise<VoicePlace | undefined> => {
      const about = await backend.voice.left();
      if (!isAbout(about)) return;
      const bytes = await backend.voice.take();
      const sound = await decode(bytes.slice(0)).catch((error) => console.error("Yarım kalan kayıt açılamadı", error));
      return store(new Blob([bytes], { type: about.type }), about, sound ? sound.length / RATE : 0, sound ? packPeaks(levelsOf(sound)) : "");
    };
    const start = async (place: VoicePlace) => {
      const { t, say, language } = latest.current;
      try {
        // Sayfaya konamamış eski bir kayıt varsa yenisi üstüne yazılmasın.
        await recover();
      } catch (error) {
        console.error("Eski kayıt yerine konamadı", error);
        say({ text: t(errorKind(error) === "full" ? "voice.full" : "voice.failed") });
        return;
      }
      const problem = await recorder.start(place, voiceName(t, language));
      if (problem === "denied") say({ text: t("voice.denied"), action: { label: t("voice.openSettings"), run: () => void backend.voice.settings() } });
      else if (problem) say({ text: t(`voice.${problem}`) });
    };
    return { store, recover, start };
  }, [recorder]);

  recorder.onDone = async ({ bytes, about, seconds, peaks }: Recorded) => {
    const { t, say, openPage, isShown } = latest.current;
    try {
      const place = await tools.store(bytes, about, seconds, peaks);
      if (!isShown(place.page) || place.block !== about.block) say({ text: t("voice.saved"), action: { label: t("capture.open"), run: () => openPage(place.page, place.block) } });
    } catch (error) {
      console.error("Kayıt sayfaya konamadı", error);
      say({ text: t(errorKind(error) === "full" ? "voice.full" : "voice.kept") });
    }
  };
  recorder.onCut = (why) => needs.say({ text: needs.t(why === "full" ? "voice.limit" : "voice.lost") });

  const chosen = needs.space.setting(SPEECH_LANGUAGE);
  speech.language = typeof chosen === "string" ? chosen : "";
  speech.onProblem = (problem) => needs.say({ text: needs.t(`speech.${problem}`) });
  /** Süren çevirinin sayfaya konan parçaları. */
  const placed = useRef<{ page: string; blocks: string[]; last: Promise<void> }>(undefined);
  speech.onPart = (place, part) => {
    const now = (placed.current ??= { page: place.page, blocks: [place.block], last: Promise.resolve() });
    const [block] = partBlocks(place.block, [part], clock);
    // Parçalar sırayla konur; biri konamazsa sonrakiler yine denenir.
    now.last = now.last.then(async () => {
      const { documents, space, t, createPage } = latest.current;
      if (!space.isLive(now.page)) now.page = createPage(t("speech.page"));
      // Son parça bu arada silindiyse ondan önceki kalan parçanın altına konur.
      let found = false;
      for (const after of now.blocks.toReversed()) if ((found = await documents.insertAfter(now.page, after, [block!]))) break;
      if (!found) await documents.append(now.page, [block!]);
      now.blocks.push(block!.id);
    }).catch((error) => {
      console.error("Yazı sayfaya konamadı", error);
      latest.current.say({ text: latest.current.t("speech.failed") });
    });
  };
  speech.onEnd = (whole) => {
    const now = placed.current;
    placed.current = undefined;
    void now?.last.then(() => {
      const { openPage, isShown, t, say } = latest.current;
      if (whole && now.blocks.length > 1 && !isShown(now.page)) say({ text: t("speech.done"), action: { label: t("capture.open"), run: () => openPage(now.page, now.blocks[1]) } });
    });
  };

  useEffect(() => speech.open(), [speech]);
  useEffect(() => {
    tools.recover().then(
      (place) => {
        const { t, say, openPage } = latest.current;
        if (place) say({ text: t("voice.recovered"), action: { label: t("capture.open"), run: () => openPage(place.page, place.block) } });
      },
      (error) => console.error("Yarım kalan kayıt geri getirilemedi", error),
    );
  }, [tools]);

  const voice = useMemo<Voice>(
    () => ({
      recorder,
      speech,
      start: (place) => void tools.start(place),
      write: (place, file) => {
        if (speech.ready === false && speech.loading === undefined) setAsking({ place, file });
        else void speech.write(place, file);
      },
    }),
    [recorder, speech, tools],
  );
  return { voice, asking, setAsking };
}

/** Dosya adında iki nokta olmaz; saat noktayla yazılır. */
export const voiceName = (t: Translate, language: string, at = new Date()) =>
  t("voice.name", { date: at.toLocaleString(language, { day: "numeric", month: "long", year: "numeric", hour: hourStyle(language), minute: "2-digit" }).replaceAll(":", ".") });
