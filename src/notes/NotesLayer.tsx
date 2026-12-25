import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "../editor/schema";
import { type Language, useTranslate } from "../i18n";
import type { Notes, Thread } from "./notes";
import { NoteThread } from "./NoteThread";

/** Bundan dar kâğıtta kenarda karta yer yoktur; onun yerine küçük düğmeler durur. */
const ROOM = 992;
const GAP = 10;

interface Props {
  editor: Editor;
  page: string;
  notes: Notes;
  language: Language;
  /** Panel açıkken notlar orada durur. */
  panel: boolean;
  onOpen: (note: string) => void;
  onRemoved: (undo: () => void) => void;
}

const markOf = (root: Element, id: string) => root.querySelector(`[data-note~="${CSS.escape(id)}"]`);
const blockOf = (root: Element, id: string) => root.querySelector(`[data-node-type=blockOuter][data-id="${CSS.escape(id)}"]`);

/** Notları, bağlı oldukları yazının yanında gösterir. */
export function NotesLayer({ editor, page, notes, language, panel, onOpen, onRemoved }: Props) {
  useSyncExternalStore(notes.subscribe, () => notes.version, () => notes.version);
  const t = useTranslate();
  const layer = useRef<HTMLDivElement>(null);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [wide, setWide] = useState(false);
  const [places, setPlaces] = useState<ReadonlyMap<string, number>>(new Map());
  const [left, setLeft] = useState(0);
  const threads = notes.unresolved(page);
  const latest = useRef(threads);
  latest.current = threads;
  const measure = useRef(() => {});

  useEffect(() => {
    const root = editor.domElement;
    const paper = root?.closest<HTMLElement>(".paper-scroll");
    if (!root || !paper) return;
    setScroller(paper);
    let frame = 0;
    measure.current = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const base = paper.getBoundingClientRect().top - paper.scrollTop;
        const head = paper.querySelector(".page-title")?.getBoundingClientRect().top;
        const found = new Map<string, number>();
        for (const { note } of latest.current) {
          const at = markOf(root, note.id) ?? (note.anchor && blockOf(root, note.anchor.block));
          found.set(note.id, Math.round((at?.getBoundingClientRect().top ?? head ?? base) - base));
        }
        setPlaces((old) => (old.size === found.size && [...found].every(([id, top]) => old.get(id) === top) ? old : found));
        const box = root.getBoundingClientRect();
        setLeft(Math.round(box.right - paper.getBoundingClientRect().left));
        setWide(paper.clientWidth >= ROOM && !root.closest("[data-wide]"));
      });
    };
    measure.current();
    const observer = new ResizeObserver(() => measure.current());
    observer.observe(paper);
    observer.observe(root);
    const stop = editor.onChange(() => measure.current());
    const press = (event: MouseEvent) => {
      const ids = (event.target as Element).closest<HTMLElement>("[data-note]")?.dataset.note?.split(" ") ?? [];
      const id = ids.find((each) => latest.current.some(({ note }) => note.id === each));
      if (id) opened.current(id);
    };
    root.addEventListener("click", press);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      stop?.();
      root.removeEventListener("click", press);
    };
  }, [editor]);
  useEffect(() => measure.current());

  const cards = wide && !panel;
  const opened = useRef((_: string) => {});
  opened.current = (id) => {
    notes.setActive(id);
    if (!cards) onOpen(id);
    else layer.current?.querySelector<HTMLElement>(`[data-note-card="${CSS.escape(id)}"] textarea`)?.focus({ preventScroll: true });
  };

  // Aynı yere düşen kartlar üst üste binmez, alta kayar.
  const sorted = [...threads].sort((a, b) => (places.get(a.note.id) ?? 0) - (places.get(b.note.id) ?? 0));
  useLayoutEffect(() => {
    if (!cards) return;
    const stack = () => {
      let end = 0;
      for (const card of layer.current?.children ?? []) {
        const box = card as HTMLElement;
        const top = Math.max(end, Number(box.dataset.top));
        box.style.top = `${top}px`;
        end = top + box.offsetHeight + GAP;
      }
    };
    stack();
    const observer = new ResizeObserver(stack);
    for (const card of layer.current?.children ?? []) observer.observe(card);
    return () => observer.disconnect();
  });

  const byPlace = new Map<number, Thread[]>();
  for (const thread of sorted) {
    const top = places.get(thread.note.id) ?? 0;
    byPlace.set(top, [...(byPlace.get(top) ?? []), thread]);
  }
  const known = threads.map(({ note }) => note.id);
  const select = (ids: string[]) => ids.map((id) => `.editor [data-note~="${CSS.escape(id)}"]`).join(",");
  return (
    <>
      {known.length > 0 && (
        <style>
          {`${select(known)}{background:var(--note-wash);box-shadow:0 1.5px 0 var(--note-line);cursor:pointer}` +
            (notes.active && known.includes(notes.active) ? `${select([notes.active])}{background:var(--note-strong)}` : "")}
        </style>
      )}
      {scroller &&
        !panel &&
        threads.length > 0 &&
        createPortal(
          cards ? (
            <div ref={layer} className="notes-margin" style={{ left: left + 18 }} aria-label={t("note.title")} role="group">
              {sorted.map((thread) => (
                <div key={thread.note.id} data-top={places.get(thread.note.id) ?? 0}>
                  <NoteThread thread={thread} notes={notes} language={language} onRemoved={onRemoved} open={notes.active === thread.note.id} />
                </div>
              ))}
            </div>
          ) : (
            <div className="notes-dots" style={{ left: left + 6 }}>
              {[...byPlace].map(([top, at]) => (
                <button
                  key={top}
                  type="button"
                  style={{ top }}
                  aria-label={t("note.openCount", { count: String(at.length) })}
                  title={t("note.openCount", { count: String(at.length) })}
                  onClick={() => onOpen(at[0]!.note.id)}
                >
                  {at.length}
                </button>
              ))}
            </div>
          ),
          scroller,
        )}
    </>
  );
}
