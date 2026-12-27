import { DownloadSimple, FolderOpen, MagnifyingGlass, PencilSimple, Star, Trash, X } from "@phosphor-icons/react";
import { type DragEvent, type ReactNode, useMemo, useRef, useState } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { readCover, readColor } from "../store/look";
import { Picture } from "../ui/Picture";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { CoverArt } from "../ui/CoverArt";
import { Layer } from "../ui/Layer";
import { fold } from "../ui/Menu";
import { PageIcon } from "../ui/PageIcon";
import { PLAIN_TYPING } from "../ui/plain";
import { buildTemplate, coverOf, LIBRARY, SHELVES, type Shelf } from "./library";
import { Preview } from "./Preview";
import type { Seed } from "./seed";
import "./templates.css";

type Card = { id: string; name: string; about: string; icon: Page["icon"]; cover: ReactNode; shelf: Shelf | "own"; star?: boolean; words: string; seed: () => Promise<Seed> };

interface Props {
  space: Workspace;
  language: Language;
  preview: Pick<Parameters<typeof Preview>[0], "host" | "database">;
  /** Yeni sayfaların başladığı şablon. */
  standard?: string;
  seedOf: (id: string) => Promise<Seed>;
  onUse: (seed: Seed) => void;
  onStandard: (id: string | undefined) => void;
  onEdit: (id: string) => void;
  onSave: (id: string) => void;
  onRemove: (id: string) => void;
  onFile: (file: File) => void;
  onFailed: (error: unknown) => void;
}

const SIMILAR = 3;

export function TemplatesView({ space, language, preview, standard, seedOf, onUse, onStandard, onEdit, onSave, onRemove, onFile, onFailed }: Props) {
  const t = useTranslate();
  const [query, setQuery] = useState("");
  const [shelf, setShelf] = useState<Shelf | "own">();
  const [shown, setShown] = useState<{ id: string; seed?: Seed; failed?: boolean }>();
  const [over, setOver] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const turkish = language === "tr";
  const own = space.templates();
  const cards = useMemo((): Card[] => {
    const say = ([tr, en]: [string, string]) => (turkish ? tr : en);
    return [
      ...own.map((page): Card => {
        const cover = readCover(page.cover);
        return { id: page.id, name: page.title || t("page.untitled"), about: t("templates.ownAbout"), icon: page.icon, shelf: "own", words: "", seed: () => seedOf(page.id), cover: !cover ? null : "seed" in cover ? <CoverArt {...cover} /> : <Picture file={cover.file} alt="" loading="lazy" /> };
      }),
      ...LIBRARY.map((template): Card => ({
        id: template.id, name: say(template.name), about: say(template.about), icon: { name: template.icon, color: readColor(template.color) }, shelf: template.shelf, star: template.star,
        words: `${template.words} ${template.name.join(" ")}`, seed: async () => buildTemplate(template, turkish), cover: <CoverArt {...coverOf(template)} />,
      })),
    ];
  }, [own, turkish, seedOf, t]);
  const wanted = fold(query.trim());
  const found = cards.filter((card) => (!shelf || card.shelf === shelf) && (!wanted || fold(`${card.name} ${card.about} ${card.words} ${t(`templates.${card.shelf}`)}`).includes(wanted)));
  const groups: [MessageKey | null, Card[]][] =
    wanted || shelf
      ? [[null, found]]
      : [
          ["templates.own", found.filter((card) => card.shelf === "own")],
          ["templates.picks", found.filter(({ star }) => star).slice(0, 3)],
          ...SHELVES.map((name): [MessageKey, Card[]] => [`templates.${name}`, found.filter((card) => card.shelf === name)]),
        ];
  const open = (card: Card) => {
    setShown({ id: card.id });
    card.seed().then(
      (seed) => setShown((now) => (now?.id === card.id ? { id: card.id, seed } : now)),
      (error) => {
        console.error("Şablon okunamadı", error);
        setShown((now) => (now?.id === card.id ? { id: card.id, failed: true } : now));
      },
    );
  };
  const card = shown && cards.find(({ id }) => id === shown.id);
  const shelfOf = card ? cards.filter((other) => other.shelf === card.shelf) : [];
  // Raftaki sıradakiler; sona gelince baştan. Böylece gezen kişi hep aynı üçünü görmez.
  const place = shelfOf.findIndex((other) => other.id === card?.id);
  const similar = [...shelfOf.slice(place + 1), ...shelfOf.slice(0, Math.max(place, 0))].slice(0, SIMILAR);
  const close = () => setShown(undefined);
  const leaving = (job: () => void) => () => {
    close();
    job();
  };
  const drop = (event: DragEvent) => {
    setOver(false);
    const [first] = event.dataTransfer.files;
    if (first) onFile(first);
  };
  const tile = (card: Card) => (
    <button key={card.id} type="button" className="template" onClick={() => open(card)}>
      <span className="template-cover">{card.cover}</span>
      <PageIcon value={card.icon} />
      <span className="template-name">
        {card.name}
        {card.id === standard && <Star weight="fill" role="img" aria-label={t("templates.isStandard")} />}
      </span>
      <small>{card.about}</small>
    </button>
  );

  return (
    <div className="templates" data-over={over || undefined} onDragOver={(event) => event.dataTransfer.types.includes("Files") && (event.preventDefault(), setOver(true))} onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)} onDrop={drop}>
      <div className="trash-head">
        <h1 className="page-title">{t("templates.title")}</h1>
        <input
          ref={file}
          type="file"
          hidden
          accept=".mindfern,application/json"
          onChange={(event) => {
            const chosen = event.target.files?.[0];
            event.target.value = "";
            if (chosen) onFile(chosen);
          }}
        />
        <button type="button" className="button" onClick={() => file.current!.click()}>
          <FolderOpen aria-hidden />
          {t("templates.open")}
        </button>
      </div>
      <label className="search templates-search">
        <MagnifyingGlass aria-hidden />
        <input aria-label={t("templates.search")} placeholder={t("templates.search")} {...PLAIN_TYPING} value={query} onChange={(event) => setQuery(event.target.value)} />
      </label>
      <div className="shelves" role="group" aria-label={t("templates.shelves")}>
        {([undefined, ...(own.length ? (["own"] as const) : []), ...SHELVES] as const).map((name) => (
          <button key={name ?? "all"} type="button" aria-pressed={shelf === name} onClick={() => setShelf(name)}>
            {t(`templates.${name ?? "all"}`)}
          </button>
        ))}
      </div>
      {found.length === 0 && <p role="status">{t("menu.noResults")}</p>}
      {groups.map(([label, list]) =>
        list.length ? (
          <section key={label ?? "found"} aria-label={t(label ?? "templates.title")}>
            {label && <h2>{t(label)}</h2>}
            <div className="template-grid">{list.map(tile)}</div>
          </section>
        ) : null,
      )}
      {card && (
        <Layer label={card.name} className="box template-box" onClose={close}>
          <div className="template-view" tabIndex={0} role="region" aria-label={t("templates.preview")}>
            {shown.failed ? <p role="alert">{t("editor.failed")}</p> : shown.seed && <Preview key={card.id} seed={shown.seed} {...preview} language={language} />}
          </div>
          <aside>
            <button type="button" className="icon-button template-close" aria-label={t("dialog.close")} onClick={close}>
              <X />
            </button>
            <PageIcon value={card.icon} />
            <h2>{card.name}</h2>
            <p>{card.about}</p>
            <button type="button" className="button-main" data-autofocus onClick={leaving(() => void card.seed().then(onUse, onFailed))}>
              {t("templates.use")}
            </button>
            {card.shelf === "own" && (
              <div className="template-own">
                <button type="button" className="row icon-row" aria-pressed={standard === card.id} onClick={() => onStandard(standard === card.id ? undefined : card.id)}>
                  <Star weight={standard === card.id ? "fill" : "regular"} aria-hidden />
                  {t("templates.standard")}
                </button>
                <button type="button" className="row icon-row" onClick={leaving(() => onEdit(card.id))}>
                  <PencilSimple aria-hidden />
                  {t("templates.edit")}
                </button>
                <button type="button" className="row icon-row" onClick={() => onSave(card.id)}>
                  <DownloadSimple aria-hidden />
                  {t("templates.save")}
                </button>
                <button type="button" className="row icon-row danger" onClick={leaving(() => onRemove(card.id))}>
                  <Trash aria-hidden />
                  {t("page.trash")}
                </button>
              </div>
            )}
            {similar.length > 0 && (
              <section>
                <h3>{t("templates.similar")}</h3>
                {similar.map((other) => (
                  <button key={other.id} type="button" className="row icon-row" onClick={() => open(other)}>
                    <PageIcon value={other.icon} />
                    <span className="row-title">{other.name}</span>
                  </button>
                ))}
              </section>
            )}
          </aside>
        </Layer>
      )}
    </div>
  );
}
