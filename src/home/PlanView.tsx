import { X } from "@phosphor-icons/react";
import { useState } from "react";
import { timeLabel } from "../database/values";
import { type Language, useTranslate } from "../i18n";
import { Layer } from "../ui/Layer";
import type { Planned } from "./agenda";

interface Props {
  plan: Planned[];
  language: Language;
  onAccept: (chosen: Planned[]) => void;
  onClose: () => void;
}

/** "Günü planla" önerisi. Seçilenler onaylanınca eklenir; öncesinde hiçbir şey değişmez. */
export function PlanView({ plan, language, onAccept, onClose }: Props) {
  const t = useTranslate();
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const chosen = plan.filter(({ id }) => !left.has(id));
  return (
    <Layer label={t("plan.title")} className="box plan" onClose={onClose}>
      <header>
        <div>
          <h2>{t("plan.title")}</h2>
          <p>{t("plan.body")}</p>
        </div>
        <button type="button" className="icon-button" aria-label={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
      </header>
      <ul>
        {plan.map(({ id, title, start, end }) => (
          <li key={id}>
            <label>
              <input
                type="checkbox"
                className="tick"
                checked={!left.has(id)}
                onChange={({ target }) => {
                  const next = new Set(left);
                  if (target.checked) next.delete(id);
                  else next.add(id);
                  setLeft(next);
                }}
              />
              <span>{title || t("page.untitled")}</span>
              <small>
                {timeLabel(start.slice(11), language)} – {timeLabel(end.slice(11), language)}
              </small>
            </label>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="button-main"
        data-autofocus
        disabled={!chosen.length}
        onClick={() => {
          onClose();
          onAccept(chosen);
        }}
      >
        {t("plan.accept")}
      </button>
    </Layer>
  );
}
