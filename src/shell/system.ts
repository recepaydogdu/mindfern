import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type { Keymap } from "../actions/keys";
import type { menuSpec } from "../actions/menu";

/** Pencere, menü ve klavye için sistemden istenenler. */
export const system = {
  keymap: () => invoke<Keymap>("keymap"),
  setMenu: (menus: ReturnType<typeof menuSpec>) => invoke<void>("set_menu", { menus }),
  onMenu: (run: (id: string) => void) => listen<string>("menu", (event) => run(event.payload)),
  onCloseRequested: (run: () => void) => listen("tauri://close-requested", run),
  showWindow: () => invoke<void>("window_show"),
  hideWindow: () => invoke<void>("window_hide"),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  quit: () => invoke<void>("quit"),
  setZoom: (factor: number) => getCurrentWebview().setZoom(factor),
};
