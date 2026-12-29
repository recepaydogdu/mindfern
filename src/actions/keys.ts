import { abilities, WINDOWS } from "../shell/abilities";
import { keyText } from "./modifier";

/** Tuşun yeri (`code`) ve yanında basılanlar. Harf, klavye düzeninden bulunur. */
export interface Combo {
  code: string;
  cmd: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

/** Tuş yeri → bu klavyede ⌘ basılıyken verdiği harf. */
export type Keymap = Readonly<Record<string, string>>;

const US_ROWS: Record<string, string> = {
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
};
for (const letter of "abcdefghijklmnopqrstuvwxyz") US_ROWS[`Key${letter.toUpperCase()}`] = letter;
US_ROWS.Tab = "\t";
for (const digit of "0123456789") US_ROWS[`Digit${digit}`] = digit;

export const US_KEYMAP: Keymap = US_ROWS;

export function codeOf(char: string, keymap: Keymap): string | undefined {
  return Object.keys(keymap).find((code) => keymap[code]!.toLowerCase() === char);
}

export const sameCombo = (a: Combo, b: Combo) =>
  a.code === b.code && a.cmd === b.cmd && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift;

export function formatCombo(combo: Combo, keymap: Keymap, language: string): string {
  const key = combo.code === "Tab" ? "⇥" : (keymap[combo.code] ?? combo.code).toLocaleUpperCase(language);
  return keyText(`${combo.ctrl ? "⌃" : ""}${combo.alt ? "⌥" : ""}${combo.shift ? "⇧" : ""}${combo.cmd ? "⌘" : ""}${key}`);
}

export function isCombo(value: unknown): value is Combo {
  const combo = value as Partial<Combo> | null;
  return typeof combo === "object" && typeof combo?.code === "string" && typeof combo.cmd === "boolean";
}

/** Tarayıcının sayfaya hiç vermediği tuşlar: yeni pencere, yeni sekme, kapatma, sekme değiştirme. */
const taken = ({ code, ctrl, alt }: Combo, key: string) => code === "Tab" || (!ctrl && !alt && "ntw".includes(key));

/** macOS'in veya metin alanlarının kullandığı, başka işe verilemeyen tuşlar. */
export function isReserved(combo: Combo, keymap: Keymap): boolean {
  const key = (keymap[combo.code] ?? "").toLowerCase();
  const { cmd, ctrl, alt, shift } = combo;
  if (!abilities.window && !key) return true;
  if (!abilities.ownWindow && taken(combo, key)) return true;
  if (!cmd) return !ctrl;
  // Windows'ta AltGr ile yazılan işaretler Ctrl+Alt gibi gelir; kısayol onların yerini alamaz.
  if (WINDOWS && alt) return true;
  if (ctrl) return !alt && !shift && "fq".includes(key);
  if (alt) return !shift && "hd".includes(key);
  if (shift) return "345zq/".includes(key);
  return "qhmcvxaz`".includes(key);
}
