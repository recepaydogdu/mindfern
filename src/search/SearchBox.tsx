import { MagnifyingGlass, Plus } from "@phosphor-icons/react";
import { type KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";
import { findInText } from "../editor/find";
import { type Language, useTranslate } from "../i18n";
import { readRecent } from "../shell/places";
import { backend } from "../store/backend";
import type { Hit, Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { Layer } from "../ui/Layer";
import { fold } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { PLAIN_TYPING } from "../ui/plain";
import { timeAgo } from "../ui/time";

const RECENT_SHOWN = 12;
/** Listedeki satırda eşleşmeden önce gösterilen en çok harf. */
const LEAD = 24;

/** Eşleşen yerler; birbirine değenler birleştirilir. */
export function matchesOf(text: string, words: string[]) {
  const all = words.flatMap((word) => findInText(text, word)).sort((a, b) => a.from - b.from);
  const joined: typeof all = [];
  for (const match of all) {
    const last = joined.at(-1);
    if (last && match.from <= last.to) last.to = Math.max(last.to, match.to);
    else joined.push({ ...match });
  }
  return joined;
}

/** Yazıyı, eşleşen yerleri işaretleyerek gösterir. `lead` verilirse baştaki uzun kısım kesilir. */
function Marked({ text, words, lead }: { text: string; words: string[]; lead?: number }) {
  const matches = matchesOf(text, words);
  let at = lead !== undefined && matches[0] && matches[0].from > lead ? text.indexOf(" ", matches[0].from - lead) + 1 : 0;
  if (matches[0] && at > matches[0].from) at = matches[0].from;
  const parts = [at > 0 ? "…" : ""] as React.ReactNode[];
  for (const { from, to } of matches) {
    parts.push(text.slice(at, from), <mark key={from}>{text.slice(from, to)}</mark>);
    at = to;
  }
  return (
    <>
      {parts}
      {text.slice(at)}
    </>
  );
}

interface Props {
  space: Workspace;
  language: Language;
  onOpen: (id: string) => void;
  onCreate: (title: string) => void;
  onClose: () => void;
}

/** Bütün sayfalarda arama. Boşken son sayfaları gösterir. */
export function SearchBox({ space, language, onOpen, onCreate, onClose }: Props) {
  const t = useTranslate();
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState<{ query: string; hits: Hit[]; failed?: boolean }>({ query: "", hits: [] });
  const [starts, setStarts] = useState<Record<string, string[]>>({});
  const [at, setAt] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const wanted = query.trim();

  const recent = useMemo(() => {
    const opened = readRecent(space);
    const seen = new Set(opened);
    const others = space.livePages().filter((page) => !seen.has(page));
    others.sort((a, b) => b.edited_at - a.edited_at);
    return [...opened, ...others].slice(0, RECENT_SHOWN);
  }, [space]);

  useEffect(() => {
    if (!wanted) return;
    let current = true;
    // Son yazılanlar henüz diske gitmemiş olabilir.
    void space.saver
      .flush()
      .then(() => backend.search(wanted))
      .then(
        (hits) => {
          if (!current) return;
          setAnswer({ query: wanted, hits });
          setAt(0);
        },
        () => current && setAnswer({ query: wanted, hits: [], failed: true }),
      );
    return () => void (current = false);
  }, [space, wanted]);

  // Yeni yanıt gelene kadar önceki sonuçlar durur; liste her harfte yanıp sönmez.
  const searching = !!wanted && !!answer.query;
  const words = searching ? fold(answer.query).split(/\s+/) : [];
  const hits = searching ? answer.hits.filter(({ id }) => space.isLive(id) && !space.inTemplate(id)) : [];
  const rows: { page: Page; hit?: Hit }[] = searching
    ? hits.map((hit) => ({ page: space.page(hit.id)!, hit }))
    : wanted
      ? []
      : recent.map((page) => ({ page }));
  const settled = answer.query === wanted;
  const canCreate = searching && settled && !answer.failed && rows.length === 0;
  const count = canCreate ? 1 : rows.length;
  const chosen = rows[at];
  const chosenId = chosen?.page.id;
  const lines = chosen?.hit?.lines ?? (chosenId ? starts[chosenId] : undefined);

  useEffect(() => {
    if (!chosenId || lines) return;
    let current = true;
    void backend.pageStart(chosenId).then(
      (found) => current && setStarts((old) => ({ ...old, [chosenId]: found })),
      () => {},
    );
    return () => void (current = false);
  }, [chosenId, lines]);
  useEffect(() => list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }), [at, chosenId]);

  const name = (page: Page) => page.title || t("page.untitled");
  const place = (page: Page) => {
    const above: string[] = [];
    for (let id = space.parentOf(page); id; id = space.parentOf(space.page(id)!)) above.unshift(name(space.page(id)!));
    return above.join(" / ");
  };
  const pick = (index: number) => {
    // Yanıt gelmeden basılan Enter eski sonucu açmasın.
    if (wanted && !settled) return;
    const row = rows[index];
    if (!row && !canCreate) return;
    onClose();
    if (row) onOpen(row.page.id);
    else onCreate(wanted);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") pick(at);
    else if (count && event.key === "ArrowDown") setAt((at + 1) % count);
    else if (count && event.key === "ArrowUp") setAt((at - 1 + count) % count);
    else return;
    event.preventDefault();
  };

  return (
    <Layer label={t("search.title")} className="box finder" onClose={onClose}>
      <label className="finder-field">
        <MagnifyingGlass aria-hidden />
        <input
          data-autofocus
          role="combobox"
          aria-label={t("search.title")}
          aria-expanded={count > 0}
          aria-controls="finder-list"
          aria-activedescendant={count ? `finder-${at}` : undefined}
          placeholder={t("search.hint")}
          {...PLAIN_TYPING}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            if (!event.target.value.trim()) setAnswer({ query: "", hits: [] });
            setAt(0);
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      <div className="finder-body">
        <div className="finder-results">
          {!wanted && rows.length > 0 && <h2>{t("search.recent")}</h2>}
          <ul ref={list} id="finder-list" role="listbox" aria-label={t(wanted ? "search.results" : "search.recent")}>
            {rows.map(({ page, hit }, i) => (
              <li
                key={page.id}
                id={`finder-${i}`}
                role="option"
                aria-selected={i === at}
                className="finder-row"
                onPointerMove={() => i !== at && setAt(i)}
                onClick={() => pick(i)}
              >
                <PageIcon value={page.icon} />
                <span className="finder-text">
                  <b>
                    <Marked text={name(page)} words={words} />
                  </b>
                  <small>
                    {hit?.inside ? <Marked text={hit.lines[0] ?? ""} words={words} lead={LEAD} /> : place(page)}
                  </small>
                </span>
                <time>{timeAgo(page.edited_at, language)}</time>
              </li>
            ))}
            {canCreate && (
              <li id="finder-0" role="option" aria-selected className="finder-row" onClick={() => pick(0)}>
                <Plus aria-hidden />
                <span className="finder-text">
                  <b>{t("search.create", { title: wanted })}</b>
                </span>
              </li>
            )}
          </ul>
          <p role="status" className={answer.failed ? "problem" : canCreate || (!wanted && !rows.length) ? undefined : "unseen"}>
            {answer.failed
              ? t("search.failed")
              : canCreate
                ? t("search.none")
                : searching && settled
                  ? t("search.count", { count: String(rows.length) })
                  : !wanted && !rows.length
                    ? t("sidebar.empty")
                    : ""}
          </p>
        </div>
        {chosen && (
          <div className="finder-preview" aria-hidden>
            <h3>
              <PageIcon value={chosen.page.icon} />
              {name(chosen.page)}
            </h3>
            {chosen.hit?.cut && <p>…</p>}
            {lines?.map((line, i) => (
              <p key={i}>
                <Marked text={line} words={words} />
              </p>
            ))}
            {lines?.length === 0 && <p className="quiet">{t("search.blank")}</p>}
          </div>
        )}
      </div>
    </Layer>
  );
}
