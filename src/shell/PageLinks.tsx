import { ArrowUpRight, LinkSimple } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";
import { countText, linkMention, type StoredContent, summarize } from "../editor/format";
import { type Language, useTranslate } from "../i18n";
import { backend } from "../store/backend";
import type { Mention, Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { PageIcon } from "../ui/PageIcon";
import { timeAgo } from "../ui/time";
import { abilities } from "./abilities";

const WAIT_MS = 400;
/** Bundan kısa yazının sözcük sayısı ve okuma süresi gösterilmez. */
const LONG = 120;
const WORDS_A_MINUTE = 200;

export interface PageFacts {
  from: string[];
  mentions: Mention[];
  words: number;
  refresh: () => void;
}

/** Sayfaya bağlananlar, adını ananlar ve sözcük sayısı. */
export function usePageFacts(space: Workspace, page: Page | undefined): PageFacts {
  const { id, title, edited_at, kind } = page ?? {};
  const [facts, setFacts] = useState({ from: [] as string[], mentions: [] as Mention[], words: 0 });
  const [round, setRound] = useState(0);
  const refresh = useCallback(() => setRound((now) => now + 1), []);
  // Başka sayfada az önce yazılan bağlantı da sayılsın.
  useEffect(() => {
    if (id && abilities.links) void space.saver.flush().then(refresh);
  }, [space, id, refresh]);
  // Önceki sayfanınkiler yeni sayfada bir an bile görünmesin.
  const [known, setKnown] = useState(id);
  if (known !== id) {
    setKnown(id);
    setFacts({ from: [], mentions: [], words: 0 });
  }
  useEffect(() => {
    if (!id) return;
    let current = true;
    const timer = setTimeout(async () => {
      const [from, mentions, content] = await Promise.all([
        backend.linksTo(id).catch(() => []),
        backend.mentionsOf(id).catch(() => []),
        kind === "page" ? space.content(id).catch(() => null) : null,
      ]);
      let words = 0;
      try {
        if (content) words = countText(summarize(content as unknown as StoredContent).text).words;
      } catch {
        // Okunamayan içeriği editör zaten bildirir.
      }
      // Ad bir kartın başlığında ya da kodda geçiyorsa bağlantıya çevrilemez; o satır yalnız açılır.
      const checked = await Promise.all(
        (mentions ?? []).map(async (mention) => {
          const body = mention.own && space.page(mention.id)?.kind === "page" ? await space.content(mention.id).catch(() => null) : null;
          return { ...mention, own: Boolean(body && linkMention(body as unknown as StoredContent, title ?? "", id)) };
        }),
      );
      if (current) setFacts({ from: from ?? [], mentions: checked, words });
    }, WAIT_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [space, id, title, edited_at, kind, round]);
  return { ...facts, refresh };
}

const LINKS = "page-links";

/** Başlığın altındaki bilgi satırı. */
export function PageInfo({ page, facts, language, counts }: { page: Page; facts: PageFacts; language: Language; counts: boolean }) {
  const t = useTranslate();
  const { from, words } = facts;
  const number = (value: number) => value.toLocaleString(language);
  return (
    <p className="page-info">
      {page.edited_at > 0 && <span>{t("info.edited", { time: timeAgo(page.edited_at, language) })}</span>}
      {from.length > 0 && (
        <button type="button" onClick={(event) => event.currentTarget.closest(".page")?.querySelector(`.${LINKS}`)?.scrollIntoView({ block: "center", behavior: "smooth" })}>
          {t("info.links", { count: number(from.length) })}
        </button>
      )}
      {counts && words > 0 && (
        <>
          <span>{t("info.words", { count: number(words) })}</span>
          {words >= LONG && <span>{t("info.reading", { count: number(Math.ceil(words / WORDS_A_MINUTE)) })}</span>}
        </>
      )}
    </p>
  );
}

interface Props {
  space: Workspace;
  facts: PageFacts;
  onOpen: (id: string) => void;
  /** Adı bağlantıya çevirir. */
  onLink: (from: string) => Promise<void>;
}

/** Sayfanın altında: buraya bağlananlar ve adını ananlar. */
export function PageLinks({ space, facts, onOpen, onLink }: Props) {
  const t = useTranslate();
  const [busy, setBusy] = useState<string>();
  const live = (id: string) => (space.isLive(id) && !space.inTemplate(id) ? space.page(id) : undefined);
  const from = facts.from.flatMap((id) => live(id) ?? []);
  const mentions = facts.mentions.flatMap((mention) => {
    const page = live(mention.id);
    return page && !facts.from.includes(page.id) ? [{ ...mention, page }] : [];
  });
  if (!from.length && !mentions.length) return null;
  return (
    <footer className={LINKS}>
      {from.length > 0 && (
        <section>
          <h2>{t("links.title")}</h2>
          <ul>
            {from.map((page) => (
              <li key={page.id}>
                <button type="button" className="row icon-row" data-page-link={page.id} onClick={() => onOpen(page.id)}>
                  <PageIcon value={page.icon} />
                  <span className="row-title">{page.title || t("page.untitled")}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {mentions.length > 0 && (
        <section>
          <h2>{t("links.mentions")}</h2>
          <ul>
            {mentions.map(({ page, line, own }) => (
              <li key={page.id} className="mention-row">
                <button type="button" className="row icon-row" data-page-link={page.id} onClick={() => onOpen(page.id)}>
                  <PageIcon value={page.icon} />
                  <span className="row-title">{page.title || t("page.untitled")}</span>
                  <small>{line}</small>
                </button>
                {own && !page.locked ? (
                  <button
                    type="button"
                    className="button"
                    disabled={busy === page.id}
                    onClick={() => {
                      setBusy(page.id);
                      void onLink(page.id).finally(() => (setBusy(undefined), facts.refresh()));
                    }}
                  >
                    <LinkSimple aria-hidden />
                    {t("links.link")}
                  </button>
                ) : (
                  <ArrowUpRight aria-hidden />
                )}
              </li>
            ))}
          </ul>
        </section>
      )}
    </footer>
  );
}
