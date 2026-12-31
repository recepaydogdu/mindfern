import { CalendarBlank, CheckSquare, KeyReturn, Lightbulb, NotePencil, PencilLine, Wallet } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { type Language, useTranslate } from "../i18n";
import { type Anchor, Menu } from "../ui/Menu";
import { describe } from "./describe";
import { type Kind, KINDS, understand } from "./understand";

export const KIND_ICONS = { event: CalendarBlank, task: CheckSquare, budget: Wallet, idea: Lightbulb, note: NotePencil } as const;

interface Props {
  language: Language;
  onSave: (text: string, kind: Kind | undefined) => Promise<boolean>;
  /** Örnek satırlardan biri seçilince yazılacak metin. */
  sample?: { text: string; count: number };
  /** Kaydetme düğmesi simge yerine yazıyla. */
  worded?: boolean;
  placeholder?: string;
}

/** Ana sayfadaki tek satırlık hızlı not. */
export function CaptureBox({ language, onSave, sample, worded = false, placeholder }: Props) {
  const t = useTranslate();
  const [text, setText] = useState(sample?.text ?? "");
  const [chosen, setChosen] = useState<Kind>();
  const [menu, setMenu] = useState<Anchor>();
  const [busy, setBusy] = useState(false);
  const found = useMemo(() => understand(text), [text]);
  const kind = chosen ?? found.kind;
  const Icon = KIND_ICONS[kind];
  const detail = describe(found, kind, language, t);
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    if (await onSave(text, chosen)) {
      setText("");
      setChosen(undefined);
    }
    setBusy(false);
  };
  return (
    <form
      className="capture"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <PencilLine aria-hidden />
      <input
        // Örnek seçilince Enter hemen eklesin.
        autoFocus={!!sample?.count}
        aria-label={t("home.part.capture")}
        autoComplete="off"
        placeholder={placeholder ?? t("capture.placeholder")}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && text) {
            event.preventDefault();
            setText("");
            setChosen(undefined);
          }
        }}
      />
      {text.trim() && (
        <button
          type="button"
          className="capture-kind"
          aria-label={`${t("capture.kind")}: ${t(`capture.kind.${kind}`)} ${detail}`}
          aria-haspopup="menu"
          onClick={(event) => {
            const { left, bottom } = event.currentTarget.getBoundingClientRect();
            setMenu({ x: left, y: bottom + 5 });
          }}
        >
          <Icon aria-hidden />
          <span>{t(`capture.kind.${kind}`)}</span>
          {detail && <small>{detail}</small>}
        </button>
      )}
      <button type="submit" className={worded ? "capture-save" : "icon-button"} aria-label={t("capture.save")} title={t("capture.save")} disabled={!text.trim() || busy}>
        {worded ? t("capture.save") : <KeyReturn />}
      </button>
      {menu && (
        <Menu
          label={t("capture.kind")}
          anchor={menu}
          items={KINDS.map((each) => {
            const Each = KIND_ICONS[each];
            return { id: each, icon: <Each />, label: t(`capture.kind.${each}`), checked: each === kind, run: () => setChosen(each) };
          })}
          onClose={() => setMenu(undefined)}
        />
      )}
    </form>
  );
}
