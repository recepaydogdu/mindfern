import { MagnifyingGlass, Plus, Sparkle, X } from "@phosphor-icons/react";
import { useCallback, Fragment, type KeyboardEvent, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { findInText } from "../editor/find";
import { formatSize } from "../editor/media";
import { type Language, useTranslate } from "../i18n";
import { readRecent } from "../shell/places";
import { backend } from "../store/backend";
import { isSample } from "../samples/mark";
import { errorKind, type Hit, type Narrow, type Page, type What } from "../store/types";
import type { Workspace } from "../store/workspace";
import { Confirm } from "../ui/Confirm";
import { Layer } from "../ui/Layer";
import { fold } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { PLAIN_TYPING } from "../ui/plain";
import { timeAgo } from "../ui/time";
import { abilities } from "../shell/abilities";
import type { Extra } from "../shell/extras";
import { useDevice } from "../shell/device";
import { type Answers, Guide } from "./Guide";
import { searchHere } from "./here";
import { SearchDuo } from "../mascot/SearchDuo";
import { nextMascot } from "../mascot/lines";
import { type Mascot, type MascotArea, type MascotSettings, readMascots } from "../mascot/settings";
import { type Meaning, NEAR_SHOWN, sharedMeaning, SHORTEST } from "./meaning";
import { spanOf } from "./when";

const DEFAULT_MASCOTS = readMascots(undefined);
const RECENT_SHOWN = 12;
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
  /** Kenar çubuğunda durmayan özellikler; adı yazılınca sayfaların üstünde çıkar. */
  extras?: Extra[];
  meaning?: Meaning;
  mascots?: MascotSettings;
  /** Açık çalışma alanının türü; Potto ile Ferni ona göre giyinir. */
  area?: MascotArea;
  /** Uygulamanın "Canlandırmalar" ayarı. */
  moving?: boolean;
  /** Aramada susturuldular. */
  onMute?: () => void;
}

/** Gelen son yanıt ve hangi soruya geldiği. */
interface Answer {
  key: string;
  query: string;
  hits: Hit[];
  narrow?: Narrow;
  /** Yazılan sözcük seçilenlerin hiçbirinde geçmiyor; ona bakılmadan arandı. */
  loose?: boolean;
  /** `offline`: yalnız bu cihazda bilinenlere bakıldı. */
  failed?: "failed" | "offline";
}
const BLANK: Answer = { key: "", query: "", hits: [] };

type Entry = { page: Page; hit?: Hit; near?: boolean } | { extra: Extra } | "create" | "offer";
/** Yazılan her sözcük, özelliğin bir sözcüğünün başı mı? */
const fits = ({ label, words }: Extra, wanted: string) => {
  const names = fold(`${label} ${words}`).split(/\s+/);
  // İki harf pek çok sözcüğün başıdır; özellikler aranan sayfaların üstüne yığılmasın.
  if (fold(wanted).length < 3) return false;
  return fold(wanted).split(/\s+/).every((word) => {
    // "Tahtalar", "veritabanları", "databases": çoğulu da aynı özelliği bulur.
    const single = word.replace(/^(.{4,}?)(l[ae]r.*|s)$/, "$1");
    return names.some((name) => name.startsWith(word) || name.startsWith(single));
  });
};

/** Bütün sayfalarda arama. Boşken son sayfaları gösterir. */
export function SearchBox({ space, language, onOpen, onCreate, onClose, extras = [], meaning = sharedMeaning(), mascots = DEFAULT_MASCOTS, area, moving = true, onMute = () => {} }: Props) {
  const { narrow: phone } = useDevice();
  const t = useTranslate();
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState(BLANK);
  const [answers, setAnswers] = useState<Answers>({});
  const [lost, setLost] = useState(false);
  /** Bu açılışta sözü açan; arama kapanana kadar değişmez. */
  const [lead] = useState<Mascot | undefined>(() => (!mascots.show ? undefined : mascots.who === "both" ? nextMascot() : mascots.who));
  /** Son yanıtta hiçbir şey yoktu. */
  const empty = useRef(false);
  /** Defterdeki türler bütün sayfalara bakılarak bulunur; bir açılışta bir kez sorulur. */
  const kinds = useRef<Promise<What[]>>(undefined);
  const held = useCallback(
    () =>
      (kinds.current ??= backend.held().catch((error) => {
        kinds.current = undefined;
        // Bağlantı yokken eldeki sayfaların türleri yeter.
        if (errorKind(error) === "offline") return [];
        throw error;
      })),
    [],
  );
  const [starts, setStarts] = useState<Record<string, string[]>>({});
  /** Oklarla ya da fareyle gelinen satır; yoksa ilk sayfa seçilidir. */
  const [moved, setMoved] = useState<number>();
  const [close, setClose] = useState<{ query: string; hits: Hit[] }>({ query: "", hits: [] });
  const [asking, setAsking] = useState<"load" | "remove">();
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const wanted = query.trim();
  const { when, what } = answers;
  const narrow = useMemo<Narrow | undefined>(
    () => (when || what ? { ...(when && when !== "any" && spanOf(when, new Date(), language)), ...(what && what !== "any" && { what }) } : undefined),
    [when, what, language],
  );
  const key = wanted || narrow ? JSON.stringify([wanted, narrow]) : "";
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
    if (!wanted && !narrow) return;
    let current = true;
    const look = async (): Promise<Answer> => {
      // Son yazılanlar henüz diske gitmemiş olabilir.
      await space.saver.flush();
      if (!narrow) return { key, query: wanted, hits: await backend.search(wanted) };
      const shown = (hits: Hit[]) => hits.filter(({ id }) => space.isLive(id) && !space.inTemplate(id));
      const hits = wanted ? shown(await backend.search(wanted, narrow)) : [];
      if (hits.length) return { key, query: wanted, hits, narrow };
      return { key, query: wanted, hits: shown(await backend.search("", narrow)), narrow, loose: !!wanted };
    };
    void look().then(
      (found) => {
        if (!current) return;
        setAnswer(found);
        setMoved(undefined);
      },
      (error) => {
        if (!current) return;
        const answer = { key, query: wanted, ...(narrow && { narrow }) };
        if (errorKind(error) !== "offline") return setAnswer({ ...answer, hits: [], failed: "failed" });
        const hits = searchHere(space, wanted, narrow);
        const loose = !hits.length && !!wanted && !!narrow;
        setAnswer({ ...answer, hits: loose ? searchHere(space, "", narrow) : hits, loose, failed: "offline" });
        setMoved(undefined);
      },
    );
    return () => void (current = false);
  }, [space, wanted, narrow, key]);

  // Yeni yanıt gelene kadar önceki sonuçlar durur; liste her harfte yanıp sönmez.
  const searching = !!key && !!answer.key;
  const words = searching && !answer.loose ? fold(answer.query).split(/\s+/).filter(Boolean) : [];
  const hits = searching ? answer.hits.filter(({ id }) => space.isLive(id) && !space.inTemplate(id)) : [];
  const found: { page: Page; hit?: Hit; near?: boolean }[] = searching
    ? hits.map((hit) => ({ page: space.page(hit.id)!, hit }))
    : key
      ? []
      : recent.map((page) => ({ page }));
  const settled = !key || answer.key === key;
  // Başlıkların hepsi bu cihazdadır; bağlantı yokken de bulunamayan ad için sayfa açılabilir.
  const done = searching && settled && answer.failed !== "failed";
  const none = done && found.length === 0;
  // Aynı adda sayfa varsa ikincisini açmak önerilmez.
  const named = ({ title }: Page) => fold(title.trim()) === fold(wanted);
  const canCreate = done && !!wanted && !found.some(({ page }) => named(page)) && !(narrow && space.livePages().some(named));

  // Önce sözcükleri geçen sayfalar gösterilir; yakın olanlar sonra altlarına eklenir.
  const canNear = done && !narrow && wanted.length >= SHORTEST;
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
  const features = narrow ? [] : extras.filter((extra) => fits(extra, wanted)).map((extra) => ({ extra }));
  const rows: Entry[] = [...features, ...found, ...(canCreate ? ["create" as const] : []), ...near, ...(canOffer ? ["offer" as const] : [])];
  const count = rows.length;
  const at = moved ?? (found.length ? features.length : 0);
  // Hiçbir şey bulunamadıysa maskot kendiliğinden gelir; bu açılışta hep aynısı kalır.
  // Yanıt ya da yakın sayfalar beklenirken olduğu gibi durur; her harfte kaybolup gelmez.
  const nearing = none && canNear && meaning.ready === true && close.query !== wanted;
  if (settled && !nearing) empty.current = none && !near.length && !features.length;
  const guided = lost || !!narrow || (!!key && empty.current);
  /** Sorulara verilen yanıtla bir şey bulundu. */
  const answered = !!narrow && settled && found.length > 0;
  const picked = rows[at];
  const chosen = typeof picked === "object" && "page" in picked ? picked : undefined;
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
    if (key && !settled) return;
    const row = rows[index];
    if (!row) return;
    if (row === "offer") return setAsking("load");
    onClose();
    if (row === "create") onCreate(wanted);
    else if ("extra" in row) row.extra.run();
    else onOpen(row.page.id);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") pick(at);
    else if (count && event.key === "ArrowDown") setMoved((at + 1) % count);
    else if (count && event.key === "ArrowUp") setMoved((at - 1 + count) % count);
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
            if (!event.target.value.trim() && !narrow) setAnswer(BLANK);
            setMoved(undefined);
          }}
          onKeyDown={onKeyDown}
        />
        {/* Bütün ekranı kapladığında dokunulacak bir dışarısı yoktur. */}
        {phone && (
          <button type="button" className="icon-button" aria-label={t("dialog.close")} onClick={onClose}>
            <X />
          </button>
        )}
      </label>
      {lead && (
        <SearchDuo
          settings={mascots}
          area={area}
          language={language}
          moving={moving}
          lead={lead}
          query={query}
          field={input}
          state={answer.failed === "failed" || asking ? "quiet" : !key ? "open" : !settled || nearing ? "seeking" : empty.current ? "none" : "found"}
          answered={answered}
          onMute={onMute}
        />
      )}
      {guided && (
        <Guide
          space={space}
          held={held}
          who={lead}
          answers={answers}
          opened={lost}
          found={settled && answer.failed !== "failed" ? found.length : undefined}
          offline={answer.failed === "offline"}
          onAnswer={(next) => {
            setLost(true);
            setAnswers(next);
          }}
          onDone={() => input.current?.focus()}
          onClose={
            lost
              ? () => {
                  setLost(false);
                  setAnswers({});
                  if (!wanted) setAnswer(BLANK);
                  input.current?.focus();
                }
              : undefined
          }
        />
      )}
      <div className="finder-body">
        <div className="finder-results">
          {!key && count > 0 && <h2>{t("search.recent")}</h2>}
          {searching && answer.loose && found.length > 0 && <h2 aria-hidden>{t("guide.loose", { word: answer.query })}</h2>}
          <ul ref={list} id="finder-list" role="listbox" aria-label={t(key ? "search.results" : "search.recent")}>
            {rows.map((row, i) => {
              const option = { id: `finder-${i}`, role: "option", "aria-selected": i === at, className: "finder-row", onPointerMove: () => i !== at && setMoved(i), onClick: () => pick(i) };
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
              if ("extra" in row)
                return (
                  <li key={`extra ${row.extra.id}`} {...option}>
                    {row.extra.icon}
                    <span className="finder-text">
                      <b>{row.extra.label}</b>
                      <small>{t("more.feature")}</small>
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
                    <time>{searching && answer.narrow ? <Dated page={page} narrow={answer.narrow} language={language} /> : timeAgo(page.edited_at, language)}</time>
                  </li>
                </Fragment>
              );
            })}
          </ul>
          <p role="status" className={answer.failed ? "problem" : (none && !near.length) || (!key && !count) ? undefined : "unseen"}>
            {answer.failed
              ? t(answer.failed === "offline" && answer.narrow ? "search.offlineNarrow" : `search.${answer.failed}`)
              : done && near.length
                ? t("meaning.count", { count: String(found.length), near: String(near.length) })
                : none
                  ? t("search.none")
                  : searching && settled
                    ? `${answer.loose ? `${t("guide.loose", { word: wanted })} ` : ""}${t("search.count", { count: String(found.length) })}`
                    : !key && !count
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
            {lines?.length === 0 && <p className="quiet">{t("search.blank")}</p>}
          </div>
        )}
      </div>
      {!guided && count > 0 && !answer.failed && (
        <button type="button" className="finder-lost" onClick={() => setLost(true)}>
          {t("guide.open")}
        </button>
      )}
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

/** Sayfanın seçilen zamana neden uyduğu: o arada oluştu ya da en son o arada değişti. */
function Dated({ page: { created_at, edited_at }, narrow: { since, until }, language }: { page: Page; narrow: Narrow; language: Language }) {
  const t = useTranslate();
  if (since === undefined && until === undefined) return timeAgo(edited_at, language);
  const made = created_at >= (since ?? 0) && created_at < (until ?? Number.POSITIVE_INFINITY);
  const day = new Date(made ? created_at : edited_at);
  const old = day.getFullYear() !== new Date().getFullYear();
  return t(made ? "guide.made" : "guide.edited", { day: day.toLocaleDateString(language, { day: "numeric", month: "short", ...(old && { year: "numeric" }) }) });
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
