import { inApp } from "../sample/tryOut";
import * as find from "../../server/src/search";
import { sharedOf, withShared } from "../../server/src/spaces";
import { Store } from "../../server/src/store";
import { collectWhole } from "../../server/src/backup";
import { Commands } from "../commands";
import type { Language } from "../i18n";
import { type Area, areaIn, areaList, isArea, withArea } from "../sample/area";
import { plantBook } from "../sample/book";
import { bookOf } from "../sample/books";
import { fail } from "../sample/fail";
import { siteTheme } from "../sample/seal";
import { openMemory, sqlOf, startSqlite } from "../sample/sql";
import { wasm } from "../sample/wasm";
import type { Push } from "../reminders/push";
import { onTouch } from "../shell/device";
import type { Shares } from "../share/shares";
import { never, only } from "./absent";
import type { Account, backend as desktop, Cloud } from "./backend";
import type { Links } from "./cloud";
import { digestOf, HEAD, imageMime, mimeOf, PLAIN, SHOWN } from "./kinds";
import { printInFrame } from "./paper";
import type { Sync } from "./sync";
import type { FileInfo, Json, Note, Op, Snapshot, SpaceList, Version } from "./types";
import { Workspace } from "./workspace";
import { zipOf } from "./zip";

/*
 * Girişsiz örnek defterin deposu: `backend.web.ts` ile aynı işler, sunucudaki deponun kendisiyle ama sekmenin belleğinde.
 * Her alan ayrı bir veritabanıdır; alan değişince sayfa yenilenmez, yalnız açık olan (`store`) değişir.
 */

type Backend = typeof desktop;

export const MAX_FILE_SIZE = 25 * 1024 * 1024;
/** Hepsi sekmenin belleğinde durur. */
export const MAX_UNPACKED = 200 * 1024 * 1024;
export const MAX_TEXT = 20 * 1024 * 1024;
export const FILES_CAME = "mindfern-files";
export const sync: Sync | undefined = undefined;
export const account: Account | undefined = undefined;
export const cloud: Cloud | undefined = undefined;
export const push: Push | undefined = undefined;
export const shares: Shares | undefined = undefined;
export const links: Links | undefined = undefined;

const files = new Map<string, { blob: Blob; address: string }>();
export const fileUrl = (id: string) => files.get(id)?.address ?? "";

const LANGUAGE: Language = document.documentElement.lang === "tr" ? "tr" : "en";
/** Açık alan ve deposu. */
let area: Area = areaIn(location.search, LANGUAGE);
let store: Store;
/** Kurulmuş ya da kurulmakta olan alanlar. */
const stores = new Map<Area, Promise<Store>>();
/** Bütün alanlarda aynı olan ayarlar; hangileri olduğunu sunucudaki liste söyler. Defter "Buradan bak" gibi bir sayfayla açılır. */
let shared: Record<string, Json> = { welcomed: true, look: { intro: false }, opening: "last", ...(siteTheme && { mode: siteTheme }) };
/** Kişi bir şey yazdı mı? Gezinirken kendiliğinden saklananlar (son bakılanlar, açık sekmeler) sayılmaz. */
let touched = false;
export const leave = () => {};
/** Uygulamanın penceresinde sorulmaz: orada adres çubuğu yok, şeritte ne olacağı yazıyor. */
export const wouldLose = () => touched && !inApp();

const sqlite = wasm.then(startSqlite);
async function build(area: Area): Promise<Store> {
  const [ready, write] = await Promise.all([sqlite, bookOf(area)]);
  const made = new Store(sqlOf(openMemory(ready)));
  // Örnek sayfalar, uygulamanın kendi komutlarıyla yazılır.
  const space = new Workspace(made.snapshot(), { apply: async (ops) => made.apply(ops), content: async (id) => made.content(id) });
  const now = new Date();
  await plantBook(space, new Commands(space), area, write({ turkish: LANGUAGE === "tr", now, touch: onTouch() }), now);
  if (!(await space.saver.flush())) throw { kind: "other", message: "örnek defter yazılamadı" };
  return made;
}
const storeOf = (area: Area): Promise<Store> => {
  const made = stores.get(area) ?? build(area);
  stores.set(area, made);
  // Kurulamayan alan bir dahaki istekte yeniden denenir.
  made.catch(() => stores.delete(area));
  return made;
};
const known = (id: string): Area => {
  if (!isArea(id)) throw { kind: "invalid", message: "böyle bir alan yok" };
  return id;
};
const snapshotOf = (store: Store): Snapshot => {
  const { pages, settings } = store.snapshot();
  return { pages, settings: withShared(settings, shared) };
};

/** Öbür alanlar ilk ekran çizildikten sonra kurulur. */
let drawn = () => {};
const quiet = new Promise<void>((done) => (drawn = done));
const FIRST_SCREEN = 200;

/** Açılamazsa kurtarma ekranı değil, örneğin kendi açıklaması görünür: burada kurtarılacak bir not yoktur. */
const open = async (): Promise<Snapshot> => {
  try {
    store = await storeOf(area);
    setTimeout(drawn, FIRST_SCREEN);
    return snapshotOf(store);
  } catch (error) {
    fail(error);
    return new Promise<never>(() => {});
  }
};

function write(store: Store, ops: Op[]) {
  if (ops.some((op) => op.op !== "put" || op.table !== "settings")) touched = true;
  store.apply(ops);
  for (const op of ops) if (op.op === "put" && op.table === "settings" && "value" in op.set) shared = { ...shared, ...sharedOf({ [op.id]: op.set.value as Json }) };
  // Kalıcı silinen sayfanın dosyası da bellekten çıkar.
  for (const id of store.dropped.splice(0)) {
    URL.revokeObjectURL(fileUrl(id));
    files.delete(id);
  }
}

/** Açılan defter kendi alanına bağlı kalır: alan değiştikten sonra gelen son yazı öbür alana düşmez. */
export const tied = () => {
  const mine = store;
  return { apply: async (ops: Op[]) => write(mine, ops), content: async (id: string) => mine.content(id), contents: async (ids: string[]) => new Map(ids.map((id) => [id, mine.content(id)])) };
};

const list = async (): Promise<SpaceList> => ({ open: area, list: areaList(LANGUAGE), deleted: [] });

async function addFile(file: Blob, name: string): Promise<FileInfo> {
  if (file.size > MAX_FILE_SIZE) throw { kind: "invalid", message: "dosya 25 MB sınırını aşıyor" };
  const bytes = await file.arrayBuffer();
  const id = await digestOf(bytes);
  const mime = mimeOf(name, new Uint8Array(bytes.slice(0, HEAD)));
  const info = { id, name, mime, size: file.size };
  if (!files.has(id)) {
    // Yalnız resim, ses ve video ekranda açılır; HTML gibi kalanı düz dosyadır.
    const blob = new Blob([bytes], { type: SHOWN.has(mime) ? mime : PLAIN });
    files.set(id, { blob, address: URL.createObjectURL(blob) });
  }
  store.addFile(info);
  return info;
}

/** Dosyayı tarayıcının indirme yoluyla verir. */
function download(name: string, file: Blob): string {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  return name;
}
const missing = (message: string) => ({ kind: "missing", message });
const saveFile = async (id: string, name: string) => {
  const file = files.get(id);
  if (!file) throw missing("dosya yok");
  return download(name || "dosya", file.blob.slice(0, file.blob.size, PLAIN));
};

/** `backend.web.ts`teki `pack` ile aynı düzen: buradan inen yedek gerçek deftere aktarılabilir. */
const exportZip: Backend["exportZip"] = async (name, texts, attachments, all) => {
  const encode = new TextEncoder();
  const out = texts.map(({ path, text, base64 }) => ({ path, bytes: base64 ? Uint8Array.from(atob(text), (char) => char.charCodeAt(0)) : encode.encode(text) }));
  const put = async (id: string, path: string) => {
    const file = files.get(id);
    if (file) out.push({ path, bytes: new Uint8Array(await file.blob.arrayBuffer()) });
    return !!file;
  };
  const places = new Map(attachments.map(({ id, path }) => [id, path]));
  if (all) {
    const backup = collectWhole(store) as unknown as { files: (FileInfo & { path?: string })[] };
    for (const file of backup.files) {
      const path = places.get(file.id) ?? `mindfern-files/${file.id}`;
      if (await put(file.id, path)) file.path = path;
    }
    out.push({ path: "mindfern.json", bytes: encode.encode(JSON.stringify(backup)) });
  } else for (const [id, path] of places) await put(id, path);
  return download(name, zipOf(out));
};

export const backend: Backend = only<Backend>({
  open,
  apply: async (ops: Op[]) => write(store, ops),
  content: async (id) => store.content(id),
  contents: async (ids) => new Map(ids.map((id) => [id, store.content(id)])),
  search: async (query, narrow) => find.search(store.sql, query, narrow),
  held: async () => find.held(store.sql),
  pageStart: async (id) => find.pageStart(store.sql, id),
  linksTo: async (id) => find.linksTo(store.sql, id),
  mentionsOf: async (id) => find.mentionsOf(store.sql, id),
  graph: async () => find.graph(store.sql),
  openTasks: async () => find.openTasks(store.sql),
  recentNotes: async () => find.recentNotes(store.sql),
  notes: async (id) => store.ofPage("comments", id) as unknown as Note[],
  versions: async (id) => store.ofPage("versions", id) as unknown as Version[],
  clean: async () => {},
  backUp: async () => false,
  backups: async () => [],
  exportText: async (name, text) => download(name, new Blob([text], { type: name.endsWith(".ics") ? "text/calendar;charset=utf-8" : "text/plain" })),
  exportZip,
  addImage: async (image) => {
    if (!imageMime(new Uint8Array(await image.slice(0, HEAD).arrayBuffer()))) throw { kind: "invalid", message: "dosya bir resim değil" };
    return addFile(image, "");
  },
  addFile: (file) => addFile(file, file.name),
  fileExists: async (id) => files.has(id),
  openFile: async (id, name) => void (await saveFile(id, name)),
  saveFile,
  savePicture: async (picture, name) => download(name, picture.slice(0, picture.size, PLAIN)),
  print: printInFrame,
  // Alan eklenmez, silinmez, adı değişmez.
  spaces: only<Backend["spaces"]>({
    list,
    look: async (id) => {
      await quiet;
      const there = await storeOf(known(id));
      return { ...snapshotOf(there), tasks: find.openTasks(there.sql) };
    },
    apply: async (id, ops) => write(await storeOf(known(id)), ops),
    open: async (id) => {
      const next = known(id);
      store = await storeOf(next);
      area = next;
      // Sayfa yenilenirse aynı alan açılsın. Tarayıcı çok sık değişmesine izin vermez; o zaman adres eski kalır.
      try {
        history.replaceState(history.state, "", withArea(location.href, area, LANGUAGE));
      } catch {}
      return list();
    },
  }),
  mirror: only<Backend["mirror"]>({ load: async () => null as Json }),
  voice: only<Backend["voice"]>({ left: async () => null }),
  speech: only<Backend["speech"]>({ onLoad: never, onPart: never }),
  meaning: only<Backend["meaning"]>({ onLoad: never, onPrepare: never }),
  assistant: only<Backend["assistant"]>({ onLoad: never, chats: async () => [] }),
  plugs: only<Backend["plugs"]>({}),
});
