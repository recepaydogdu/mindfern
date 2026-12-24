import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Saver } from "./saver";

/**
 * Pencere kapanmadan bekleyen değişiklikleri yazar. Yazılamazsa ilk denemede
 * kapanmayı durdurur ki uyarı görülsün; ikinci deneme kullanıcının kararıdır.
 */
export function flushBeforeClose(saver: Saver): () => void {
  let warned = false;
  const listening = getCurrentWindow().onCloseRequested(async (event) => {
    if ((await saver.flush()) || warned) return;
    warned = true;
    event.preventDefault();
  });
  const onHide = () => {
    if (document.visibilityState === "hidden") void saver.flush();
  };
  document.addEventListener("visibilitychange", onHide);
  return () => {
    document.removeEventListener("visibilitychange", onHide);
    void listening.then((stop) => stop());
  };
}
