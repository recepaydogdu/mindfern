import { printInFrame } from "./paper";
import { readZip, type Source } from "../import/zip";
import { readAddress } from "../shell/address";
import { never, only } from "./absent";
import type { Account, Attachment, backend as desktop, Cloud, Downloaded, Everything, Restored } from "./backend";
import { type BackupPart, restoreParts, wholeBackup } from "./backup-parts";
import { digestOf, fileIdsIn, HEAD, imageMime, isFileId, PLAIN } from "./kinds";
import { busyFor, patient } from "./busy";
import { linesFrom } from "./lines";
import { listen } from "./live";
import { Outbox, partsOf } from "./outbox";
import type { Links } from "./cloud";
import { fileShelf, forget, tabShelf } from "./shelf";
import { limitOf, type Received, type Sync } from "./sync";
import { errorKind, type FileInfo, type Hit, type Json, type Mention, type Note, type Op, type OpenTask, type RecentNote, type Snapshot, type SpaceList, type Task, type Version, type What } from "./types";
import { Uploads } from "./uploads";
import { zipOf } from "./zip";

type Backend = typeof desktop;

export const MAX_FILE_SIZE = 25 * 1024 * 1024;
/** Sekmenin çökmemesi için Mac'tekinden dar. Hesaba zaten 40 MB dosya ve 20 MB not sığar. */
export const MAX_UNPACKED = 500 * 1024 * 1024;
export const MAX_TEXT = 60 * 1024 * 1024;
const remoteUrl = (space: string, id: string) => `/api/file/${encodeURIComponent(id)}?space=${space}&who=${person?.who ?? ""}`;
export const fileUrl = (id: string) => uploads.address(id) ?? remoteUrl(shown, id);

async function post<T>(work: string, body: object = {}, { space = shown, last = false, ask = fetch as typeof patient } = {}): Promise<T> {
  const answer = await ask(`/api/${work}${space ? `?space=${space}` : ""}`, { method: "POST", headers: { "content-type": "application/json", ...(person && { "x-person": person.who }) }, body: JSON.stringify(body), keepalive: last });
  // Sunucu yerine başka bir şey yanıt verdiyse gövde okunamaz; o da kayıt hatasıdır.
  const said = (await answer.json()) as T;
  if ((said as { kind?: unknown } | null)?.kind === "signedOut" && answer.status === 401) outbox.signOut();
  if (!answer.ok) {
    const limit = limitOf(said);
    if (limit) outbox.rest(limit);
    throw said;
  }
  return said;
}

/** Bu sekmenin hesabı. Sunucu her istekte buna bakar: arada başka hesaba geçildiyse istek reddedilir. */
let person: { who: string; email: string | null; /** Hesabı sahip kapatmış: yalnız indirilir ve silinir, hiçbir şey gönderilmez. */ closed?: true } | undefined;
/** Ekrandaki notların alanı. */
let shown = "";
const tab = crypto.randomUUID();
const uploads = new Uploads(
  tab,
  {
    upload: async (space, id, name, blob) => {
      if (!navigator.onLine) throw { kind: "other", message: "bağlantı yok" };
      const answer = await fetch(`/api/addFile?space=${space}`, {
        method: "POST",
        headers: { "content-type": PLAIN, "x-person": person!.who, "x-digest": id, "x-name": encodeURIComponent(name.slice(0, 300)) },
        body: blob,
      });
      const said = (await answer.json()) as unknown;
      if (!answer.ok) throw said;
    },
    exists: async (space, id) => {
      const { ok, status, headers } = await fetch(remoteUrl(space, id), { method: "HEAD" });
      // Yalnız başlıkları gelen yanıtta nedeni yazmaz.
      if (status === 429 && busyFor({ status, headers }) === undefined) throw { kind: "dayLimit", message: "", until: Date.now() + Number(headers.get("retry-after")) * 1000 };
      if (!ok && status !== 404) throw { kind: "other", message: "dosyaya bakılamadı" };
      return ok;
    },
    cached: async (space, id) => {
      const answer = await fetch(remoteUrl(space, id), { cache: "force-cache" });
      return answer.ok ? answer.blob() : undefined;
    },
  },
  fileShelf(),
);
const outbox = new Outbox(
  tab,
  {
    send: async (space, body, last) => {
      const answer = await post<Received>("apply", body, { space, last });
      const problems = new Set(answer.results.flatMap(({ id, problem }) => (problem ? [id] : [])));
      const done = new Set(answer.results.map(({ id }) => id));
      const ids = body.batches.flatMap(({ id, ops }) => (done.has(id) && !problems.has(id) ? fileIdsIn(JSON.stringify(ops)) : []));
      uploads.delivered(space, ids, answer.lacking);
      return answer;
    },
    changes: (space, since) => post("changes", { since }, { space }),
    content: (space, id) => post("content", { id }, { space }),
  },
  tabShelf(tab),
);
outbox.attach(uploads);
/** Hesap silindi; burada ya da başka bir cihazda. Bu tarayıcıda bekleyenleri de silip giriş ekranına döner. */
async function goodbye() {
  outbox.abandon();
  uploads.abandon();
  await forget(person!.who).catch((error) => console.error("Tarayıcıdaki kopya silinemedi", (error as Error).name));
  sessionStorage.clear();
  location.replace(`/?giris=${person!.closed ? "kapali-silindi" : "silindi"}`);
}
outbox.onErased = () => void goodbye();
export const sync: Sync = outbox;
export const links: Links | undefined = undefined;
export const FILES_CAME = "mindfern-files";
/** Sayfa kapanıyor ya da arkaya geçiyor. */
export const leave = () => outbox.leave();
/** Sayfa şimdi kapanırsa yazılan bir şey kaybolur mu? */
export const wouldLose = () => outbox.wouldLose();

let listening = false;
async function open(): Promise<Snapshot> {
  person = await post<NonNullable<typeof person>>("me");
  outbox.enter(person.who);
  await uploads.enter(person.who).catch((error) => console.error("Bekleyen dosyalar okunamadı", (error as Error).name));
  if (person.closed) throw { kind: "accountClosed", message: "hesap kapatılmış" };
  // Kapanan sekmede kalan yazılar, notlar okunmadan önce yerine ulaşsın.
  await outbox.sweep().catch((error) => console.error("Bekleyen yazılar gönderilemedi", (error as Error).name));
  let snapshot = await post<Snapshot & { rev: number }>("open", {}, { space: readAddress(location.pathname).space ?? "" });
  shown = snapshot.space!;
  outbox.start(snapshot);
  snapshot = await outbox.adopt(snapshot).catch(() => snapshot);
  uploads.start(shown);
  void uploads.push();
  if (!listening) {
    listening = true;
    listen(`${location.origin.replace("http", "ws")}/api/live?space=${shown}&tab=${tab}&who=${person.who}`, outbox, () => post("me"));
    // Yenilenen ya da çöken sekme kilidini geç bırakmış olabilir.
    for (const wait of [5000, 60_000]) setTimeout(() => void outbox.sweepLate().catch(() => {}), wait);
  }
  return snapshot;
}

export const account: Account = {
  get email() {
    return person?.email ?? null;
  },
  async signOut(everywhere) {
    // Kapatılmış hesapta bekleyen yazı gönderilemez; tarayıcıda kalır, giriş ekranı onu söyler.
    if (!person?.closed && (!(await outbox.send()) || !(await uploads.settle()))) return false;
    await post("signOut", { everywhere });
    await uploads.leave();
    outbox.signOut();
    // Açık sayfaların listesi sonraki hesaba kalmasın.
    sessionStorage.clear();
    location.replace("/");
    return true;
  },
  leftovers: async () => (await outbox.leftovers()) || (await uploads.leftovers()),
  discard: async () => {
    const [texts, files] = [await outbox.discard(), await uploads.discard()];
    return texts && files;
  },
  devices: () => post("devices"),
  leaveDevice: (id) => post("leaveDevice", { id }),
  download: (about) => downloadAll(about),
  waiting: async (nameOf) => {
    if (!person?.closed) await outbox.send();
    return waitingIn(await ofAccount("list"), nameOf);
  },
  remove: async () => {
    await post("deleteAccount", { sure: true });
    await goodbye();
  },
};
export const cloud: Cloud | undefined = undefined;
// Çıktıktan sonra "geri" tuşu eski ekranı bellekten getirmesin.
addEventListener("pageshow", ({ persisted }) => persisted && location.reload());

/** Bekleyenleri gönderdikten sonra sorar: aranan, az önce yazılmış olabilir. */
async function settled<T>(work: string, body?: object): Promise<T> {
  await outbox.send();
  return post<T>(work, body);
}

/*
 * Bekleyen yapılacaklar her kayıttan sonra yeniden sorulur. Sunucuya yalnız başka yerde bir şey değişince gidilir;
 * bu sekmede yazılanlar son yanıtın üstüne konur.
 */
let todos: { asked: Promise<OpenTask[]>; at: number } | undefined;
const TODOS_KEPT = 5 * 60_000;
const wrote = new Map<string, { links: string[]; tasks: Task[] }>();
outbox.onNews = () => void (todos = undefined);

async function openTasks(): Promise<OpenTask[]> {
  if (!todos || Date.now() - todos.at > TODOS_KEPT) {
    for (const id of [...wrote.keys()]) if (!outbox.contentOf(id)) wrote.delete(id);
    const asked = post<OpenTask[]>("openTasks");
    todos = { asked, at: Date.now() };
    asked.catch(() => (todos = undefined));
  }
  const old = await todos.asked;
  if (!wrote.size) return old;
  const hosts = new Map(old.map(({ page, host }) => [page, host]));
  // Eşzamanlı içerik, onu gösteren sayfanın adıyla listelenir.
  for (const [id, { links }] of wrote) for (const link of links) if (outbox.pageOf(link)?.kind === "synced") hosts.set(link, id);
  const mine = [...wrote].flatMap(([page, { tasks }]) => {
    const host = outbox.pageOf(page)?.kind === "synced" ? hosts.get(page) : page;
    return host ? tasks.filter(({ done, text }) => !done && text.trim()).map(({ block, text }) => ({ host, page, block, text })) : [];
  });
  const edited = (id: string) => outbox.pageOf(id)?.edited_at ?? 0;
  return [...mine, ...old.filter(({ page }) => !wrote.has(page))].sort((a, b) => edited(b.host) - edited(a.host) || (a.host < b.host ? -1 : a.host > b.host ? 1 : 0));
}

async function recentNotes(): Promise<RecentNote[]> {
  const found = new Map((await post<RecentNote[]>("recentNotes")).map((note) => [note.id, note]));
  for (const [id, note] of outbox.notesNow()) {
    if (note?.text !== undefined && note.parent === null && note.resolved_at === null) found.set(id, note);
    else found.delete(id);
  }
  return [...found.values()].sort((a, b) => b.created_at - a.created_at).slice(0, 4);
}

/** Bekleyen yazılardaki bağlantılara göre düzeltilmiş hâli. */
async function linksTo(id: string): Promise<string[]> {
  const found = new Set(await post<string[]>("linksTo", { id }));
  for (const page of outbox.writtenPages) {
    if (page === id || outbox.pageOf(page)?.kind === "synced") continue;
    if (outbox.contentOf(page)!.links.includes(id)) found.add(page);
    else found.delete(page);
  }
  return [...found];
}

/** Kapalı alana yazma; bekletilmez. */
async function applyTo(space: string, ops: Op[]) {
  for (const part of partsOf(ops)) {
    const { results } = await post<Received>("apply", { via: tab, since: null, batches: [{ id: crypto.randomUUID(), tab, ops: part }] }, { space });
    const problem = results[0]?.problem;
    if (problem) throw problem;
  }
}

/** Sunucu son açılan alanı bilir; bu sekmede açık olan başka olabilir. */
const here = (list: SpaceList): SpaceList => (list.list.some(({ id }) => id === shown) ? { ...list, open: shown } : list);
const ofAccount = (work: string, body?: object) => post<SpaceList>(work, body, { space: "" }).then(here);

const BACKUP_FILE = "mindfern.json";
/** Sekmenin çökmemesi için. Bir hesaba 50 MB yazı sığar; sunucuya parça parça gider. */
const MAX_BACKUP = 200_000_000;
const bad = (message: string) => ({ kind: "invalid", message });

/** Saklanan dosyanın kendisi. Sunucuda da yoksa `undefined`; ulaşılamıyorsa hata verir. */
async function blobOf(id: string, space = shown): Promise<Blob | undefined> {
  const here = uploads.blob(id, space);
  if (here) return here;
  const answer = await patient(remoteUrl(space, id));
  if (answer.status === 404) return undefined;
  if (!answer.ok) throw { kind: "other", message: "dosya okunamadı" };
  return answer.blob();
}
/** İndirirken tarayıcı türe bakıp dosyayı açmaya kalkmasın. */
const plain = (blob: Blob) => blob.slice(0, blob.size, PLAIN);

const addFile = async (file: Blob, name: string): Promise<FileInfo> => {
  if (file.size > MAX_FILE_SIZE) throw bad("dosya 25 MB sınırını aşıyor");
  return uploads.add(file, name);
};
const addImage = async (image: Blob, name = ""): Promise<FileInfo> => {
  if (!imageMime(new Uint8Array(await image.slice(0, HEAD).arrayBuffer()))) throw bad("dosya bir resim değil");
  return addFile(image, name);
};

/** Dışarıdaki siteyi sunucu okur; tarayıcı başka sitelere doğrudan soramaz. */
async function outside(url: string, kind: "page" | "image") {
  const answer = await fetch("/api/outside", { method: "POST", headers: { "content-type": "application/json", "x-person": person!.who }, body: JSON.stringify({ url, kind }) });
  if (!answer.ok) throw await answer.json();
  const all = new Uint8Array(await answer.arrayBuffer());
  const line = all.indexOf(10);
  return { ...(JSON.parse(new TextDecoder().decode(all.subarray(0, line))) as { address: string; kind: string }), body: all.subarray(line + 1) };
}

type BackupFile = FileInfo & { path?: string };
/** Yedekteki, sunucuda olmayan dosyaları gönderir. Yer ya da günlük hak dolarsa kalanlar gönderilmez; yazılar yine gelir. */
async function restoreFiles(files: BackupFile[], folder: string, inside: Map<string, Source>): Promise<Pick<Restored, "full" | "filesUntil">> {
  for (const { id, name, path } of files) {
    if (!isFileId(id) || (await fetch(remoteUrl(shown, id), { method: "HEAD" })).ok) continue;
    const source = path === undefined ? undefined : inside.get(folder + path);
    if (!source || source.size > MAX_FILE_SIZE) continue;
    const bytes = await source.read().catch(() => undefined);
    // Bozulmuş ya da değiştirilmiş dosya, asıl dosyanın yerine geçmesin.
    if (!bytes || (await digestOf(bytes)) !== id) continue;
    try {
      await uploads.add(new Blob([bytes]), typeof name === "string" ? name : "");
    } catch (error) {
      const kind = errorKind(error);
      if (kind === "accountFull" || kind === "serverFull") return { full: true };
      const limit = limitOf(error);
      if (limit) return { filesUntil: limit.until };
      throw error;
    }
    // Günlük hak dolunca dosya tarayıcıda bekler; kalanlar da oraya yığılmasın.
    if (uploads.limit) return { filesUntil: uploads.limit.until };
  }
  return {};
}

async function restoreFile(file: Blob): Promise<Restored> {
  let backup: Json;
  let folder = "";
  let inside = new Map<string, Source>();
  try {
    const packed = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    let data: Source | undefined;
    if (packed[0] === 0x50 && packed[1] === 0x4b) {
      inside = new Map((await readZip(file)).map((source) => [source.path, source]));
      // Zip'i elle açıp yeniden sıkıştıran biri dosyaları bir klasörün içine koyabilir.
      data = inside.get(BACKUP_FILE) ?? [...inside.values()].find(({ path }) => path.endsWith(`/${BACKUP_FILE}`));
      if (!data) throw bad("yedek yok");
      folder = data.path.slice(0, -BACKUP_FILE.length);
    }
    // Küçük bir zip'ten çıkan dev yazı açılmadan reddedilir.
    if ((data ?? file).size > MAX_BACKUP) throw { kind: "full", message: "yedek çok büyük" };
    backup = JSON.parse(new TextDecoder().decode(data ? await data.read() : new Uint8Array(await file.arrayBuffer()))) as Json;
  } catch (error) {
    if (errorKind(error) === "full") throw error;
    throw { kind: "invalid", message: "dosya bir Mindfern yedeği değil" };
  }
  if (!(await outbox.send())) throw { kind: "other", message: "bekleyen kayıt gönderilemedi" };
  const { app, files } = (backup ?? {}) as { app?: Json; files?: Json };
  const listed = (app === "mindfern" && Array.isArray(files) ? files.filter((each) => typeof each === "object" && each !== null) : []) as unknown as BackupFile[];
  const filesLeft = await restoreFiles(listed, folder, inside);
  const restored = await restoreParts(backup, (part) => post<Restored>("restore", { backup: part }));
  // Yazıları da ulaştı; tarayıcıda kopyaları kalmasın.
  uploads.delivered(shown, listed.map(({ id }) => id));
  return { ...restored, ...filesLeft };
}

type Texts = { path: string; text: string; base64?: boolean }[];
/** Alanın yazıları, ekleri ve istenirse yedeği. Yedekte bütün dosyalar da vardır; `src-tauri/src/store/backup.rs`teki `export_all` ile aynı düzen. */
async function pack(space: string, texts: Texts, attachments: Attachment[], backup?: { files: BackupFile[] }, missing: string[] = []) {
  const encode = new TextEncoder();
  const files = texts.map(({ path, text, base64 }) => ({ path, bytes: base64 ? Uint8Array.from(atob(text), (char) => char.charCodeAt(0)) : encode.encode(text) }));
  const places = new Map(attachments.map(({ id, path }) => [id, path]));
  const put = async (id: string, path: string) => {
    const blob = await blobOf(id, space);
    if (blob) files.push({ path, bytes: new Uint8Array(await blob.arrayBuffer()) });
    return !!blob;
  };
  if (!backup) for (const [id, path] of places) await put(id, path);
  else {
    const known = new Set(backup.files.map(({ id }) => id));
    backup.files.push(...uploads.unsent(space).filter(({ id }) => !known.has(id)));
    for (const file of backup.files) {
      const path = places.get(file.id) ?? `mindfern-files/${file.id}`;
      if (await put(file.id, path)) file.path = path;
      else missing.push(file.name || file.id.slice(0, 8));
    }
    files.push({ path: BACKUP_FILE, bytes: encode.encode(JSON.stringify(backup)) });
  }
  return files;
}
const exportZip = async (name: string, texts: Texts, attachments: Attachment[], all: boolean) => download(name, zipOf(await pack(shown, texts, attachments, all ? await outbox.send().then(() => backupOf(shown)) : undefined)));

/** Bir alanın yedeği; sunucu büyüğünü parça parça verir. */
const backupOf = (space: string) => wholeBackup((after) => post<BackupPart | null>("backup", { parts: true, after }, { space, ask: patient })) as unknown as Promise<({ files: BackupFile[] } & Json) | undefined>;
/** Bu tarayıcıda gönderilememiş yazısı ya da dosyası olan alanların adları. */
async function waitingIn({ list, deleted }: SpaceList, nameOf: Everything["nameOf"]): Promise<string[]> {
  const ids = new Set([...(await outbox.waitingSpaces()), ...uploads.waitingSpaces()]);
  const known = [...list, ...deleted];
  return [...ids].map((id) => nameOf(known.find((space) => space.id === id) ?? { id, name: "" }));
}

/** Bütün alanlar. Tek alan varsa bildiğimiz yedeğin kendisi; çoksa her alanın yedeği, ayrı ayrı geri yüklenebilsin diye kendi zip'inde. */
async function downloadAll({ name, nameOf, readable, note }: Everything): Promise<Downloaded> {
  const closed = !!person?.closed;
  if (!closed) {
    await outbox.send();
    // Kapanmış sekmelerde, başka alanlarda kalmış yazılar da önce yerine gitsin.
    await outbox.sweep().catch(() => {});
  }
  const found = await ofAccount("list");
  // Kapatılmış hesap silinmiş alanı geri getiremez; o yüzden onlar da verilir.
  const list = closed ? [...found.list, ...found.deleted] : found.list;
  const told: Downloaded = { waiting: await waitingIn(found, nameOf), missing: [], deleted: closed ? [] : found.deleted.map(nameOf) };
  const all: Parameters<typeof zipOf>[0] = [];
  for (const space of list) {
    const backup = await backupOf(space.id);
    if (!backup) continue;
    const { texts, attachments } = await readable(backup);
    const files = await pack(space.id, texts, attachments, backup, told.missing);
    if (list.length === 1) {
      download(`${name}.zip`, zipOf(files));
      return told;
    }
    let path = `${nameOf(space)}.zip`;
    for (let n = 2; all.some((each) => each.path.toLowerCase() === path.toLowerCase()); n++) path = `${nameOf(space)} ${n}.zip`;
    all.push({ path, bytes: new Uint8Array(await zipOf(files).arrayBuffer()) });
  }
  if (!all.length) return { ...told, empty: true };
  all.push({ path: note.path, bytes: new TextEncoder().encode(note.text) });
  download(`${name}.zip`, zipOf(all));
  return told;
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

async function saveFile(id: string, name: string): Promise<string> {
  const blob = await blobOf(id);
  if (!blob) throw { kind: "missing", message: "dosya yok" };
  return download(name || "dosya", plain(blob));
}

/** Web sürümünün deposu: `backend.ts` ile aynı işler, sunucuya sorularak. `npm run web:build` onun yerine bunu koyar. */
export const backend: Backend = only<Backend>({
  open,
  // Yazılan önce tarayıcıda saklanır; sunucuya gidişi `outbox.ts` izler.
  apply: async (ops) => {
    for (const op of ops) if (op.op === "content") wrote.set(op.id, op);
    outbox.add(ops);
  },
  content: async (id) => {
    // Önceki sekmeden kalan, daha gönderilememiş yazı sunucudakinden yenidir.
    const waiting = outbox.contentOf(id);
    if (waiting) return waiting.content;
    const { content, rev } = await post<{ content: Json; rev: number }>("content", { id });
    outbox.readContent(id, rev);
    return content;
  },
  search: (query, narrow) => settled<Hit[]>("search", { query, narrow }),
  held: () => settled<What[]>("held"),
  pageStart: async (id) => {
    const waiting = outbox.contentOf(id);
    return waiting ? linesFrom(waiting.text) : post<string[]>("pageStart", { id });
  },
  linksTo,
  mentionsOf: async (id) => {
    const found = await post<Mention[]>("mentionsOf", { id });
    // Az önce bağlantıya çevrilen anma listede kalmasın.
    return found.filter((mention) => !outbox.contentOf(mention.id)?.links.includes(id));
  },
  graph: () => settled("graph"),
  openTasks,
  recentNotes,
  notes: async (id) => {
    const notes = await settled<Note[]>("notes", { id });
    outbox.readNotes(notes);
    return outbox.withWaiting(id, notes);
  },
  versions: (id) => settled<Version[]>("versions", { id }),
  clean: () => post("clean"),
  backUp: async () => false,
  backups: async () => [],
  restoreFile,
  // Telefon, takvim dosyasını türünden tanıyıp takvime vermeyi önerir.
  exportText: async (name, text) => download(name, new Blob([text], { type: name.endsWith(".ics") ? "text/calendar;charset=utf-8" : "text/plain" })),
  exportZip,
  addImage: (image) => addImage(image),
  fetchImage: async (url) => {
    const { body } = await outside(url, "image");
    return addImage(new Blob([body]), new URL(url).pathname.split("/").at(-1));
  },
  addFile: (file) => addFile(file, file.name),
  fileExists: async (id) => {
    if (uploads.address(id)) return true;
    const { ok, status, headers } = await fetch(remoteUrl(shown, id), { method: "HEAD" });
    if (!ok && status !== 404) throw { kind: "other", message: "dosyaya bakılamadı", busy: busyFor({ status, headers }) };
    return ok;
  },
  openFile: async (id, name) => void (await saveFile(id, name)),
  saveFile,
  savePicture: async (picture, name) => download(name, plain(picture)),
  readSite: (url) => outside(url, "page"),
  print: printInFrame,
  spaces: {
    list: () => ofAccount("list"),
    add: (id, name, icon) => ofAccount("add", { id, name, icon }),
    change: (id, change) => ofAccount("change", { id, ...change }),
    open: async (id) => {
      const list = await post<SpaceList>("enter", { id }, { space: "" });
      // Yazılanlar gitmeden geçilirse eski alanın kaydı yolda kalırdı; giderse gider, gitmezse tarayıcıda bekler.
      await outbox.send();
      return list;
    },
    look: (id) => post("look", {}, { space: id }),
    apply: applyTo,
    delete: (id) => ofAccount("delete", { id, from: shown }),
    restore: (id) => ofAccount("restoreSpace", { id }),
    erase: (id) => ofAccount("erase", { id: id ?? null }),
  },
  mirror: only<Backend["mirror"]>({ load: async () => null, addFile: (file): Promise<FileInfo> => backend.addFile(file) }),
  voice: only<Backend["voice"]>({ left: async () => null }),
  speech: only<Backend["speech"]>({ model: async () => ({ ready: false, loading: false, size: 0 }), onLoad: never, onPart: never }),
  meaning: only<Backend["meaning"]>({ state: async () => ({ ready: false, size: 0, preparing: null, problem: null }), onLoad: never, onPrepare: never }),
  assistant: only<Backend["assistant"]>({ sizes: async () => [], chats: async () => [], hasKey: async () => false, onLoad: never }),
  plugs: only<Backend["plugs"]>({}),
});
