import type { Json } from "../../src/store/types";
import type { Changes, Sent } from "../../src/store/sync";
import { accountOf } from "./account";
import { collect, restore } from "./backup";
import { answerOf, sqlOf } from "./durable";
import type { Env } from "./index";
import { Files } from "./files";
import * as find from "./search";
import { FIRST, gone, sharedOf, withShared } from "./spaces";
import { StoreError } from "./sql";
import { forApp, named, Store } from "./store";
import type { NotebookWork } from "./works";

/** Bundan büyük haber gönderilmez; sekme değişiklikleri kendisi ister. */
const LONGEST_NEWS = 500_000;

/** Haber bağlantısını hangi oturumun, ne zamana kadar açtığı. */
interface Seen {
  session: string;
  until: number;
  /** Bağlı uygulama; ona yalnız sıra numarası gider. */
  app?: boolean;
}
const seenBy = (socket: WebSocket) => socket.deserializeAttachment() as Seen;

/** Bir çalışma alanının defteri: kendi SQLite veritabanı olan Durable Object. */
export class Notebook {
  private store: Store | undefined;
  private files: Files | undefined;
  /** Alan kalıcı silinirken yeni istek alınmaz. */
  private closing = false;
  /** Yazılan satırlar; toplu yükleme günlük hakka göre yavaşlar. */
  private readonly count = { read: 0, written: 0 };

  constructor(
    private readonly state: DurableObjectState,
    private readonly env: Env,
  ) {
    // Sekmenin "orada mısın" sorusu uyuyan nesneyi uyandırmadan yanıtlanır.
    state.setWebSocketAutoResponse(new WebSocketRequestResponsePair("?", "!"));
  }

  fetch(request: Request): Promise<Response> {
    return answerOf(async () => {
      const { pathname, searchParams } = new URL(request.url);
      const [, side, work] = pathname.split("/");
      const [owner, space] = [request.headers.get("x-owner")!, request.headers.get("x-space")!];
      this.files ??= new Files(this.env, owner, space, () => this.store);
      if (side === "inside") return this.inside(work!, (await request.json()) as { session?: string | null });
      if (this.closing) throw gone();
      if (!this.store) {
        const sql = sqlOf(this.state, this.count);
        // Yalnız ilk alan kendiliğinden kurulur; öbürlerini hesap kurar. Silinen alanın yerine boşu açılmaz.
        if (!(space === FIRST && work === "open") && !Store.exists(sql)) throw gone();
        this.store = new Store(sql);
      }
      if (work === "live") return this.listen(searchParams.get("tab"), request.headers.get("x-session")!, Number(request.headers.get("x-until")), request.headers.has("x-app"));
      if (work === "addFile") return this.files.add(request);
      const body = ((await request.json()) ?? {}) as Record<string, unknown>;
      return this.answer(work as NotebookWork, body, owner, space, request.headers.has("x-app"));
    });
  }

  /** Hesabın istediği işler; dışarıdan çağrılamaz. */
  private async inside(work: string, { session }: { session?: string | null }) {
    if (work === "signOut") return this.tell({ signedOut: true }, this.state.getWebSockets().filter((socket) => session === null || seenBy(socket).session === session));
    if (work === "create") this.store = new Store(sqlOf(this.state, this.count));
    else if (work === "wipe") {
      this.store = undefined;
      // Önce dosyalar: yarıda kalırsa alan listede durur, yeniden denenir.
      this.closing = true;
      try {
        await this.files!.wipe();
        await this.state.storage.deleteAll();
      } finally {
        this.closing = false;
      }
    }
    if (work !== "create") this.tell({ gone: true });
  }

  private async answer(work: NotebookWork, body: Record<string, unknown>, owner: string, space: string, app: boolean): Promise<unknown> {
    const store = this.store!;
    const { sql } = store;
    const { id } = body;
    switch (work) {
      case "open":
      case "look": {
        const shared = body.shared as Record<string, Json> | null;
        const { settings, ...rest } = store.snapshot();
        // İlk açılışta ortak ayarlar bu alandan alınır.
        if (!shared) await this.share(owner, sharedOf(settings));
        return { ...rest, settings: shared ? withShared(settings, shared) : settings, space, ...(work === "look" && { tasks: find.openTasks(sql) }) };
      }
      case "apply": {
        const via = body.via as string;
        const sockets = this.state.getWebSockets().filter((socket) => !this.state.getTags(socket).includes(via));
        const before = this.count.written;
        const { answer, others } = store.receive(body as unknown as Sent, sockets.length > 0, app);
        if (body.keep) answer.rows = this.count.written - before;
        if (app && answer.news) answer.news = forApp(answer.news);
        if (others) this.tell(others, sockets);
        await this.dropFiles(store);
        // Uygulamanın yazabildiği ayarların hiçbiri alanlar arasında ortak değildir.
        const shared = app ? {} : this.sharedIn(body as unknown as Sent, answer.results);
        if (Object.keys(shared).length) await this.share(owner, shared);
        return answer;
      }
      case "changes":
        return app ? forApp(store.changes(body.since)) : store.changes(body.since);
      case "contents":
        return store.contents(body.ids);
      case "fill":
        return store.fill(body.on) ?? null;
      case "content":
        return store.contentAt(id);
      case "search":
        return find.search(sql, String(body.query ?? "").slice(0, 1000));
      case "pageStart":
        return find.pageStart(sql, named(id));
      case "linksTo":
        return find.linksTo(sql, named(id));
      case "mentionsOf":
        return find.mentionsOf(sql, named(id));
      case "graph":
        return find.graph(sql);
      case "openTasks":
        return find.openTasks(sql);
      case "recentNotes":
        return find.recentNotes(sql);
      case "notes":
        return store.ofPage("comments", id);
      case "versions":
        return store.ofPage("versions", id);
      case "clean":
        if (!store.clean()) return null;
        await this.dropFiles(store);
        await this.files!.sweep();
        return null;
      case "backup":
        return collect(store);
      case "restore": {
        const done = restore(store, body.backup);
        this.tell({ rev: store.rev() });
        return done;
      }
    }
    throw new StoreError("missing", "böyle bir iş yok");
  }

  /** Defterden düşen dosyaları depodan da siler. Olmazsa yazılan kayıt geri alınmaz; kalanı günlük temizlik bulur. */
  private async dropFiles(store: Store) {
    const ids = store.dropped.splice(0);
    if (ids.length) await this.files!.drop(ids).catch((error) => console.error("dosya silinemedi", (error as Error).name));
  }

  /** Yazılan ayarların bütün alanlarda aynı olanları. */
  private sharedIn({ batches }: Sent, results: { problem?: unknown }[]): Record<string, Json> {
    const written: Record<string, Json> = {};
    batches.forEach(({ ops }, i) => {
      // Yazılamayan kayıtta durulur; arkasındakilerin sonucu yoktur.
      if (!results[i] || results[i].problem) return;
      for (const op of ops) if (op.op === "put" && op.table === "settings" && "value" in op.set) written[op.id] = op.set.value as Json;
    });
    return sharedOf(written);
  }
  private async share(owner: string, values: Record<string, Json>) {
    await accountOf(this.env, owner).fetch(new Request("https://hesap/share", { method: "POST", headers: { "x-owner": owner }, body: JSON.stringify({ values }) }));
  }

  /** Açık sekme buradan haber alır. Haber beklerken nesne uyuyabilir. */
  private listen(tab: string | null, session: string, until: number, app: boolean): Response {
    const pair = new WebSocketPair();
    pair[1].serializeAttachment({ session, until, ...(app && { app }) } satisfies Seen);
    this.state.acceptWebSocket(pair[1], [named(tab)]);
    pair[1].send(JSON.stringify({ rev: this.store!.rev() }));
    return new Response(null, { status: 101, webSocket: pair[0] } as ResponseInit);
  }
  private tell(news: Changes | { rev: number } | { gone: true } | { signedOut: true }, sockets = this.state.getWebSockets()) {
    let text = JSON.stringify(news);
    if (text.length > LONGEST_NEWS && "rev" in news) text = JSON.stringify({ rev: news.rev });
    for (const socket of sockets) {
      try {
        // Süresi dolan bağlantı haber almaz; sekme yeniden bağlanırken oturumuna yine bakılır.
        if (seenBy(socket).until > Date.now()) socket.send(seenBy(socket).app && "rev" in news ? JSON.stringify({ rev: news.rev }) : text);
        if ("signedOut" in news || "gone" in news || seenBy(socket).until <= Date.now()) socket.close(1000);
      } catch {
        // Kopmuş sekme yeniden bağlanınca aradakileri kendisi ister.
      }
    }
  }

  webSocketMessage() {}
  webSocketClose(socket: WebSocket, code: number) {
    socket.close(code === 1005 || code === 1006 ? 1000 : code);
  }
}
