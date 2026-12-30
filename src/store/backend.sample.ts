import { inApp } from "../sample/tryOut";
import * as find from "../../server/src/search";
import { Store } from "../../server/src/store";
import { collectWhole } from "../../server/src/backup";
import { Commands } from "../commands";
import { fail } from "../sample/fail";
import { writeNotebook } from "../sample/notebook";
import { siteTheme } from "../sample/seal";
import { openMemory, sqlOf, startSqlite } from "../sample/sql";
import { wasm } from "../sample/wasm";
import type { Push } from "../reminders/push";
import type { Shares } from "../share/shares";
import { never, only } from "./absent";
import type { Account, backend as desktop, Cloud } from "./backend";
import type { Links } from "./cloud";
import { digestOf, HEAD, imageMime, mimeOf, PLAIN, SHOWN } from "./kinds";
import { printInFrame } from "./paper";
import type { Sync } from "./sync";
import type { FileInfo, Json, Note, Op, Snapshot, Version } from "./types";
import { Workspace } from "./workspace";
import { zipOf } from "./zip";

/* Girişsiz örnek defterin deposu: `backend.web.ts` ile aynı işler, sunucudaki deponun kendisiyle ama sekmenin belleğinde. */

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

let store: Store;
/** Kişi bir şey yazdı mı? Gezinirken kendiliğinden saklananlar (son bakılanlar, açık sekmeler) sayılmaz. */
let touched = false;
export const leave = () => {};
/** Uygulamanın penceresinde sorulmaz: orada adres çubuğu yok, şeritte ne olacağı yazıyor. */
export const wouldLose = () => touched && !inApp();

async function build(): Promise<Snapshot> {
  store = new Store(sqlOf(openMemory(await startSqlite(await wasm))));
  // Örnek sayfalar, uygulamanın kendi komutlarıyla yazılır.
  const space = new Workspace(store.snapshot(), { apply: async (ops) => store.apply(ops), content: async (id) => store.content(id) });
  writeNotebook(space, new Commands(space), document.documentElement.lang === "tr" ? "tr" : "en", { mode: siteTheme });
  if (!(await space.saver.flush())) throw { kind: "other", message: "örnek defter yazılamadı" };
  return store.snapshot();
}

/** Açılamazsa kurtarma ekranı değil, örneğin kendi açıklaması görünür: burada kurtarılacak bir not yoktur. */
const open = () =>
  build().catch((error) => {
    fail(error);
    return new Promise<never>(() => {});
  });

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
  apply: async (ops: Op[]) => {
    if (ops.some((op) => op.op !== "put" || op.table !== "settings")) touched = true;
    store.apply(ops);
    // Kalıcı silinen sayfanın dosyası da bellekten çıkar.
    for (const id of store.dropped.splice(0)) {
      URL.revokeObjectURL(fileUrl(id));
      files.delete(id);
    }
  },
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
  spaces: only<Backend["spaces"]>({}),
  mirror: only<Backend["mirror"]>({ load: async () => null as Json }),
  voice: only<Backend["voice"]>({ left: async () => null }),
  speech: only<Backend["speech"]>({ onLoad: never, onPart: never }),
  meaning: only<Backend["meaning"]>({ onLoad: never, onPrepare: never }),
  assistant: only<Backend["assistant"]>({ onLoad: never, chats: async () => [] }),
  plugs: only<Backend["plugs"]>({}),
});
