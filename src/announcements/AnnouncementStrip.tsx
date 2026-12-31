import { useEffect, useState } from "react";
import { type Language, translate } from "../i18n";
import type { Workspace } from "../store/workspace";
import { type Announcement, ANNOUNCEMENTS } from "./list";

const CLOSED = "mindfern-announcements";
/** Açık kalan sekmede günü gelen görünsün, süresi geçen kalksın. */
const LOOK_AGAIN = 10 * 60 * 1000;

function closedBefore(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(CLOSED) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}
/** Saklanamazsa bu sekmede yine kapalı kalır. */
function keepClosed(ids: string[]) {
  try {
    localStorage.setItem(CLOSED, JSON.stringify(ids));
  } catch {}
}

/** İsveç yazımı "2027-01-31" biçimindedir; harf sırası gün sırasıdır. */
const dayOf = (now: Date) => now.toLocaleDateString("sv");

/** İlk ekrandan geçildiği gün. Yalnız o alanda durur; yeni alanlara da bakılsın diye hepsinden okunur. */
const STARTED = "startedOn";
type Read = Pick<Workspace, "setting">;
export function keepStarted(space: Pick<Workspace, "setting" | "putSetting">, now = new Date()) {
  if (space.setting(STARTED) === undefined) space.putSetting(STARTED, dayOf(now));
}
/** Bu kayıttan önce başlamış olanda yoktur; o, duyuruları eskisi gibi görür. */
export const startedOn = (spaces: readonly Read[]): string | undefined =>
  spaces
    .map((space) => space.setting(STARTED))
    .filter((day): day is string => typeof day === "string")
    .sort()[0];

/** Günü gelmiş, süresi geçmemiş ve kapatılmamış ilk duyuru. Yenilikler, kişi başladıktan sonra çıktıysa gösterilir. */
export function current(list: readonly Announcement[], closed: readonly string[], now = new Date(), started?: string): Announcement | undefined {
  const today = dayOf(now);
  return list.find(({ id, from, until, news }) => from <= today && today <= until && !closed.includes(id) && !(news && started && from <= started));
}

/** Kişi kapatana ya da süresi geçene kadar duran duyuru. */
export function AnnouncementStrip({ language, started, list = ANNOUNCEMENTS }: { language: Language; started?: string; list?: readonly Announcement[] }) {
  const [closed, setClosed] = useState(closedBefore);
  const [, look] = useState(0);
  useEffect(() => {
    if (!list.length) return;
    const timer = setInterval(() => look((count) => count + 1), LOOK_AGAIN);
    return () => clearInterval(timer);
  }, [list]);
  const shown = current(list, closed, new Date(), started);
  if (!shown) return null;
  const close = () => {
    // Başka sekmede kapatılanlar da kalsın; listeden çıkmış kimlikler birikmesin.
    const next = [...new Set([...closedBefore(), ...closed, shown.id])].filter((id) => list.some((each) => each.id === id));
    keepClosed(next);
    setClosed(next);
  };
  return (
    <aside className="notice announcement" aria-label={translate(language, "announcement.title")}>
      <p role="status">
        {shown.text[language]}
        {shown.link && (
          <>
            {" "}
            <a href={shown.link[language]} target="_blank" rel="noreferrer">
              {translate(language, "announcement.more")}
            </a>
          </>
        )}
      </p>
      <button type="button" className="button" onClick={close}>
        {translate(language, "dialog.close")}
      </button>
    </aside>
  );
}
