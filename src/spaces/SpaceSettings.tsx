import { useState } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import type { Links } from "../store/cloud";
import type { Space } from "../store/types";
import type { Workspace } from "../store/workspace";
import { Confirm } from "../ui/Confirm";
import { abilities } from "../shell/abilities";
import { SettingRow } from "../ui/Controls";
import { SpaceMark } from "./SpaceMark";
import { SpaceCloud, useLinks } from "./SpaceCloud";
import { spaceName, type Spaces } from "./spaces";

export const SPACE_KEYS: MessageKey[] = ["spaces.new", "spaces.deleted", ...(abilities.connect ? (["link.show"] as const) : [])];
const DAY = 24 * 60 * 60 * 1000;
const KEPT_DAYS = 30;

export interface SpaceSettingsProps {
  spaces: Spaces;
  notes: Workspace;
  language: Language;
  onOpen: (id: string) => void;
  onEdit: (space: Space) => void;
  onNew: () => void;
  onFailed: () => void;
  /** Alanları web'e bağlama; web sürümünde yoktur. */
  links?: Links;
  /** Google hesabının bulunduğu ayarlara geçer. */
  onAccount?: () => void;
}

/** Ayarlardaki alan listesi, silinenlerle birlikte. */
export function SpaceSettings({ spaces, notes, language, onOpen, onEdit, onNew, onFailed, links, onAccount = () => {} }: SpaceSettingsProps) {
  const t = useTranslate();
  const [erasing, setErasing] = useState<Space>();
  const linked = useLinks(links);
  const work = (job: Promise<void>) =>
    void job.catch((error) => {
      console.error("Alan işi yapılamadı", error);
      onFailed();
    });
  const facts = (space: Space) => {
    const seen = spaces.isSeen(space.id, notes);
    return [space.id === spaces.open.id && t("spaces.here"), seen !== undefined && t(seen ? "spaces.seen.yes" : "spaces.seen.no")].filter(Boolean).join(" · ");
  };
  return (
    <>
      <p className="calendar-note">{t("spaces.help")}</p>
      <ul className="settings-list">
        {spaces.list.map((space) => (
          <SettingRow key={space.id} icon={<SpaceMark icon={space.icon} />} label={spaceName(space, t)} help={facts(space)}>
            {() => (
              <>
                <button type="button" className="button" aria-label={t("spaces.editNamed", { name: spaceName(space, t) })} onClick={() => onEdit(space)}>
                  {t("spaces.change")}
                </button>
                {space.id !== spaces.open.id && (
                  <button type="button" className="button" aria-label={t("spaces.openNamed", { name: spaceName(space, t) })} onClick={() => onOpen(space.id)}>
                    {t("spaces.open")}
                  </button>
                )}
                {links && <SpaceCloud space={space} links={links} status={linked.find(({ id }) => id === space.id)} language={language} onAccount={onAccount} />}
              </>
            )}
          </SettingRow>
        ))}
        <SettingRow label={t("spaces.new")} help={t("spaces.new.help")}>
          {() => (
            <button type="button" className="button" onClick={onNew}>
              {t("spaces.create")}
            </button>
          )}
        </SettingRow>
      </ul>
      <h3 className="settings-group">{t("spaces.deleted")}</h3>
      {spaces.deleted.length === 0 ? (
        <p className="calendar-note">{t("spaces.deleted.none")}</p>
      ) : (
        <ul className="settings-list">
          {spaces.deleted.map((space) => {
            const left = Math.max(1, Math.ceil(KEPT_DAYS - (Date.now() - (space.deleted_at ?? Date.now())) / DAY));
            return (
              <SettingRow key={space.id} icon={<SpaceMark icon={space.icon} />} label={spaceName(space, t)} help={t("spaces.left", { count: left.toLocaleString(language) })}>
                {() => (
                  <>
                    <button type="button" className="button" aria-label={t("spaces.restoreNamed", { name: spaceName(space, t) })} onClick={() => work(spaces.restore(space.id))}>
                      {t("spaces.restore")}
                    </button>
                    <button type="button" className="button danger" aria-label={t("spaces.eraseNamed", { name: spaceName(space, t) })} onClick={() => setErasing(space)}>
                      {t("spaces.erase")}
                    </button>
                  </>
                )}
              </SettingRow>
            );
          })}
        </ul>
      )}
      {erasing && <Confirm danger title={t("spaces.eraseAsk", { name: spaceName(erasing, t) })} body={t("spaces.eraseBody")} action={t("spaces.erase")} onConfirm={() => work(spaces.erase(erasing.id))} onClose={() => setErasing(undefined)} />}
    </>
  );
}
