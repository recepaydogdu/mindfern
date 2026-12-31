import { US_KEYMAP } from "../actions/keys";
import { closeSample, inApp, sampleAddress } from "../sample/tryOut";
import { never, only } from "../store/absent";
import { leave, wouldLose } from "../store/backend.web";
import { onMenuKey, setMenuKeys } from "./menuKeys";
import type { system as desktop } from "./system";

type System = typeof desktop;

/** Basılan bildirimlerin açacağı sayfalar; service worker söyler. */
const opened: { page: string; action: string }[] = [];
const onOpened = new Set<() => void>();
navigator.serviceWorker?.addEventListener("message", ({ data }: MessageEvent) => {
  const { space, page } = (data as { open?: { space?: unknown; page?: unknown } } | null)?.open ?? {};
  if (typeof space !== "string" || typeof page !== "string") return;
  opened.push({ page: `${space}/${page}`, action: "open" });
  for (const run of onOpened) run();
});

/** Web sürümünün penceresi: `system.ts` ile aynı işler, tarayıcının verdiği kadar. */
export const system: System = only<System>({
  label: () => "main",
  keymap: async () => {
    const { keyboard } = navigator as { keyboard?: { getLayoutMap: () => Promise<Iterable<[string, string]>> } };
    const layout = await keyboard?.getLayoutMap().catch(() => undefined);
    return layout ? Object.fromEntries(layout) : US_KEYMAP;
  },
  setMenu: async (menus) => setMenuKeys(menus),
  onMenu: async (run) => onMenuKey(run),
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
  hideWindow: async () => {
    if (inApp()) closeSample();
  },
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
  openSample: async (language, area) => void window.open(sampleAddress(language, area), "_blank", "noopener,noreferrer"),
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
  notices: only<System["notices"]>({
    allowed: async () => "unsupported", 
    answers: async () => opened.splice(0),
    onAnswer: async (run) => {
      onOpened.add(run);
      return () => void onOpened.delete(run);
    },
  }),
  login: only<System["login"]>({ state: async () => "unsupported" }),
  place: only<System["place"]>({ onProgress: never }),
  mcp: only<System["mcp"]>({ calls: async () => [], onCall: never, publish: async () => {}, apps: async () => [] }),
});
