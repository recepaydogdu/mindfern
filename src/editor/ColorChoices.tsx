import { type MessageKey, useTranslate } from "../i18n";
import { TAG_COLORS } from "../store/look";

interface RowProps {
  label: string;
  kind: "text" | "background";
  value?: string;
  onPick: (color: string | null) => void;
}

function Row({ label, kind, value, onPick }: RowProps) {
  const t = useTranslate();
  return (
    <div className="color-row" role="group" aria-label={label}>
      <p>{label}</p>
      {[null, ...TAG_COLORS].map((color) => {
        const name = t(color ? (`color.${color}` as MessageKey) : "color.none");
        return (
          <button
            key={color ?? "none"}
            type="button"
            aria-label={name}
            title={name}
            aria-pressed={(value && value !== "default" ? value : null) === color}
            data-text-color={kind === "text" ? color : undefined}
            data-background-color={kind === "background" ? color : undefined}
            onClick={() => onPick(color)}
          >
            A
          </button>
        );
      })}
    </div>
  );
}

interface Props {
  text?: string;
  background?: string;
  onText: (color: string | null) => void;
  onBackground: (color: string | null) => void;
}

export function ColorChoices({ text, background, onText, onBackground }: Props) {
  const t = useTranslate();
  return (
    <div className="color-choices">
      <Row label={t("editor.textColor")} kind="text" value={text} onPick={onText} />
      <Row label={t("editor.backgroundColor")} kind="background" value={background} onPick={onBackground} />
    </div>
  );
}
