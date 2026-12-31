import type { Links } from "./cloud";
import type { Sync } from "./sync";

/** Mac'te gelenlerin ekrandaki notlara işlenmesi bu kadar beklenir. */
const TAKING = 5000;

/**
 * Alanın bir eşitleme turu: buradakiler gider, başka yerde yazılanlar gelip ekrandaki notlara işlenir. Bağlı olmayan alanda
 * hemen biter. Yapılamazsa hata vermez ya da verir; bekleyen, sonunu ayrıca sınırlar.
 */
export async function syncRound(space: string, sync: Sync | undefined, links: Links | undefined): Promise<void> {
  if (!links) return sync?.round?.();
  await new Promise<void>((done) => {
    let ended = false;
    let from: number | undefined;
    let worked = false;
    const stop = links.watch((all) => {
      if (ended) return;
      const link = all.find(({ id }) => id === space);
      const start = from === undefined;
      from ??= link?.last ?? 0;
      worked ||= !start && !!link?.working;
      if (link && link.state !== "paused" && !(start && link.fault)) {
        if (start) return void links.retry(space).catch(end);
        if (link.working || (link.last <= from && !worked)) return;
      }
      end();
    });
    const end = () => {
      ended = true;
      // İlk haber, dinlemeyi bırakacak iş dönmeden gelebilir.
      queueMicrotask(() => stop());
      done();
    };
  });
  for (const until = Date.now() + TAKING; sync?.taking && Date.now() < until; ) await new Promise((next) => setTimeout(next, 30));
}
