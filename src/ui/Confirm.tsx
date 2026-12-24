import { useTranslate } from "../i18n";
import { Layer } from "./Layer";

interface Props {
  title: string;
  body: string;
  action: string;
  danger?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function Confirm({ title, body, action, danger, onConfirm, onClose }: Props) {
  const t = useTranslate();
  return (
    <Layer role="alertdialog" label={title} className="box confirm" onClose={onClose}>
      <h2>{title}</h2>
      <p>{body}</p>
      <div className="actions">
        <button type="button" className="button" data-autofocus onClick={onClose}>
          {t("dialog.cancel")}
        </button>
        <button
          type="button"
          className={danger ? "button danger" : "button-main"}
          onClick={() => {
            onClose();
            onConfirm();
          }}
        >
          {action}
        </button>
      </div>
    </Layer>
  );
}
