import { ArrowsClockwise, Copy, LinkBreak } from "@phosphor-icons/react";
import { use, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslate } from "../i18n";
import { fresh, writeAtTop } from "./blocks";
import { syncedLink } from "./documents";
import { EditorSurface } from "./EditorSurface";
import { type EditorBlock, toStored } from "./format";
import { HostContext } from "./host";
import type { Editor, EditorBlockOf } from "./schema";

const NEVER = () => () => {};

/** Aynı içeriği birden çok sayfada gösteren ve her yerden düzenlenebilen blok. */
export function SyncedBlock({ id, page, editor }: { id: string; page: string; editor: Editor }) {
  const t = useTranslate();
  const host = use(HostContext);
  const source = useSyncExternalStore(host?.subscribe ?? NEVER, () => host?.page(page));
  const [copy, setCopy] = useState<Editor | "failed">();
  const documents = host?.documents;
  const exists = !!source;
  const inside = !!host?.inside;

  useEffect(() => {
    if (!documents || !exists || inside) return;
    let close: (() => void) | undefined;
    let current = true;
    documents.openCopy(page).then(
      (opened) => {
        if (!current) return opened.close();
        close = opened.close;
        setCopy(opened.editor);
        // Az önce eklenen boş blokta yazmaya hemen başlanır.
        if (documents.fresh === page) requestAnimationFrame(() => writeAtTop(opened.editor));
        documents.fresh = undefined;
      },
      (error) => {
        console.error("Eşzamanlı içerik açılamadı", error);
        if (current) setCopy("failed");
      },
    );
    return () => {
      current = false;
      setCopy(undefined);
      close?.();
    };
  }, [documents, page, exists, inside]);

  if (!host || !exists || inside || copy === "failed") {
    const reason = inside ? "synced.inside" : copy === "failed" ? "editor.failed" : "synced.gone";
    return <p className="unknown-block">{t(reason)}</p>;
  }
  return (
    <div className="synced" contentEditable={false}>
      <div className="synced-bar">
        <span>
          <ArrowsClockwise aria-hidden />
          {t("synced.label")}
        </span>
        <button
          type="button"
          aria-label={t("synced.copy")}
          title={t("synced.copy")}
          onClick={() => host.copy(syncedLink(page), t("synced.copied"))}
        >
          <Copy />
        </button>
        {editor.isEditable && copy && (
          <button
            type="button"
            aria-label={t("synced.stop")}
            title={t("synced.stop")}
            onClick={() => editor.replaceBlocks([id], (copy.document as EditorBlockOf[]).map(fresh))}
          >
            <LinkBreak />
          </button>
        )}
      </div>
      {copy && <EditorSurface editor={copy} pageId={page} editable={editor.isEditable} host={host} inside />}
    </div>
  );
}

/** Seçilen blokları eşzamanlı içeriğe çevirir. */
export function makeSynced(editor: Editor, blocks: EditorBlockOf[], create: (content: ReturnType<typeof toStored>) => string) {
  const page = create(toStored(blocks as unknown as EditorBlock[]));
  editor.replaceBlocks(blocks, [{ type: "synced", props: { page } }]);
}
