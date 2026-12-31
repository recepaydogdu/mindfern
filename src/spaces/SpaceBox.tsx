import "./new-space.css";
import { type KeyboardEvent, useId, useRef, useState } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { PAPER_OF } from "../scenes/draw";
import { SceneArt, SCENES } from "../scenes/scenes";
import { abilities } from "../shell/abilities";
import { errorKind, type Json, type Space } from "../store/types";
import type { Mode } from "../theme/mode";
import { Switch } from "../ui/Controls";
import { IconPicker } from "../ui/IconPicker";
import { Layer } from "../ui/Layer";
import { PLAIN_TYPING } from "../ui/plain";
import { aboutOf, areaOf, CHOICES, freeName, iconOf, nameOf, ROLES } from "../welcome/choices";
import type { SpaceKind } from "./own";
import { SpaceMark } from "./SpaceMark";
import { spaceName, UNFILLED } from "./spaces";

export const LONGEST_NAME = 60;

interface Props {
  /** Verilirse var olan alan düzenlenir. */
  space?: Space;
  /** Yeni alanda: çizimlerin dili, rengi ve alınmış adlar. */
  language: Language;
  shownMode: Mode;
  taken?: readonly string[];
  seen: boolean;
  /** Bitince kutu kapanır; hata verirse açık kalır. `choice` yalnız yeni alanda gelir. */
  onSave: (space: { name: string; icon: Json; seen: boolean; choice: SpaceKind }) => Promise<void>;
  onDelete?: () => void;
  onClose: () => void;
}

const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/** Yeni alan açma ve var olanın adını, simgesini değiştirme. */
export function SpaceBox({ space, language, shownMode, taken: takenNow = [], seen: seenNow, onSave, onDelete, onClose }: Props) {
  const t = useTranslate();
  const [choice, setChoice] = useState<SpaceKind>({ kind: "blank" });
  /** Kişinin yazdığı ad ve seçtiği simge; yoksa seçimin önerdiği görünür. */
  const [typed, setTyped] = useState(space && spaceName(space, t));
  const [picked, setPicked] = useState<Json | undefined>(space?.icon);
  const [seen, setSeen] = useState(seenNow);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<MessageKey>();
  /** Alan açıldı, örnekleri yazılamadı: yeniden denemede aynı takım yazılır, seçim artık değişmez. */
  const [begun, setBegun] = useState(false);
  const [label, how] = [useId(), useId()];
  // Açılan alan listeye girince kendi adı dolu sayılmasın: adlar pencere açılırkenki hâliyle bakılır.
  const [taken] = useState(takenNow);
  const name = typed ?? freeName(t(nameOf(choice)), taken);
  const icon = picked === undefined ? iconOf(choice) : picked;
  const area = areaOf(choice);
  const title = t(space ? "spaces.edit" : "spaces.new");
  const saving = useRef(false);
  const save = async () => {
    if (!name.trim() || saving.current) return;
    saving.current = true;
    setBusy(true);
    setProblem(undefined);
    try {
      await onSave({ name: name.trim(), icon, seen, choice });
      onClose();
    } catch (error) {
      console.error("Alan kaydedilemedi", error);
      const unfilled = (error as { kind?: unknown } | null)?.kind === UNFILLED;
      if (unfilled) setBegun(true);
      const kind = errorKind(error);
      setProblem(unfilled ? "spaces.unfilled" : space ? "spaces.failed" : kind === "full" && abilities.address ? "spaces.limit" : kind === "offline" ? "spaces.offline" : "spaces.failed");
      setBusy(false);
      saving.current = false;
    }
  };
  /** Oklar seçimi ve odağı birlikte taşır. */
  const arrows = <T extends string>(all: readonly T[], now: T, choose: (next: T) => void) => (event: KeyboardEvent<HTMLElement>) => {
    const step = STEPS[event.key];
    if (!step || begun || busy || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const next = all[(all.indexOf(now) + step + all.length) % all.length]!;
    choose(next);
    event.currentTarget.querySelector<HTMLElement>(`[data-choice="${next}"]`)?.focus();
  };
  const { kind, role = "learn" } = choice;
  const locked = begun || busy;
  return (
    <Layer label={title} className={`box space-box${space ? "" : " new-space"}`} onClose={onClose}>
      <h2>{title}</h2>
      {!space && <p>{t("spaces.new.help")}</p>}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        {!space && (
          <>
            <h3 id={how}>{t("spaces.new.how")}</h3>
            <div className="new-space-kinds" role="radiogroup" aria-labelledby={how} onKeyDown={arrows(CHOICES, kind, (kind) => setChoice({ kind, role }))}>
              {CHOICES.map((each) => (
                <button key={each} type="button" role="radio" data-choice={each} data-paper={PAPER_OF[areaOf({ kind: each })]} data-mode={shownMode} data-autofocus={each === kind ? "" : undefined} aria-checked={each === kind} tabIndex={each === kind ? 0 : -1} disabled={locked && each !== kind} onClick={() => locked || setChoice({ kind: each, role })}>
                  <b>{t(`pick.${each}`)}</b>
                  <small>{t(aboutOf(each, role))}</small>
                </button>
              ))}
            </div>
            <div className="new-space-look" data-paper={PAPER_OF[area]} data-mode={shownMode}>
              <div className="s-view" aria-hidden>
                <SceneArt area={area} scene={SCENES[area][0]!} language={language} mode={shownMode} />
              </div>
              {kind === "study" && (
                <div className="new-space-roles" role="radiogroup" aria-label={t("pick.role")} onKeyDown={arrows(ROLES, role, (role) => setChoice({ kind, role }))}>
                  {ROLES.map((each) => (
                    <button key={each} type="button" role="radio" data-choice={each} aria-checked={each === role} tabIndex={each === role ? 0 : -1} disabled={locked && each !== role} onClick={() => locked || setChoice({ kind, role: each })}>
                      {t(`pick.${each}`)}
                    </button>
                  ))}
                </div>
              )}
              <p>{t("spaces.new.comes")}</p>
            </div>
          </>
        )}
        <div className="space-name">
          <button type="button" className="space-icon" aria-label={t("spaces.icon")} title={t("spaces.icon")} onClick={() => setPicking(true)}>
            <SpaceMark icon={icon} />
          </button>
          <input data-autofocus={space ? "" : undefined} className="field" aria-label={t("spaces.name")} {...PLAIN_TYPING} placeholder={t("spaces.name.hint")} maxLength={LONGEST_NAME} value={name} onChange={(event) => setTyped(event.target.value)} />
        </div>
        {abilities.apps && (
          <div className="space-seen">
            <span className="settings-name">
              <span id={label}>{t("spaces.seen")}</span>
              <small>{t(seen ? "spaces.seen.on" : "spaces.seen.off")}</small>
            </span>
            <Switch labelId={label} on={seen} onChange={setSeen} />
          </div>
        )}
        {problem && (
          <p role="alert" className="problem">
            {t(problem)}
          </p>
        )}
        <div className="actions">
          {onDelete && (
            <button type="button" className="button danger space-delete" onClick={onDelete}>
              {t("spaces.delete")}
            </button>
          )}
          <button type="button" className="button" onClick={onClose}>
            {t("dialog.cancel")}
          </button>
          <button type="submit" className="button-main" disabled={!name.trim() || busy}>
            {t(space ? "spaces.save" : begun ? "spaces.retry" : "spaces.create")}
          </button>
        </div>
      </form>
      {picking && <IconPicker value={icon} drawn onPick={(next) => setPicked(next as Json)} onClose={() => setPicking(false)} />}
    </Layer>
  );
}
