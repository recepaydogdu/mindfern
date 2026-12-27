import { useEffect, useRef, useState } from "react";
import { backend } from "../store/backend";
import { errorKind } from "../store/types";

/** Hız sınırı sürerken en çok bu kadar yeniden denenir. */
const TRIES = 4;
/** Sayfadaki bütün resimler aynı anda yeniden istenmesin. */
const SPREAD = 3000;

/** Sunucuya ulaşılamazken bu aralıkla yeniden bakılır; tarayıcının "bağlantı geldi" haberi her zaman gelmez. */
const LOOK = 15_000;

/** `fetch` sunucuya hiç ulaşamayınca `TypeError` verir; web deposu bunu "offline" diye söyler. */
const isOffline = (error: unknown) => error instanceof TypeError || errorKind(error) === "offline";

/** Bağlantıyı bekleyenler ve dosyaları. Kaç resim beklerse beklesin yoklama tektir. */
const away = new Map<() => void, string>();
let timer: ReturnType<typeof setInterval> | undefined;
let asking = false;
function stopLooking() {
  clearInterval(timer);
  timer = undefined;
  removeEventListener("online", lookAgain);
}
async function lookAgain() {
  const [file] = away.values();
  if (asking || file === undefined || document.visibilityState === "hidden") return;
  asking = true;
  const back = await backend.fileExists(file).then(() => true, (error) => !isOffline(error));
  asking = false;
  if (!back) return;
  const waiting = [...away.keys()];
  away.clear();
  stopLooking();
  for (const run of waiting) run();
}
/** Sunucuya yeniden ulaşılınca `run` bir kez çağrılır. */
function whenBack(file: string, run: () => void): () => void {
  away.set(run, file);
  if (timer === undefined) {
    timer = setInterval(lookAgain, LOOK);
    addEventListener("online", lookAgain);
  }
  return () => {
    away.delete(run);
    if (!away.size) stopLooking();
  };
}

let until = 0;
let line: Promise<unknown> = Promise.resolve();
/**
 * Açılamayan dosya ne kadar sonra yeniden denenmeli? `undefined`: denenmemeli, dosya yok ya da bozuk. `offline`: sunucuya
 * ulaşılamadı, dosyanın durumu bilinmiyor. Nedenini tarayıcı söylemez; sunucuya sırayla ve hız sınırı sürerken hiç sorulmaz.
 */
export function againAfter(file: string, tried: number): Promise<number | "offline" | undefined> {
  const look = async () => {
    const spread = navigator.onLine ? Math.random() * SPREAD : 0;
    if (tried >= TRIES) return undefined;
    if (until > Date.now()) return until - Date.now() + spread;
    try {
      // Dosya yerindeyse sınır bu arada kalkmıştır; yine açılamıyorsa bozuktur.
      return (await backend.fileExists(file)) && tried < 2 ? spread : undefined;
    } catch (error) {
      if (isOffline(error)) return "offline";
      const { busy } = (error ?? {}) as { busy?: number };
      if (!busy) return undefined;
      until = Date.now() + busy;
      return busy + spread;
    }
  };
  const answer = line.then(look);
  line = answer;
  return answer;
}

/** Resim, video ya da sesin yüklenmesi: hız sınırına takılan yeniden denenir, bağlantı yokken açılamayan (`offline`) bağlantı gelince. `key` öğeye verilir; değişince baştan yüklenir. */
export function useFile(file: string) {
  const [at, setAt] = useState({ file, tried: 0, round: 0, lost: false, offline: false });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const latest = useRef(file);
  latest.current = file;
  const alive = useRef(false);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      clearTimeout(timer.current);
    };
  }, [file]);
  const { tried, round, lost, offline } = at.file === file ? at : { tried: 0, round: 0, lost: false, offline: false };
  useEffect(() => {
    if (!offline) return;
    let later: ReturnType<typeof setTimeout>;
    const leave = whenBack(file, () => {
      later = setTimeout(() => setAt({ file, tried: 0, round: round + 1, lost: false, offline: false }), Math.random() * SPREAD);
    });
    return () => {
      leave();
      clearTimeout(later);
    };
  }, [file, offline, round]);
  return {
    key: `${file} ${round} ${tried}`,
    /** Gösterilemiyor: dosya yok ya da `offline`. */
    lost,
    offline,
    onError: () =>
      void againAfter(file, tried).then((wait) => {
        if (!alive.current || latest.current !== file) return;
        if (wait === undefined || wait === "offline") return setAt({ file, tried, round, lost: true, offline: wait === "offline" });
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setAt({ file, tried: tried + 1, round, lost: false, offline: false }), wait);
      }),
    /** Dosya sonradan geldi. */
    retry: () => setAt({ file, tried: 0, round: round + 1, lost: false, offline: false }),
  };
}

/** Ekran dışında kullanılacak resim; açılamazsa `undefined`. */
export async function loadImage(src: string, file?: string): Promise<HTMLImageElement | undefined> {
  for (let tried = 0; ; tried++) {
    const image = await new Promise<HTMLImageElement | undefined>((done) => {
      const image = new Image();
      // Dış yüzeye bulaşan resim, çizilenin kaydedilmesini engeller.
      image.crossOrigin = "anonymous";
      image.onload = () => done(image);
      image.onerror = () => done(undefined);
      image.src = src;
    });
    const wait = image || file === undefined ? undefined : await againAfter(file, tried);
    if (wait === undefined || wait === "offline") return image;
    await new Promise((done) => setTimeout(done, wait));
  }
}
