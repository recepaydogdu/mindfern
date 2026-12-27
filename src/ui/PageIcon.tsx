import { Picture } from "./Picture";
import { PAGE_ICONS, readIcon } from "./icons";

export function PageIcon({ value }: { value: unknown }) {
  const icon = readIcon(value);
  if ("emoji" in icon) {
    return (
      <span className="page-icon page-icon-emoji" aria-hidden>
        {icon.emoji}
      </span>
    );
  }
  if ("file" in icon) return <Picture className="page-icon" file={icon.file} alt="" loading="lazy" lost={<Drawn name="file" color="gray" isDefault={false} />} />;
  return <Drawn {...icon} isDefault={value === null} />;
}
function Drawn({ name, color, isDefault }: { name: string; color: string; isDefault: boolean }) {
  const [Icon] = PAGE_ICONS[name]!;
  return (
    <span className="page-icon page-icon-drawn" data-default={isDefault ? "" : undefined} style={{ "--tone": `var(--tag-${color}-fill)`, "--tone-text": `var(--tag-${color})` } as React.CSSProperties} aria-hidden>
      <Icon weight="bold" />
    </span>
  );
}
