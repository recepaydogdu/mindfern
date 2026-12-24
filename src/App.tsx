import { useCallback, useEffect, useState } from "react";
import { Commands } from "./commands";
import type { Language } from "./i18n";
import { Recovery } from "./shell/Recovery";
import { Shell } from "./shell/Shell";
import { Skeleton } from "./shell/Skeleton";
import { backend } from "./store/backend";
import { type ErrorKind, errorKind, type Snapshot } from "./store/types";
import { Workspace } from "./store/workspace";
import { system } from "./shell/system";

type State =
  | { name: "opening" }
  | { name: "open"; space: Workspace; commands: Commands }
  | { name: "failed"; kind: ErrorKind };

export function App({ language }: { language: Language }) {
  const [state, setState] = useState<State>({ name: "opening" });

  const load = useCallback(async (read: () => Promise<Snapshot>) => {
    try {
      const space = new Workspace(await read(), backend);
      setState({ name: "open", space, commands: new Commands(space) });
    } catch (error) {
      setState({ name: "failed", kind: errorKind(error) });
    }
  }, []);

  useEffect(() => void load(backend.open), [load]);

  // Notlar açılmadan da uygulamadan çıkılabilmeli; açılınca bu işi kabuk üstlenir.
  const waiting = state.name !== "open";
  useEffect(() => {
    if (!waiting) return;
    const menu = system.onMenu((id) => {
      if (id === "quit") void system.quit();
      if (id === "closeWindow") void system.hideWindow();
    });
    return () => void menu.then((stop) => stop());
  }, [waiting]);

  if (state.name === "opening") return <Skeleton />;
  if (state.name === "failed") {
    return (
      <Recovery
        language={language}
        kind={state.kind}
        onRetry={() => load(backend.open)}
        onStartFresh={() => load(backend.startFresh)}
      />
    );
  }
  return <Shell language={language} space={state.space} commands={state.commands} />;
}
