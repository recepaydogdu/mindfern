import { Check } from "@phosphor-icons/react";
import { useTranslate } from "../i18n";
import { isBoard, type PaperId, PAPERS } from "../theme/look";
import type { Mode } from "../theme/mode";

/** Küçük örnekleriyle renk takımı seçimi. */
export function Papers({ value, shownMode, labelId, onPick }: { value: PaperId; shownMode: Mode; labelId: string; onPick: (paper: PaperId) => void }) {
  const t = useTranslate();
  return (
    <div className="papers" role="radiogroup" aria-labelledby={labelId}>
      {PAPERS.map((item) => (
        <label key={item}>
          <input type="radio" name="paper" checked={value === item} onChange={() => onPick(item)} />
          <span className="paper-preview" data-paper={item} data-mode={isBoard(item) ? "dark" : shownMode} aria-hidden>
            <span className="paper-sheet">
              <i />
              <i />
              <i />
              <Check weight="bold" />
            </span>
          </span>
          {t(`paper.${item}`)}
        </label>
      ))}
    </div>
  );
}
