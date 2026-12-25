import "../mcp/mcp.css";
import "./plugs.css";
import { Fragment, useEffect, useState, useSyncExternalStore } from "react";
import { type MessageKey, useTranslate } from "../i18n";
import { Confirm } from "../ui/Confirm";
import { Segments, Select, SettingRow, Switch } from "../ui/Controls";
import { PLAIN_TYPING } from "../ui/plain";
import { type NewPlug, type PlugProblem, PROBLEMS, type Plugs } from "./plugs";
import { ASKS, type Ask, hasKeyInside, lineOf, type PlugServer, readEnv, READY, splitWords, whereOf } from "./servers";
import { plain } from "./shape";

export const PLUG_KEYS: MessageKey[] = ["plugs.title"];

const kindOf = (error: unknown): PlugProblem => PROBLEMS.find((each) => each === (error as { kind?: unknown } | null)?.kind) ?? "other";

/** Asistanın kullandığı dış hizmetler: liste, hazır olanlar ve kendin ekleme. */
export function PlugSettings({ plugs }: { plugs: Plugs }) {
  const t = useTranslate();
  useSyncExternalStore(plugs.subscribe, () => plugs.version, () => plugs.version);
  const [open, setOpen] = useState<string>();
  const [removing, setRemoving] = useState<PlugServer>();
  const [freeing, setFreeing] = useState<PlugServer>();
  const [problem, setProblem] = useState<PlugProblem>();
  useEffect(() => void plugs.look(), [plugs]);

  const { list } = plugs;
  const ready = READY.filter(({ url }) => !list.some((server) => server.url === url));
  const add = async (work: Promise<string>) => {
    setProblem(undefined);
    try {
      setOpen(await work);
      return true;
    } catch (error) {
      setProblem(kindOf(error));
      return false;
    }
  };
  return (
    <>
      <h3 className="settings-group">{t("plugs.title")}</h3>
      <p className="calendar-note">{t("plugs.about")}</p>
      {list.length === 0 ? (
        <p className="calendar-note">{t("plugs.none")}</p>
      ) : (
        <ul className="settings-list">
          {list.map((server) => (
            <Fragment key={server.id}>
              <Row plugs={plugs} server={server} open={open === server.id} onOpen={(on) => setOpen(on ? server.id : undefined)} />
              {open === server.id && <Details plugs={plugs} server={server} onRemove={() => setRemoving(server)} onFree={() => setFreeing(server)} />}
            </Fragment>
          ))}
        </ul>
      )}
      {problem && (
        <p role="alert" className="problem">
          {t(`plugs.problem.${problem}`)}
        </p>
      )}
      {ready.length > 0 && (
        <details className="mcp-more">
          <summary>{t("plugs.ready")}</summary>
          <ul className="settings-list">
            {ready.map((each) => (
              <SettingRow key={each.id} label={each.name} help={`${t(`plugs.ready.${each.id}`)} ${t(`plugs.needs.${each.needs}`)}`}>
                {() => (
                  <button type="button" className="button" aria-label={t("plugs.addNamed", { name: each.name })} onClick={() => void add(plugs.addReady(each))}>
                    {t("plugs.add")}
                  </button>
                )}
              </SettingRow>
            ))}
          </ul>
        </details>
      )}
      <details className="mcp-more">
        <summary>{t("plugs.own")}</summary>
        <OwnPlug onAdd={(plug) => add(plugs.add(plug))} />
      </details>
      {removing && <Confirm danger title={t("plugs.remove.ask", { name: removing.name })} body={t("plugs.remove.body")} action={t("plugs.remove")} onConfirm={() => void plugs.remove(removing.id)} onClose={() => setRemoving(undefined)} />}
      {freeing && <Confirm danger title={t("plugs.never", { name: freeing.name })} body={t("plugs.never.body")} action={t("plugs.never.yes")} onConfirm={() => plugs.setAsk(freeing.id, "never")} onClose={() => setFreeing(undefined)} />}
    </>
  );
}

/** Bu hizmete tarayıcıdan mı, anahtarla mı girilir? */
const byKey = (server: PlugServer) => READY.some(({ url, needs }) => needs === "key" && url === server.url);

function Row({ plugs, server, open, onOpen }: { plugs: Plugs; server: PlugServer; open: boolean; onOpen: (open: boolean) => void }) {
  const t = useTranslate();
  const { status, problem, tools } = plugs.stateOf(server);
  const { id, name } = server;
  const signs = (problem === "signIn" || problem === "scope") && server.kind === "address" && !byKey(server);
  return (
    <SettingRow label={name} help={[t(problem === "signIn" && status === "failed" ? "plugs.status.signIn" : `plugs.status.${status}`), status === "on" && t("plugs.toolCount", { count: String(tools.length) })].filter(Boolean).join(" · ")}>
      {(labelId) => (
        <>
          {status === "opening" || status === "signing" ? (
            <button type="button" className="button" aria-label={`${t("plugs.cancel")}: ${name}`} onClick={() => plugs.cancel(id)}>
              {t("plugs.cancel")}
            </button>
          ) : signs ? (
            <button type="button" className="button" aria-label={`${t("plugs.signIn")}: ${name}`} onClick={() => void plugs.signIn(id)}>
              {t("plugs.signIn")}
            </button>
          ) : (
            (status === "failed" || status === "idle") &&
            problem !== "unapproved" && (
              <button type="button" className="button" aria-label={`${t("plugs.retry")}: ${name}`} onClick={() => void plugs.connect(id)}>
                {t("plugs.retry")}
              </button>
            )
          )}
          <button type="button" className="button" aria-expanded={open} aria-label={t("plugs.detailsNamed", { name })} onClick={() => onOpen(!open)}>
            {t("plugs.details")}
          </button>
          <Switch labelId={labelId} on={server.on} onChange={(on) => void plugs.setOn(id, on)} />
        </>
      )}
    </SettingRow>
  );
}

interface DetailsProps {
  plugs: Plugs;
  server: PlugServer;
  onRemove: () => void;
  onFree: () => void;
}

function Details({ plugs, server, onRemove, onFree }: DetailsProps) {
  const t = useTranslate();
  const { status, problem, reason, tools, has } = plugs.stateOf(server);
  const { id, kind, env } = server;
  const left = plugs.leftOf(id);
  const lost = problem === "unapproved" && env.length > 0;
  return (
    <li className="plug-details">
      <code>{whereOf(server)}</code>
      {problem && (
        <p role="alert" className="problem">
          {t(lost ? "plugs.problem.unapprovedEnv" : `plugs.problem.${problem}`)} {reason && t("plugs.said", { text: reason })}
        </p>
      )}
      <ul className="settings-list">
        <SettingRow label={t("plugs.ask")} help={t("plugs.ask.help")}>
          {(labelId) => <Select<Ask> labelId={labelId} value={server.ask} options={ASKS.map((value) => ({ value, label: t(`plugs.ask.${value}`) }))} onChange={(ask) => (ask === "never" ? onFree() : plugs.setAsk(id, ask))} />}
        </SettingRow>
        {kind === "address" && !has?.key && !byKey(server) && server.on && (
          <SettingRow label={t("plugs.account")} help={t(has?.signed ? "plugs.account.in" : "plugs.account.out")}>
            {() => (
              <button type="button" className="button" disabled={status === "signing"} onClick={() => void (has?.signed ? plugs.signOut(id) : plugs.signIn(id))}>
                {t(has?.signed ? "plugs.signOut" : "plugs.signIn")}
              </button>
            )}
          </SettingRow>
        )}
        {kind === "address" && has && !has.signed && <KeyRow has={has.key} onKey={(key) => void plugs.setKey(id, key)} />}
      </ul>
      {tools.length > 0 && (
        <details className="mcp-more">
          <summary>
            {t("plugs.tools")} ({tools.length})
          </summary>
          <p className="plug-tools">{tools.map(({ name }) => plain(name)).join(", ")}</p>
        </details>
      )}
      {left > 0 && <p className="calendar-note">{t("plugs.left", { count: String(left) })}</p>}
      <div className="plug-buttons">
        {problem === "unapproved" && !lost && (
          <button type="button" className="button" onClick={() => void plugs.allow(id)}>
            {t("plugs.allow")}
          </button>
        )}
        <button type="button" className="button danger" onClick={onRemove}>
          {t("plugs.remove")}
        </button>
      </div>
    </li>
  );
}

function KeyRow({ has, onKey }: { has: boolean; onKey: (key: string) => void }) {
  const t = useTranslate();
  const [key, setKey] = useState("");
  return (
    <SettingRow label={t("plugs.key")} help={t(has ? "plugs.key.saved" : "plugs.key.maybe")}>
      {(labelId) =>
        has ? (
          <button type="button" className="button" onClick={() => onKey("")}>
            {t("plugs.key.remove")}
          </button>
        ) : (
          <form
            className="plug-key"
            onSubmit={(event) => {
              event.preventDefault();
              onKey(key.trim());
              setKey("");
            }}
          >
            <input type="password" className="field settings-field" aria-labelledby={labelId} autoComplete="off" value={key} onChange={({ target }) => setKey(target.value)} />
            <button type="submit" className="button" disabled={!key.trim()}>
              {t("plugs.key.save")}
            </button>
          </form>
        )
      }
    </SettingRow>
  );
}

const BLANK = { name: "", url: "", key: "", line: "", env: "" };

/** Adresle ya da komutla eklenen sunucu. Komut, onaylanmadan çalışmaz. */
function OwnPlug({ onAdd }: { onAdd: (plug: NewPlug) => Promise<boolean> }) {
  const t = useTranslate();
  const [kind, setKind] = useState<PlugServer["kind"]>("address");
  const [form, setForm] = useState(BLANK);
  const [wrong, setWrong] = useState<MessageKey>();
  const [asking, setAsking] = useState<Extract<NewPlug, { kind: "command" }>>();
  const put = (change: Partial<typeof BLANK>) => {
    setForm({ ...form, ...change });
    setWrong(undefined);
  };
  const send = async (plug: NewPlug) => {
    if (await onAdd(plug)) setForm(BLANK);
  };
  const submit = () => {
    const name = form.name.trim();
    if (kind === "address") {
      if (hasKeyInside(form.url.trim())) return setWrong("plugs.address.keyInside");
      return void send({ kind, name, url: form.url, key: form.key.trim() });
    }
    const words = splitWords(form.line);
    if (!words?.length) return setWrong("plugs.command.quote");
    const env = readEnv(form.env);
    if (!env) return setWrong("plugs.env.wrong");
    setAsking({ kind, name, command: words[0]!, args: words.slice(1), env });
  };
  return (
    <form
      className="plug-own"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <ul className="settings-list">
        <SettingRow label={t("plugs.kind")}>{(id) => <Segments labelId={id} value={kind} options={(["address", "command"] as const).map((value) => ({ value, label: t(`plugs.kind.${value}`) }))} onChange={setKind} />}</SettingRow>
        <SettingRow label={t("plugs.name")}>{(id) => <input className="field settings-field" aria-labelledby={id} maxLength={40} value={form.name} onChange={({ target }) => put({ name: target.value })} />}</SettingRow>
        {kind === "address" ? (
          <>
            <SettingRow label={t("plugs.address")} help={t("plugs.address.help")}>
              {(id) => <input className="field settings-field" aria-labelledby={id} {...PLAIN_TYPING} placeholder="https://" value={form.url} onChange={({ target }) => put({ url: target.value })} />}
            </SettingRow>
            <SettingRow label={t("plugs.key")} help={t("plugs.key.maybe")}>
              {(id) => <input type="password" className="field settings-field" aria-labelledby={id} autoComplete="off" value={form.key} onChange={({ target }) => put({ key: target.value })} />}
            </SettingRow>
          </>
        ) : (
          <>
            <SettingRow label={t("plugs.command")} help={t("plugs.command.help")}>
              {(id) => <input className="field settings-field" aria-labelledby={id} {...PLAIN_TYPING} placeholder={t("plugs.command.example")} value={form.line} onChange={({ target }) => put({ line: target.value })} />}
            </SettingRow>
            <SettingRow label={t("plugs.env")} help={t("plugs.env.help")}>
              {(id) => <textarea className="field settings-field plug-env" aria-labelledby={id} {...PLAIN_TYPING} rows={2} value={form.env} onChange={({ target }) => put({ env: target.value })} />}
            </SettingRow>
          </>
        )}
      </ul>
      {wrong && (
        <p role="alert" className="problem">
          {t(wrong)}
        </p>
      )}
      <button type="submit" className="button-main" disabled={!form.name.trim() || !(kind === "address" ? form.url : form.line).trim()}>
        {t("plugs.add")}
      </button>
      {asking && <Confirm title={t("plugs.run")} body={t("plugs.run.body", { command: lineOf(asking) })} action={t("plugs.run.yes")} onConfirm={() => void send(asking)} onClose={() => setAsking(undefined)} />}
    </form>
  );
}
