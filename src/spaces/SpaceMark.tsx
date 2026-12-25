import type { Json } from "../store/types";
import { Mark } from "../ui/Mark";
import { PageIcon } from "../ui/PageIcon";

/** Alanın simgesi; seçilmediyse Mindfern'in işareti. */
export const SpaceMark = ({ icon }: { icon: Json }) => (
  <span className="space-mark" aria-hidden>
    {icon === null ? <Mark /> : <PageIcon value={icon} />}
  </span>
);
