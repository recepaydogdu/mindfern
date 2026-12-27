import { MagnifyingGlass, Plus, Sparkle, X } from "@phosphor-icons/react";
import { Fragment, type KeyboardEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { findInText } from "../editor/find";
import { formatSize } from "../editor/media";
import { type Language, useTranslate } from "../i18n";
import { readRecent } from "../shell/places";
import { backend } from "../store/backend";
import { isSample } from "../samples/mark";
import { errorKind, type Hit, type Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { Confirm } from "../ui/Confirm";
import { Layer } from "../ui/Layer";
import { fold } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { PLAIN_TYPING } from "../ui/plain";
import { timeAgo } from "../ui/time";
import { abilities } from "../shell/abilities";
import { useDevice } from "../shell/device";
import { type Meaning, NEAR_SHOWN, sharedMeaning, SHORTEST } from "./meaning";

const RECENT_SHOWN = 12;
/** Bağlantı yokken yalnız başlıklarda arandığında. */
const NAMED_SHOWN = 50;
/** Listedeki satırda eşleşmeden önce gösterilen en çok harf. */
const LEAD = 24;
/** Yazmaya bu kadar ara verilince anlamına da bakılır. */
const PAUSE = 250;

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
  meaning?: Meaning;
}

type Entry = { page: Page; hit?: Hit; near?: boolean } | "create" | "offer";

/** Bütün sayfalarda arama. Boşken son sayfaları gösterir. */
export function SearchBox({ space, language, onOpen, onCreate, onClose, meaning = sharedMeaning() }: Props) {
  const { narrow } = useDevice();
  const t = useTranslate();
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState<{ query: string; hits: Hit[]; failed?: "failed" | "offline" }>({ query: "", hits: [] });
  const [starts, setStarts] = useState<Record<string, string[]>>({});
  const [at, setAt] = useState(0);
  const [close, setClose] = useState<{ query: string; hits: Hit[] }>({ query: "", hits: [] });
  const [asking, setAsking] = useState<"load" | "remove">();
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const wanted = query.trim();
  useSyncExternalStore(meaning.subscribe, () => meaning.version, () => meaning.version);
  useEffect(() => void meaning.look().catch(() => {}), [meaning]);

  const recent = useMemo(() => {
    const opened = readRecent(space);
    const seen = new Set(opened);
    const others = space.livePages().filter((page) => !seen.has(page) && !isSample(page));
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
        (error) => {
          if (!current) return;
          if (errorKind(error) !== "offline") return setAnswer({ query: wanted, hits: [], failed: "failed" });
          // Bağlantı yokken yazıların içinde aranamaz; başlıklar buradadır.
          const parts = fold(wanted).split(/\s+/);
          const named = space.livePages().filter(({ title }) => parts.every((part) => fold(title).includes(part)));
          setAnswer({ query: wanted, hits: named.slice(0, NAMED_SHOWN).map(({ id }) => ({ id, lines: [], cut: false, inside: false })), failed: "offline" });
        },
      );
    return () => void (current = false);
  }, [space, wanted]);

  // Yeni yanıt gelene kadar önceki sonuçlar durur; liste her harfte yanıp sönmez.
  const searching = !!wanted && !!answer.query;
  const words = searching ? fold(answer.query).split(/\s+/) : [];
  const hits = searching ? answer.hits.filter(({ id }) => space.isLive(id) && !space.inTemplate(id)) : [];
  const found: { page: Page; hit?: Hit; near?: boolean }[] = searching
    ? hits.map((hit) => ({ page: space.page(hit.id)!, hit }))
    : wanted
      ? []
      : recent.map((page) => ({ page }));
  const settled = answer.query === wanted;
  const done = searching && settled && !answer.failed;
  const none = done && found.length === 0;
  // Aynı adda sayfa varsa ikincisini açmak önerilmez.
  const canCreate = done && !found.some(({ page }) => fold(page.title.trim()) === fold(wanted));

  // Önce sözcükleri geçen sayfalar gösterilir; yakın olanlar sonra altlarına eklenir.
  const canNear = done && wanted.length >= SHORTEST;
  const preparing = meaning.preparing !== undefined;
  useEffect(() => {
    if (!canNear || !meaning.ready) return;
    let current = true;
    const timer = setTimeout(() => {
      void meaning
        .near(
          wanted,
          answer.hits.map(({ id }) => id),
        )
        .then((hits) => current && setClose({ query: wanted, hits }));
    }, PAUSE);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [meaning, meaning.ready, preparing, canNear, wanted, answer]);
  const near = (canNear && meaning.ready && close.query === wanted ? close.hits : [])
    .filter(({ id }) => space.isLive(id) && !space.inTemplate(id) && !found.some(({ page }) => page.id === id))
    .slice(0, NEAR_SHOWN)
    .map((hit) => ({ page: space.page(hit.id)!, hit, near: true }));
  const canOffer = abilities.meaning && canNear && meaning.ready === false && meaning.loading === undefined;
  const rows: Entry[] = [...found, ...(canCreate ? ["create" as const] : []), ...near, ...(canOffer ? ["offer" as const] : [])];
  const count = rows.length;
  const picked = rows[at];
  const chosen = typeof picked === "object" ? picked : undefined;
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
  // Yeni tarayıcılarda kaydırma bir değer döndürür; effect onu temizlik işlevi sanmasın.
  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [at, chosenId]);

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
    if (!row) return;
    if (row === "offer") return setAsking("load");
    onClose();
    if (row === "create") onCreate(wanted);
    else onOpen(row.page.id);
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
          ref={input}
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
        {/* Bütün ekranı kapladığında dokunulacak bir dışarısı yoktur. */}
        {narrow && (
          <button type="button" className="icon-button" aria-label={t("dialog.close")} onClick={onClose}>
            <X />
          </button>
        )}
      </label>
      <div className="finder-body">
        <div className="finder-results">
          {!wanted && count > 0 && <h2>{t("search.recent")}</h2>}
          <ul ref={list} id="finder-list" role="listbox" aria-label={t(wanted ? "search.results" : "search.recent")}>
            {rows.map((row, i) => {
              const option = { id: `finder-${i}`, role: "option", "aria-selected": i === at, className: "finder-row", onPointerMove: () => i !== at && setAt(i), onClick: () => pick(i) };
              if (typeof row === "string")
                return (
                  <li key={row} {...option}>
                    {row === "create" ? <Plus aria-hidden /> : <Sparkle aria-hidden />}
                    <span className="finder-text">
                      <b>{row === "create" ? t("search.create", { title: wanted }) : t("meaning.offer")}</b>
                      {row === "offer" && <small>{t("meaning.offerHelp")}</small>}
                    </span>
                  </li>
                );
              const { page, hit } = row;
              const marked = row.near ? [] : words;
              return (
                <Fragment key={page.id}>
                  {row.near && row.page === near[0]!.page && (
                    <li role="presentation" aria-hidden className="finder-near">
                      {t("meaning.near")}
                    </li>
                  )}
                  <li {...option}>
                    <PageIcon value={page.icon} />
                    <span className="finder-text">
                      <b>
                        <Marked text={name(page)} words={marked} />
                      </b>
                      <small>{hit?.inside ? <Marked text={hit.lines[0] ?? ""} words={marked} lead={LEAD} /> : place(page)}</small>
                      {row.near && <span className="unseen">{t("meaning.near")}</span>}
                    </span>
                    <time>{timeAgo(page.edited_at, language)}</time>
                  </li>
                </Fragment>
              );
            })}
          </ul>
          <p role="status" className={answer.failed ? "problem" : (none && !near.length) || (!wanted && !count) ? undefined : "unseen"}>
            {answer.failed
              ? t(`search.${answer.failed}`)
              : done && near.length
                ? t("meaning.count", { count: String(found.length), near: String(near.length) })
                : none
                  ? t("search.none")
                  : searching && settled
                    ? t("search.count", { count: String(found.length) })
                    : !wanted && !count
                      ? t("sidebar.empty")
                      : ""}
          </p>
          <MeaningNote meaning={meaning} shown={canNear} onRemove={() => setAsking("remove")} onStop={() => input.current?.focus()} />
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
                <Marked text={line} words={chosen.near ? [] : words} />
              </p>
            ))}
            {lines?.length === 0 && !answer.failed && <p className="quiet">{t("search.blank")}</p>}
          </div>
        )}
      </div>
      {asking && (
        <Confirm
          danger={asking === "remove"}
          title={t(asking === "load" ? "meaning.ask" : "meaning.removeAsk")}
          body={t(asking === "load" ? "meaning.askBody" : "meaning.removeBody", { size: formatSize(meaning.size, language) })}
          action={t(asking === "load" ? "meaning.download" : "meaning.remove")}
          onConfirm={() => {
            input.current?.focus();
            void (asking === "load" ? meaning.load() : meaning.remove());
          }}
          onClose={() => setAsking(undefined)}
        />
      )}
    </Layer>
  );
}

/** Listenin altındaki durum satırı: iniyor, hazırlanıyor, açık ya da sorun var. */
function MeaningNote({ meaning, shown, onRemove, onStop }: { meaning: Meaning; shown: boolean; onRemove: () => void; onStop: () => void }) {
  const t = useTranslate();
  const { loading, preparing, ready, problem } = meaning;
  const percent = loading ?? (ready ? preparing : undefined);
  const said = percent !== undefined && t(loading !== undefined ? "meaning.loading" : "meaning.preparing", { percent: String(percent) });
  return (
    <>
      {problem && loading === undefined && (shown || problem === "removeFailed") && (
        <p role="alert" className="problem">
          {t(`meaning.${problem}`)}
        </p>
      )}
      {(said || (ready && shown)) && (
        <div className="finder-note">
          {said ? (
            <span id="finder-note" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} aria-label={said}>
              {said}
            </span>
          ) : (
            <span id="finder-note">{t("meaning.on")}</span>
          )}
          {loading !== undefined ? (
            <button
              type="button"
              className="button"
              onClick={() => {
                meaning.stop();
                onStop();
              }}
            >
              {t("meaning.stop")}
            </button>
          ) : (
            <button type="button" className="button" aria-describedby="finder-note" onClick={onRemove}>
              {t("meaning.remove")}
            </button>
          )}
        </div>
      )}
    </>
  );
}
