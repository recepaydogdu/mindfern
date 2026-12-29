import { hourStyle } from "../i18n/region";
import { Question } from "@phosphor-icons/react";
import { useEffect, useId, useRef, useState } from "react";
import { formatSize } from "../editor/media";
import { type Language, type MessageKey, type Translate, useTranslate } from "../i18n";
import { untilText } from "../shell/until";
import type { LinkProblem, Links, LinkStatus, Preview } from "../store/cloud";
import type { Space } from "../store/types";
import { Switch } from "../ui/Controls";
import { Layer } from "../ui/Layer";
import { roomNote } from "./contact";
import { spaceName } from "./spaces";

/** Ekranda adı yazılan en çok dosya ya da sayfa; kalanı sayıyla söylenir. */
const NAMED = 3;
/** Söylenen sınır (`files.limit`) yuvarlaktır; kalan yer ondan çok görünmesin. */
const ROOM = 40_000_000;
const PROBLEMS: readonly LinkProblem[] = ["offline", "busy", "dayLimit", "dayFull", "spaces", "signedOut", "locked", "oldApp", "full", "backup", "owner", "last", "unseen"];
const problemOf = (error: unknown): LinkProblem => PROBLEMS.find((each) => each === error) ?? "other";

/** Bağlı alanların durumu; bağlama yoksa boştur. */
export function useLinks(links: Links | undefined): LinkStatus[] {
  const [all, setAll] = useState<LinkStatus[]>([]);
  useEffect(() => links?.watch(setAll), [links]);
  return all;
}

/** Kişi bir şey yapmadan sürmeyecek durumlar; ayarlar kapalıyken de söylenir. */
export const needsYou = ({ state, fault, why }: LinkStatus) => state === "paused" && why !== "owner" ? why : fault === "signedOut" || fault === "locked" || fault === "oldApp" ? fault : undefined;

/** Hak her gün UTC gece yarısı yenilenir. */
const nextDay = () => new Date().setUTCHours(24, 0, 0, 0);

/** Durum satırı. Adı ve sayısı olan tek cümledir. */
export function lineOf(status: LinkStatus, t: Translate, language: Language): string {
  const { state, why, fault, until, count, done, all, waiting, last, files } = status;
  const number = (value: number) => value.toLocaleString(language);
  const pages = { done: number(done), all: number(all) };
  if (state === "paused") {
    if (why === "brake-in" || why === "brake-out") return count ? t(`link.${why}`, { count: number(count) }) : t(`link.${why}.many`);
    return t(why === "gone" ? "link.gone" : why === "owner" ? "link.owner" : why === "restored" ? "link.restored" : "link.other");
  }
  if (fault === "tomorrow") return t("link.tomorrow", pages);
  if (fault === "dayLimit" || fault === "dayFull" || fault === "filesLimit") return t(`link.fault.${fault}`, { time: untilText(until ?? nextDay(), language) });
  if (fault) return t(`link.fault.${fault}`);
  if (state === "filling" || state === "taking") return t("link.filling", pages);
  if (waiting) return t("link.sending");
  if (files.waiting) return t("link.files", { count: number(files.waiting) });
  return last ? t("link.even", { time: new Date(last).toLocaleTimeString(language, { hour: hourStyle(language), minute: "2-digit" }) }) : t("link.even.new");
}

function Named({ names, t, language }: { names: string[]; t: Translate; language: Language }) {
  const rest = names.length - NAMED;
  return (
    <ul className="web-names">
      {names.slice(0, NAMED).map((name, i) => (
        <li key={i}>{name}</li>
      ))}
      {rest > 0 && <li>{t("link.rest", { count: rest.toLocaleString(language) })}</li>}
    </ul>
  );
}

interface Props {
  space: Space;
  links: Links;
  status?: LinkStatus;
  language: Language;
  onAccount: () => void;
}

/** Alanın altındaki "Web'de de görünsün" kutusu, açıklaması ve eşitlemenin durumu. */
export function SpaceCloud({ space, links, status, language, onAccount }: Props) {
  const t = useTranslate();
  const [label, about] = [useId(), useId()];
  const [hint, setHint] = useState(false);
  const [busy, setBusy] = useState<"looking" | "binding" | "working">();
  const [asking, setAsking] = useState<Preview | "leave">();
  const [problem, setProblem] = useState<MessageKey>();
  const tip = useRef<HTMLSpanElement>(null);
  const name = spaceName(space, t);
  useEffect(() => {
    if (!hint) return;
    const shut = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !tip.current?.contains(event.target as Node)) {
        // Esc önce balonu kapatsın, ayarları değil.
        if (event instanceof KeyboardEvent) (event.preventDefault(), event.stopPropagation());
        setHint(false);
      }
    };
    addEventListener("pointerdown", shut, true);
    addEventListener("keydown", shut, true);
    return () => {
      removeEventListener("pointerdown", shut, true);
      removeEventListener("keydown", shut, true);
    };
  }, [hint]);

  const work = async (kind: NonNullable<typeof busy>, job: () => Promise<unknown>) => {
    setBusy(kind);
    setProblem(undefined);
    try {
      await job();
    } catch (error) {
      setProblem(`link.problem.${problemOf(error)}`);
    }
    setBusy(undefined);
  };
  const look = () => work("looking", async () => setAsking(await links.preview(space.id)));
  const bind = () => work("binding", () => links.bind(space.id, name));
  const unbind = (erase: boolean) =>
    work("working", async () => {
      const left = await links.unbind(space.id, erase);
      if (left) setProblem("link.notErased");
    });
  const answer = (erase: boolean) => work("working", () => links.answer(space.id, erase));

  const lost = status?.state === "paused" && ["gone", "other", "behind", "restored"].includes(status.why);
  const braked = status?.state === "paused" && status.why.startsWith("brake");
  const loud = !!status && (status.state === "paused" || status.fault === "signedOut" || status.fault === "locked" || status.fault === "oldApp");
  const full = status?.files.full ?? [];
  const stuck = status?.stuck ?? [];
  return (
    <div className="space-web" role="group" aria-label={t("link.group", { name })}>
      <div className="space-web-row">
        <Switch labelId={label} on={!!status} onChange={(on) => !busy && (on ? void look() : setAsking("leave"))} />
        <span id={label}>{t("link.show")}</span>
        <span className="space-web-hint" ref={tip}>
          <button type="button" className="icon-button" aria-label={t("link.what")} aria-expanded={hint} aria-controls={about} onClick={() => setHint(!hint)}>
            <Question />
          </button>
          {hint && (
            <span id={about} role="note" className="web-balloon">
              <span>{t("link.about")}</span>
              <span>{t("link.about.privacy")}</span>
            </span>
          )}
        </span>
      </div>
      {(busy === "looking" || busy === "binding") && (
        <p role="status" className="space-web-line">
          {t(busy === "looking" ? "link.looking" : "link.copying")}
        </p>
      )}
      {status && !busy && (
        <p role={loud ? "alert" : "status"} className="space-web-line" data-loud={loud || undefined}>
          {lineOf(status, t, language)}
        </p>
      )}
      {status?.state === "filling" && !busy && <progress className="web-progress" aria-label={t("link.progress")} max={Math.max(1, status.all)} value={status.done} />}
      {status && !busy && (
        <div className="actions space-web-actions">
          {braked && (
            <>
              <button type="button" className="button" onClick={() => void answer(false)}>
                {t(status.why === "brake-in" ? "link.brake.keep" : "link.brake.keepWeb")}
              </button>
              <button type="button" className="button danger" onClick={() => void answer(true)}>
                {t(status.why === "brake-in" ? "link.brake.erase" : "link.brake.eraseWeb")}
              </button>
            </>
          )}
          {lost && (
            <button type="button" className="button" onClick={() => void look()}>
              {t(status.why === "restored" ? "link.resume" : "link.again")}
            </button>
          )}
          {(status.fault === "signedOut" || status.why === "owner") && (
            <button type="button" className="button" onClick={onAccount}>
              {t("link.account")}
            </button>
          )}
          {(status.fault === "locked" || status.fault === "offline" || status.fault === "busy" || status.fault === "notesFull" || status.fault === "spaces" || status.fault === "other") && (
            <button type="button" className="button" onClick={() => void links.retry(space.id)}>
              {t("save.retry")}
            </button>
          )}
        </div>
      )}
      {full.length > 0 && (
        <div className="space-web-note">
          <p>
            {t("link.full", { count: full.length.toLocaleString(language) })} {roomNote(t)}
          </p>
          <Named names={full.map(({ name, size }) => `${name || t("file.unnamed")} · ${formatSize(size, language)}`)} t={t} language={language} />
        </div>
      )}
      {stuck.length > 0 && (
        <div className="space-web-note">
          <p>{t("link.stuck", { count: stuck.length.toLocaleString(language) })}</p>
          <Named names={stuck.map(({ kind, page, title }) => (kind === "settings" ? t("link.stuck.setting") : title || (page ? t("page.untitled") : t("link.stuck.gone"))))} t={t} language={language} />
        </div>
      )}
      {problem && (
        <p role="alert" className="problem">
          {t(problem)}{" "}
          {problem === "link.problem.signedOut" && (
            <button type="button" className="button" onClick={onAccount}>
              {t("link.account")}
            </button>
          )}
        </p>
      )}
      {asking && asking !== "leave" && (
        <Layer label={t("link.ask", { name })} role="alertdialog" className="box confirm web-ask" onClose={() => setAsking(undefined)}>
          <h2>{t("link.ask", { name })}</h2>
          <p>
            {t(asking.again ? "link.ask.again" : asking.files ? "link.ask.files" : "link.ask.pages", { pages: asking.pages.toLocaleString(language), files: asking.files.toLocaleString(language), size: formatSize(asking.bytes, language) })}
          </p>
          <ul>
            <li>{t("link.ask.backup")}</li>
            <li>{t("link.about.privacy")}</li>
            <li>{t("link.ask.versions")}</li>
            {!asking.again && asking.days > 1 && <li>{t("link.ask.days", { count: asking.days.toLocaleString(language) })}</li>}
            {!asking.again && asking.tight && <li>{t("link.ask.tight")}</li>}
            {!asking.again && asking.bytes > asking.left && (
              <li>
                {t("link.ask.room", { size: formatSize(Math.min(asking.left, ROOM), language) })} {roomNote(t)}
              </li>
            )}
          </ul>
          <div className="actions">
            <button type="button" className="button" data-autofocus onClick={() => setAsking(undefined)}>
              {t("dialog.cancel")}
            </button>
            <button
              type="button"
              className="button-main"
              onClick={() => {
                setAsking(undefined);
                void bind();
              }}
            >
              {t(asking.again ? "link.resume" : "link.start")}
            </button>
          </div>
        </Layer>
      )}
      {asking === "leave" && (
        <Layer label={t("link.leave", { name })} role="alertdialog" className="box confirm web-ask" onClose={() => setAsking(undefined)}>
          <h2>{t("link.leave", { name })}</h2>
          <p>{t("link.leave.body")}</p>
          <div className="actions">
            {([["dialog.cancel"], ["link.leave.erase", true], ["link.leave.keep", false]] as [MessageKey, boolean?][]).map(([key, erase]) => (
              <button
                key={key}
                type="button"
                className={erase === undefined ? "button" : erase ? "button danger" : "button-main"}
                data-autofocus={erase === undefined || undefined}
                onClick={() => {
                  setAsking(undefined);
                  if (erase !== undefined) void unbind(erase);
                }}
              >
                {t(key)}
              </button>
            ))}
          </div>
        </Layer>
      )}
    </div>
  );
}
