import type { PartlyRestored } from "./backup-parts";
import { WINDOWS } from "../shell/abilities";
import { printInFrame } from "./paper";
import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { type CloudNews, CloudSync, type Fresh, type Links, type LinkStatus } from "./cloud";
import type { Push } from "../reminders/push";
import type { Shares } from "../share/shares";
import type { Sync } from "./sync";
import type { ChatRecord, FileInfo, Hit, Json, Mention, Narrow, Note, Op, OpenTask, RecentNote, Snapshot, Space, SpaceList, Version, What } from "./types";
import type { Io } from "./workspace";

/** `base64` verilirse parça yazı değil, onun açılmış hâlidir. */
export type TextFile = { path: string; text: string; base64?: boolean };
export type Attachment = { path: string; id: string };
/** Geri gelen sayfalar, eski hâli geçmişine eklenenler ve gelmeyen ekler. `full`: ekler, web'de dosya yeri dolduğu için gelmedi. */
/** `full`: ek yeri doldu. `filesUntil`: eklerin kalanı bu andan sonra yüklenebilir. `left`: yedeğin hepsi gelmedi. */
export type Restored = PartlyRestored & { full?: boolean; filesUntil?: number };

/** Notların klasörü ve kapladığı yer, bayt olarak. */
export type PlaceInfo = { path: string; moved: boolean; database: number; files: number; file_count: number; backups: number };
export type PlaceFit = "good" | "same" | "used" | "cloud" | "closed";

const UPLOAD_STEP = 8 * 1024 * 1024;

/** Ekrandaki notların alanı. Yazarken geri verilir; geç kalan bir kayıt başka alana gidemez. */
let shown = "";
const show = (snapshot: Snapshot) => {
  shown = snapshot.space ?? "";
  mac.start(snapshot);
  return snapshot;
};

const mac = new CloudSync({
  fresh: (space, ask) => invoke<Fresh>("cloud_fresh", { space, ...ask }),
  seen: async (id) => (await invoke<[Json, number, string] | null>("page_seen", { id })) ?? [null, 0, ""],
});
/** Web'e bağlı alanda oradan gelenleri ekrana alır; bağlı alan yokken hiçbir şey yapmaz. */
export const sync: Sync | undefined = mac as Sync | undefined;
/** Notlar okunmadan önce dinlenir: arada geleni kaçırmak, onun üstüne habersizce yazmak olurdu. */
let hearing: Promise<unknown> | undefined;
const hear = () =>
  (hearing ??= Promise.all([
    listen<{ space: string; news: CloudNews }>("cloud-news", ({ payload }) => mac.hear(payload.space, payload.news)),
    listen<LinkStatus[]>("cloud-spaces", ({ payload }) => mac.setLinked(payload.map(({ id }) => id))),
    listen<{ space: string; files: string[] }>("cloud-files", ({ payload }) => payload.space === shown && dispatchEvent(new CustomEvent(FILES_CAME, { detail: payload.files }))),
  ]).catch(() => {}));
/** Web'den inen dosyalar; ekrandaki boş yerleri dolar. */
export const FILES_CAME = "mindfern-files";
/** Web'deki hesap; Mac uygulamasında yoktur. */
export const account: Account | undefined = undefined as Account | undefined;
export interface Account {
  /** Giren hesap; bilgisayardaki deneme defterinde `null`. */
  readonly email: string | null;
  /** Bekleyen yazıları gönderip çıkar. Gönderilemezse çıkmaz ve `false` döner. */
  signOut(everywhere: boolean): Promise<boolean>;
  /** Bu tarayıcıda hesabına gönderilememiş yazı kalmış mı? */
  leftovers(): Promise<boolean>;
  /** Kalanları kalıcı siler; hepsi silindiyse `true`. */
  discard(): Promise<boolean>;
  /** Hesaba bağlı Mindfern uygulamaları. */
  devices(): Promise<Device[]>;
  /** Birini çıkarır; kalanları verir. */
  leaveDevice(id: string): Promise<Device[]>;
  /** Bütün alanları dosyalarıyla indirir; indirilene girmeyenleri söyler. */
  download(about: Everything): Promise<Downloaded>;
  /** Bu tarayıcıda, sunucuya gönderilememiş yazısı ya da dosyası olan alanlar. */
  waiting(nameOf: Everything["nameOf"]): Promise<string[]>;
  /** Hesabı ve içindeki her şeyi kalıcı siler, sonra giriş ekranına döner. */
  remove(): Promise<void>;
}
/** İndirilene girmeyenler, adlarıyla. */
export interface Downloaded {
  /** Son yazılanları daha sunucuya gitmemiş alanlar. */
  waiting: string[];
  /** Bulunamayan dosyalar. */
  missing: string[];
  /** Silinmiş, daha geri getirilebilen alanlar. */
  deleted: string[];
  /** Hesapta defter hiç açılmamış; indirilecek bir şey yok. */
  empty?: true;
}
/** İndirilen dosyanın adları ve okunur yazıları. */
export interface Everything {
  /** Uzantısız adı. */
  name: string;
  nameOf(space: Pick<Space, "id" | "name">): string;
  /** Yedekteki sayfaların Markdown'ı ve eklerin yeri. */
  readable(backup: Json): Promise<{ texts: { path: string; text: string; base64?: boolean }[]; attachments: Attachment[] }>;
  /** Birden çok alan varsa yanlarına konan açıklama. */
  note: { path: string; text: string };
}
export interface Device {
  id: string;
  name: string;
  /** Bağlandığı an. */
  made: number;
}

/** Bu Mac'in web'deki hesaba bağlılığı. Oturumun kendisi Rust tarafında kalır. */
export interface CloudState {
  state: "off" | "waiting" | "on" | "out";
  email: string | null;
  /** Beklerken tarayıcıdaki onay sayfasında da görünmesi gereken sayı. */
  code: string | null;
  problem: "declined" | "denied" | "slow" | "offline" | "chain" | "oldApp" | "left" | "other" | null;
}
export interface Cloud {
  /** Şimdiki hâlini ve sonraki her değişikliği söyler; dönen iş dinlemeyi bırakır. */
  watch(run: (state: CloudState) => void): () => void;
  /** Tarayıcıyı açar. Sonuç `watch`tan gelir. */
  connect(words: { done: string; failed: string }): Promise<unknown>;
  stop(): Promise<unknown>;
  leave(): Promise<unknown>;
  /** Oturum web'den kapatılmış mı diye sunucuya bakar. */
  check(): Promise<unknown>;
}
/** Web sürümünde yoktur: orada zaten hesapla girilir. */
export const cloud: Cloud | undefined = {
  watch: (run) => {
    let on = true;
    const tell = (state: CloudState | null) => on && state && run(state);
    // Önce dinlenir, sonra sorulur: aradaki değişiklik kaçmaz.
    const stop = listen<CloudState>("cloud-account", ({ payload }) => tell(payload));
    void stop.then(() => invoke<CloudState | null>("cloud_state")).then(tell, () => {});
    return () => {
      on = false;
      void stop.then((stop) => stop(), () => {});
    };
  },
  connect: (words) => invoke("cloud_connect", { words }),
  stop: () => invoke("cloud_stop"),
  leave: () => invoke("cloud_leave"),
  check: () => invoke("cloud_check"),
} as Cloud | undefined;

/** Uygulama kapalıyken gelen hatırlatmalar; Mac ve Windows uygulamasında bunları sistem kurar. */
export const push: Push | undefined = undefined as Push | undefined;

/** Telefonda başka uygulamadan paylaşılan yazılar; yalnız web sürümünde. */
export const shares: Shares | undefined = undefined as Shares | undefined;
/** Sayfa şimdi kapanırsa yazılan bir şey kaybolur mu? Yalnız web sürümünde sorulur. */
export const wouldLose = () => false;
/** Açılan defteri kendi alanına bağlar; yalnız örnekte, sayfa yenilenmeden alan değiştiği için gerekir. */
export const tied: (() => Io) | undefined = undefined as (() => Io) | undefined;

/** Çalışma alanlarını web'e bağlama. Web sürümünde yoktur. */
export const links: Links | undefined = {
  watch: (run) => {
    let on = true;
    const tell = (all: LinkStatus[] | null) => on && run(all ?? []);
    const stop = listen<LinkStatus[]>("cloud-spaces", ({ payload }) => tell(payload));
    void stop.then(() => invoke<LinkStatus[] | null>("cloud_spaces")).then(tell, () => {});
    return () => {
      on = false;
      void stop.then((stop) => stop(), () => {});
    };
  },
  preview: (space) => invoke("cloud_preview", { space }),
  bind: (space, name) => invoke("cloud_bind", { space, name }),
  unbind: (space, erase) => invoke("cloud_unbind", { space, erase }),
  answer: (space, erase) => invoke("cloud_answer", { space, erase }),
  retry: (space) => invoke("cloud_retry", { space }),
} as Links | undefined;

/** Rust çekirdeğinin arayüze açtığı depolama işleri. */
export const backend = {
  open: async () => {
    await hear();
    return invoke<Snapshot>("store_open").then(show);
  },
  startFresh: () => invoke<Snapshot>("store_start_fresh").then(show),
  apply: async (ops: Op[]) => {
    const sent = mac.prepare(ops);
    await invoke<void>("store_apply", { space: shown, ops: sent.ops });
    sent.done();
  },
  spaces: {
    list: () => invoke<SpaceList>("space_list"),
    /** Alanı hazır sayfalarıyla açar. `filled` yoksa sayfalar yazılmamıştır, `apply` ile ayrıca gönderilir. */
    add: async (id: string, name: string, icon: Json, ops: Op[]): Promise<SpaceList & { filled?: boolean }> => ({ ...(await invoke<SpaceList>("space_add", { id, name, icon, ops })), filled: true }),
    change: (id: string, change: { name?: string; icon?: Json }) => invoke<SpaceList>("space_change", { id, ...change }),
    /** Öbür alanı açar; ardından arayüz baştan yüklenir. */
    open: (id: string) => invoke<SpaceList>("space_open", { id }),
    /** Kapalı alanın hatırlatmalar için gereken hâli. */
    look: (id: string) => invoke<Snapshot & { tasks: OpenTask[] }>("space_look", { id }),
    apply: (id: string, ops: Op[]) => invoke<void>("space_apply", { id, ops }),
    delete: (id: string) => invoke<SpaceList>("space_delete", { id }),
    restore: (id: string) => invoke<SpaceList>("space_restore", { id }),
    /** Kimlik verilmezse yalnız süresi dolanları kaldırır. */
    erase: (id?: string) => invoke<SpaceList>("space_erase", { id: id ?? null }),
  },
  content: (id: string) => mac.content(id),
  /** Yalnız web'de: birçok sayfanın içeriği birkaç istekle. Okunamayan dönmez. */
  contents: undefined as ((ids: string[]) => Promise<Map<string, Json>>) | undefined,
  addImage: async (image: Blob) => invoke<FileInfo>("image_add", new Uint8Array(await image.arrayBuffer())),
  fetchImage: (url: string) => invoke<FileInfo>("image_fetch", { url }),
  addFile: async (file: File) => {
    if (file.size > MAX_FILE_SIZE) throw { kind: "invalid", message: "dosya 25 MB sınırını aşıyor" };
    const headers = { "x-name": encodeURIComponent(file.name) };
    return invoke<FileInfo>("file_add", new Uint8Array(await file.arrayBuffer()), { headers });
  },
  /** Bağlı uygulamanın verdiği yoldaki dosya. */
  readPath: async (path: string) => new File([await invoke<ArrayBuffer>("path_read", { path })], path.split(WINDOWS ? /[\\/]/ : "/").at(-1)!),
  fileExists: (id: string) => invoke<boolean>("file_exists", { id }),
  openFile: (id: string, name: string) => invoke<void>("file_open", { id, name }),
  /** Dosyayı İndirilenler'e kopyalar; yeni yerini döndürür. */
  saveFile: (id: string, name: string) => invoke<string>("file_save", { id, name }),
  /** Hazırlanan resmi İndirilenler'e kaydeder. */
  savePicture: async (picture: Blob, name: string): Promise<string> => backend.saveFile((await backend.addFile(new File([picture], name, { type: picture.type }))).id, name),
  revealFile: (path: string) => invoke<void>("file_reveal", { path }),
  /** YouTube oynatıcısını taşıyan, yalnız bu bilgisayardan görünen sayfanın adresi. */
  playerAddress: () => invoke<string>("player_address"),
  search: (query: string, narrow?: Narrow) => invoke<Hit[]>("page_search", { query, narrow }),
  /** Yalnız sayfaların içine bakınca bilinen türlerden bu defterde olanlar. */
  held: () => invoke<What[]>("page_held"),
  pageStart: (id: string) => invoke<string[]>("page_start", { id }),
  /** Sayfaya bağlantı verenler, yeni düzenlenen başta. */
  linksTo: (id: string) => invoke<string[]>("page_links", { id }),
  /** Adı geçen ama bağlanmamış sayfalar. */
  mentionsOf: (id: string) => invoke<Mention[]>("page_mentions", { id }),
  /** Sayfaların arasındaki bütün bağlantılar. */
  graph: () => invoke<[string, string][]>("page_graph"),
  openTasks: () => invoke<OpenTask[]>("open_tasks"),
  recentNotes: () => invoke<RecentNote[]>("recent_notes"),
  notes: async (page: string) => {
    const notes = await invoke<Note[]>("page_records", { table: "comments", page });
    mac.readNotes(notes);
    return notes;
  },
  versions: (page: string) => invoke<Version[]>("page_records", { table: "versions", page }),
  clean: () => invoke<void>("store_clean"),
  /** Bugünün yedeği yoksa alır. */
  backUp: () => invoke<boolean>("backup_today"),
  /** `day`: Mac'te gün, web'de yedeğin alındığı an. */
  backups: () => invoke<{ day: string; size: number }[]>("backup_days"),
  restoreDay: (day: string) => invoke<Restored>("backup_restore", { day }),
  /** Yalnız web'de: yedeği bildiğimiz zip olarak indirir. Artık bulunamayan dosyaların adlarını verir. */
  saveDay: undefined as ((day: string, name: string, readable: Everything["readable"]) => Promise<{ name: string; missing: string[] }>) | undefined,
  restoreFile: async (file: Blob) => {
    for (let at = 0; at === 0 || at < file.size; at += UPLOAD_STEP) {
      const part = new Uint8Array(await file.slice(at, at + UPLOAD_STEP).arrayBuffer());
      await invoke<void>("backup_upload", part, { headers: at ? {} : { "x-first": "1" } });
    }
    return invoke<Restored>("backup_restore", { day: null });
  },
  /** Takvimi indirir. Adres yalnız eklenirken verilir; sonra saklandığı yerden okunur. */
  fetchCalendar: (id: string, url?: string) => invoke<{ text: string; fetched_at: number }>("calendar_fetch", { id, url: url ?? null }),
  readCalendar: (id: string, space?: string) => invoke<{ text: string; fetched_at: number } | null>("calendar_read", { id, space: space ?? null }),
  forgetCalendar: (id: string) => invoke<void>("calendar_forget", { id }),
  exportText: (name: string, text: string) => invoke<string>("export_text", { name, text }),
  exportZip: (name: string, texts: TextFile[], attachments: Attachment[], all: boolean) =>
    invoke<string>("export_zip", { name, texts, attachments, all }),
  /** Hazır HTML'i yazdırır. Ad verilirse yazdırma penceresi açılmadan İndirilenler'e PDF olarak kaydeder. */
  print: (html: string, name?: string) =>
    // Windows'ta yazdırma penceresi yalnız açık sayfadan çıkar.
    WINDOWS && !name ? printInFrame(html) : invoke<string | null>("paper_print", new TextEncoder().encode(html), { headers: name ? { "x-name": encodeURIComponent(name) } : {} }),
  /** Klasör aynasının diskteki işleri. */
  mirror: {
    load: () => invoke<Json>("mirror_load"),
    save: (state: Json) => invoke<void>("mirror_save", { state }),
    choose: (action: string) => invoke<string | null>("place_choose", { action }),
    target: (chosen: string) => invoke<string | null>("mirror_target", { chosen }),
    list: (folder: string) => invoke<{ path: string; changed: number; size: number }[]>("mirror_list", { folder }),
    read: (folder: string, path: string) => invoke<string>("mirror_read", { folder, path }),
    file: async (folder: string, path: string) => new Uint8Array(await invoke<ArrayBuffer>("mirror_file", { folder, path })),
    write: (folder: string, path: string, text: string) => invoke<{ path: string; changed: number; size: number }>("mirror_write", { folder, path, text }),
    attach: (folder: string, path: string, id: string) => invoke<void>("mirror_attach", { folder, path, id }),
    remove: (folder: string, path: string) => invoke<boolean>("mirror_remove", { folder, path }),
    reveal: (folder: string) => invoke<void>("mirror_reveal", { folder }),
    addFile: (file: File): Promise<FileInfo> => backend.addFile(file),
  },
  /** Ses kaydının, uygulama kapanırsa kaybolmasın diye diske yazılan kopyası. */
  voice: {
    /** Bilgi verilirse yeni bir kayıt başlar. */
    keep: async (part: Blob, about?: object) =>
      invoke<void>("voice_keep", new Uint8Array(await part.arrayBuffer()), { headers: about ? { "x-about": encodeURIComponent(JSON.stringify(about)) } : {} }),
    /** Yarım kalmış kaydın bilgisi. */
    left: async () => {
      const about = await invoke<string | null>("voice_left");
      return about === null ? null : (JSON.parse(decodeURIComponent(about)) as unknown);
    },
    take: () => invoke<ArrayBuffer>("voice_take"),
    drop: () => invoke<void>("voice_drop"),
    settings: () => invoke<void>("voice_settings"),
  },
  /** Bu bilgisayarda çalışan yazıya çevirme. */
  speech: {
    model: () => invoke<{ ready: boolean; loading: boolean; size: number }>("speech_model"),
    load: () => invoke<boolean>("speech_load"),
    stopLoad: () => invoke<void>("speech_load_stop"),
    remove: () => invoke<void>("speech_remove"),
    sound: async (file: string) => {
      const answer = await fetch(fileUrl(file));
      if (!answer.ok) throw new Error("ses bulunamadı");
      return answer.arrayBuffer();
    },
    write: (pcm: Uint8Array, language: string) => invoke<{ at: number; text: string }[]>("speech_write", pcm, { headers: language ? { "x-language": language } : {} }),
    stop: () => invoke<void>("speech_stop"),
    onLoad: (run: (percent: number) => void) => listen<number>("speech-load", ({ payload }) => run(payload)),
    onPart: (run: (percent: number, part?: { at: number; text: string }) => void) =>
      listen<{ percent: number; part: { at: number; text: string } | null }>("speech-part", ({ payload }) => run(payload.percent, payload.part ?? undefined)),
  },
  /** Anlamına göre arama; modeli de hazırlığı da bu bilgisayardadır. */
  meaning: {
    state: () => invoke<MeaningState>("meaning_state"),
    load: () => invoke<boolean>("meaning_load"),
    stopLoad: () => invoke<void>("meaning_load_stop"),
    remove: () => invoke<void>("meaning_remove"),
    /** `skip` içindeki sayfalar atlanır. */
    search: (query: string, skip: string[]) => invoke<Hit[]>("meaning_search", { query, skip }),
    onLoad: (run: (percent: number) => void) => listen<number>("meaning-load", ({ payload }) => run(payload)),
    /** Hazırlık bitince boş gelir. */
    onPrepare: (run: (percent: number | null) => void) => listen<number | null>("meaning-prepare", ({ payload }) => run(payload)),
  },
  /** Asistanın yerel modeli ve yanıtların akışı. Anahtarlar Rust tarafında kalır. */
  assistant: {
    sizes: () => invoke<LocalModel[]>("assistant_sizes"),
    load: (size: string) => invoke<boolean>("assistant_load", { size }),
    stopLoad: () => invoke<void>("assistant_load_stop"),
    remove: (size: string) => invoke<void>("assistant_remove", { size }),
    onLoad: (run: (percent: number) => void) => listen<number>("assistant-load", ({ payload }) => run(payload)),
    ask: (id: string, target: Target, body: string, onLine: (line: string) => void) => {
      const on = new Channel<string>();
      on.onmessage = onLine;
      return invoke<void>("assistant_ask", { id, target, body, on });
    },
    stop: (id: string) => invoke<void>("assistant_stop", { id }),
    models: (target: Target) => invoke<string[]>("assistant_models", { target }),
    hasKey: (target: Target) => invoke<boolean>("assistant_has_key", { target }),
    setKey: (target: Target, key: string) => invoke<void>("assistant_set_key", { target, key }),
    chats: () => invoke<ChatRecord[]>("chat_list"),
  },
  /** Asistanın kullandığı, kullanıcının eklediği MCP sunucuları. Sırlar Rust tarafında kalır. */
  plugs: {
    connect: (server: PlugTarget) => invoke<PlugTool[]>("plug_connect", { server }),
    call: (server: PlugTarget, job: string, name: string, args: unknown) => invoke<Json>("plug_call", { server, job, name, args }),
    /** `job`: çağrının kendi adı, `open:<kimlik>` ya da `sign:<kimlik>`. */
    stop: (job: string) => invoke<void>("plug_stop", { job }),
    close: (id: string) => invoke<void>("plug_close", { id }),
    allow: (server: PlugTarget, env: Record<string, string>) => invoke<void>("plug_allow", { server, env }),
    setKey: (server: PlugTarget, key: string) => invoke<void>("plug_key", { server, key }),
    has: (server: PlugTarget) => invoke<PlugHas>("plug_has", { server }),
    /** Tarayıcıyı açar ve girişin bitmesini bekler. */
    signIn: (server: PlugTarget, words: { done: string; failed: string }) => invoke<void>("plug_sign_in", { server, words }),
    signOut: (server: PlugTarget) => invoke<void>("plug_sign_out", { server }),
    forget: (server: PlugTarget) => invoke<void>("plug_forget", { server }),
  },
  readSite: async (url: string) => {
    const answer = new Uint8Array(await invoke<ArrayBuffer>("site_read", { url }));
    const line = answer.indexOf(10);
    const head = JSON.parse(new TextDecoder().decode(answer.subarray(0, line))) as { address: string; kind: string };
    return { ...head, body: answer.subarray(line + 1) };
  },
};

/** Sorunun gideceği yer; `kind` türleri `src/assistant/settings.ts` içindedir. */
export interface Target {
  kind: string;
  url: string;
  size: string;
}
export interface MeaningState {
  ready: boolean;
  size: number;
  preparing: number | null;
  problem: string | null;
}
export interface LocalModel {
  id: "small" | "medium" | "large";
  size: number;
  ready: boolean;
  loading: boolean;
  /** Yarım kalmış indirmenin yüzdesi. */
  part: number;
  fits: boolean;
  /** Çalışırken kapladığı bellek ve bilgisayarın belleği. */
  needs: number;
  memory: number;
}

/** Eklenti sunucusunun gizli olmayan tanımı. */
export interface PlugTarget {
  id: string;
  kind: "command" | "address";
  command: string;
  args: string[];
  url: string;
}
/** Sunucunun kendi anlattığı araç. */
export interface PlugTool {
  name: string;
  title: string;
  description: string;
  input: Json;
  /** Sunucunun "yalnız okur" sözü. */
  reading: boolean;
}
export interface PlugHas {
  key: boolean;
  signed: boolean;
  /** Komut bu bilgisayarda onaylandı mı? */
  allowed: boolean;
}

export const MAX_FILE_SIZE = 25 * 1024 * 1024;
/** Bir içe aktarmada zip'lerin açılmış toplamı ve bunun belleğe alınan yazı kısmı. */
export const MAX_UNPACKED = 4 * 1024 ** 3;
export const MAX_TEXT = 500 * 1024 * 1024;

/** Saklanan dosyanın ekranda kullanılacak adresi. */
export const fileUrl = (id: string) => convertFileSrc(id, "mindfern-file");
