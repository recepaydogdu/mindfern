import { useRef } from "react";
import { type Language, type MessageKey, useTranslate } from "../i18n";
import { Duo, type DuoHandle } from "../mascot/Duo";
import { type Moment, pickTalk } from "../mascot/lines";
import { castOf, MASCOT_CHOICES, type MascotArea, type MascotSettings } from "../mascot/settings";
import { useDevice } from "../shell/device";
import { Segments, SettingRow, Switch } from "../ui/Controls";

export const MASCOT_KEYS: MessageKey[] = ["mascots.show", "mascots.who", "mascots.motion", "mascots.talk", "mascots.night", "mascots.search"];
/** Azdan çoğa. */
const TALKS = ["never", "seldom", "often"] as const;

export interface MascotsProps {
  settings: MascotSettings;
  /** Açık çalışma alanının türü: kıyafet ve sözler. */
  area?: MascotArea;
  language: Language;
  /** Görünüm'deki "Canlandırmalar" açık mı? */
  moving: boolean;
  onChange: (change: Partial<MascotSettings>) => void;
}

/** Ayarlar > Potto ve Ferni. Üstteki sahne seçilenleri hemen gösterir. */
export function Mascots({ settings, area, language, moving, onChange }: MascotsProps) {
  const t = useTranslate();
  const { narrow } = useDevice();
  const duo = useRef<DuoHandle>(null);
  const cast = castOf(settings);
  const say = (moment: Moment, who?: (typeof cast)[number]) => duo.current?.say(pickTalk(moment, language, cast, who, area));
  return (
    <>
      <p className="calendar-note">{t("mascots.about")}</p>
      {settings.show && (
        <div className="mascot-stage" onPointerMove={(event) => duo.current?.look(event.clientX, event.clientY)}>
          <Duo ref={duo} cast={cast} area={area} motion={settings.motion} moving={moving} onPoke={(who) => say("click", who)} />
        </div>
      )}
      <ul className="settings-list">
        <SettingRow label={t("mascots.show")} help={t(narrow ? "mascots.show.helpNarrow" : "mascots.show.help")}>
          {(id) => <Switch labelId={id} on={settings.show} onChange={(show) => onChange({ show })} />}
        </SettingRow>
        {settings.show && (
          <>
            <SettingRow label={t("mascots.who")}>
              {(id) => <Segments labelId={id} value={settings.who} options={MASCOT_CHOICES.who.map((value) => ({ value, label: t(`mascots.who.${value}`) }))} onChange={(who) => onChange({ who })} />}
            </SettingRow>
            <SettingRow label={t("mascots.motion")} help={t(moving ? "mascots.motion.help" : "mascots.motion.off")}>
              {(id) => (
                <Segments
                  labelId={id}
                  value={settings.motion}
                  options={MASCOT_CHOICES.motion.map((value) => ({ value, label: t(`mascots.motion.${value}`) }))}
                  onChange={(motion) => {
                    onChange({ motion });
                    if (motion === "lively") for (const who of cast) duo.current?.act(who, "glad");
                  }}
                />
              )}
            </SettingRow>
            <SettingRow label={t("mascots.talk")} help={t(`mascots.talk.${settings.talk}.help`)}>
              {(id) => (
                <Segments
                  labelId={id}
                  value={settings.talk}
                  options={TALKS.map((value) => ({ value, label: t(`mascots.talk.${value}`) }))}
                  onChange={(talk) => {
                    onChange({ talk });
                    say(talk === "never" ? "mute" : "idle");
                  }}
                />
              )}
            </SettingRow>
            {settings.talk !== "never" && (
              <SettingRow label={t("mascots.night")} help={t("mascots.night.help")}>
                {(id) => (
                  <Switch
                    labelId={id}
                    on={settings.night}
                    onChange={(night) => {
                      onChange({ night });
                      if (night) say("night");
                    }}
                  />
                )}
              </SettingRow>
            )}
            <SettingRow label={t("mascots.search")} help={t("mascots.search.help")}>
              {(id) => (
                <Switch
                  labelId={id}
                  on={settings.search}
                  onChange={(search) => {
                    onChange({ search });
                    if (search) say("open");
                  }}
                />
              )}
            </SettingRow>
          </>
        )}
      </ul>
    </>
  );
}
