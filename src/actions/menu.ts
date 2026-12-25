import type { MessageKey } from "../i18n";
import { ACTIONS, type ActionId, type Shortcuts } from "./actions";
import type { Keymap } from "./keys";

type NativeName =
  | "about"
  | "hide"
  | "hideOthers"
  | "showAll"
  | "cut"
  | "copy"
  | "paste"
  | "selectAll"
  | "minimize"
  | "maximize"
  | "fullscreen";
type Entry = ActionId | "-" | { native: NativeName; label: MessageKey };

const native = (name: NativeName): Entry => ({ native: name, label: `menu.${name}` });

const MENUS: { title: MessageKey; items: Entry[] }[] = [
  {
    title: "menu.app",
    items: [native("about"), "-", "settings", "-", native("hide"), native("hideOthers"), native("showAll"), "-", "quit"],
  },
  { title: "menu.file", items: ["newPage", "quickNote", "today", "newBoard", "newSheet", "newVoice", "newTab", "search", "-", "import", "export", "print", "-", "closeTab", "closeWindow"] },
  {
    title: "menu.edit",
    items: ["undo", "redo", "-", native("cut"), native("copy"), native("paste"), native("selectAll"), "-", "find"],
  },
  {
    title: "menu.view",
    items: [
      "toggleSidebar",
      "openBeside",
      "focusMode",
      "map",
      "assistant",
      "templates",
      "-",
      "present",
      "prompter",
      "study",
      "timer",
      "-",
      "toggleMode",
      "-",
      "back",
      "forward",
      "-",
      "actualSize",
      "zoomIn",
      "zoomOut",
      "-",
      native("fullscreen"),
    ],
  },
  { title: "menu.window", items: [native("minimize"), native("maximize"), "-", "nextTab", "previousTab"] },
];

/** Yerel menünün Rust'a gönderilen tanımı. */
export function menuSpec(
  t: (key: MessageKey) => string,
  shortcuts: Shortcuts,
  keymap: Keymap,
  enabled: (id: ActionId) => boolean,
) {
  return MENUS.map(({ title, items }) => ({
    title: t(title),
    items: items.map((item) => {
      if (item === "-") return { type: "separator" };
      if (typeof item === "object") return { type: "native", name: item.native, label: t(item.label) };
      const combo = shortcuts[item];
      const key = combo && keymap[combo.code]?.toLowerCase();
      return {
        type: "command",
        id: item,
        label: t(ACTIONS[item].label),
        enabled: enabled(item),
        shortcut: combo && key ? { ...combo, key } : null,
      };
    }),
  }));
}
