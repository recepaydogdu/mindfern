import { useEffect, useState } from "react";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { samplesOf } from "./mark";
import { samplesLeft } from "./work";
import "./samples.css";

interface Props {
  page: Page;
  space: Workspace;
  onClear: () => void;
  onKeep: () => void;
}

/** Örnek sayfanın üstündeki satır. Değişmemiş örnek kalmayınca kendiliğinden gider. */
export function SampleBar({ page, space, onClear, onKeep }: Props) {
  const t = useTranslate();
  const marked = !!samplesOf(page);
  const [left, setLeft] = useState<string>();
  const { version } = space;
  useEffect(() => {
    if (!marked) return;
    let current = true;
    samplesLeft(space, page.id).then(
      (found) => current && setLeft(found ? page.id : undefined),
      () => {},
    );
    return () => void (current = false);
  }, [space, version, page.id, marked]);
  if (!marked || page.locked || left !== page.id) return null;
  return (
    <div className="sample-bar" role="note">
      <p>
        <b>{t("sample.this")}</b> {t("sample.hint")}
      </p>
      <div className="actions">
        <button type="button" className="button" onClick={onClear}>
          {t("sample.clear")}
        </button>
        <button type="button" className="button" onClick={onKeep}>
          {t("sample.keep")}
        </button>
      </div>
    </div>
  );
}
