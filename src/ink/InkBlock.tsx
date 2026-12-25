import { createContext, use, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { HostContext } from "../editor/host";
import { useTranslate } from "../i18n";
import type { Workspace } from "../store/workspace";
import type { Ink, Inks } from "./ink";
import { InkView } from "./InkView";
import { INK } from "./model";

export const InkContext = createContext<{ space: Workspace; inks: Inks } | null>(null);
const NEVER = () => () => {};

/** Yazının içinde duran el yazısı alanı. Çizim kendi sayfasında saklanır; tam sayfa da açılabilir. */
export function InkBlock({ id }: { id: string }) {
  const t = useTranslate();
  const host = use(HostContext);
  const context = use(InkContext);
  const [active, setActive] = useState(false);
  const [ink, setInk] = useState<Ink | "failed">();
  const box = useRef<HTMLDivElement>(null);
  const page = useSyncExternalStore(context?.space.subscribe ?? NEVER, () => context?.space.page(id));
  const live = page?.trashed_at === null && page.kind === INK;
  const inks = context?.inks;
  useEffect(() => {
    if (!inks || !live) return;
    let current = true;
    const release = inks.hold(id);
    inks.get(id).then(
      (found) => current && setInk(found),
      (error) => {
        console.error("Çizim açılamadı", error);
        if (current) setInk("failed");
      },
    );
    return () => {
      current = false;
      release();
    };
  }, [inks, id, live]);
  // Yazı alanı tıklamayı ve tuşları görürse bloğun tamamını seçer ya da değiştirir.
  const keep = useCallback((element: HTMLDivElement | null) => {
    box.current = element;
    const stop = (event: Event) => {
      event.stopPropagation();
      // Boşluğa basınca tarayıcı da bloğu seçmesin.
      if (!(event.target as HTMLElement).closest("input")) event.preventDefault();
    };
    element?.addEventListener("mousedown", stop);
    return () => element?.removeEventListener("mousedown", stop);
  }, []);
  useEffect(() => {
    if (!active) return;
    const leave = (event: PointerEvent) => {
      const target = event.target as HTMLElement;
      if (!box.current?.contains(target) && !target.closest("dialog")) setActive(false);
    };
    document.addEventListener("pointerdown", leave, true);
    return () => document.removeEventListener("pointerdown", leave, true);
  }, [active]);
  if (!context || !live || ink === "failed") return <p className="unknown-block">{t(ink === "failed" ? "editor.failed" : "ink.gone")}</p>;
  return (
    <div ref={keep} className="ink-block" contentEditable={false} data-active={active || undefined}>
      {ink && <InkView page={page} ink={ink} space={context.space} inline={{ active, onActive: setActive, onOpen: () => host?.openPage(id) }} />}
    </div>
  );
}
