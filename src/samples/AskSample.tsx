import { useTranslate } from "../i18n";
import { Layer } from "../ui/Layer";
import type { SampleKind } from "./build";
import "./samples.css";

interface Props {
  kind: SampleKind;
  onAnswer: (answer: "yes" | "no" | "never") => void;
  onClose: () => void;
}

/** "+" ile bir şey açılırken: içinde örnek olsun mu? */
export function AskSample({ kind, onAnswer, onClose }: Props) {
  const t = useTranslate();
  const answer = (choice: "yes" | "no" | "never") => {
    onClose();
    onAnswer(choice);
  };
  return (
    <Layer label={t("sample.ask")} className="box confirm ask-sample" onClose={onClose}>
      <h2>{t("sample.ask")}</h2>
      <p>{t(`sample.about.${kind}`)}</p>
      <div className="actions">
        <button type="button" className="button never" onClick={() => answer("never")}>
          {t("sample.never")}
        </button>
        <button type="button" className="button" onClick={() => answer("no")}>
          {t("sample.no")}
        </button>
        <button type="button" className="button-main" data-autofocus onClick={() => answer("yes")}>
          {t("sample.yes")}
        </button>
      </div>
    </Layer>
  );
}
