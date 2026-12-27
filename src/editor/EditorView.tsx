import "@blocknote/core/style.css";
import "@blocknote/react/style.css";
import "./editor.css";
import { useEffect, useState } from "react";
import { NotesLayer } from "../notes/NotesLayer";
import { type Language, useTranslate } from "../i18n";
import { useBack } from "../shell/away";
import { errorKind, type Page } from "../store/types";
import { EditorSurface } from "./EditorSurface";
import { FindBar } from "./FindBar";
import { UnreadableContent } from "./format";
import type { EditorHost } from "./host";
import type { Editor } from "./schema";

export interface EditorViewProps {
  page: Page;
  editable: boolean;
  host: Omit<EditorHost, "edit" | "inside">;
  /** Gidilecek blok; sayaç her istekte artar. */
  target?: { block: string; count: number };
  /** Sıfırdan farklı her yeni değerde sayfada bul açılır. */
  /** Notlar yandaki panelde gösteriliyor mu? */
  notesInPanel?: boolean;
  find: number;
  onFindClose: () => void;
  /** Hazır olan editörü kabuğa verir; başlıktan geçiş bunu kullanır. */
  onReady: (editor: Editor | null) => void;
}

/** Sayfanın yazılan kısmı. İçerik okunana kadar yer tutar; okunamayan içeriğe dokunmaz. */
export function EditorView(props: EditorViewProps) {
  const t = useTranslate();
  const { page, onReady } = props;
  const { documents } = props.host;
  const [state, setState] = useState<Editor | "slow" | "unreadable" | "failed" | "offline">();
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let current = true;
    const slow = setTimeout(() => setState((now) => now ?? "slow"), 150);
    documents.open(page.id).then(
      (editor) => {
        if (!current) return;
        setState(editor);
        onReady(editor);
      },
      (error) => {
        console.error("İçerik açılamadı", error);
        if (current) setState(error instanceof UnreadableContent ? "unreadable" : errorKind(error) === "offline" ? "offline" : "failed");
      },
    );
    return () => {
      current = false;
      clearTimeout(slow);
      onReady(null);
    };
  }, [documents, page.id, tries, onReady]);

  const again = () => {
    setState(undefined);
    setTries(tries + 1);
  };
  useBack(state === "offline", again);

  if (!state) return null;
  if (state === "slow") {
    return (
      <div className="skeleton editor-skeleton" aria-busy>
        {[96, 88, 93, 62].map((width) => (
          <span key={width} style={{ width: `${width}%` }} />
        ))}
      </div>
    );
  }
  if (typeof state === "string") {
    return (
      <div className="editor-problem" role="alert">
        <p>{t(`editor.${state}`)}</p>
        <button type="button" className="button" onClick={again}>
          {t("error.retry")}
        </button>
      </div>
    );
  }
  return <OpenEditor {...props} editor={state} />;
}

function OpenEditor({ editor, page, editable, host, target, find, onFindClose, notesInPanel = false }: EditorViewProps & { editor: Editor }) {
  const t = useTranslate();
  // Çizgili kâğıtta ilk satır bir çizgiye oturur; başlık büyüyünce yeniden hesaplanır.
  useEffect(() => {
    const body = editor.domElement?.closest<HTMLElement>(".editor");
    const paper = body?.closest(".paper-scroll");
    // Satır sayfasında yazı, başlığın değil alanların altından başlar.
    const head = [...(body?.parentElement?.querySelectorAll(":scope > :is(.page-head, .row-fields)") ?? [])].at(-1);
    if (!body || !paper || !head) return;
    const settle = () => {
      const top = head.getBoundingClientRect().bottom - paper.getBoundingClientRect().top + paper.scrollTop;
      body.style.setProperty("--head-end", `${top}px`);
    };
    const observer = new ResizeObserver(settle);
    observer.observe(head);
    observer.observe(paper);
    return () => observer.disconnect();
  }, [editor]);
  useEffect(() => {
    if (!target) return;
    const block = editor.domElement?.querySelector(`[data-node-type=blockOuter][data-id="${CSS.escape(target.block)}"]`);
    if (!block) return;
    block.scrollIntoView({ block: "center" });
    block.classList.add("flash");
    const timer = setTimeout(() => block.classList.remove("flash"), 2000);
    return () => clearTimeout(timer);
  }, [editor, target]);

  return (
    <>
      {find > 0 && (
        <FindBar
          editor={editor}
          request={find}
          canReplace={editable}
          title={page.title}
          onReplaced={(count) => host.notify(t("find.replaced", { count: String(count) }))}
          onClose={() => {
            onFindClose();
            editor.focus();
          }}
        />
      )}
      <NotesLayer
        editor={editor}
        page={page.id}
        notes={host.notes}
        language={host.language as Language}
        panel={notesInPanel}
        onOpen={(note) => host.openNote(page.id, note)}
        onRemoved={host.noteRemoved}
      />
      <EditorSurface editor={editor} pageId={page.id} editable={editable} host={host} />
    </>
  );
}
