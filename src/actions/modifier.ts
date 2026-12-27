import { WEB, WINDOWS } from "../shell/abilities";

/** Kurulan uygulama Mac'te ve Windows'ta; tarayıcı her bilgisayarda açılabilir. */
export const MAC = (!WEB && !WINDOWS) || (WEB && /Mac|iPhone|iPad/.test(navigator.platform));

type Held = { metaKey: boolean; ctrlKey: boolean; getModifierState?: (key: never) => boolean };
/** Windows'ta AltGr, Ctrl basılıymış gibi görünür; Türkçe klavyede @ ve # böyle yazılır. */
const altGr = (event: Held) => !MAC && event.getModifierState?.("AltGraph" as never) === true;

/** Komut tuşu: Mac'te ⌘, öbürlerinde Ctrl. */
export const mainKey = (event: Held) => (MAC ? event.metaKey : event.ctrlKey && !altGr(event));
/** Öbür tuş: Mac'te ⌃, öbürlerinde Windows tuşu. */
export const otherKey = (event: Held) => (MAC ? event.ctrlKey : event.metaKey);
/** İkisinden biri basılı mı? İki parmakla yakınlaştırma da tekerleğe Ctrl basılı olarak gelir. */
export const commandKey = (event: Held) => event.metaKey || (event.ctrlKey && !altGr(event));

const NAMES: Record<string, string> = { "⌃": "Win+", "⌥": "Alt+", "⇧": "Shift+", "⌘": "Ctrl+" };
/** Mac işaretleriyle yazılmış kısayolu bu bilgisayardaki adıyla verir: ⇧⌘X, öbürlerinde Ctrl+Shift+X. */
export const keyText = (keys: string) =>
  MAC ? keys : keys.replace(/[⌃⌥⇧⌘]+/g, (held) => [..."⌘⌃⌥⇧"].filter((each) => held.includes(each)).map((each) => NAMES[each]).join(""));
