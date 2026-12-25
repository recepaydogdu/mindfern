import { useTranslate } from "../i18n";
import { type Style, STYLES } from "../theme/look";

/** Uygulamanın bütün görünümünü değiştiren seçim, küçük örnekleriyle. */
export function Styles({ value, onPick }: { value: Style; onPick: (style: Style) => void }) {
  const t = useTranslate();
  return (
    <div className="styles" role="radiogroup" aria-label={t("look.style")}>
      {STYLES.map((style) => (
        <label key={style}>
          <input type="radio" name="style" checked={value === style} onChange={() => onPick(style)} />
          <span className="style-preview" data-look={style} aria-hidden>
            <span>
              <i />
              <i />
              <i />
            </span>
            <span>
              <b>Aa</b>
              <i />
              <i />
              <i />
            </span>
          </span>
          <strong>{t(`look.style.${style}`)}</strong>
          <small>{t(`look.style.${style}.help`)}</small>
        </label>
      ))}
    </div>
  );
}
