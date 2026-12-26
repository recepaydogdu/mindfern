import { US_KEYMAP } from "../actions/keys";
import { mainKey, otherKey } from "../actions/modifier";
import { never, only } from "../store/absent";
import { leave, wouldLose } from "../store/backend.web";
import type { system as desktop } from "./system";

type System = typeof desktop;
type Command = { id: string; enabled: boolean; shortcut: { key: string; code: string; cmd: boolean; ctrl: boolean; alt: boolean; shift: boolean } | null };

/** Tarayıcıda uygulamanın menüsü yoktur; menüdeki kısayollar burada dinlenir. */
let commands: Command[] = [];
const listeners = new Set<(id: string) => void>();

function pressed(event: KeyboardEvent) {
  if (event.isComposing) return;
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

const listenKeys = () => addEventListener("keydown", pressed, true);

/** Web sürümünün penceresi: `system.ts` ile aynı işler, tarayıcının verdiği kadar. */
export const system: System = only<System>({
  label: () => "main",
  keymap: async () => {
    const { keyboard } = navigator as { keyboard?: { getLayoutMap: () => Promise<Iterable<[string, string]>> } };
    const layout = await keyboard?.getLayoutMap().catch(() => undefined);
    return layout ? Object.fromEntries(layout) : US_KEYMAP;
  },
  setMenu: async (menus) => {
    commands = menus.flatMap(({ items }) => items.filter(({ type }) => type === "command")) as Command[];
  },
  onMenu: async (run) => {
    if (!listeners.size) listenKeys();
    listeners.add(run);
    return () => {
      listeners.delete(run);
      if (!listeners.size) removeEventListener("keydown", pressed, true);
    };
  },
  onCloseRequested: async (save) => {
    // Önce ekrandaki yazılar sıraya girer, sonra bekleyenlerin hepsi saklanır ve gönderilir.
    const away = () => {
      save();
      leave();
    };
    const hidden = () => document.visibilityState === "hidden" && away();
    const leaving = (event: BeforeUnloadEvent) => {
      save();
      // Tarayıcı saklayamadıysa "ayrılmak istiyor musun" diye sorar.
      if (wouldLose()) event.preventDefault();
    };
    document.addEventListener("visibilitychange", hidden);
    addEventListener("pagehide", away);
    addEventListener("beforeunload", leaving);
    return () => {
      document.removeEventListener("visibilitychange", hidden);
      removeEventListener("pagehide", away);
      removeEventListener("beforeunload", leaving);
    };
  },
  showWindow: async () => {},
  hideWindow: async () => {},
  stay: async () => {},
  edit: async (action) => {
    if (action !== "paste") return void document.execCommand(action);
    // Tarayıcı menüden yapıştırmaya izin vermez; panodaki yazı okunup odaktaki yere verilir.
    const data = new DataTransfer();
    data.setData("text/plain", await navigator.clipboard.readText());
    document.activeElement?.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  },
  openUrl: async (url) => {
    // Rust tarafıyla aynı kural: yazıdaki bir bağlantı sayfada kod çalıştıramaz.
    if (!/^(https?|mailto|tel):/i.test(url)) throw { kind: "invalid", message: "bu adres açılamaz" };
    if (!/^http/i.test(url)) location.href = url;
    else window.open(url, "_blank", "noopener,noreferrer");
  },
  fullscreen: async (on) => {
    if (on === true && !document.fullscreenElement) await document.documentElement.requestFullscreen();
    if (on === false && document.fullscreenElement) await document.exitFullscreen();
    return !!document.fullscreenElement;
  },
  quickKey: async () => {},
  emit: async () => {},
  listen: never,
  setZoom: async () => {},
  updates: only<System["updates"]>({ check: async () => null }),
  notices: only<System["notices"]>({ allowed: async () => "unsupported", answers: async () => [], onAnswer: never }),
  login: only<System["login"]>({ state: async () => "unsupported" }),
  place: only<System["place"]>({ onProgress: never }),
  mcp: only<System["mcp"]>({ calls: async () => [], onCall: never, publish: async () => {}, apps: async () => [] }),
});
