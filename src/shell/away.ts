import { useEffect, useRef, useSyncExternalStore } from "react";
import { sync } from "../store/backend";

const NOTHING = () => () => {};
const away = () => sync?.away;

/** Web'de bağlantı yoksa ekrandaki notların sunucuyla son aynı olduğu an. */
export const useAway = (): number | undefined => useSyncExternalStore(sync?.subscribe ?? NOTHING, away, away);

/** `on` iken bağlantı geri gelirse `run` bir kez çalışır: açılamamış sayfa kendiliğinden yeniden denenir. */
export function useBack(on: boolean, run: () => void) {
  const latest = useRef(run);
  latest.current = run;
  const lost = useAway() !== undefined;
  const was = useRef(lost);
  useEffect(() => {
    if (was.current && !lost && on) latest.current();
    was.current = lost;
  }, [lost, on]);
}
