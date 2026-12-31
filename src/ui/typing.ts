import { useEffect, useRef } from "react";

/** Yazılıp daha kaydedilmemiş kutular. Yalnız çıkınca kaydeden kutunun harfleri başka hiçbir yerde görünmez. */
const open = new Set<() => void>();

/** Yazılmakta olanları kaydeder; kutular açık kalır. */
export function saveTyped() {
  for (const save of [...open]) save();
}

/** Kutu ekranda durdukça `save`, toplu bir işten önce de çağrılır. */
export function useTyping(save: () => void) {
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    const each = () => latest.current();
    open.add(each);
    return () => void open.delete(each);
  }, []);
}
