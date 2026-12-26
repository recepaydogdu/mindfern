import { ArrowCounterClockwise } from "@phosphor-icons/react";
import { type KeyboardEvent, useContext, useEffect, useState } from "react";
import { ACTION_IDS, ACTIONS, type ActionId, type Overrides, type Shortcuts } from "../actions/actions";
import { type Combo, formatCombo, isReserved, type Keymap, sameCombo } from "../actions/keys";
import { LanguageContext, useTranslate } from "../i18n";
import { Confirm } from "../ui/Confirm";
import { commandKey, mainKey, otherKey } from "../actions/modifier";

interface Props {
  shortcuts: Shortcuts;
  overrides: Overrides;
  keymap: Keymap;
  onChange: (overrides: Overrides) => void;
  /** Kayıt sürerken menü tuşları kapatılır; yoksa basılan tuşu önce menü alır. */
  onRecording: (recording: boolean) => void;
}

const MODIFIERS = ["Meta", "Control", "Alt", "Shift", "CapsLock", "Fn"];

export function ShortcutList({ shortcuts, overrides, keymap, onChange, onRecording }: Props) {
  const t = useTranslate();
  const language = useContext(LanguageContext);
  const [recording, setRecording] = useState<ActionId>();
  const [problem, setProblem] = useState<{ id: ActionId; text: string }>();
  const [asking, setAsking] = useState(false);
  const active = recording !== undefined;
  useEffect(() => {
    if (!active) return;
    onRecording(true);
    return () => onRecording(false);
  }, [active, onRecording]);

  // Menüde üç nokta "pencere açar" demektir; listede gereksiz.
  const name = (id: ActionId) => t(ACTIONS[id].label).replace("…", "");

  const save = (id: ActionId, combo: Combo | null | undefined) => {
    const { [id]: _, ...rest } = overrides;
    onChange(combo === undefined ? rest : { ...rest, [id]: combo });
    setRecording(undefined);
    setProblem(undefined);
  };

  const onKeyDown = (event: KeyboardEvent, id: ActionId) => {
    if (recording !== id) return;
    if (event.key === "Tab" && !commandKey(event)) return setRecording(undefined);
    event.preventDefault();
    event.stopPropagation();
    if (MODIFIERS.includes(event.key)) return;
    const { altKey: alt, shiftKey: shift, code } = event;
    const [cmd, ctrl] = [mainKey(event), otherKey(event)];
    const plain = !cmd && !ctrl && !alt && !shift;
    if (plain && event.key === "Escape") return setRecording(undefined);
    if (plain && (event.key === "Backspace" || event.key === "Delete")) return save(id, null);
    const combo = { code, cmd, ctrl, alt, shift };
    if (!cmd && !ctrl) return setProblem({ id, text: t("settings.shortcuts.modifier") });
    const owner = ACTION_IDS.find((other) => shortcuts[other] && sameCombo(shortcuts[other], combo));
    if (owner === id) return setRecording(undefined);
    if (owner) return setProblem({ id, text: t("settings.shortcuts.taken", { action: name(owner) }) });
    if (!keymap[code] || isReserved(combo, keymap)) return setProblem({ id, text: t("settings.shortcuts.reserved") });
    save(id, combo);
  };

  return (
    <>
      <p className="hint">{t("settings.shortcuts.help")}</p>
      <ul className="settings-list">
        {ACTION_IDS.map((id) => {
          const combo = shortcuts[id];
          const keys = combo ? formatCombo(combo, keymap, language) : t("settings.shortcuts.none");
          return (
            <li key={id}>
              <span className="settings-name">
                {name(id)}
                {problem?.id === id && (
                  <small className="problem" role="alert">
                    {problem.text}
                  </small>
                )}
              </span>
              {id in overrides && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`${t("settings.shortcuts.reset")}: ${name(id)}`}
                  title={t("settings.shortcuts.reset")}
                  onClick={() => save(id, undefined)}
                >
                  <ArrowCounterClockwise />
                </button>
              )}
              {ACTIONS[id].fixed ? (
                <kbd>{keys}</kbd>
              ) : (
                <button
                  type="button"
                  className="key-button"
                  data-recording={recording === id ? "" : undefined}
                  aria-label={
                    recording === id
                      ? t("settings.shortcuts.press")
                      : t("settings.shortcuts.change", { action: name(id), keys })
                  }
                  onClick={(event) => {
                    // macOS'in WebKit'i tıklanan düğmeye odak vermez; tuşlar buraya gelmezdi.
                    event.currentTarget.focus();
                    setProblem(undefined);
                    setRecording(id);
                  }}
                  onBlur={() => recording === id && setRecording(undefined)}
                  onKeyDown={(event) => onKeyDown(event, id)}
                >
                  {recording === id ? t("settings.shortcuts.press") : keys}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {Object.keys(overrides).length > 0 && (
        <button type="button" className="button" onClick={() => setAsking(true)}>
          {t("settings.shortcuts.resetAll")}
        </button>
      )}
      {asking && (
        <Confirm
          title={t("settings.shortcuts.resetAsk")}
          body={t("settings.shortcuts.resetBody")}
          action={t("settings.shortcuts.resetAll")}
          onConfirm={() => onChange({})}
          onClose={() => setAsking(false)}
        />
      )}
    </>
  );
}
