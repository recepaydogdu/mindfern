import { useCallback, useEffect, useRef, useState } from "react";
import { Commands } from "./commands";
import { type Language, LanguageContext } from "./i18n";
import { abilities } from "./shell/abilities";
import { ClosedAccount } from "./shell/ClosedAccount";
import { Recovery } from "./shell/Recovery";
import { Shell } from "./shell/Shell";
import { SignIn } from "./shell/SignIn";
import { Skeleton } from "./shell/Skeleton";
import { backend, tied } from "./store/backend";
import { limitOf } from "./store/sync";
import { type ErrorKind, errorKind, type Snapshot } from "./store/types";
import { Workspace } from "./store/workspace";
import { system } from "./shell/system";
import { onLeave, Spaces } from "./spaces/spaces";
import { Section } from "./ui/Section";

type State =
  | { name: "opening" }
  | { name: "open"; space: Workspace; commands: Commands; spaces?: Spaces }
  | { name: "failed"; kind: ErrorKind; until?: number };

export function App({ language }: { language: Language }) {
  const [state, setState] = useState<State>({ name: "opening" });

  const load = useCallback(async (read: () => Promise<Snapshot>) => {
    try {
      const space = new Workspace(await read(), tied?.() ?? backend);
      // Liste okunamasa da notlar açılır; yalnız alan değiştirme görünmez.
      const list = abilities.spaces ? await backend.spaces.list().catch((error) => console.error("Alan listesi okunamadı", error)) : undefined;
      setState({ name: "open", space, commands: new Commands(space), ...(list && { spaces: new Spaces(list) }) });
    } catch (error) {
      setState({ name: "failed", kind: errorKind(error), until: limitOf(error)?.until });
    }
  }, []);

  useEffect(() => void load(backend.open), [load]);

  // Örnekte alan değişince sayfa yenilenmez, kabuk yeni alanla baştan kurulur. Bırakılan alanın kapanırken yazdığı son şey
  // oraya dönülünce okunmadan önce kaydedilir.
  const open = state.name === "open" ? state : undefined;
  const left = useRef(new Map<string, Workspace>());
  useEffect(() => {
    if (!abilities.sample || !open?.spaces) return;
    left.current.set(open.spaces.open.id, open.space);
    onLeave(() =>
      void load(async () => {
        await Promise.all([...left.current.values()].map((space) => space.saver.flush()));
        return backend.open();
      }),
    );
    return () => onLeave(undefined);
  }, [open, load]);

  // Notlar açılmadan da uygulamadan çıkılabilmeli; açılınca bu işi kabuk üstlenir.
  // Kabuk çökerse de öyle: yazılanlar kaydedilir, sonra çıkılır.
  const [broken, setBroken] = useState(false);
  const space = open?.space;
  const waiting = !space || broken;
  useEffect(() => {
    if (!waiting) return;
    const menu = system.onMenu((id) => {
      if (id === "quit") void Promise.resolve(space ? space.saver.flush() : true).catch(() => false).then(system.quit);
      if (id === "closeWindow") void system.hideWindow();
    });
    return () => void menu.then((stop) => stop());
  }, [waiting, space]);

  if (state.name === "opening") return <Skeleton />;
  if (state.name === "failed") {
    if (state.kind === "signedOut") return <SignIn language={language} />;
    if (state.kind === "accountClosed")
      return (
        <LanguageContext value={language}>
          <ClosedAccount language={language} onExpired={() => setState({ name: "failed", kind: "signedOut" })} />
        </LanguageContext>
      );
    return (
      <Recovery
        language={language}
        kind={state.kind}
        until={state.until}
        onRetry={() => load(backend.open)}
        onStartFresh={() => load(backend.startFresh)}
      />
    );
  }
  return (
    <LanguageContext value={language}>
      <Section key={state.spaces?.open.id} whole onChange={setBroken}>
        <Shell language={language} space={state.space} commands={state.commands} spaces={state.spaces} />
      </Section>
    </LanguageContext>
  );
}
