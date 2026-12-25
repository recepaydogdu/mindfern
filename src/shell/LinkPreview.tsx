import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DATABASE } from "../database/model";
import { readPageLink, type StoredContent, summarize } from "../editor/format";
import { useTranslate } from "../i18n";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { PageIcon } from "../ui/PageIcon";

const WAIT_MS = 420;
const LINES = 6;

/** İmlecin altındaki sayfa bağlantısı. */
function linkedPage(target: EventTarget | null): { page: string; link: Element } | undefined {
  const link = target instanceof Element ? target.closest("[data-page-link], .editor a[href]") : null;
  const page = link?.getAttribute("data-page-link") ?? readPageLink(link?.getAttribute("href") ?? "")?.page;
  return link && page ? { page, link } : undefined;
}

/** Sayfa bağlantısının üstünde bekleyince beliren küçük kart. */
export function LinkPreview({ space }: { space: Workspace }) {
  const [shown, setShown] = useState<{ page: Page; box: DOMRect; text: string }>();
  useEffect(() => {
    let timer = 0;
    let link: Element | undefined;
    const hide = () => {
      clearTimeout(timer);
      link = undefined;
      setShown(undefined);
    };
    const over = (event: PointerEvent) => {
      const found = linkedPage(event.target);
      if (found?.link === link) return;
      hide();
      if (!found || event.buttons || !space.isLive(found.page)) return;
      link = found.link;
      timer = window.setTimeout(async () => {
        const content = await space.content(found.page).catch(() => null);
        const page = space.page(found.page);
        if (link !== found.link || !found.link.isConnected || !page) return;
        setShown({ page, box: found.link.getBoundingClientRect(), text: content ? summarize(content as unknown as StoredContent).text : "" });
      }, WAIT_MS);
    };
    addEventListener("pointerover", over);
    for (const name of ["pointerdown", "keydown", "scroll", "wheel", "blur"]) addEventListener(name, hide, { capture: true, passive: true });
    return () => {
      hide();
      removeEventListener("pointerover", over);
      for (const name of ["pointerdown", "keydown", "scroll", "wheel", "blur"]) removeEventListener(name, hide, { capture: true });
    };
  }, [space]);
  return shown ? <Card key={shown.page.id} {...shown} rows={shown.page.kind === DATABASE ? space.children(shown.page.id).length : undefined} /> : null;
}

function Card({ page, box, text, rows }: { page: Page; box: DOMRect; text: string; rows?: number }) {
  const t = useTranslate();
  const card = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ left: box.left, top: box.bottom + 8 });
  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = card.current!;
    const below = box.bottom + 8;
    setPlace({
      left: Math.max(8, Math.min(box.left, innerWidth - offsetWidth - 8)),
      top: below + offsetHeight > innerHeight - 8 ? Math.max(8, box.top - offsetHeight - 8) : below,
    });
  }, [box]);
  const lines = text.split("\n").filter((line) => line.trim());
  return (
    <div ref={card} className="link-preview" role="tooltip" style={place}>
      <h3>
        <PageIcon value={page.icon} />
        <span>{page.title || t("page.untitled")}</span>
      </h3>
      {lines.slice(0, LINES).map((line, i) => (
        <p key={i}>{line}</p>
      ))}
      <small>
        {rows !== undefined ? t("preview.rows", { count: String(rows) }) : lines.length ? t("preview.lines", { count: String(lines.length) }) : t("preview.empty")}
      </small>
    </div>
  );
}
