import { printInFrame } from "./paper";
import { readZip, type Source } from "../import/zip";
import { readAddress } from "../shell/address";
import { never, only } from "./absent";
import type { Account, Attachment, backend as desktop, Cloud, Downloaded, Everything, Restored } from "./backend";
import { type BackupPart, restoreParts, wholeBackup } from "./backup-parts";
import { digestOf, fileIdsIn, HEAD, imageMime, isFileId, PLAIN } from "./kinds";
import { busyFor, patient } from "./busy";
import { contentKey, Copy, COPY_AGE, type Owner } from "./copy";
import { linesFrom } from "./lines";
import { listen } from "./live";
import { Outbox, partsOf } from "./outbox";
import type { Links } from "./cloud";
import { Push } from "../reminders/push";
import { Shares } from "../share/shares";
import { fileShelf, forget, tabShelf } from "./shelf";
import { type Contents, limitOf, type Received, type Sync } from "./sync";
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

/** `wait` verilirse o kadar sürede yanıt gelmeyen istek bağlantı yok sayılır. */
async function post<T>(work: string, body: object = {}, { space = shown, last = false, ask = fetch as typeof patient, wait = 0 } = {}): Promise<T> {
  let answer: Response;
  let said: T;
  try {
    answer = await ask(`/api/${work}${space ? `?space=${space}` : ""}`, { method: "POST", headers: { "content-type": "application/json", ...(person && { "x-person": person.who }) }, body: JSON.stringify(body), keepalive: last, ...(wait && { signal: AbortSignal.timeout(wait) }) });
    // Sunucu yerine başka bir şey yanıt verdiyse (otel ağının giriş sayfası gibi) gövde okunamaz; o da bağlantı yok demektir.
    said = (await answer.json()) as T;
  } catch (error) {
    throw { kind: "offline", message: `sunucuya ulaşılamadı: ${(error as Error).name}` };
  }
  if ((said as { kind?: unknown } | null)?.kind === "signedOut" && answer.status === 401) outbox.signOut();
  if (!answer.ok) {
    const limit = limitOf(said);
    if (limit) outbox.rest(limit);
    throw said;
  }
  return said;
}

/** Bu sekmenin hesabı. Sunucu her istekte buna bakar: arada başka hesaba geçildiyse istek reddedilir. */
interface Person {
  who: string;
  email: string | null;
  /** Hesabı sahip kapatmış: yalnız indirilir ve silinir, hiçbir şey gönderilmez. */
  closed?: true;
}
let person: Person | undefined;
/** Ekrandaki notların alanı. */
let shown = "";
const tab = crypto.randomUUID();
/** Notların bu cihazda, internet yokken okunan kopyası. */
const copy = new Copy();
/** Tarayıcıda yer kalmadıysa önce kopya küçülür: gönderilmemiş yazı ondan önemlidir. */
function roomy<S extends { put(...what: never[]): Promise<void> }>(shelf: S): S {
  const put = shelf.put.bind(shelf) as (...what: never[]) => Promise<void>;
  shelf.put = (...what: never[]) =>
    put(...what)
      .catch(() => copy.makeRoom().then(() => put(...what)))
      .catch(() => copy.erase().then(() => put(...what)));
  return shelf;
}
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
  roomy(fileShelf()),
);
const outbox = new Outbox(
  tab,
  {
    send: async (space, body, last) => {
      const answer = await post<Received>("apply", body, { space, last, wait: hurry || (last ? 0 : LONG_WAIT + Math.round(JSON.stringify(body).length / 20)) });
      const problems = new Set(answer.results.flatMap(({ id, problem }) => (problem ? [id] : [])));
      const done = new Set(answer.results.map(({ id }) => id));
      const ids = body.batches.flatMap(({ id, ops }) => (done.has(id) && !problems.has(id) ? fileIdsIn(JSON.stringify(ops)) : []));
      uploads.delivered(space, ids, answer.lacking);
      return answer;
    },
    changes: (space, since) => post("changes", { since }, { space, wait: 2 * LONG_WAIT }),
    content: async (space, id) => {
      const found = await post<Content>("content", { id }, { space, wait: LONG_WAIT });
      void keepContent(id, found, space);
      return found;
    },
  },
  roomy(tabShelf(tab)),
);
outbox.attach(uploads);
/** Hesap silindi; burada ya da başka bir cihazda. Bu tarayıcıda bekleyenleri de silip giriş ekranına döner. */
async function goodbye() {
  outbox.abandon();
  await push.forget();
  uploads.abandon();
  await copy.erase();
  await shares.erase();
  await forget(person!.who).catch((error) => console.error("Tarayıcıdaki kopya silinemedi", (error as Error).name));
  sessionStorage.clear();
  location.replace(`/?giris=${person!.closed ? "kapali-silindi" : "silindi"}`);
}
outbox.onErased = () => void goodbye();
// Oturumu kapanan hesabın notları bu cihazda okunur kalmasın: başka yerden "her yerden çık" denmiş olabilir.
outbox.onSignOut = (told) => {
  void copy.erase(person?.who);
  const who = person?.who ?? guest;
  if (who) void shares.leave(who, told);
  void push.forget();
};

// ——— İnternetsiz okuma ———

type Content = { content: Json; rev: number };
/** Açılışta sunucu bu sürede yanıt vermezse, kopya varsa onunla açılır. */
const OPEN_WAIT = 8000;
const READ_WAIT = 12_000;
/** Bağlantı yok denmişken kopyası olan şey için ancak bu kadar beklenir: bağlı görünüp yanıt vermeyen ağda her okuma sırayla beklerdi. */
const AWAY_WAIT = 2000;
const waitOf = () => (outbox.away ? AWAY_WAIT : READ_WAIT);
/** Kopyası olmayanı isterken ve gönderirken (büyük yazıya, boyuna göre daha çok). Yanıt hiç gelmezse arkadaki her şey onu beklerdi; yinelenen kaydı sunucu tanır. */
const LONG_WAIT = 60_000;
/** Kopya bu kadar durulunca yazılır; her tuşta bütün sayfa listesi yazılmasın. */
const COPY_DELAY = 5000;
/** İçerikler bundan sık istenmez; her istek günlük haktan yer. */
const FETCH_EVERY = 60_000;
/** Açılmamış olsa da kopyalanan, en son değişmiş sayfalar. */
const COPIED = 200;
/** Sunucu bir istekte en çok bu kadar sayfanın içeriğini verir. */
const ASKED = 50;

/** Sunucudan okunamıyor: bağlantı yok, sunucu bozuk ya da günlük hak dolu. Kişi yine kopyadan okur, yazdıkları sırada bekler. */
const isOut = (error: unknown) => ["offline", "other"].includes(errorKind(error)) || limitOf(error) !== undefined;

/** Kopya, sayfanın o andaki hâline göre damgalanır. */
const keepContent = (id: string, { content, rev }: Content, space = shown) => copy.put(contentKey(space, id), { content, rev }, { rev, stamp: outbox.pageOf(id)?.edited_at ?? 0 });
outbox.onWritten = async (contents) => {
  // Yavaş bir disk göndermeyi durdurmasın.
  await Promise.race([Promise.all(contents.map(({ id, content, rev }) => keepContent(id, { content, rev }))), new Promise((done) => setTimeout(done, 2000))]);
};
/** Sunucuya sorar, yanıtı saklar; bağlantı yoksa son saklananı verir. */
async function orCopy<T>(key: string, ask: () => Promise<T>): Promise<T> {
  try {
    const found = await ask();
    void copy.put(key, found);
    return found;
  } catch (error) {
    const kept = isOut(error) ? await copy.get<T>(key) : undefined;
    if (kept === undefined) throw error;
    return kept;
  }
}

let copying: ReturnType<typeof setTimeout> | undefined;
/** Sayfaların ve ayarların kopyasını yeniler. */
function copyNow() {
  clearTimeout(copying);
  copying = undefined;
  // Defteri açmadan ya da hesaptan çıkınca `base` boştur; dolu kopyanın üstüne yazılmasın.
  if (shown) void copy.putSpace(shown, outbox.base());
}
outbox.onBase = () => {
  copying ??= setTimeout(copyNow, COPY_DELAY);
  fetchTimer ??= setTimeout(() => ((fetchTimer = undefined), void fetchContents()), Math.max(COPY_DELAY, fetched + FETCH_EVERY - Date.now()));
};
let fetching = false;
let fetched = 0;
let fetchTimer: ReturnType<typeof setTimeout> | undefined;
/** Son değişen ve daha önce açılmış sayfaların kopyalarını, eskimişlerse, topluca yeniler. */
async function fetchContents() {
  if (fetching || outbox.away || outbox.state === "signedOut" || !shown) return;
  fetching = true;
  fetched = Date.now();
  try {
    const space = shown;
    const { pages, settings } = outbox.base();
    const stamps = await copy.stamps(contentKey(space, ""));
    const live = pages.filter(({ trashed_at }) => trashed_at === null).sort((a, b) => b.edited_at - a.edited_at);
    const recent = new Set(Array.isArray(settings.recent) ? settings.recent : []);
    const wanted = live.filter(({ id }, at) => at < COPIED || stamps.has(id) || recent.has(id)).filter(({ id, edited_at }) => stamps.get(id) !== edited_at && !outbox.writtenPages.has(id));
    for (let ids = wanted.map(({ id }) => id); ids.length && shown === space; ) {
      const now = ids.splice(0, ASKED);
      const found = await post<Contents>("contents", { ids: now }, { space });
      for (const { page, content, rev } of found.pages) await keepContent(page, { content: JSON.parse(content) as Json, rev }, space);
      // İçeriği olmayan sayfa da bilinsin ki internetsizken boş açılabilsin.
      for (const id of found.none) await keepContent(id, { content: null, rev: 0 }, space);
      ids = [...found.left, ...ids];
    }
  } catch (error) {
    // Hak dolmuş ya da bağlantı kopmuş olabilir; kopya sonraki değişiklikte tamamlanır.
    if (errorKind(error) === "other") console.error("Cihazdaki kopya tamamlanamadı", error);
  }
  fetching = false;
}
outbox.onBack = () => {
  // İnternetsiz açılan oturum daha doğrulanmamıştır: hesap bu arada kapanmış, silinmiş ya da değişmiş olabilir.
  void post<Person>("me")
    .then(async (now) => {
      if (now.closed) return location.reload();
      await copy.enter({ who: now.who, email: now.email, seen: Date.now(), space: shown });
      await outbox.sweepLate();
      onBase();
    })
    .catch(() => {});
};
const onBase = () => outbox.onBase();
addEventListener("offline", () => shown && outbox.leaveLine(Date.now()));
addEventListener("visibilitychange", () => document.visibilityState === "hidden" && copying && copyNow());
export const sync: Sync = outbox;
export const links: Links | undefined = undefined;
export const push = new Push(<T>(work: string, body?: object) => post<T>(work, body, { space: "" }), () => person?.who);
export const shares = new Shares(() => person?.who);
export const FILES_CAME = "mindfern-files";
/** Sayfa kapanıyor ya da arkaya geçiyor. */
export const leave = () => outbox.leave();
/** Sayfa şimdi kapanırsa yazılan bir şey kaybolur mu? */
export const wouldLose = () => outbox.wouldLose();

let listening = false;
/** Bu cihazda en son açık olan hesap; oturumu bitmişse `person` hiç öğrenilmez. */
let guest: string | undefined;
/** Açılış sürerken giden isteklerin süresi; kopya varsa yavaş ağda bekletilmez. */
let hurry = 0;
async function open(): Promise<Snapshot> {
  const owner = await copy.owner();
  // Yazı, bu cihazda açık olan hesap için paylaşıldı; oturumu kapanmışsa da başka hesaba sorulmasın.
  guest = owner?.who;
  if (owner) await shares.claim(owner.who);
  if (owner && Date.now() - owner.seen > COPY_AGE) await copy.erase();
  else if (owner) hurry = OPEN_WAIT;
  try {
    return await openHere();
  } catch (error) {
    if (!isOut(error) || !hurry || !owner) throw error;
    return await openCopy(owner, error);
  } finally {
    hurry = 0;
  }
}
async function openHere(): Promise<Snapshot> {
  person = await post<Person>("me", {}, { wait: hurry });
  outbox.enter(person.who);
  await uploads.enter(person.who).catch((error) => console.error("Bekleyen dosyalar okunamadı", (error as Error).name));
  if (person.closed) {
    await copy.erase();
    await push.forget();
    throw { kind: "accountClosed", message: "hesap kapatılmış" };
  }
  await copy.enter({ who: person.who, email: person.email, seen: Date.now() });
  // Kapanan sekmede kalan yazılar, notlar okunmadan önce yerine ulaşsın.
  await outbox.sweep().catch((error) => console.error("Bekleyen yazılar gönderilemedi", errorKind(error)));
  const snapshot = await post<Snapshot & { rev: number }>("open", {}, { space: readAddress(location.pathname).space ?? "", wait: hurry });
  await copy.enter({ who: person.who, email: person.email, seen: Date.now(), space: snapshot.space! });
  return show(snapshot);
}
/** İnternet yok: bu cihazdaki kopya açılır. Bekleyen yazılar üstündedir; bağlantı gelince aradaki her şey istenir. */
async function openCopy(owner: Owner, error: unknown): Promise<Snapshot> {
  copy.resume(owner);
  const space = readAddress(location.pathname).space ?? owner.space ?? "";
  const kept = await copy.space(space);
  if (!kept) throw error;
  person = { who: owner.who, email: owner.email };
  outbox.enter(owner.who);
  await uploads.enter(owner.who).catch(() => {});
  outbox.leaveLine(kept.at);
  const { pages, settings, rev } = kept;
  return show({ pages, settings, rev, space });
}
async function show(found: Snapshot & { rev: number }): Promise<Snapshot> {
  shown = found.space!;
  outbox.start(found);
  const snapshot = await outbox.adopt(found).catch(() => found);
  uploads.start(shown);
  void uploads.push();
  if (!listening) {
    listening = true;
    installShell();
    // Açılışı bekletmesin; internetsiz açıldıysa sonraki açılışta bakılır.
    if (!outbox.away) setTimeout(() => void push.refresh().catch((error) => console.error("Bildirim aboneliği yenilenemedi", errorKind(error))), 3000);
    listen(`${location.origin.replace("http", "ws")}/api/live?space=${shown}&tab=${tab}&who=${person!.who}`, outbox, () => post("me", {}, { wait: OPEN_WAIT }));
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
    await copy.erase();
    await shares.erase();
    await push.forget();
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
export const tied = undefined;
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
    const asked = orCopy(`openTasks ${shown}`, () => post<OpenTask[]>("openTasks", {}, { wait: waitOf() }));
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
  const found = new Map((await orCopy(`recentNotes ${shown}`, () => post<RecentNote[]>("recentNotes", {}, { wait: waitOf() }))).map((note) => [note.id, note]));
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
const ofAccount = (work: string, body?: object, wait = 0) => post<SpaceList>(work, body, { space: "", wait }).then(here);

const BACKUP_FILE = "mindfern.json";
/** Sekmenin çökmemesi için. Bir hesaba 50 MB yazı sığar; sunucuya parça parça gider. */
const MAX_BACKUP = 200_000_000;
const bad = (message: string) => ({ kind: "invalid", message });

/** Saklanan dosyanın kendisi. Sunucuda da yoksa `undefined`; ulaşılamıyorsa hata verir. `old`: silinmişse yedek için bekletilen kopyası. */
async function blobOf(id: string, space = shown, old = false): Promise<Blob | undefined> {
  const here = uploads.blob(id, space);
  if (here) return here;
  const answer = await patient(`${remoteUrl(space, id)}${old ? "&old=1" : ""}`);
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
async function pack(space: string, texts: Texts, attachments: Attachment[], backup?: { files: BackupFile[] }, missing: string[] = [], old = false) {
  const encode = new TextEncoder();
  const files = texts.map(({ path, text, base64 }) => ({ path, bytes: base64 ? Uint8Array.from(atob(text), (char) => char.charCodeAt(0)) : encode.encode(text) }));
  const places = new Map(attachments.map(({ id, path }) => [id, path]));
  const put = async (id: string, path: string) => {
    const blob = await blobOf(id, space, old);
    if (blob) files.push({ path, bytes: new Uint8Array(await blob.arrayBuffer()) });
    return !!blob;
  };
  if (!backup) for (const [id, path] of places) await put(id, path);
  else {
    const known = new Set(backup.files.map(({ id }) => id));
    if (!old) backup.files.push(...uploads.unsent(space).filter(({ id }) => !known.has(id)));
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
/** Kendiliğinden alınmış bir yedek; her satırı bir parçadır. Yarıda kopan yanıtın sonu eksik kalır, o zaman hiç verilmez. */
async function dayOf(day: string): Promise<{ files: BackupFile[] } & Json> {
  let text: string;
  let answer: Response;
  try {
    answer = await patient(`/api/backupDay?space=${shown}`, { method: "POST", headers: { "content-type": "application/json", "x-person": person!.who }, body: JSON.stringify({ at: Number(day) }) });
    text = await answer.text();
  } catch (error) {
    throw { kind: "offline", message: `sunucuya ulaşılamadı: ${(error as Error).name}` };
  }
  if (!answer.ok) throw JSON.parse(text);
  const parts = text.trimEnd().split("\n").map((line) => JSON.parse(line) as BackupPart);
  if (parts.at(-1)!.next) throw { kind: "other", message: "yedek yarım geldi" };
  return (await wholeBackup(async () => parts.shift()!)) as unknown as { files: BackupFile[] } & Json;
}
/** Dosyaların kopyasını sunucu kendisi geri koyar. */
async function restoreDay(day: string): Promise<Restored> {
  const backup = await dayOf(day);
  if (!(await outbox.send())) throw { kind: "other", message: "bekleyen kayıt gönderilemedi" };
  return restoreParts(backup, (part) => post<Restored>("restore", { backup: part }));
}
async function saveDay(day: string, name: string, readable: Everything["readable"]) {
  const backup = await dayOf(day);
  const { texts, attachments } = await readable(backup);
  const missing: string[] = [];
  return { name: download(`${name}.zip`, zipOf(await pack(shown, texts, attachments, backup, missing, true))), missing };
}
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
    // Bağlantı yoksa beklenmez; varsa sunucudaki yenidir.
    const kept = await copy.get<Content>(contentKey(shown, id));
    const found = await post<Content>("content", { id }, { wait: kept ? waitOf() : LONG_WAIT }).then(
      (now) => (void keepContent(id, now), now),
      (error) => (isOut(error) && kept) || Promise.reject(error),
    );
    outbox.readContent(id, found.rev, found === kept);
    return found.content;
  },
  contents: async (ids) => {
    const found = new Map<string, Json>();
    const space = shown;
    const take = (id: string, { content, rev }: Content, copied = false) => {
      outbox.readContent(id, rev, copied);
      found.set(id, content);
      if (!copied) void keepContent(id, { content, rev }, space);
    };
    const asked = ids.filter((id) => {
      const waiting = outbox.contentOf(id);
      if (waiting) found.set(id, waiting.content);
      return !waiting;
    });
    const copies = new Map((await Promise.all(asked.map(async (id) => [id, await copy.get<Content>(contentKey(space, id))] as const))).flatMap(([id, kept]) => (kept ? [[id, kept] as const] : [])));
    const ask = async (left: string[], wait: () => number) => {
      try {
        while (left.length) {
          const now = left.slice(0, ASKED);
          const answer = await post<Contents>("contents", { ids: now }, { space, wait: wait() });
          left.splice(0, now.length, ...answer.left);
          for (const { page, content, rev } of answer.pages) take(page, { content: JSON.parse(content) as Json, rev });
          for (const id of answer.none) take(id, { content: null, rev: 0 });
        }
      } catch (error) {
        if (!isOut(error)) console.error("Sayfalar okunamadı", errorKind(error));
        // Bağlantı yoksa bu cihazdaki kopyalarla sürer; kopyası olmayan okunamamış sayılır.
        for (const id of isOut(error) ? left : []) if (copies.has(id)) take(id, copies.get(id)!, true);
      }
    };
    // Tek sayfadaki gibi: kopyası olan çok beklemez, olmayan yavaş ağda da gelir.
    await Promise.all([ask(asked.filter((id) => copies.has(id)), waitOf), ask(asked.filter((id) => !copies.has(id)), () => (outbox.away && ids.length > 1 ? AWAY_WAIT : LONG_WAIT))]);
    return found;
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
    const notes = await orCopy(`notes ${shown} ${id}`, () => settled<Note[]>("notes", { id }));
    outbox.readNotes(notes);
    return outbox.withWaiting(id, notes);
  },
  versions: (id) => settled<Version[]>("versions", { id }),
  clean: () => post("clean"),
  backUp: async () => false,
  backups: () => post<{ at: number; size: number }[]>("backups").then((found) => found.map(({ at, size }) => ({ day: String(at), size }))),
  restoreDay,
  saveDay,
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
    const answer = await fetch(remoteUrl(shown, id), { method: "HEAD" }).catch(() => undefined);
    if (!answer) {
      // Bağlantı yok; bu tarayıcıda daha önce gösterilmişse tarayıcının kendi kopyası açılır.
      const blob = await fetch(remoteUrl(shown, id), { cache: "force-cache" }).then((kept) => (kept.ok ? kept.blob() : undefined), () => undefined);
      if (!blob) throw { kind: "offline", message: "sunucuya ulaşılamadı" };
      uploads.lend(id, blob);
      return true;
    }
    const { ok, status, headers } = answer;
    if (!ok && status !== 404) throw { kind: "other", message: "dosyaya bakılamadı", busy: busyFor({ status, headers }) };
    return ok;
  },
  openFile: async (id, name) => void (await saveFile(id, name)),
  saveFile,
  savePicture: async (picture, name) => download(name, plain(picture)),
  readSite: (url) => outside(url, "page"),
  print: printInFrame,
  spaces: {
    list: async () => {
      const kept = await copy.spaces();
      const list = await ofAccount("list", {}, kept ? waitOf() : LONG_WAIT).catch((error) => (isOut(error) && kept) || Promise.reject(error));
      void copy.putSpaces(list);
      return here(list);
    },
    // Tek isteğe sığmayan sayfalar sonra, parça parça gider.
    add: (id, name, icon, ops) => ofAccount("add", { id, name, icon, ...(partsOf(ops).length === 1 && { batch: { id: crypto.randomUUID(), tab, ops } }) }),
    change: (id, change) => ofAccount("change", { id, ...change }),
    open: async (id) => {
      const list = await post<SpaceList>("enter", { id }, { space: "" }).catch(async (error) => {
        // Kopyası olan alana internetsiz de geçilir.
        const kept = isOut(error) && (await copy.space(id)) ? await copy.spaces() : undefined;
        return kept ? { ...kept, open: id } : Promise.reject(error);
      });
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

/** Uygulamanın kendisi internetsiz de açılsın diye dosyalarını saklar (`server/sw.js`). Notlara dokunmaz; onların kopyası `copy.ts`tedir. */
function installShell() {
  if (!import.meta.env.PROD || !navigator.serviceWorker) return;
  navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch((error) => console.error("Uygulama internetsiz açılmaya hazırlanamadı", (error as Error).name));
  // Yer daralınca tarayıcı notların kopyasını kendiliğinden silmesin. Firefox bunu bir pencereyle sorar; orada istenmez.
  if (!/Firefox/.test(navigator.userAgent)) void navigator.storage?.persist?.().catch(() => {});
}
