import "./transfer.css";
import { Browsers, EnvelopeSimple, FileCsv, FileDoc, FileHtml, FileMd, FilePdf, FilePpt, FileXls, type Icon, Printer } from "@phosphor-icons/react";
import { useState } from "react";
import { type ExportKind } from "../export/save";
import { useTranslate } from "../i18n";
import { Layer } from "../ui/Layer";

const ICONS: Record<ExportKind, Icon> = { pdf: FilePdf, docx: FileDoc, pptx: FilePpt, xlsx: FileXls, csv: FileCsv, markdown: FileMd, html: FileHtml, site: Browsers, print: Printer, mail: EnvelopeSimple };

interface Props {
  title: string;
  kinds: ExportKind[];
  onPick: (kind: ExportKind) => Promise<void>;
  onClose: () => void;
}

export function ExportBox({ title, kinds, onPick, onClose }: Props) {
  const t = useTranslate();
  const [busy, setBusy] = useState<ExportKind>();
  const [failed, setFailed] = useState(false);
  const pick = async (kind: ExportKind) => {
    if (busy) return;
    setBusy(kind);
    setFailed(false);
    try {
      await onPick(kind);
      onClose();
    } catch (error) {
      console.error("Dışa aktarılamadı", error);
      setFailed(true);
      setBusy(undefined);
    }
  };
  return (
    <Layer label={t("export.title")} className="box transfer" onClose={() => !busy && onClose()}>
      <h2>{t("export.title")}</h2>
      <p className="hint">{t("export.help", { title })}</p>
      <ul className="transfer-kinds" aria-busy={!!busy}>
        {kinds.map((kind, i) => {
          const Kind = ICONS[kind];
          return (
            <li key={kind}>
              <button type="button" data-autofocus={i === 0 || undefined} aria-disabled={!!busy} onClick={() => void pick(kind)}>
                <Kind aria-hidden />
                <span>
                  {t(`export.${kind}`)}
                  <small>{t(busy === kind ? "backup.busy" : `export.${kind}.help`)}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {failed && <p role="alert" className="problem">{t("export.failed")}</p>}
      <footer className="actions">
        <button type="button" className="button" onClick={() => !busy && onClose()}>
          {t("dialog.close")}
        </button>
      </footer>
    </Layer>
  );
}
