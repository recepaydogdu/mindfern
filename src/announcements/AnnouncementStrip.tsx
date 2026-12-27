import { useEffect, useState } from "react";
import { type Language, translate } from "../i18n";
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

/** Günü gelmiş, süresi geçmemiş ve kapatılmamış ilk duyuru. */
export function current(list: readonly Announcement[], closed: readonly string[], now = new Date()): Announcement | undefined {
  // İsveç yazımı "2027-01-31" biçimindedir; harf sırası gün sırasıdır.
  const today = now.toLocaleDateString("sv");
  return list.find(({ id, from, until }) => from <= today && today <= until && !closed.includes(id));
}

/** Kişi kapatana ya da süresi geçene kadar duran duyuru. */
export function AnnouncementStrip({ language, list = ANNOUNCEMENTS }: { language: Language; list?: readonly Announcement[] }) {
  const [closed, setClosed] = useState(closedBefore);
  const [, look] = useState(0);
  useEffect(() => {
    if (!list.length) return;
    const timer = setInterval(() => look((count) => count + 1), LOOK_AGAIN);
    return () => clearInterval(timer);
  }, [list]);
  const shown = current(list, closed);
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
