import { useEffect, useRef, useState } from "react";
import { backend } from "../store/backend";

/** Hız sınırı sürerken en çok bu kadar yeniden denenir. */
const TRIES = 4;
/** Sayfadaki bütün resimler aynı anda yeniden istenmesin. */
const SPREAD = 3000;

let until = 0;
let line: Promise<unknown> = Promise.resolve();
/**
 * Açılamayan dosya ne kadar sonra yeniden denenmeli? `undefined`: denenmemeli, dosya yok ya da bozuk. Nedenini tarayıcı
 * söylemez; sunucuya sırayla ve hız sınırı sürerken hiç sorulmaz.
 */
export function againAfter(file: string, tried: number): Promise<number | undefined> {
  const look = async () => {
    const spread = navigator.onLine ? Math.random() * SPREAD : 0;
    if (tried >= TRIES) return undefined;
    if (until > Date.now()) return until - Date.now() + spread;
    try {
      // Dosya yerindeyse sınır bu arada kalkmıştır; yine açılamıyorsa bozuktur.
      return (await backend.fileExists(file)) && tried < 2 ? spread : undefined;
    } catch (error) {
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

/** Resim, video ya da sesin yüklenmesi: hız sınırına takılan yeniden denenir. `key` öğeye verilir; değişince baştan yüklenir. */
export function useFile(file: string) {
  const [at, setAt] = useState({ file, tried: 0, lost: false });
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
  // Bağlantı yokken açılamayanlar, gelince yeniden denenir.
  useEffect(() => {
    if (!at.lost) return;
    const again = () => void (timer.current = setTimeout(() => setAt({ file, tried: 0, lost: false }), 1000 + Math.random() * SPREAD));
    addEventListener("online", again);
    return () => removeEventListener("online", again);
  }, [file, at.lost]);
  const { tried, lost } = at.file === file ? at : { tried: 0, lost: false };
  return {
    key: `${file} ${tried}`,
    lost,
    onError: () =>
      void againAfter(file, tried).then((wait) => {
        if (!alive.current || latest.current !== file) return;
        if (wait === undefined) return setAt({ file, tried, lost: true });
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setAt({ file, tried: tried + 1, lost: false }), wait);
      }),
    /** Dosya sonradan geldi. */
    retry: () => setAt({ file, tried: 0, lost: false }),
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
    if (wait === undefined) return image;
    await new Promise((done) => setTimeout(done, wait));
  }
}
