import { ArrowCounterClockwise, ArrowSquareOut, Browser, CheckCircle, CircleNotch, Key, Laptop, Plant } from "@phosphor-icons/react";
import { type FormEvent, type ReactNode, useState } from "react";
import { type MessageKey, type Translate, useTranslate } from "../i18n";
import { type Service, serviceOf, SERVICES } from "./services";
import { type AssistantSettings, canUse, type Kind } from "./settings";

/** Hizmetin kendi adı ya da yerin kullanıcının dilindeki adı. */
export const kindName = (kind: Kind, t: Translate) => serviceOf(kind)?.name ?? t(`assistant.kind.${kind}` as MessageKey);

const OWN = ["ollama", "lmstudio", "address"] as const;

interface Props {
  settings: AssistantSettings;
  /** Ayrıntısı açık olan yer; kullanılan yer olmayabilir. */
  open?: Kind;
  onOpen: (kind: Kind) => void;
}

/** Asistanın çalışabileceği yerler. Kurulmamış bir yere bakmak, kullanılanı değiştirmez. */
export function Where({ settings, open, onOpen }: Props) {
  const t = useTranslate();
  const card = (kind: Kind, note: string) => (
    <button key={kind} type="button" className="where-card" data-kind={kind} aria-pressed={open === kind} onClick={() => onOpen(kind)}>
      <strong>
        {kind === "local" && <Laptop aria-hidden />}
        {kindName(kind, t)}
      </strong>
      <small>{note}</small>
      {settings.kind === kind && canUse(settings, kind) && (
        <em>
          <CheckCircle weight="fill" aria-hidden />
          {t("assistant.used")}
        </em>
      )}
    </button>
  );
  return (
    <div className="where">
      {card("local", t("assistant.card.local"))}
      <h4>{t("assistant.online")}</h4>
      <div className="where-cards">{SERVICES.map(({ kind, free }) => card(kind, t(free ? "assistant.card.free" : "assistant.card.paid")))}</div>
      <h4>{t("assistant.ownProgram")}</h4>
      <div className="where-cards">{OWN.map((kind) => card(kind, t(kind === "address" ? "assistant.card.address" : "assistant.card.program")))}</div>
    </div>
  );
}

/** Anahtarın alınıp yapıştırılmasını adım adım anlatır; yapıştırılan anahtar hemen denenir. */
export function Connect({ service, trying, onUrl, onKey, children }: { service: Service; trying: boolean; onUrl: (url: string) => void; onKey: (key: string) => Promise<boolean>; children?: ReactNode }) {
  const t = useTranslate();
  const [key, setKey] = useState("");
  /** Her artışında canlandırma baştan oynar. */
  const [turn, setTurn] = useState(0);
  const { name, keys, free, learns } = service;
  const give = (value: string) => {
    if (!value.trim() || trying) return;
    void onKey(value.trim()).then((done) => done && setKey(""));
  };
  return (
    <section className="connect" aria-label={t("assistant.connect", { name })}>
      <h4>{t("assistant.connect", { name })}</h4>
      <div className="connect-scene" aria-hidden key={turn}>
        <span>
          <Browser weight="duotone" />
          {name}
        </span>
        <i />
        <Key weight="fill" className="connect-key" />
        <span>
          <Plant weight="duotone" />
          Mindfern
        </span>
      </div>
      <button type="button" className="icon-button connect-again" aria-label={t("assistant.connect.again")} title={t("assistant.connect.again")} onClick={() => setTurn(turn + 1)}>
        <ArrowCounterClockwise />
      </button>
      <ol>
        <li>
          <span>{t(free ? "assistant.step.openFree" : "assistant.step.open", { name })}</span>
          <button type="button" className="button" onClick={() => onUrl(keys)}>
            <ArrowSquareOut aria-hidden />
            {t("assistant.step.openButton", { name })}
          </button>
        </li>
        <li>{t("assistant.step.create")}</li>
        <li>{t("assistant.step.copy")}</li>
        <li>
          <label htmlFor="connect-key">{t("assistant.step.paste")}</label>
          <form
            className="assistant-key"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              give(key);
            }}
          >
            <input
              id="connect-key"
              type="password"
              className="field settings-field"
              autoComplete="off"
              value={key}
              // Kapatılan alan imleci kaybeder; anahtar geri çevrilince hemen yenisi yazılabilsin.
              readOnly={trying}
              onChange={({ target }) => setKey(target.value)}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData("text").trim();
                const { selectionStart, selectionEnd, value } = event.currentTarget;
                // Yarısı yazılmış anahtarın içine yapıştırılan parça hemen denenmez.
                const whole = !value || (selectionStart === 0 && selectionEnd === value.length);
                if (trying || !whole || !pasted) return;
                event.preventDefault();
                setKey(pasted);
                give(pasted);
              }}
            />
            <button type="submit" className="button" disabled={!key.trim() || trying}>
              {trying && <CircleNotch className="spin" aria-hidden />}
              {t(trying ? "assistant.trying" : "assistant.connect.go")}
            </button>
          </form>
          {children}
        </li>
      </ol>
      <p className="calendar-note">
        {t("assistant.key.help")} {learns && t("assistant.learns", { name })}
      </p>
    </section>
  );
}
