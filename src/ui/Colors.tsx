import { type MessageKey, useTranslate } from "../i18n";
import { TAG_COLORS, type TagColor } from "../store/look";

export function Colors({ label, value, onPick }: { label: string; value?: TagColor; onPick: (color: TagColor) => void }) {
  const t = useTranslate();
  return (
    <div className="colors" role="group" aria-label={label}>
      {TAG_COLORS.map((name) => (
        <button
          key={name}
          type="button"
          aria-label={t(`color.${name}` as MessageKey)}
          title={t(`color.${name}` as MessageKey)}
          aria-pressed={name === value}
          style={{ background: `var(--tag-${name}-fill)` }}
          onClick={() => onPick(name)}
        />
      ))}
    </div>
  );
}
