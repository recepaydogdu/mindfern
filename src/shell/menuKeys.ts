import type { menuSpec } from "../actions/menu";
import { mainKey, otherKey } from "../actions/modifier";

type Command = { id: string; enabled: boolean; shortcut: { key: string; code: string; cmd: boolean; ctrl: boolean; alt: boolean; shift: boolean } | null };

/** Tarayıcıda ve Windows'ta menü çubuğu yoktur; menüdeki kısayollar sayfada dinlenir. */
let commands: Command[] = [];
const listeners = new Set<(id: string) => void>();

function pressed(event: KeyboardEvent) {
  // Kabuk ⌃Tab'ı kendi de dinler; tuşu hangisi önce aldıysa öbürü karışmaz.
  if (event.isComposing || event.defaultPrevented) return;
  const [cmd, ctrl, key] = [mainKey(event), otherKey(event), event.key.toLowerCase()];
  if (!cmd && !ctrl) return;
  const held = commands.filter(({ shortcut: each }) => each && each.cmd === cmd && each.ctrl === ctrl && each.alt === event.altKey && each.shift === event.shiftKey);
  // Önce harfe bakılır. Safari ve Firefox klavye düzenini söylemez; harf tutmazsa tuşun yerine bakılır.
  const found = held.find(({ shortcut }) => shortcut!.key === key) ?? held.find(({ shortcut }) => shortcut!.code === event.code);
  if (!found) return;
  event.preventDefault();
  event.stopPropagation();
  if (found.enabled) for (const run of [...listeners]) run(found.id);
}

/** Menüden seçilmiş gibi; listede olmayan ya da kapalı duran komut çalışmaz. */
export function runMenu(id: string) {
  if (commands.some((each) => each.id === id && each.enabled)) for (const run of [...listeners]) run(id);
}

export function setMenuKeys(menus: ReturnType<typeof menuSpec>) {
  commands = menus.flatMap(({ items }) => items.filter(({ type }) => type === "command")) as Command[];
}

export function onMenuKey(run: (id: string) => void) {
  if (!listeners.size) addEventListener("keydown", pressed, true);
  listeners.add(run);
  return () => {
    listeners.delete(run);
    if (!listeners.size) removeEventListener("keydown", pressed, true);
  };
}
