import "./comparison.css";
import { type ReactNode, useMemo, useState } from "react";
import type { StoredBlock } from "../editor/format";
import { compareWords, type Title } from "../history/compare";
import { NAMES } from "../history/names";
import { type MessageKey, type Translate, useTranslate } from "../i18n";
import { addressesOf, compareLines, formatDiffers, type Row, withInside, wordsIn } from "./difference";

/** Bir seferde çizilen en çok değişiklik. */
const MOST = 200;
/** Bu kadar aynı satır katlanmaz; değişikliğin nerede olduğu görünür. */
const NEAR = 2;
const MARKS = { removed: "−", added: "+", changed: "±", moved: "↕" } as const;

const count = (block: StoredBlock): number => 1 + (block.children ?? []).reduce((sum, child) => sum + count(child), 0);

function nameOf(t: Translate, { type, props }: StoredBlock) {
  if (type === "heading") return t(`block.h${props?.level === 2 || props?.level === 3 ? props.level : 1}` as MessageKey);
  return t(NAMES[type] ?? "block.text");
}

/** İçindekilerle birlikte yazısı; yazısı olmayan parçanın adı yazar. */
const allIn = (t: Translate, block: StoredBlock, title: Title): string =>
  [wordsIn(block, title) || (block.type === "text" || block.children?.length ? "" : nameOf(t, block)), ...(block.children ?? []).map((child) => allIn(t, child, title))].filter(Boolean).join("\n");

/** Silinen üstü çizili, eklenen altı çizilidir; ekran okuyucuya sözle de söylenir. */
const Out = ({ children }: { children: ReactNode }) => (
  <del>
    <span className="unseen">{useTranslate()("diff.out")} </span>
    {children}
  </del>
);
const In = ({ children }: { children: ReactNode }) => (
  <ins>
    <span className="unseen">{useTranslate()("diff.in")} </span>
    {children}
  </ins>
);

const lettersIn = (text: string) => text.replace(/\s/g, "").length;

function Words({ before, after }: { before: string; after: string }) {
  const pieces = compareWords(before, after);
  const same = pieces.reduce((sum, { kind, text }) => sum + (kind === "same" ? lettersIn(text) : 0), 0);
  // Ortak yeri azsa sözcükler birbirine karışır; eskisi ve yenisi ayrı ayrı okunur.
  if (before && after && same < Math.max(lettersIn(before), lettersIn(after)) * 0.3) return <><Out>{before}</Out> <In>{after}</In></>;
  return pieces.map(({ kind, text }, i) => (kind === "removed" ? <Out key={i}>{text}</Out> : kind === "added" ? <In key={i}>{text}</In> : text));
}

/** Tablo, kod ve çok satırlı yazı: yalnız değişen satırlar açık durur. */
function Lines({ before, after }: { before: string; after: string }) {
  const t = useTranslate();
  const lines = useMemo(() => compareLines(before, after), [before, after]);
  const shown: ReactNode[] = [];
  let same: string[] = [];
  const fold = () => {
    if (same.length > NEAR) shown.push(<small key={shown.length}>{t("diff.same", { count: String(same.length) })}</small>);
    else for (const text of same) shown.push(<span key={shown.length}>{text}</span>);
    same = [];
  };
  for (const line of lines) {
    if (line.kind === "same") {
      same.push(line.text);
      continue;
    }
    fold();
    shown.push(<span key={shown.length}>{line.kind === "changed" ? <Words before={line.before} after={line.after} /> : line.kind === "removed" ? <Out>{line.text}</Out> : <In>{line.text}</In>}</span>);
  }
  fold();
  return <span className="diff-lines">{shown}</span>;
}

/** Yazıda görünmeyen değişiklikler: tür, işaret, adres, dosya, biçim. */
function notesOf(t: Translate, before: StoredBlock | undefined, after: StoredBlock): string[] {
  const notes: string[] = [];
  const had = before ? addressesOf(before) : new Set<string>();
  const has = addressesOf(after);
  if (before && nameOf(t, before) !== nameOf(t, after)) notes.push(`${nameOf(t, before)} → ${nameOf(t, after)}`);
  if (!!before?.props?.done !== !!after.props?.done) notes.push(t(after.props?.done ? "diff.done" : "diff.open"));
  for (const url of has) if (!had.has(url)) notes.push(t("diff.link", { url }));
  for (const url of had) if (!has.has(url)) notes.push(t("diff.unlink", { url }));
  const { file, name } = after.props ?? {};
  if (typeof file === "string" && file !== before?.props?.file) notes.push(t("diff.file", { name: typeof name === "string" && name ? name : nameOf(t, after) }));
  if (before && formatDiffers(before, after)) notes.push(t("diff.format"));
  return notes;
}

function Same({ blocks, title }: { blocks: StoredBlock[]; title: Title }) {
  const t = useTranslate();
  const [open, setOpen] = useState(false);
  const line = (block: StoredBlock) => (
    <p key={block.id} className="diff-still">
      {wordsIn(block, title).split("\n")[0]!.slice(0, 200) || nameOf(t, block)}
    </p>
  );
  if (blocks.length <= NEAR) return blocks.map(line);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t("diff.same", { count: String(blocks.length) })}</summary>
      {open && blocks.slice(0, MOST).map(line)}
    </details>
  );
}

function Different({ row, title }: { row: Exclude<Row, { kind: "same" }>; title: Title }) {
  const t = useTranslate();
  if (row.kind === "removed") return <p>{<Out>{allIn(t, row.before, title) || nameOf(t, row.before)}</Out>}</p>;
  const now = wordsIn(row.after, title);
  if (row.kind === "moved") return <p>{now || nameOf(t, row.after)}</p>;
  const notes = notesOf(t, row.kind === "changed" ? row.before : undefined, row.after);
  const old = row.kind === "changed" ? wordsIn(row.before, title) : "";
  // Yazısı aynı duruyorsa neyin değiştiği mutlaka söylenir.
  if (row.kind === "changed" && old === now && !notes.length) notes.push(t("diff.detail"));
  return (
    <>
      <p>{row.kind === "added" ? <In>{now || nameOf(t, row.after)}</In> : !old && !now ? nameOf(t, row.after) : /\n/.test(`${old}${now}`) ? <Lines before={old} after={now} /> : <Words before={old} after={now} />}</p>
      {notes.map((note) => (
        <small key={note}>{note}</small>
      ))}
    </>
  );
}

interface Props {
  rows: readonly Row[];
  title: Title;
  /** Eskisi ile yenisi tıpatıp aynı. */
  untouched?: boolean;
  /** Kullanıcının istemediği satırlar ve seçimi değiştiren işlev; satırlar tek tek seçilemiyorsa yoktur. */
  left?: ReadonlySet<string>;
  onLeft?: (left: Set<string>) => void;
}

/** Eski ile yeninin farkı: değişmeyen yerler katlı, silinen ve eklenen hem renkle hem işaretle ayrılır. */
export function Comparison({ rows, title, untouched, left, onLeft }: Props) {
  const t = useTranslate();
  const [most, setMost] = useState(MOST);
  const sums = { removed: 0, added: 0, changed: 0, moved: 0, same: 0 };
  for (const row of rows) sums[row.kind] += row.kind === "same" ? row.blocks.length : row.kind === "removed" ? count(row.before) : 1;
  const different = rows.length > 0 && rows.some(({ kind }) => kind !== "same");
  const out = left && withInside(rows, left);
  return (
    <>
      <p className="diff-sum">
        {different
          ? (["removed", "added", "changed", "moved", "same"] as const)
              .filter((kind) => sums[kind])
              .map((kind) => t(`diff.sum.${kind}`, { count: String(sums[kind]) }))
              .join(" · ")
          : t(untouched ? "diff.none" : "diff.blank")}
      </p>
      {different && (
        <ul className="diff">
          {rows.slice(0, most).map((row, i) => {
            if (row.kind === "same") {
              return (
                <li key={`same-${i}`} className="diff-same">
                  <Same blocks={row.blocks} title={title} />
                </li>
              );
            }
            const { kind, id } = row;
            const block = kind === "removed" ? row.before : row.after;
            const off = !!out?.has(id);
            const words = wordsIn(block, title).split("\n")[0]!.slice(0, 60) || nameOf(t, block);
            return (
              <li key={`${kind}-${id}`} className={`diff-${kind}`} data-left={off ? "" : undefined}>
                <span className="diff-mark" aria-hidden>
                  {MARKS[kind]}
                </span>
                <div>
                  <b>
                    {[t(`diff.${kind}`), kind === "changed" && row.moved && t("diff.moved"), block.type !== "text" && nameOf(t, block), off && t("diff.left")].filter(Boolean).join(" · ")}
                  </b>
                  <Different row={row} title={title} />
                </div>
                {left && onLeft && (
                  <button
                    type="button"
                    className="button"
                    // Yeni bloğun içindeki satır, blok gelmeden gelemez.
                    disabled={off && !left.has(id)}
                    aria-label={t(off ? "diff.takeNamed" : "diff.leaveNamed", { text: words })}
                    onClick={() => {
                      const next = new Set(left);
                      if (!next.delete(id)) next.add(id);
                      onLeft(next);
                    }}
                  >
                    {t(off ? "diff.take" : "diff.leave")}
                  </button>
                )}
              </li>
            );
          })}
          {rows.length > most && (
            <li className="diff-same">
              <button type="button" className="button" onClick={() => setMost(most + MOST)}>
                {t("diff.more", { count: String(rows.slice(most).filter(({ kind }) => kind !== "same").length) })}
              </button>
            </li>
          )}
        </ul>
      )}
    </>
  );
}
