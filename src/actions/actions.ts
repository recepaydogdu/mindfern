import type { MessageKey } from "../i18n";
import { abilities, WINDOWS } from "../shell/abilities";
import { type Combo, codeOf, isCombo, isReserved, type Keymap, sameCombo } from "./keys";
import { MAC } from "./modifier";

export type ActionId =
  | "settings"
  | "updates"
  | "quit"
  | "newPage"
  | "quickNote"
  | "today"
  | "newBoard"
  | "newSheet"
  | "newVoice"
  | "newTab"
  | "closeTab"
  | "nextTab"
  | "previousTab"
  | "openBeside"
  | "focusMode"
  | "map"
  | "assistant"
  | "templates"
  | "meet"
  | "import"
  | "export"
  | "print"
  | "present"
  | "prompter"
  | "study"
  | "timer"
  | "search"
  | "closeWindow"
  | "undo"
  | "redo"
  | "find"
  | "toggleSidebar"
  | "toggleMode"
  | "back"
  | "forward"
  | "actualSize"
  | "zoomIn"
  | "zoomOut";

/** Öntanımlı tuş: önce harfiyle, klavyede o harf yoksa ABD düzenindeki yeriyle aranır. */
type Preset = { char?: string; code?: string; cmd?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean };

interface Action {
  label: MessageKey;
  keys: Preset[];
  /** Sistem alışkanlığı olduğu için değiştirilemez. */
  fixed?: boolean;
}

/** Sekme değiştirme Mac'te ⌃, Windows'ta Ctrl iledir. */
const OTHER = MAC ? { cmd: false, ctrl: true } : {};

export const ACTIONS: Record<ActionId, Action> = {
  settings: { label: "action.settings", keys: [{ char: "," }] },
  updates: { label: "action.updates", keys: [] },
  quit: { label: "action.quit", keys: [{ char: "q" }], fixed: true },
  newPage: { label: "action.newPage", keys: [{ char: "n" }] },
  // Başka uygulamadayken de çalışır.
  quickNote: { label: "action.quickNote", keys: [WINDOWS ? { char: "n", cmd: false, ctrl: true, shift: true } : { char: "n", alt: true }] },
  today: { label: "action.today", keys: [{ char: "d" }] },
  newBoard: { label: "action.newBoard", keys: [{ char: "b", shift: true }] },
  newSheet: { label: "action.newSheet", keys: [{ char: "e", shift: true }] },
  newTab: { label: "action.newTab", keys: [{ char: "t" }] },
  closeTab: { label: "action.closeTab", keys: [{ char: "w" }] },
  nextTab: { label: "action.nextTab", keys: [{ code: "Tab", ...OTHER }] },
  previousTab: { label: "action.previousTab", keys: [{ code: "Tab", ...OTHER, shift: true }] },
  openBeside: { label: "action.openBeside", keys: [{ char: "\\", shift: true }, { code: "Backslash", shift: true }] },
  map: { label: "action.map", keys: [{ char: "g", shift: true }] },
  assistant: { label: "action.assistant", keys: [{ char: "j" }] },
  templates: { label: "action.templates", keys: [{ char: "n", shift: true }] },
  print: { label: "action.print", keys: [{ char: "p" }] },
  present: { label: "action.present", keys: [{ char: "p", shift: true }] },
  // Tuşu yok; isteyen ayarlardan verir.
  meet: { label: "meet.label", keys: [] },
  import: { label: "action.import", keys: [] },
  export: { label: "action.export", keys: [] },
  prompter: { label: "action.prompter", keys: [] },
  study: { label: "action.study", keys: [] },
  newVoice: { label: "action.newVoice", keys: [] },
  timer: { label: "action.timer", keys: [] },
  focusMode: { label: "action.focusMode", keys: [{ char: "." }] },
  search: { label: "action.search", keys: [{ char: "k" }] },
  closeWindow: { label: "action.closeWindow", keys: [{ char: "w", shift: true }] },
  undo: { label: "action.undo", keys: [{ char: "z" }], fixed: true },
  redo: { label: "action.redo", keys: [{ char: "z", shift: true }], fixed: true },
  find: { label: "action.find", keys: [{ char: "f" }] },
  // Türkçe klavyede \ tuşunun yerinde virgül var; o da ayarların tuşu.
  toggleSidebar: { label: "action.toggleSidebar", keys: [{ char: "\\" }, { code: "Backslash" }, WINDOWS ? { char: "s", shift: true } : { char: "s", ctrl: true }] },
  toggleMode: { label: "action.toggleMode", keys: [{ char: "l", shift: true }] },
  back: { label: "action.back", keys: [{ char: "[" }, { code: "BracketLeft" }] },
  forward: { label: "action.forward", keys: [{ char: "]" }, { code: "BracketRight" }] },
  actualSize: { label: "action.actualSize", keys: [{ char: "0" }] },
  zoomIn: { label: "action.zoomIn", keys: [{ char: "=" }, { char: "+" }, { code: "Equal" }, { code: "Minus" }] },
  zoomOut: { label: "action.zoomOut", keys: [{ char: "-" }, { code: "Minus" }] },
};

/** Bu komut hangi özelliğe bağlı? Yazılmayanlar her sürümde vardır. */
const NEEDS: Partial<Record<ActionId, keyof typeof abilities>> = {
  quit: "window", closeWindow: "ownWindow", updates: "updates", quickNote: "quickNote", newVoice: "voice", assistant: "assistant",
  actualSize: "zoom", zoomIn: "zoom", zoomOut: "zoom", print: "print",
};
export const isOffered = (id: ActionId) => !NEEDS[id] || abilities[NEEDS[id]];
export const ACTION_IDS = (Object.keys(ACTIONS) as ActionId[]).filter(isOffered);

export type Shortcuts = Record<ActionId, Combo | null>;
/** Kullanıcının değiştirdikleri; `null` kısayolun kaldırıldığını söyler. */
export type Overrides = Partial<Record<ActionId, Combo | null>>;

export function readOverrides(value: unknown): Overrides {
  if (typeof value !== "object" || value === null) return {};
  return Object.fromEntries(
    Object.entries(value).filter(
      ([id, combo]) => id in ACTIONS && !ACTIONS[id as ActionId].fixed && (combo === null || isCombo(combo)),
    ),
  );
}

/** Her komutun bu klavyedeki tuşunu bulur. Aynı tuş hiçbir zaman iki komuta verilmez. */
export function resolveShortcuts(keymap: Keymap, overrides: Overrides): Shortcuts {
  const result = {} as Shortcuts;
  const free = (combo: Combo, id: ActionId) =>
    (ACTIONS[id].fixed || !isReserved(combo, keymap)) &&
    !ACTION_IDS.some((other) => result[other] && sameCombo(result[other], combo));

  for (const id of ACTION_IDS) {
    const own = overrides[id];
    if (own !== undefined) result[id] = own && free(own, id) ? own : null;
  }
  // Harfi bulunan tuşlar önce yerleşir; kalanlar boş yerlere bakar.
  for (const byChar of [true, false]) {
    for (const id of ACTION_IDS) {
      if (result[id] !== undefined) continue;
      for (const { char, code = char && codeOf(char, keymap), ...mods } of ACTIONS[id].keys) {
        if (!code || (byChar && !char)) continue;
        const combo = { code, cmd: true, ctrl: false, alt: false, shift: false, ...mods };
        if (free(combo, id)) {
          result[id] = combo;
          break;
        }
        if (byChar) break;
      }
      if (!byChar) result[id] ??= null;
    }
  }
  return result;
}
