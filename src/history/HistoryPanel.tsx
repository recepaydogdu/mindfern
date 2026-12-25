import { ClockCounterClockwise, X } from "@phosphor-icons/react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { StoredContent } from "../editor/format";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { clockTag } from "../i18n/region";
import { backend } from "../store/backend";
import type { Json, Page, Version } from "../store/types";
import type { Workspace } from "../store/workspace";
import { timeAgo } from "../ui/time";
import { BOARD, isBoard, readItems } from "../board/model";
import { INK, isInk, readInk } from "../ink/model";
import { isSheets, readSheets, type Sheet, SHEET } from "../sheet/model";
import { show } from "../sheet/value";
import { type Change, compare, compareWords, restoreBlock } from "./compare";

const NAMES: Record<string, MessageKey> = {
  divider: "block.divider",
  image: "block.image",
  video: "block.video",
  audio: "block.audio",
  file: "block.file",
  embed: "block.embed",
  bookmark: "block.bookmark",
  table: "block.table",
  math: "block.math",
  contents: "block.toc",
  synced: "block.synced",
  code: "block.code",
  callout: "block.callout",
  "board-note": "board.note",
  "board-text": "board.text",
  "board-rect": "board.rect",
  "board-oval": "board.oval",
  "board-arrow": "board.arrow",
  "board-draw": "board.draw",
  "board-image": "board.image",
  "board-page": "board.page",
  "sheet-row": "sheet.row",
  ink: "block.ink",
  button: "block.button",
};

/** Satırların sırası ve iç içeliği. */
const order = (blocks: StoredContent["blocks"]): string => blocks.map(({ id, children }) => `${id}(${children?.length ? order(children) : ""})`).join();

const sheetRows = ({ id, cells }: Sheet, language: Language) =>
  [...cells]
    .sort(([a], [b]) => a - b)
    .map(([row, line]) => {
      const list = [...line].sort(([a], [b]) => a - b);
      const text = list.flatMap(([, { f, v, s }]) => (f !== undefined ? [f] : v === undefined ? [] : [show(v, s?.n ?? "auto", language)])).join(" · ");
      return { id: `${id}:${row}`, type: "sheet-row", ...(text && { content: [{ text }] }), props: { cells: list } as unknown as Record<string, Json> };
    });
/** Binlerce değişen satır paneli dondurmasın. */
const MOST = 200;

/** Tahtanın öğeleri ve hesap tablosunun satırları, karşılaştırma için blok gibi okunur. */
const asBlocks = (content: Json, language: Language): StoredContent | undefined =>
  isBoard(content)
    ? { v: 1, blocks: readItems(content.items).map(({ id, type, text, ...props }) => ({ id, type: `board-${type}`, ...(text && { content: [{ text }] }), props: props as unknown as Record<string, Json> })) }
    : isInk(content)
      ? { v: 1, blocks: [{ id: "ink", type: "ink", content: [{ text: `${readInk(content).strokes.length} ✎` }], props: readInk(content) as unknown as Record<string, Json> }] }
    : isSheets(content)
      ? { v: 1, blocks: readSheets(content.sheets, "").flatMap((sheet) => sheetRows(sheet, language)) }
      : ((content as unknown as StoredContent | null) ?? undefined);

function ChangeRow({ change, onRestore }: { change: Change; onRestore?: (id: string) => void }) {
  const t = useTranslate();
  if (change.kind === "same") return <li className="history-same">{t("history.same", { count: String(change.count) })}</li>;
  const { kind, id, type, before, after } = change;
  const nameOnly = !before && !after;
  const formatOnly = kind === "changed" && before === after;
  return (
    <li className="history-change">
      <b>
        {t(`history.${kind}`)}
        {formatOnly && ` · ${t("history.format")}`}
      </b>
      <p>
        {nameOnly
          ? t(NAMES[type] ?? "block.text")
          : compareWords(before, after).map(({ kind: piece, text }, i) =>
              piece === "removed" ? <del key={i}>{text}</del> : piece === "added" ? <ins key={i}>{text}</ins> : text,
            )}
      </p>
      {onRestore && kind !== "added" && (
        <button type="button" className="history-restore" onClick={() => onRestore(id)}>
          {t("history.restoreOne")}
        </button>
      )}
    </li>
  );
}

interface Props {
  space: Workspace;
  page: Page;
  language: Language;
  /** Sayfanın içeriğini değiştirir. Önce şu anki hâl geçmişe eklenir. */
  onRestore: (content: Json) => Promise<void>;
  onClose: () => void;
  resizer: ReactNode;
}

/** Sayfanın saklanan hâlleri ve her birinden bugüne ne değiştiği. */
export function HistoryPanel({ space, page, language, onRestore, onClose, resizer }: Props) {
  const t = useTranslate();
  const [versions, setVersions] = useState<Version[]>();
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState<StoredContent>();
  const [chosen, setChosen] = useState<string>();
  const [round, setRound] = useState(0);
  const { id, locked } = page;

  useEffect(() => {
    let current = true;
    void space.saver
      .flush()
      .then(() => backend.versions(id))
      .then(
        (found) => {
          if (!current) return;
          setVersions(found);
          setFailed(false);
        },
        () => current && setFailed(true),
      );
    return () => void (current = false);
  }, [space, id, round]);
  useEffect(() => {
    let current = true;
    void space.content(id).then(
      (content) => current && setNow(asBlocks(content, language) ?? { v: 1, blocks: [] }),
      () => {},
    );
    return () => void (current = false);
  }, [space, id, language, page.edited_at, round]);

  const at = versions ? Math.max(0, chosen ? versions.findIndex((version) => version.id === chosen) : versions.length - 1) : 0;
  const version = versions?.[at];
  const whole = [BOARD, SHEET, INK].includes(page.kind);
  const old = useMemo(() => version && asBlocks(version.content, language), [version, language]);
  const readable = old?.v === 1 && Array.isArray(old.blocks);
  const changes = useMemo(
    () => (readable && now ? compare(old!, now, (other) => space.page(other)?.title || t("page.untitled")) : []),
    [readable, old, now, space, t],
  );
  const restore = async (content: Json) => {
    if (version) setChosen(version.id);
    await onRestore(content);
    setRound((count) => count + 1);
  };
  const day = (time: number) => new Date(time).toLocaleString(clockTag(language), { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const short = (time: number) => {
    const date = new Date(time);
    const today = date.toDateString() === new Date().toDateString();
    return date.toLocaleString(today ? clockTag(language) : language, today ? { hour: "2-digit", minute: "2-digit" } : { day: "numeric", month: "short" });
  };
  const different = changes.some(({ kind }) => kind !== "same");
  const moved = readable && now && !different && order(old!.blocks) !== order(now.blocks);

  return (
    <aside className="panel" aria-label={t("history.title")}>
      {resizer}
      <header>
        <ClockCounterClockwise aria-hidden />
        <h2>{t("history.title")}</h2>
        <button type="button" className="icon-button" aria-label={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
      </header>
      <div className="panel-body">
        {failed && <p role="alert">{t("history.failed")}</p>}
        {versions?.length === 0 && <p>{t("history.empty")}</p>}
        {version && (
          <>
            <h3>{day(version.created_at)}</h3>
            <p className="history-ago">
              {timeAgo(version.created_at, language)}
              {version.title !== page.title && ` · ${t("history.oldTitle", { title: version.title || t("page.untitled") })}`}
            </p>
            {versions!.length > 1 && (
              <>
              <input
                type="range"
                className="slider"
                min={0}
                max={versions!.length - 1}
                value={at}
                aria-label={t("history.slider")}
                aria-valuetext={day(version.created_at)}
                style={{ "--filled": `${(at / (versions!.length - 1)) * 100}%` } as React.CSSProperties}
                onChange={(event) => setChosen(versions![Number(event.target.value)]!.id)}
              />
            <div className="history-ends">
              <span>{short(versions![0]!.created_at)}</span>
              <span>{t("history.count", { count: String(versions!.length) })}</span>
              <span>{short(versions!.at(-1)!.created_at)}</span>
            </div>
              </>
            )}
            <p className="history-about">
              {t(!readable ? "history.unreadable" : different ? "history.changes" : moved ? "history.moved" : "history.none")}
            </p>
            {different && (
              <ul className="history-list">
                {changes.slice(0, MOST).map((change, i) => (
                  <ChangeRow
                    key={change.kind === "same" ? `same-${i}` : `${change.kind}-${change.id}`}
                    change={change}
                    onRestore={
                      locked || !now || whole ? undefined : (block) => void restore(restoreBlock(old!, now, block) as unknown as Json)
                    }
                  />
                ))}
                {changes.length > MOST && <li className="history-same">{t("history.more", { count: (changes.length - MOST).toLocaleString(language) })}</li>}
              </ul>
            )}
            {(different || moved) && !locked && (
              <button type="button" className="button" onClick={() => void restore(version.content)}>
                {t("history.restoreAll")}
              </button>
            )}
            {locked && <p>{t("history.locked")}</p>}
          </>
        )}
      </div>
    </aside>
  );
}
