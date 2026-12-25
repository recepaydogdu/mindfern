import { useEffect, useMemo, useState } from "react";
import { Commands } from "../commands";
import { DatabaseContext, type DatabaseHost } from "../database/host";
import { DatabaseView } from "../database/DatabaseView";
import { DATABASE } from "../database/model";
import { Documents } from "../editor/documents";
import { EditorView, type EditorViewProps } from "../editor/EditorView";
import { type Language, useTranslate } from "../i18n";
import { InkContext } from "../ink/InkBlock";
import { Inks } from "../ink/ink";
import { PageView } from "../shell/PageView";
import { Workspace } from "../store/workspace";
import type { Seed } from "./seed";

interface Props {
  seed: Seed;
  host: EditorViewProps["host"];
  database: DatabaseHost;
  language: Language;
}
const nothing = () => {};

/** Şablonun açılınca nasıl görüneceği. Ayrı bir bellekte açılır; notlara hiçbir şey eklenmez. */
export function Preview({ seed, host, database, language }: Props) {
  const t = useTranslate();
  const made = useMemo(() => {
    const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async () => null });
    const commands = new Commands(space);
    const root = commands.plant(seed);
    for (const { id, kind } of [space.page(root)!, ...space.below(root)]) if (kind === DATABASE || id === root) commands.setLocked(id, true);
    return { space, commands, root, documents: new Documents(space, language), inks: new Inks(space) };
  }, [seed, language]);
  const { space, commands, root, documents, inks } = made;
  const page = space.page(root)!;
  const [ready, setReady] = useState(false);
  // Kutu önce açılır; büyük şablon açılışı bekletmesin.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const data = useMemo(() => ({ ...database, space, commands }), [database, space, commands]);
  const inside = useMemo(() => ({ ...host, documents, subscribe: space.subscribe, page: (id: string) => space.page(id), openPage: nothing, runButton: () => true }), [host, documents, space]);
  const ink = useMemo(() => ({ space, inks }), [space, inks]);
  if (!ready) return null;
  return (
    <DatabaseContext value={data}>
      <InkContext value={ink}>
        <div className="template-page" inert>
          <PageView page={page} notes={{ count: 0, open: false, onToggle: nothing }} info={null} commands={commands} plain={false} focusTitle={0} onIcon={nothing} onCover={nothing} onMenu={nothing} tools={null} onEnter={nothing}>
            {page.kind === DATABASE ? (
              <DatabaseView database={page} />
            ) : page.kind === "page" ? (
              <EditorView page={page} editable={false} host={inside} find={0} onFindClose={nothing} onReady={nothing} />
            ) : (
              <p>{t("templates.noPreview")}</p>
            )}
          </PageView>
        </div>
      </InkContext>
    </DatabaseContext>
  );
}
