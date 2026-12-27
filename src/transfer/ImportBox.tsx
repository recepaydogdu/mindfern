import "./transfer.css";
import { FileArrowDown, FolderOpen } from "@phosphor-icons/react";
import { type ReactNode, useRef, useState } from "react";
import { type Language, useTranslate } from "../i18n";
import { IMPORTED } from "../import/bring";
import { LEFT, TRAITS } from "../import/haul";
import { type Brought, droppedSources, sourceOf } from "../import/save";
import type { Source } from "../import/zip";
import { sync } from "../store/backend";
import { WINDOWS } from "../shell/abilities";
import { useUnsent } from "../shell/SaveNotice";
import { chooseFiles } from "../ui/files";
import { Layer } from "../ui/Layer";

const GUIDES = ["keep", "bear", "evernote", "notion", "obsidian", "office", "backup"] as const;
/** Yedeğin alındığı ya da nasıl alınacağının anlatıldığı sayfa. */
const ADDRESSES: Partial<Record<(typeof GUIDES)[number], [shown: string, url: string]>> = {
  keep: ["takeout.google.com", "https://takeout.google.com/"],
  bear: ["bear.app/faq/backup-restore", "https://bear.app/faq/backup-restore/"],
};
/** Binlerce satır pencereyi ağırlaştırmasın; notların adı her zaman yazılır. */
const MOST = 200;
/** iPhone tanımadığı uzantıları seçtirmeyebilir; orada bütün dosyalar gösterilir, okunamayan zaten söylenir. */
const chosen = () => (/iPhone|iPad|iPod/.test(navigator.platform) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1) ? "" : IMPORTED);

interface Props {
  language: Language;
  /** Dosyaları okuyup sayfaları ekler. */
  onBring: (sources: Source[], onProgress: (done: number, all: number) => void) => Promise<Brought>;
  /** Adresi tarayıcıda açar. */
  onAddress: (url: string) => void;
  onOpen: (id: string) => void;
  onClose: () => void;
}

/** Başka uygulamalardan not getirme. Seçilen dosyalara dokunulmaz; alınamayan her dosya adıyla söylenir. */
export function ImportBox({ language, onBring, onAddress, onOpen, onClose }: Props) {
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
  const unsent = useUnsent(language);
  const left = (kind: (typeof LEFT)[number]) => brought!.skipped.filter(({ what }) => what === kind);
  const count = (kind: (typeof LEFT)[number]) => left(kind).length;
  const list = <T,>(label: string, all: readonly T[], most: number, row: (one: T) => ReactNode) => (
    <ul className="transfer-skipped" tabIndex={0} aria-label={label}>
      {all.slice(0, most).map((one, i) => <li key={i}>{row(one)}</li>)}
      {all.length > most && <li><small>{t("import.more", { count: number(all.length - most) })}</small></li>}
    </ul>
  );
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
                  <button type="button" className="button-main" data-autofocus onClick={() => void start(async () => (await chooseFiles(chosen())).map((file) => sourceOf(file)))}>
                    <FileArrowDown aria-hidden />
                    {t("import.files")}
                  </button>
                  <button type="button" className="button" onClick={() => void start(async () => (await chooseFiles("", true, true)).map((file) => sourceOf(file)))}>
                    <FolderOpen aria-hidden />
                    {t("import.folder")}
                  </button>
                </div>
                <p className="hint">{t("import.drop")}</p>
                {WINDOWS && <p className="hint">{t("import.folderAsk")}</p>}
              </>
            )}
          </div>
          {state.name === "failed" && <p role="alert" className="problem">{t("import.notBrought")}</p>}
          <dl className="transfer-guides">
            {GUIDES.map((guide) => (
              <div key={guide}>
                <dt>{t(`import.${guide}`)}</dt>
                <dd>
                  {t(`import.${guide}.help`)}
                  {ADDRESSES[guide] && (
                    <a
                      href={ADDRESSES[guide][1]}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(event) => {
                        event.preventDefault();
                        onAddress(ADDRESSES[guide]![1]);
                      }}
                    >
                      {ADDRESSES[guide][0]}
                    </a>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {brought && (
        <>
          <p role="status" className="transfer-result">
            {brought.written ? t("import.brought", { notes: number(brought.written), files: number(brought.files) }) : t("import.nothing")}
            {brought.notes > 0 && ` ${t("import.notes", { count: number(brought.notes) })}`}
            {count("note") > 0 && ` ${t("import.left", { count: number(count("note")) })}`}
            {count("trash") > 0 && ` ${t("import.trashed", { count: number(count("trash")) })}`}
            {!brought.skipped.length && !brought.traits.size && !brought.noReminders && brought.written > 0 && ` ${t("import.allCame")}`}
          </p>
          {!brought.saved && <p role="alert" className="problem">{t("import.unsaved")}</p>}
          {/* Bağlantı yoksa getirilenlerin beklediği söylenir; o uyarı daha önce kapatılmış olsa da. */}
          {brought.saved && brought.pages > 0 && (unsent || sync?.away) && <p role="status" className="transfer-unsent">{sync?.away ? t("save.waiting") : unsent!.text}</p>}
          {brought.noReminders && <p className="hint">{t("import.noReminders")}</p>}
          {brought.uncounted && <p className="hint">{t("import.uncounted")}</p>}
          {LEFT.map((what) => {
            const all = left(what);
            const label = t(`import.left.${what}`, { count: number(all.length) });
            return all.length > 0 && (
              <details key={what} className="transfer-left" open={what === "note" || what === "source" || undefined}>
                <summary>{label}</summary>
                {list(label, all, what === "note" ? Number.POSITIVE_INFINITY : MOST, ({ path, reason }) => (
                  <>
                    <span>{path}</span>
                    <small>{t(`import.reason.${reason}`)}</small>
                  </>
                ))}
              </details>
            );
          })}
          {TRAITS.map((trait) => {
            const all = brought.traits.get(trait) ?? [];
            const label = t(`import.trait.${trait}`, { count: number(all.length) });
            return all.length > 0 && (
              <details key={trait} className="transfer-left">
                <summary>{label}</summary>
                <p className="hint">{t(`import.trait.${trait}.help`)}</p>
                {list(label, all, MOST, (name) => <span>{name}</span>)}
              </details>
            );
          })}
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
