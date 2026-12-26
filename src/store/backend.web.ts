import { readZip } from "../import/zip";
import { readAddress } from "../shell/address";
import { never, only } from "./absent";
import type { Account, backend as desktop, Restored } from "./backend";
import { linesFrom } from "./lines";
import { listen } from "./live";
import { Outbox, partsOf } from "./outbox";
import { tabShelf } from "./shelf";
import type { Received, Sync } from "./sync";
import type { FileInfo, Hit, Json, Mention, Note, Op, OpenTask, RecentNote, Snapshot, SpaceList, Task, Version } from "./types";
import { zipOf } from "./zip";

type Backend = typeof desktop;

export const MAX_FILE_SIZE = 25 * 1024 * 1024;
export const fileUrl = (id: string) => `/api/file/${encodeURIComponent(id)}`;

async function post<T>(work: string, body: object = {}, { space = shown, last = false } = {}): Promise<T> {
  const answer = await fetch(`/api/${work}${space ? `?space=${space}` : ""}`, { method: "POST", headers: { "content-type": "application/json", ...(person && { "x-person": person.who }) }, body: JSON.stringify(body), keepalive: last });
  // Sunucu yerine başka bir şey yanıt verdiyse gövde okunamaz; o da kayıt hatasıdır.
  const said = (await answer.json()) as T;
  if ((said as { kind?: unknown } | null)?.kind === "signedOut" && answer.status === 401) outbox.signOut();
  if (!answer.ok) throw said;
  return said;
}

/** Bu sekmenin hesabı. Sunucu her istekte buna bakar: arada başka hesaba geçildiyse istek reddedilir. */
let person: { who: string; email: string | null } | undefined;
/** Ekrandaki notların alanı. */
let shown = "";
const tab = crypto.randomUUID();
const outbox = new Outbox(
  tab,
  {
    send: (space, body, last) => post("apply", body, { space, last }),
    changes: (space, since) => post("changes", { since }, { space }),
    content: (space, id) => post("content", { id }, { space }),
  },
  tabShelf(tab),
);
export const sync: Sync = outbox;
/** Sayfa kapanıyor ya da arkaya geçiyor. */
export const leave = () => outbox.leave();
/** Sayfa şimdi kapanırsa yazılan bir şey kaybolur mu? */
export const wouldLose = () => outbox.wouldLose();

let listening = false;
async function open(): Promise<Snapshot> {
  person = await post<NonNullable<typeof person>>("me");
  outbox.enter(person.who);
  // Kapanan sekmede kalan yazılar, notlar okunmadan önce yerine ulaşsın.
  await outbox.sweep().catch((error) => console.error("Bekleyen yazılar gönderilemedi", (error as Error).name));
  const snapshot = await post<Snapshot & { rev: number }>("open", {}, { space: readAddress(location.pathname).space ?? "" });
  shown = snapshot.space!;
  outbox.start(snapshot);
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
    if (!(await outbox.send())) return false;
    await post("signOut", { everywhere });
    outbox.signOut();
    // Açık sayfaların listesi sonraki hesaba kalmasın.
    sessionStorage.clear();
    location.replace("/");
    return true;
  },
  leftovers: () => outbox.leftovers(),
  discard: () => outbox.discard(),
};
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
/** Sunucu daha büyüğünü bellekte açamaz. */
const MAX_BACKUP = 32_000_000;
async function restoreFile(file: Blob): Promise<Restored> {
  let backup: Json;
  try {
    const packed = new Uint8Array(await file.slice(0, 2).arrayBuffer());
    const inside = packed[0] === 0x50 && packed[1] === 0x4b ? (await readZip(file)).find(({ path }) => path === BACKUP_FILE) : undefined;
    backup = JSON.parse(new TextDecoder().decode(inside ? await inside.read() : new Uint8Array(await file.arrayBuffer()))) as Json;
  } catch {
    throw { kind: "invalid", message: "dosya bir Mindfern yedeği değil" };
  }
  if (new Blob([JSON.stringify(backup)]).size > MAX_BACKUP) throw { kind: "full", message: "yedek çok büyük" };
  if (!(await outbox.send())) throw { kind: "other", message: "bekleyen kayıt gönderilemedi" };
  return post("restore", { backup });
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

/** Web sürümünün deposu: `backend.ts` ile aynı işler, sunucuya sorularak. `npm run web:build` onun yerine bunu koyar. */
export const backend: Backend = only<Backend>({
  open,
  // Yazılan önce tarayıcıda saklanır; sunucuya gidişi `outbox.ts` izler.
  apply: async (ops) => {
    for (const op of ops) if (op.op === "content") wrote.set(op.id, op);
    outbox.add(ops);
  },
  content: async (id) => {
    const { content, rev } = await post<{ content: Json; rev: number }>("content", { id });
    outbox.readContent(id, rev);
    return content;
  },
  search: (query) => settled<Hit[]>("search", { query }),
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
  notes: (id) => settled<Note[]>("notes", { id }),
  versions: (id) => settled<Version[]>("versions", { id }),
  clean: () => post("clean"),
  backUp: async () => false,
  backups: async () => [],
  restoreFile,
  exportText: async (name, text) => download(name, new Blob([text], { type: "text/plain" })),
  exportZip: async (name, texts, _, all) => {
    const encode = new TextEncoder();
    const files = texts.map(({ path, text, base64 }) => ({ path, bytes: base64 ? Uint8Array.from(atob(text), (char) => char.charCodeAt(0)) : encode.encode(text) }));
    if (all) files.push({ path: BACKUP_FILE, bytes: encode.encode(JSON.stringify(await settled<Json>("backup"))) });
    return download(name, zipOf(files));
  },
  print,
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
