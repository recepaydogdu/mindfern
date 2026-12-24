import { PAGE_ICONS, readIcon } from "./icons";

export function PageIcon({ value }: { value: unknown }) {
  const { name, color } = readIcon(value);
  const [Icon] = PAGE_ICONS[name]!;
  return (
    <span className="page-icon" style={{ background: `var(--tag-${color}-fill)` }} aria-hidden>
      <Icon weight="bold" />
    </span>
  );
}
