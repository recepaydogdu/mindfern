import { CaretDown } from "@phosphor-icons/react";
import { useTranslate } from "../i18n";
import type { Space } from "../store/types";
import type { Anchor } from "../ui/Menu";
import { SpaceMark } from "./SpaceMark";
import { spaceName } from "./spaces";

/** Açık alanın adı; basınca alanlar menüsü açılır. */
export function SpaceButton({ space, className, onSpaces }: { space: Space; className: string; onSpaces: (anchor: Anchor) => void }) {
  const t = useTranslate();
  const name = spaceName(space, t);
  return (
    <button
      type="button"
      className={`${className} sidebar-space`}
      data-space-button
      aria-label={t("spaces.switch", { name })}
      title={t("spaces.title")}
      aria-haspopup="menu"
      onClick={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        onSpaces({ x: box.left, y: box.bottom + 2 });
      }}
    >
      <SpaceMark icon={space.icon} />
      <span>{name}</span>
      <CaretDown weight="bold" aria-hidden />
    </button>
  );
}
