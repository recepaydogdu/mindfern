import { Check } from "@phosphor-icons/react";
import { useTranslate } from "../i18n";
import { type PaperId, PAPERS } from "../theme/look";
import type { Mode } from "../theme/mode";

/** Küçük örnekleriyle kâğıt seçimi. */
export function Papers({ value, shownMode, labelId, onPick }: { value: PaperId; shownMode: Mode; labelId: string; onPick: (paper: PaperId) => void }) {
  const t = useTranslate();
  return (
    <div className="papers" role="radiogroup" aria-labelledby={labelId}>
      {PAPERS.map((item) => (
        <label key={item.id}>
          <input type="radio" name="paper" checked={value === item.id} onChange={() => onPick(item.id)} />
          <span className="paper-preview" data-paper={item.id} data-mode={"dark" in item ? "dark" : shownMode} aria-hidden>
            <span className="paper-sheet" data-lines={"lines" in item ? item.lines : "plain"}>
              <i />
              <i />
              <i />
              <Check weight="bold" />
            </span>
          </span>
          {t(`paper.${item.id}`)}
        </label>
      ))}
    </div>
  );
}
