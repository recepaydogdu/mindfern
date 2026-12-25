import "./transfer.css";
import { FileArrowDown, FolderOpen } from "@phosphor-icons/react";
import { useRef, useState } from "react";
import { type Language, useTranslate } from "../i18n";
import { IMPORTED } from "../import/bring";
import { type Brought, droppedSources, sourceOf } from "../import/save";
import type { Source } from "../import/zip";
import { chooseFiles } from "../ui/files";
import { Layer } from "../ui/Layer";

const GUIDES = ["notion", "obsidian", "evernote", "office", "backup"] as const;

interface Props {
  language: Language;
  /** Dosyaları okuyup sayfaları ekler. */
  onBring: (sources: Source[], onProgress: (done: number, all: number) => void) => Promise<Brought>;
  onOpen: (id: string) => void;
  onClose: () => void;
}

/** Başka uygulamalardan not getirme. Seçilen dosyalara dokunulmaz; alınamayan her dosya adıyla söylenir. */
export function ImportBox({ language, onBring, onOpen, onClose }: Props) {
  const t = useTranslate();
  const [state, setState] = useState<{ name: "ready" | "failed" } | { name: "busy"; done: number; all: number } | { name: "done"; brought: Brought }>({ name: "ready" });
  const [over, setOver] = useState(false);
  const busy = useRef(false);
  const number = (value: number) => value.toLocaleString(language);
  const start = async (find: () => Promise<Source[]>) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const sources = await find();
      if (!sources.length) return;
      setState({ name: "busy", done: 0, all: 0 });
      setState({ name: "done", brought: await onBring(sources, (done, all) => setState({ name: "busy", done, all })) });
    } catch (error) {
      console.error("İçe aktarılamadı", error);
      setState({ name: "failed" });
    } finally {
      busy.current = false;
    }
  };
  // Okuma sürerken kapatmak yarım iş bırakmaz ama sonucu gizlerdi.
  const close = () => !busy.current && onClose();
  const brought = state.name === "done" ? state.brought : undefined;
  return (
    <Layer label={t("import.title")} className="box transfer" onClose={close}>
      <h2>{t("import.title")}</h2>
      {!brought && (
        <>
          <p className="hint">{t("import.help")}</p>
          <div
            className="transfer-drop"
            data-over={over || undefined}
            aria-busy={state.name === "busy"}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes("Files")) return;
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setOver(false);
              const found = droppedSources(event.dataTransfer);
              void start(() => found);
            }}
          >
            {state.name === "busy" ? (
              <p role="status">
                {t("import.busy")} {state.all > 0 && t("import.progress", { done: number(state.done), all: number(state.all) })}
              </p>
            ) : (
              <>
                <div className="actions">
                  <button type="button" className="button-main" data-autofocus onClick={() => void start(async () => (await chooseFiles(IMPORTED)).map((file) => sourceOf(file)))}>
                    <FileArrowDown aria-hidden />
                    {t("import.files")}
                  </button>
                  <button type="button" className="button" onClick={() => void start(async () => (await chooseFiles("", true, true)).map((file) => sourceOf(file)))}>
                    <FolderOpen aria-hidden />
                    {t("import.folder")}
                  </button>
                </div>
                <p className="hint">{t("import.drop")}</p>
              </>
            )}
          </div>
          {state.name === "failed" && <p role="alert" className="problem">{t("import.notBrought")}</p>}
          <dl className="transfer-guides">
            {GUIDES.map((guide) => (
              <div key={guide}>
                <dt>{t(`import.${guide}`)}</dt>
                <dd>{t(`import.${guide}.help`)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {brought && (
        <>
          <p role="status" className="transfer-result">
            {brought.pages ? t("import.brought", { pages: number(brought.pages), files: number(brought.files) }) : t("import.nothing")}
            {brought.notes > 0 && ` ${t("import.notes", { count: number(brought.notes) })}`}
          </p>
          {brought.skipped.length > 0 && (
            <>
              <h3>{t("import.skipped", { count: number(brought.skipped.length) })}</h3>
              <ul className="transfer-skipped" tabIndex={0} aria-label={t("import.skippedList")}>
                {brought.skipped.map(({ path, reason }) => (
                  <li key={`${path} ${reason}`}>
                    <span>{path}</span>
                    <small>{t(`import.reason.${reason}`)}</small>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <footer className="actions">
        {brought?.pages ? (
          <>
            <button type="button" className="button" onClick={() => { brought.undo(); onClose(); }}>
              {t("action.undo")}
            </button>
            <button type="button" className="button-main" ref={(button) => button?.focus()} onClick={() => onOpen(brought.roots[0]!)}>
              {t("import.open")}
            </button>
          </>
        ) : (
          <button type="button" className="button" disabled={state.name === "busy"} onClick={close}>
            {t("dialog.close")}
          </button>
        )}
      </footer>
    </Layer>
  );
}
