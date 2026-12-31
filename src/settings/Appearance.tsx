import { type MessageKey, useTranslate } from "../i18n";
import { CHOICES, type Choices, choosePaper, currentPaper, INKS, isBoard, type Look, PAPERS, type PaperId } from "../theme/look";
import type { Mode, ModeChoice } from "../theme/mode";
import { Segments, Select, SettingRow, Switch } from "../ui/Controls";
import { Papers } from "./Papers";
import { Styles } from "./Styles";

export const APPEARANCE_KEYS: MessageKey[] = [
  "look.style",
  "settings.mode",
  "look.size",
  "look.plain",
  "look.gentle",
  "look.warm",
  "look.paper",
  "look.darkPaper",
  "look.ink",
  "look.lines",
  "look.texture",
  "look.font",
  "look.spacing",
  "look.width",
  "look.compact",
  "look.motion",
  "look.intro",
  "look.buddy",
  "own.look",
  "look.reset",
  ...PAPERS.map((id) => `paper.${id}` as const),
];

const MODES: ModeChoice[] = ["system", "light", "dark"];
const SAME = "same";

export interface AppearanceProps {
  mode: ModeChoice;
  /** Şu an ekranda görünen. */
  shownMode: Mode;
  look: Look;
  onMode: (mode: ModeChoice) => void;
  onLook: (change: Partial<Look>) => void;
  onReset: () => void;
  onIntro: () => void;
  /** Yalnız birden çok alan varken. */
  onEverywhere?: () => void;
}

export function Appearance({ mode, shownMode, look, onMode, onLook, onReset, onIntro, onEverywhere }: AppearanceProps) {
  const t = useTranslate();
  const options = <K extends keyof Choices>(key: K) =>
    (CHOICES[key] as readonly unknown[] as readonly Choices[K][]).map((value) => ({ value, label: t(`look.${key}.${value}` as MessageKey) }));
  const paper = currentPaper(look, shownMode);
  const ownInk = look.ink?.startsWith("#") ? look.ink : undefined;

  const pickPaper = (id: PaperId) => onLook(choosePaper(look, shownMode, id));

  return (
    <>
      <h3 className="settings-group">{t("look.style")}</h3>
      <Styles value={look.style} onPick={(style) => onLook({ style })} />
      <ul className="settings-list">
        <SettingRow label={t("settings.mode")}>
          {(id) => (
            <Segments
              labelId={id}
              value={mode}
              options={MODES.map((value) => ({ value, label: t(`settings.mode.${value}`) }))}
              onChange={onMode}
            />
          )}
        </SettingRow>
      </ul>

      <h3 className="settings-group">{t("look.comfort")}</h3>
      <ul className="settings-list">
        <SettingRow label={t("look.size")}>
          {(id) => (
            <Segments
              labelId={id}
              value={look.size}
              options={SIZES.map((value) => ({ value, label: t(`look.size.${value}`) }))}
              onChange={(size) => onLook({ size })}
            />
          )}
        </SettingRow>
        <SettingRow label={t("look.plain")} help={t("look.plain.help")}>
          {(id) => <Switch labelId={id} on={look.plain} onChange={(plain) => onLook({ plain })} />}
        </SettingRow>
        <SettingRow label={t("look.gentle")} help={t("look.gentle.help")}>
          {(id) => <Switch labelId={id} on={look.gentle} onChange={(gentle) => onLook({ gentle })} />}
        </SettingRow>
        <SettingRow label={t("look.warm")} help={t("look.warm.help")}>
          {(id) => (
            <Segments
              labelId={id}
              value={look.warm}
              options={options("warm")}
              onChange={(warm) => onLook({ warm })}
            />
          )}
        </SettingRow>
      </ul>

      <h3 className="settings-group" id="paper-label">
        {t("look.paper")}
      </h3>
      <Papers value={paper} shownMode={shownMode} labelId="paper-label" onPick={pickPaper} />
      {isBoard(paper) && <p className="calendar-note">{t("look.board.help")}</p>}
      <ul className="settings-list">
        <SettingRow label={t("look.darkPaper")} help={t("look.darkPaper.help")}>
          {(id) => (
            <Select<string>
              labelId={id}
              value={look.darkPaper ?? SAME}
              options={[
                { value: SAME, label: t("look.darkPaper.same") },
                ...PAPERS.map((item) => ({ value: item, label: t(`paper.${item}`) })),
              ]}
              onChange={(value) => onLook({ darkPaper: value === SAME ? null : (value as PaperId) })}
            />
          )}
        </SettingRow>
        <SettingRow label={t("look.ink")} help={t("look.ink.help")}>
          {(id) => (
            <div className="inks" role="radiogroup" aria-labelledby={id}>
              {[null, ...INKS].map((ink) => (
                <input
                  key={ink ?? "paper"}
                  type="radio"
                  name="ink"
                  aria-label={t(ink ? `ink.${ink}` : "look.ink.own")}
                  title={t(ink ? `ink.${ink}` : "look.ink.own")}
                  className={ink ? undefined : "ink-auto"}
                  style={ink ? { background: `var(--ink-${ink})` } : undefined}
                  checked={look.ink === ink}
                  onChange={() => onLook({ ink })}
                />
              ))}
              <input
                type="color"
                aria-label={t("ink.own")}
                title={t("ink.own")}
                data-on={ownInk ? "" : undefined}
                value={ownInk ?? readInk()}
                onChange={(event) => onLook({ ink: event.target.value as `#${string}` })}
              />
            </div>
          )}
        </SettingRow>
        <SettingRow label={t("look.lines")}>
          {(id) => (
            <Select labelId={id} value={look.lines} options={options("lines")} onChange={(lines) => onLook({ lines })} />
          )}
        </SettingRow>
        <SettingRow label={t("look.texture")}>
          {(id) => (
            <Select
              labelId={id}
              value={look.texture}
              options={options("texture")}
              onChange={(texture) => onLook({ texture })}
            />
          )}
        </SettingRow>
      </ul>

      <h3 className="settings-group">{t("look.reading")}</h3>
      <ul className="settings-list">
        <SettingRow label={t("look.font")}>
          {(id) => (
            <Select labelId={id} value={look.font} options={options("font")} onChange={(font) => onLook({ font })} />
          )}
        </SettingRow>
        <SettingRow label={t("look.spacing")}>
          {(id) => (
            <Segments
              labelId={id}
              value={look.spacing}
              options={(["tight", "normal", "loose"] as const).map((value) => ({ value, label: t(`look.spacing.${value}`) }))}
              onChange={(spacing) => onLook({ spacing })}
            />
          )}
        </SettingRow>
        <SettingRow label={t("look.width")}>
          {(id) => (
            <Segments
              labelId={id}
              value={look.width}
              options={(["narrow", "normal", "wide"] as const).map((value) => ({ value, label: t(`look.width.${value}`) }))}
              onChange={(width) => onLook({ width })}
            />
          )}
        </SettingRow>
        <SettingRow label={t("look.compact")} help={t("look.compact.help")}>
          {(id) => <Switch labelId={id} on={look.compact} onChange={(compact) => onLook({ compact })} />}
        </SettingRow>
      </ul>

      <h3 className="settings-group">{t("look.moving")}</h3>
      <ul className="settings-list">
        <SettingRow label={t("look.motion")} help={t("look.motion.help")}>
          {(id) => <Switch labelId={id} on={look.motion} onChange={(motion) => onLook({ motion })} />}
        </SettingRow>
        <SettingRow label={t("look.intro")} help={t("look.intro.help")}>
          {(id) => (
            <>
              <button type="button" className="button" aria-describedby={id} disabled={!look.motion} onClick={onIntro}>
                {t("settings.show")}
              </button>
              <Switch labelId={id} on={look.intro} onChange={(intro) => onLook({ intro })} />
            </>
          )}
        </SettingRow>
        <SettingRow label={t("look.buddy")} help={t("look.buddy.help")}>
          {(id) => <Switch labelId={id} on={look.buddy} onChange={(buddy) => onLook({ buddy })} />}
        </SettingRow>
        {onEverywhere && (
          <SettingRow label={t("own.look")} help={t("own.look.help")}>
            {(id) => (
              <button type="button" className="button" aria-describedby={id} onClick={onEverywhere}>
                {t("own.look.action")}
              </button>
            )}
          </SettingRow>
        )}
        <SettingRow label={t("look.reset")}>
          {(id) => (
            <button type="button" className="button" aria-describedby={id} onClick={onReset}>
              {t("look.reset.action")}
            </button>
          )}
        </SettingRow>
      </ul>
    </>
  );
}

/** Renk seçici, ekrandaki mürekkeple açılır. */
const readInk = () => getComputedStyle(document.documentElement).getPropertyValue("--ink").trim();

export const SIZES = ["small", "normal", "large", "huge"] as const;
