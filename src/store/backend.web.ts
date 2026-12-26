import { never, only } from "./absent";
import type { backend as desktop } from "./backend";
import type { FileInfo, Json, Op, Snapshot } from "./types";
import { zipOf } from "./zip";

type Backend = typeof desktop;

export const MAX_FILE_SIZE = 25 * 1024 * 1024;
export const fileUrl = (id: string) => `/api/file/${encodeURIComponent(id)}`;

/** Tarayıcı, sayfa kapanırken süren isteklerin toplam 64 KB'ını tamamlar. */
const LAST_BREATH = 60_000;
let light = 0;
/** Sayfa kapanırsa yarıda kalacak kayıtlar. */
let heavy = 0;
let failed = false;
/** Sayfa şimdi kapanırsa yazılan bir şey kaybolur mu? */
export const wouldLose = () => heavy > 0 || failed;

export const isSaving = () => light + heavy > 0;

async function post<T>(path: string, body: object, keepalive = false): Promise<T> {
  const answer = await fetch(`/api/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), keepalive });
  // Sunucu yerine başka bir şey yanıt verdiyse gövde okunamaz; o da kayıt hatasıdır.
  const said = (await answer.json()) as T;
  if (!answer.ok) throw said;
  return said;
}

async function apply(ops: Op[]): Promise<void> {
  // Türkçe harfler iki bayttır; uzunluk harfle değil baytla ölçülür.
  const size = new Blob([JSON.stringify(ops)]).size;
  const kept = light + size < LAST_BREATH;
  if (kept) light += size;
  else heavy++;
  try {
    await post("apply", { ops }, kept);
    failed = false;
  } catch (error) {
    failed = (error as { kind?: unknown }).kind !== "invalid";
    throw error;
  } finally {
    if (kept) light -= size;
    else heavy--;
  }
}

/** Dosyayı tarayıcının indirme yoluyla verir. */
function download(name: string, file: Blob): string {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  // Safari adresi tıklamadan biraz sonra okur.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return name;
}

/** Sayfayı görünmeyen bir çerçevede açıp tarayıcının yazdırma penceresini gösterir. */
function print(html: string): Promise<null> {
  const frame = document.createElement("iframe");
  frame.style.cssText = "position:fixed;inset-inline-start:-9999px;width:210mm;height:297mm;border:0";
  frame.setAttribute("aria-hidden", "true");
  // Yazdırılan sayfada kod çalışmaz.
  frame.setAttribute("sandbox", "allow-same-origin allow-modals");
  frame.srcdoc = html;
  return new Promise((done, reject) => {
    frame.onload = () => {
      const paper = frame.contentWindow!;
      paper.addEventListener("afterprint", () => setTimeout(() => frame.remove(), 1000));
      try {
        paper.focus();
        paper.print();
        done(null);
      } catch (error) {
        frame.remove();
        reject(error);
      }
    };
    document.body.append(frame);
  });
}

/**
 * Web sürümünün deposu: `backend.ts` ile aynı işler, sunucuya sorularak. `npm run web:build` onun yerine bunu koyar.
 * Boş yanıt verenler ekran açılırken kendiliğinden sorulanlardır; sunucudaki karşılıkları sonra yazılacak.
 */
export const backend: Backend = only<Backend>({
  open: () => post<Snapshot>("open", {}),
  apply,
  content: (id) => post<Json>("content", { id }),
  // Paket 2-2'de sunucuya bağlanacaklar.
  search: async () => [],
  pageStart: async () => [],
  linksTo: async () => [],
  mentionsOf: async () => [],
  graph: async () => [],
  openTasks: async () => [],
  recentNotes: async () => [],
  notes: async () => [],
  versions: async () => [],
  clean: async () => {},
  backUp: async () => false,
  backups: async () => [],
  exportText: async (name, text) => download(name, new Blob([text], { type: "text/plain" })),
  exportZip: async (name, texts) => {
    const encode = new TextEncoder();
    return download(name, zipOf(texts.map(({ path, text, base64 }) => ({ path, bytes: base64 ? Uint8Array.from(atob(text), (char) => char.charCodeAt(0)) : encode.encode(text) }))));
  },
  print,
  spaces: only<Backend["spaces"]>({}),
  mirror: only<Backend["mirror"]>({ load: async () => null, addFile: (file): Promise<FileInfo> => backend.addFile(file) }),
  voice: only<Backend["voice"]>({ left: async () => null }),
  speech: only<Backend["speech"]>({ model: async () => ({ ready: false, loading: false, size: 0 }), onLoad: never, onPart: never }),
  meaning: only<Backend["meaning"]>({ state: async () => ({ ready: false, size: 0, preparing: null, problem: null }), onLoad: never, onPrepare: never }),
  assistant: only<Backend["assistant"]>({ sizes: async () => [], chats: async () => [], hasKey: async () => false, onLoad: never }),
  plugs: only<Backend["plugs"]>({}),
});
