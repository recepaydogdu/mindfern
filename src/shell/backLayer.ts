import { useEffect, useRef } from "react";

/** Tarayıcı geçmişinde, geri tuşuna basılınca kapanacak bir katmanın adımı mı? */
export const isLayer = (state: unknown) => (state as { layer?: boolean } | null)?.layer === true;

/**
 * Açıkken geri tuşu sayfayı değil bunu kapatır. Bunun için geçmişe bir adım eklenir; katman başka yoldan
 * kapanırsa adım geri alınır. O sırada başka sayfaya geçildiyse adımın yerini o sayfa alır (`useAddress`).
 */
export function useBackCloses(open: boolean, close: () => void) {
  const latest = useRef({ open, close });
  latest.current = { open, close };
  useEffect(() => {
    if (!open) return;
    const now = history.state as { n?: number } | null;
    history.pushState({ ...now, n: (now?.n ?? 0) + 1, layer: true }, "");
    const moved = ({ state }: PopStateEvent) => !isLayer(state) && latest.current.close();
    addEventListener("popstate", moved);
    return () => {
      removeEventListener("popstate", moved);
      // Adres, bu temizlikten hemen sonra yazılır; ondan sonra bakılır.
      queueMicrotask(() => !latest.current.open && isLayer(history.state) && history.back());
    };
  }, [open]);
}
