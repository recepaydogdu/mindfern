import { Check } from "@phosphor-icons/react";
import { useRef } from "react";
import { useTranslate } from "../i18n";
import { PAGE_PAPERS, type PagePaper, type PageStyle } from "../store/look";
import { CHOICES, type Choices, isBoard } from "../theme/look";
import type { Mode } from "../theme/mode";
import { Select } from "./Controls";
import { Layer } from "./Layer";
import { type Anchor, usePlace } from "./Menu";

interface Props {
  value: PageStyle;
  shownMode: Mode;
  anchor: Anchor;
  onPick: (change: Pick<Partial<PageStyle>, "paper" | "lines">) => void;
  onClose: () => void;
}

/** Yalnız bu sayfanın kâğıdı: renkleri ve çizgileri. */
export function PaperPicker({ value: { paper, lines }, shownMode, anchor, onPick, onClose }: Props) {
  const t = useTranslate();
  const box = useRef<HTMLDivElement>(null);
  const place = usePlace(box, anchor);
  const choice = (id: PagePaper | undefined) => (
    <label key={id ?? "app"}>
      <input type="radio" name="page-paper" data-autofocus={id === paper || undefined} checked={id === paper} onChange={() => onPick({ paper: id })} />
      <span className="paper-preview" {...(id && { "data-paper": id === "night" ? "fern" : id, "data-mode": id === "night" || isBoard(id) ? "dark" : shownMode })} aria-hidden>
        <span className="paper-sheet">
          <i />
          <i />
          <i />
          <Check weight="bold" />
        </span>
      </span>
      {t(id ? `paper.${id}` : "page.paper.own")}
    </label>
  );
  return (
    <Layer label={t("page.paper.title")} className="menu" style={{ left: place.x, top: place.y }} onClose={onClose}>
      <div ref={box} className="paper-picker">
        <div className="papers" role="radiogroup" aria-label={t("look.paper")}>
          {[undefined, ...PAGE_PAPERS].map(choice)}
        </div>
        <p>
          <span id="page-lines">{t("look.lines")}</span>
          <Select<Choices["lines"] | "">
            labelId="page-lines"
            value={lines ?? ""}
            options={[{ value: "", label: t("page.paper.app") }, ...CHOICES.lines.map((each) => ({ value: each, label: t(`look.lines.${each}`) }))]}
            onChange={(next) => onPick({ lines: next || undefined })}
          />
        </p>
      </div>
    </Layer>
  );
}
