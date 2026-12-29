import { hourStyle } from "../i18n/region";
import "./assistant.css";
import { ArrowClockwise, ArrowsInSimple, ArrowsOutSimple, ArrowUp, CaretDown, CaretRight, CheckCircle, CircleNotch, ClockCounterClockwise, Copy, FileArrowDown, FilePlus, GearSix, Laptop, Microphone, NotePencil, Paperclip, Plant, Quotes, Stop, Trash, WarningCircle, X } from "@phosphor-icons/react";
import { type KeyboardEvent, type ReactNode, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { DATABASE } from "../database/model";
import type { StoredBlock } from "../editor/format";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import type { Gate } from "../mcp/gate";
import type { Page } from "../store/types";
import type { Workspace } from "../store/workspace";
import { type Anchor, Menu } from "../ui/Menu";
import { timeAgo } from "../ui/time";
import { VoiceContext } from "../voice/context";
import type { Assistant, Reaction, Step } from "./chat";
import { Formatted } from "./Formatted";
import { type Allowance, canUse, KINDS } from "./settings";
import { kindName } from "./Where";
import { useDictation } from "./useDictation";

interface Props {
  assistant: Assistant;
  gate: Gate;
  space: Workspace;
  /** Asıl bölmede açık sayfa. */
  page?: Page;
  language: Language;
  wide: boolean;
  onWide: (wide: boolean) => void;
  onOpenPage: (id: string) => void;
  onUrl: (url: string) => void;
  onCopy: (text: string, done: string) => void;
  blocks: (markdown: string) => StoredBlock[];
  onAdd: (page: string, markdown: string) => void;
  onNewPage: (title: string, markdown: string) => void;
  onRemoved: (undo: () => void) => void;
  onSettings: () => void;
  onNotify: (text: string) => void;
  onClose: () => void;
  resizer: ReactNode;
}

/** Açık sayfaya göre öneriler; `.ask` olan metin asistana gönderilir. */
const IDEAS = {
  page: ["summary", "tasks", "map", "cards", "typos", "missing"],
  board: ["boardRead", "boardMore"],
  database: ["rows", "rowsLate"],
  home: ["week", "open", "plan"],
} as const;
type Idea = (typeof IDEAS)[keyof typeof IDEAS][number];
const MOST_RECENT = 4;

export function ChatPanel(props: Props) {
  const { assistant, page, language, wide, onWide, onSettings, onRemoved, onClose, resizer } = props;
  const t = useTranslate();
  useSyncExternalStore(assistant.subscribe, () => assistant.version, () => assistant.version);
  useEffect(() => void assistant.load(), [assistant]);
  const [history, setHistory] = useState<Anchor>();
  const [places, setPlaces] = useState<Anchor>();
  /** Bu sayfa soruya eklenmesin denmiş. */
  const [without, setWithout] = useState<string>();
  const { chat, chats, ready, settings } = assistant;
  const attached = settings.notes && page && page.id !== without && page.kind !== "synced" ? page : undefined;
  const body = useRef<HTMLDivElement>(null);
  const near = useRef(true);
  const busy = assistant.isBusy();
  // Kullanıcı yukarı kaydırmadıysa akan yanıt görünür kalır.
  useLayoutEffect(() => {
    if (near.current && body.current) body.current.scrollTop = body.current.scrollHeight;
  });
  const send = (text: string) => {
    near.current = true;
    const { quote } = assistant;
    assistant.setQuote(undefined);
    void assistant.send(text, { page: attached?.id, quote });
  };
  const ideas: readonly Idea[] = !settings.notes ? [] : !attached ? IDEAS.home : attached.kind === DATABASE ? IDEAS.database : attached.kind === "board" ? IDEAS.board : attached.kind === "page" ? IDEAS.page : [];
  const recent = chats.slice(0, MOST_RECENT);

  return (
    <aside className="panel assistant" data-wide={wide || undefined} aria-label={t("assistant.title")}>
      {!wide && resizer}
      <header>
        <Plant weight="fill" aria-hidden />
        <h2>{t("assistant.title")}</h2>
        {ready && settings.kind && (
          <button
            type="button"
            className="chat-place"
            title={t("assistant.switch")}
            aria-label={`${t("assistant.switch")}: ${kindName(settings.kind, t)}`}
            aria-haspopup="menu"
            onClick={({ currentTarget }) => {
              const { left, bottom } = currentTarget.getBoundingClientRect();
              setPlaces({ x: left, y: bottom + 4 });
            }}
          >
            <span>{kindName(settings.kind, t)}</span>
            <CaretDown weight="bold" aria-hidden />
          </button>
        )}
        <button type="button" className="icon-button" aria-label={t("assistant.new")} title={t("assistant.new")} onClick={() => assistant.open(undefined)}>
          <NotePencil />
        </button>
        <button
          type="button"
          className="icon-button"
          aria-label={t("assistant.history")}
          title={t("assistant.history")}
          aria-haspopup="menu"
          onClick={({ currentTarget }) => {
            const { left, bottom } = currentTarget.getBoundingClientRect();
            setHistory({ x: left, y: bottom + 4 });
          }}
        >
          <ClockCounterClockwise />
        </button>
        <button type="button" className="icon-button" aria-label={t("assistant.settings")} title={t("assistant.settings")} onClick={onSettings}>
          <GearSix />
        </button>
        <button type="button" className="icon-button" aria-pressed={wide} aria-label={t("assistant.wide")} title={t("assistant.wide")} onClick={() => onWide(!wide)}>
          {wide ? <ArrowsInSimple /> : <ArrowsOutSimple />}
        </button>
        <button type="button" className="icon-button" aria-label={t("dialog.close")} title={t("dialog.close")} onClick={onClose}>
          <X />
        </button>
      </header>
      <div
        ref={body}
        className="panel-body chat"
        onScroll={({ currentTarget: { scrollTop, scrollHeight, clientHeight } }) => (near.current = scrollHeight - scrollTop - clientHeight < 40)}
      >
        {!chat ? (
          <div className="chat-start">
            <Plant weight="duotone" className="chat-plant" aria-hidden />
            <h3>{t("assistant.hello")}</h3>
            {!ready ? (
              <>
                <p>{t("assistant.setup")}</p>
                <button type="button" className="button-main" onClick={onSettings}>
                  {t("assistant.setupButton")}
                </button>
              </>
            ) : (
              ideas.length > 0 && (
                <div className="chat-ideas">
                  {ideas.map((idea) => (
                    <button key={idea} type="button" onClick={() => send(t(`assistant.idea.${idea}.ask`))}>
                      {t(`assistant.idea.${idea}`)}
                    </button>
                  ))}
                </div>
              )
            )}
            {recent.length > 0 && (
              <div className="chat-recent">
                <h4>{t("assistant.recent")}</h4>
                {recent.map(({ id, title, edited_at }) => (
                  <button key={id} type="button" className="row" onClick={() => assistant.open(id)}>
                    <span className="row-title">{title}</span>
                    <small>{timeAgo(edited_at, language)}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          chat.entries.map((entry, i) =>
            entry.who === "user" ? (
              <div key={i} className="chat-question">
                {entry.quote && <blockquote>{entry.quote}</blockquote>}
                <p>{entry.text}</p>
              </div>
            ) : (
              <Answer key={i} {...props} reaction={entry} title={chat.title} last={i === chat.entries.length - 1} busy={busy && i === chat.entries.length - 1} />
            ),
          )
        )}
      </div>
      <Composer {...props} busy={busy} attached={attached} attachable={settings.notes ? page : undefined} onAttach={(on) => setWithout(on ? undefined : page?.id)} onSend={send} />
      {history && (
        <Menu
          label={t("assistant.history")}
          anchor={history}
          searchable={chats.length > 8}
          items={[
            { id: "new", icon: <NotePencil />, label: t("assistant.new"), run: () => assistant.open(undefined) },
            ...(chat ? [{ id: "remove", icon: <Trash />, label: t("assistant.remove"), danger: true, run: () => onRemoved(assistant.remove(chat.id)) }] : []),
            ...(chats.length ? ["-" as const] : []),
            ...chats.map(({ id, title, edited_at }) => ({ id, label: title || t("page.untitled"), detail: timeAgo(edited_at, language), checked: id === chat?.id, run: () => assistant.open(id) })),
          ]}
          onClose={() => setHistory(undefined)}
        />
      )}
      {places && (
        <Menu
          label={t("assistant.switch")}
          anchor={places}
          items={[
            ...KINDS.filter((kind) => canUse(settings, kind)).map((kind) => ({
              id: kind,
              label: kindName(kind, t),
              detail: kind === "local" ? t(`assistant.size.${settings.size}` as MessageKey) : settings.models[kind],
              checked: kind === settings.kind,
              run: () => assistant.moveTo(kind),
            })),
            "-",
            { id: "settings", icon: <GearSix />, label: t("assistant.settings"), run: onSettings },
          ]}
          onClose={() => setPlaces(undefined)}
        />
      )}
      <p className="chat-status" role="status">
        {assistant.waiting ? t("assistant.waitingFor", { name: settings.kind ? kindName(settings.kind, t) : "" }) : busy ? t("assistant.working") : ""}
      </p>
    </aside>
  );
}

interface AnswerProps extends Props {
  reaction: Reaction;
  title: string;
  last: boolean;
  busy: boolean;
}

function Answer({ reaction, title, last, busy, assistant, gate, space, page, blocks, onOpenPage, onUrl, onCopy, onAdd, onNewPage, onSettings, onNotify }: AnswerProps) {
  const t = useTranslate();
  const { text, steps, pages, problem, reason, stopped } = reaction;
  const read = useMemo(() => blocks(text), [blocks, text]);
  const titleOf = (id: string) => space.page(id)?.title || t("page.untitled");
  const sources = pages.filter((id) => space.isLive(id));
  const { settings } = assistant;
  // Hizmet yanıt veremiyorsa soru, inmiş modelle burada sürebilir.
  const canGoLocal = !!problem && OUT_OF_REACH.has(problem) && settings.kind !== "local" && canUse(settings, "local");
  const canAdd = page?.kind === "page" && !page.locked;
  const undo = (id: string) => void gate.undo(id).then((done) => done || onNotify(t("mcp.stuck")));
  return (
    <div className="chat-answer">
      {steps.map((step, i) => (
        <StepRow key={i} step={step} gate={gate} onUndo={undo} />
      ))}
      {text && (
        <div className="formatted">
          <Formatted blocks={read} titleOf={titleOf} onPage={(id) => space.isLive(id) && onOpenPage(id)} onUrl={onUrl} />
        </div>
      )}
      {busy && <span className="chat-wave" role="img" aria-label={t("assistant.working")} />}
      {busy && assistant.waiting && <Waiting until={assistant.waiting} />}
      {stopped && <p className="chat-note">{t("assistant.stopped")}</p>}
      {problem && (
        <div className="chat-problem" role="alert">
          <WarningCircle aria-hidden />
          <span>
            {t(`assistant.problem.${problem}`)}
            {reason && <small>{reason}</small>}
          </span>
          {NEEDS_SETTINGS.has(problem) && (
            <button type="button" className="button" onClick={onSettings}>
              {t("assistant.settings")}
            </button>
          )}
          {last && canGoLocal && (
            <button type="button" className="button" onClick={() => void assistant.moveTo("local", true)}>
              <Laptop aria-hidden />
              {t("assistant.goLocal")}
            </button>
          )}
        </div>
      )}
      {!busy && (
        <>
          {sources.length > 0 && text && (
            <div className="chat-sources">
              <small>{t("assistant.sources")}</small>
              {sources.map((id) => (
                <button key={id} type="button" onClick={() => onOpenPage(id)}>
                  {titleOf(id)}
                </button>
              ))}
            </div>
          )}
          <div className="chat-tools">
            {text && (
              <>
                <button type="button" className="icon-button" aria-label={t("assistant.copy")} title={t("assistant.copy")} onClick={() => onCopy(text, t("assistant.copied"))}>
                  <Copy />
                </button>
                {canAdd && (
                  <button type="button" className="icon-button" aria-label={t("assistant.add")} title={t("assistant.add")} onClick={() => onAdd(page.id, text)}>
                    <FileArrowDown />
                  </button>
                )}
                <button type="button" className="icon-button" aria-label={t("assistant.newPage")} title={t("assistant.newPage")} onClick={() => onNewPage(title, text)}>
                  <FilePlus />
                </button>
              </>
            )}
            {last && (
              <button type="button" className="icon-button" aria-label={t("assistant.retry")} title={t("assistant.retry")} onClick={() => void assistant.retry()}>
                <ArrowClockwise />
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
const OUT_OF_REACH = new Set(["used", "money", "busy", "refused", "slow", "key", "noKey"]);

/** Hizmetin dakikalık sınırı açılana kadar geri sayar. */
function Waiting({ until }: { until: number }) {
  const t = useTranslate();
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <p className="chat-note">{t("assistant.waiting", { seconds: String(Math.max(1, Math.ceil((until - now) / 1000))) })}</p>;
}

/** Günlük haktan kalanı gösteren halka; basınca sayıları yazar. */
function Usage({ allowance: { limit, left }, open, onOpen }: { allowance: Allowance; open: boolean; onOpen: (open: boolean) => void }) {
  const t = useTranslate();
  const used = limit - left;
  const label = t("assistant.usage", { used: String(used), limit: String(limit) });
  return (
    <button type="button" className="icon-button chat-usage" data-low={left / limit <= 0.1 || undefined} aria-expanded={open} aria-label={label} title={label} onClick={() => onOpen(!open)}>
      <svg viewBox="0 0 20 20" aria-hidden>
        <circle cx="10" cy="10" r="7.5" />
        <circle cx="10" cy="10" r="7.5" pathLength={100} strokeDasharray={`${(used / limit) * 100} 100`} />
      </svg>
    </button>
  );
}
const NEEDS_SETTINGS = new Set(["setup", "key", "noKey", "noModel", "refused", "address", "memory", "noRunner"]);

function StepRow({ step: { title, detail, state, work }, gate, onUndo }: { step: Step; gate: Gate; onUndo: (id: string) => void }) {
  const t = useTranslate();
  const done = gate.work.find(({ id }) => id === work);
  return (
    <div className="chat-step" data-state={state}>
      <details>
        <summary>
          <CaretRight weight="bold" aria-hidden />
          {state === "running" ? <CircleNotch className="spin" aria-hidden /> : state === "done" ? <CheckCircle weight="fill" aria-hidden /> : <WarningCircle weight="fill" role="img" aria-label={t("assistant.failed")} />}
          <span>{title}</span>
        </summary>
        {detail && <pre tabIndex={0}>{detail}</pre>}
      </details>
      {done?.undo && !done.state && (
        <button type="button" className="button" aria-label={`${t("action.undo")}: ${title}`} onClick={() => onUndo(done.id)}>
          {t("action.undo")}
        </button>
      )}
      {done?.state && <small>{t(`mcp.${done.state}`)}</small>}
    </div>
  );
}

interface ComposerProps extends Props {
  busy: boolean;
  attached?: Page;
  attachable?: Page;
  onAttach: (on: boolean) => void;
  onSend: (text: string) => void;
}

/** Yazılmakta olan soru, panel kapanıp açılınca kaybolmaz. */
let draft = "";

function Composer({ assistant, language, busy, attached, attachable, onAttach, onSend, onNotify }: ComposerProps) {
  const t = useTranslate();
  const voice = useContext(VoiceContext);
  const [text, setText] = useState(draft);
  draft = text;
  const field = useRef<HTMLTextAreaElement>(null);
  const { quote, allowance } = assistant;
  const [counting, setCounting] = useState(false);
  useLayoutEffect(() => {
    const { style } = field.current!;
    style.height = "0";
    style.height = `${field.current!.scrollHeight}px`;
  }, [text]);
  useEffect(() => field.current?.focus(), [quote, assistant.openId]);
  const { opening } = assistant;
  useEffect(() => {
    if (!opening) return;
    setText(opening);
    assistant.setOpening("");
    field.current?.focus();
  }, [assistant, opening]);
  const dictation = useDictation(
    voice?.speech,
    (said) => {
      setText((now) => (now.trim() ? `${now.trimEnd()} ${said}` : said));
      field.current?.focus();
    },
    (problem) => onNotify(t(problem === "noModel" ? "assistant.noSpeechModel" : problem === "noSpeech" ? "speech.noSpeech" : `voice.${problem}`)),
  );
  const send = () => {
    if (!text.trim() || busy) return;
    onSend(text.trim());
    setText("");
  };
  const mic: MessageKey = dictation.phase === "listening" ? "assistant.micStop" : dictation.phase === "writing" ? "assistant.micWriting" : "assistant.mic";
  return (
    <div className="chat-composer">
      {quote && (
        <div className="chat-quote">
          <Quotes weight="fill" aria-hidden />
          <span>{quote}</span>
          <button type="button" aria-label={t("assistant.quoteRemove")} title={t("assistant.quoteRemove")} onClick={() => assistant.setQuote(undefined)}>
            <X />
          </button>
        </div>
      )}
      <textarea
        ref={field}
        rows={1}
        aria-label={t("assistant.field")}
        placeholder={t("assistant.field")}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          send();
        }}
      />
      {counting && allowance && (
        <p className="chat-count" role="status">
          <strong>{t("assistant.usage", { used: String(allowance.limit - allowance.left), limit: String(allowance.limit) })}</strong>
          {allowance.left < allowance.limit && ` ${t("assistant.usage.full", { time: new Date(allowance.full).toLocaleString(language, { ...(new Date(allowance.full).toDateString() !== new Date().toDateString() && { weekday: "long" }), hour: hourStyle(language), minute: "2-digit" }) })}`} {t("assistant.usage.help")}
        </p>
      )}
      <div className="chat-bar">
        {attachable && (
          <button type="button" className="chat-page" aria-pressed={!!attached} title={t(attached ? "assistant.pageOn" : "assistant.pageOff")} onClick={() => onAttach(!attached)}>
            <Paperclip aria-hidden />
            <span>{attachable.title || t("page.untitled")}</span>
          </button>
        )}
        <i />
        {allowance && <Usage allowance={allowance} open={counting} onOpen={setCounting} />}
        {voice && (
          <button type="button" className="icon-button" data-on={dictation.phase === "listening" || undefined} disabled={dictation.phase === "writing"} aria-label={t(mic)} title={t(mic)} onClick={() => void (dictation.phase === "listening" ? dictation.stop() : dictation.start())}>
            {dictation.phase === "writing" ? <CircleNotch className="spin" /> : <Microphone weight={dictation.phase === "listening" ? "fill" : "regular"} />}
          </button>
        )}
        {busy ? (
          <button type="button" className="chat-send" aria-label={t("assistant.stop")} title={t("assistant.stop")} onClick={() => assistant.stop()}>
            <Stop weight="fill" />
          </button>
        ) : (
          <button type="button" className="chat-send" disabled={!text.trim()} aria-label={t("assistant.send")} title={t("assistant.send")} onClick={send}>
            <ArrowUp weight="bold" />
          </button>
        )}
      </div>
    </div>
  );
}
