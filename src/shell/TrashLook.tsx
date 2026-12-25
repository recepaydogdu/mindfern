import { ArrowCounterClockwise, X } from "@phosphor-icons/react";
import { type ComponentProps, useEffect, useState } from "react";
import { useTranslate } from "../i18n";
import type { TrashItem, Workspace } from "../store/workspace";
import { Preview } from "../templates/Preview";
import { type Seed, seedOf } from "../templates/seed";
import { Layer } from "../ui/Layer";
import { PageIcon } from "../ui/PageIcon";

interface Props extends Omit<ComponentProps<typeof Preview>, "seed"> {
  item: TrashItem;
  space: Workspace;
  onRestore: () => void;
  onClose: () => void;
}

/** Çöpteki sayfanın içi; bir şey değiştirilemez. */
export function TrashLook({ item, space, onRestore, onClose, ...preview }: Props) {
  const t = useTranslate();
  const [seed, setSeed] = useState<Seed | "failed">();
  const { page, inside } = item;
  useEffect(() => {
    let current = true;
    seedOf(space, page.id, inside).then(
      (made) => current && setSeed(made),
      (error) => {
        console.error("Çöpteki sayfa okunamadı", error);
        if (current) setSeed("failed");
      },
    );
    return () => {
      current = false;
    };
    // Kutu açıkken içerik değişmez; satır her çizimde yeniden kurulur.
  }, [space, page.id]);
  const name = page.title || t("page.untitled");
  return (
    <Layer label={name} className="box template-box" onClose={onClose}>
      <div className="template-view" tabIndex={0} role="region" aria-label={t("templates.preview")}>
        {seed === "failed" ? <p role="alert">{t("editor.failed")}</p> : seed && <Preview seed={seed} {...preview} />}
      </div>
      <aside>
        <button type="button" className="icon-button template-close" aria-label={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
        <PageIcon value={page.icon} />
        <h2>{name}</h2>
        {inside.length > 0 && <p>{t("trash.inside", { count: String(inside.length) })}</p>}
        <button
          type="button"
          className="button-main"
          onClick={() => {
            onClose();
            onRestore();
          }}
        >
          <ArrowCounterClockwise aria-hidden />
          {t("trash.restore")}
        </button>
      </aside>
    </Layer>
  );
}
