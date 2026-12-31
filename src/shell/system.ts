import { Channel, invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import type { Keymap } from "../actions/keys";
import type { menuSpec } from "../actions/menu";
import type { QuickEvents } from "../home/quickLink";
import type { Language } from "../i18n";
import type { Answer, Call } from "../mcp/gate";
import type { Allowed, Notice } from "../reminders/plan";
import type { Area } from "../sample/area";
import type { PlaceFit, PlaceInfo } from "../store/backend";
import { WINDOWS } from "./abilities";
import { onMenuKey, setMenuKeys } from "./menuKeys";

/** Notlara bağlanabilen uygulama. */
export interface AppLink {
  id: string;
  name: string;
  installed: boolean;
  /** `stale`: kayıt var ama Mindfern'in eski yerini gösteriyor. `broken`: ayar dosyası okunamıyor. */
  status: "off" | "on" | "stale" | "broken";
  /** Kaydın yazıldığı ayar dosyası; Claude masaüstünde boştur, orada uzantı kurulur. */
  file: string | null;
  download: string;
}
export type LoginState = "on" | "off" | "waiting" | "unsupported";

/** Pencere, menü ve klavye için sistemden istenenler. */
export const system = {
  /** Asıl pencere `main`, hızlı not penceresi `quick`. */
  label: () => getCurrentWebviewWindow().label,
  keymap: () => invoke<Keymap>("keymap"),
  setMenu: (menus: ReturnType<typeof menuSpec>) => {
    if (WINDOWS) setMenuKeys(menus);
    return invoke<void>("set_menu", { menus });
  },
  onMenu: async (run: (id: string) => void) => {
    const stop = await listen<string>("menu", (event) => run(event.payload));
    if (!WINDOWS) return stop;
    const stopKeys = onMenuKey(run);
    return () => {
      stop();
      stopKeys();
    };
  },
  onCloseRequested: (run: () => void) => listen("tauri://close-requested", run),
  showWindow: () => invoke<void>("window_show"),
  hideWindow: () => invoke<void>("window_hide"),
  /** Menüden kes, kopyala, yapıştır: klavyedeki tuşla aynı yoldan gider. */
  edit: (action: "cut" | "copy" | "paste") => invoke<void>("edit_action", { action }),
  openUrl: (url: string) => invoke<void>("open_url", { url }),
  /** Örnek defter: uygulamanın içinde, notlara ulaşamayan ayrı bir pencere. */
  /** `area` verilmezse İş ile açılır; tanınmayanı uygulama geri çevirir. */
  openSample: (language: Language, area?: Area) => invoke<void>("sample_open", { language, area }),
  /** Değer verilmezse yalnız şu anki hâli söyler. */
  fullscreen: (on?: boolean) => invoke<boolean>("window_fullscreen", { on: on ?? null }),
  /** `saved` yanlışsa kapanan Windows'a "kaydettim" denmez. */
  quit: (saved: boolean) => invoke<void>("quit", { saved }),
  /** Kayıt yazılamadı: dışarıdan gelen çıkış isteği geri çevrilir. */
  stay: () => invoke<void>("quit_stay"),
  /** Yeni sürüm: sorma, indirme ve kurup yeniden açma ayrı adımlardır. */
  updates: {
    check: () => invoke<{ version: string; changes: unknown } | null>("update_check"),
    load: (progress: (percent: number) => void) => {
      const channel = new Channel<number>();
      channel.onmessage = progress;
      return invoke<void>("update_load", { progress: channel });
    },
    install: () => invoke<void>("update_install"),
  },
  /** Her yerden çalışan hızlı not tuşu; `null` kaldırır. */
  quickKey: (shortcut: string | null) => invoke<void>("quick_key", { shortcut }),
  quickToggle: () => invoke<void>("quick_toggle"),
  quickHide: () => invoke<void>("quick_hide"),
  emit: <Name extends keyof QuickEvents>(to: "main" | "quick", name: Name, value: QuickEvents[Name]) => emitTo(to, name, value),
  listen: <Name extends keyof QuickEvents>(name: Name, run: (value: QuickEvents[Name]) => void) => listen<QuickEvents[Name]>(name, (event) => run(event.payload)),
  notices: {
    allowed: () => invoke<Allowed>("notice_allowed"),
    /** macOS'in izin sorusunu gösterir. */
    ask: () => invoke<Allowed>("notice_ask"),
    /** Kurulu bildirimleri listeyle eşitler; bunlar uygulama kapalıyken de gelir. Zamanı bu iki dakika arasında olan, gösteriliyor olabileceği için kaldırılmaz. */
    plan: (notices: Notice[], labels: { done: string; later: string }, since: string, until: string) => invoke<void>("notice_plan", { notices, labels, since, until }),
    show: (notice: Notice) => invoke<void>("notice_show", { notice }),
    /** Bildirimdeki düğmelere verilen, henüz alınmamış yanıtlar. */
    answers: () => invoke<{ page: string; action: string }[]>("notice_answers"),
    onAnswer: (run: () => void) => listen("notice-answer", run),
    settings: () => invoke<void>("notice_settings"),
  },
  /** Bilgisayar açılınca başlatma. */
  login: {
    state: () => invoke<LoginState>("login_state"),
    set: (on: boolean) => invoke<LoginState>("login_set", { on }),
    settings: () => invoke<void>("login_settings"),
  },
  /** Notların durduğu klasör. */
  place: {
    info: () => invoke<PlaceInfo>("place_info"),
    reveal: () => invoke<void>("place_reveal"),
    /** Sistemin klasör penceresi; vazgeçilirse boş döner. */
    choose: (action: string) => invoke<string | null>("place_choose", { action }),
    /** `null` asıl klasördür. */
    check: (chosen: string | null) => invoke<{ path: string; fit: PlaceFit }>("place_check", { chosen }),
    move: (chosen: string | null) => invoke<boolean>("place_move", { chosen }),
    onProgress: (run: (percent: number) => void) => listen<number>("place-progress", (event) => run(event.payload)),
  },
  /** Claude gibi uygulamaların notlara ulaştığı yerel kapı. */
  mcp: {
    /** Bekleyen istekleri verir ve listeden çıkarır. */
    calls: () => invoke<Call[]>("mcp_calls"),
    onCall: (run: () => void) => listen("mcp-call", run),
    answer: (id: number, answer: Answer) => invoke<void>("mcp_answer", { id, answer }),
    /** Araç listesi ve izinler; Mindfern kapalıyken de okunur. */
    publish: (list: object) => invoke<void>("mcp_publish", { list }),
    apps: () => invoke<AppLink[]>("connect_list"),
    connect: (id: string) => invoke<void>("connect_add", { id }),
    disconnect: (id: string) => invoke<void>("connect_remove", { id }),
    /** Seçilen dosyanın adı; vazgeçilirse boş. */
    addToFile: (action: string) => invoke<string | null>("connect_file", { action }),
    snippet: () => invoke<string>("connect_snippet"),
  },
  setZoom: (factor: number) => getCurrentWebview().setZoom(factor),
};
