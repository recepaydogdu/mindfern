import { useCallback, useEffect, useRef, useState } from "react";
import type { Commands } from "../commands";
import type { MessageKey } from "../i18n";
import { backend } from "../store/backend";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { Mirror, type MirrorNames, MirrorStopped, type Report } from "./mirror";

const EVERY = 20_000;

export interface MirrorControl {
  folder: string | undefined;
  /** Durduysa nedeni. */
  problem: MessageKey | undefined;
  stopped: boolean;
  last: number | undefined;
  /** Klasörü seçtirir. Uygun değilse `false`. */
  choose: (action: string) => Promise<boolean>;
  reveal: () => void;
  rewrite: () => void;
  stop: () => void;
}

/** Notları seçilen klasörle eşler: açılışta, öne gelince ve arada bir. */
export function useMirror(space: Workspace, commands: Commands, replace: (id: string, content: Json) => Promise<void>, names: () => MirrorNames, onReport: (report: Report) => void): MirrorControl {
  const latest = useRef({ replace, names, onReport });
  latest.current = { replace, names, onReport };
  const [mirror] = useState(() => new Mirror(space, commands, backend.mirror, (id, content) => latest.current.replace(id, content), () => latest.current.names()));
  const [state, setState] = useState<{ folder?: string; problem?: MessageKey; stopped: boolean; last?: number }>({ stopped: false });
  const run = useCallback(
    async (work: () => Promise<Report>) => {
      if (!mirror.folder) return;
      try {
        const report = await work();
        setState({ folder: mirror.folder, stopped: false, last: Date.now() });
        latest.current.onReport(report);
      } catch (error) {
        const why = error instanceof MirrorStopped ? error.why : undefined;
        if (!why) console.error("Klasör eşitlenemedi", error);
        setState((old) => ({ ...old, folder: mirror.folder, stopped: why === "missing", problem: why === "missing" ? "mirror.missing" : why === "folder" ? "mirror.noFolder" : "mirror.failed" }));
      }
    },
    [mirror],
  );
  const stopped = useRef(false);
  stopped.current = state.stopped;
  useEffect(() => {
    // Dosyaların çoğu kaybolduysa kullanıcı karar verene kadar beklenir.
    const sync = () => void (stopped.current || run(() => mirror.sync()));
    const first = setTimeout(() => {
      void mirror.open().then(
        (folder) => {
          setState((old) => ({ ...old, folder }));
          sync();
        },
        (error) => {
          console.error("Ayna kaydı okunamadı", error);
          setState({ stopped: true, problem: "mirror.failed" });
        },
      );
    }, 2500);
    const timer = setInterval(sync, EVERY);
    addEventListener("focus", sync);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      removeEventListener("focus", sync);
    };
  }, [mirror, run]);
  return {
    folder: state.folder,
    problem: state.problem,
    stopped: state.stopped,
    last: state.last,
    choose: async (action) => {
      const chosen = await backend.mirror.choose(action);
      if (!chosen) return true;
      const folder = await backend.mirror.target(chosen);
      if (!folder) return false;
      await mirror.start(folder);
      setState({ folder, stopped: false });
      await run(() => mirror.sync());
      return true;
    },
    reveal: () => void backend.mirror.reveal(state.folder!).catch(() => setState((old) => ({ ...old, problem: "mirror.noFolder" }))),
    rewrite: () => void run(() => mirror.rewrite()),
    stop: () => void mirror.stop().then(() => setState({ stopped: false })),
  };
}
