import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Keymap } from "../actions/keys";
import type { menuSpec } from "../actions/menu";
import type { QuickEvents } from "../home/quickLink";

/** Pencere, menü ve klavye için sistemden istenenler. */
export const system = {
  keymap: () => invoke<Keymap>("keymap"),
  setMenu: (menus: ReturnType<typeof menuSpec>) => invoke<void>("set_menu", { menus }),
  onMenu: (run: (id: string) => void) => listen<string>("menu", (event) => run(event.payload)),
  onCloseRequested: (run: () => void) => listen("tauri://close-requested", run),
  showWindow: () => invoke<void>("window_show"),
  hideWindow: () => invoke<void>("window_hide"),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  /** Değer verilmezse yalnız şu anki hâli söyler. */
  fullscreen: (on?: boolean) => invoke<boolean>("window_fullscreen", { on: on ?? null }),
  quit: () => invoke<void>("quit"),
  /** Her yerden çalışan hızlı not tuşu; `null` kaldırır. */
  quickKey: (shortcut: string | null) => invoke<void>("quick_key", { shortcut }),
  quickToggle: () => invoke<void>("quick_toggle"),
  quickHide: () => invoke<void>("quick_hide"),
  emit: <Name extends keyof QuickEvents>(to: "main" | "quick", name: Name, value: QuickEvents[Name]) => emitTo(to, name, value),
  listen: <Name extends keyof QuickEvents>(name: Name, run: (value: QuickEvents[Name]) => void) => listen<QuickEvents[Name]>(name, (event) => run(event.payload)),
  setZoom: (factor: number) => getCurrentWebview().setZoom(factor),
};
