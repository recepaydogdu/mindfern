import { digestOf, HEAD, isFileId, mimeOf, PLAIN, SHOWN } from "./kinds";
import { type Limit, limitOf, waitFor } from "./sync";
import { type ErrorKind, errorKind, type FileInfo } from "./types";

/*
 * Web sürümünde eklenen dosyaların yolculuğu. Dosya önce tarayıcıda saklanır, sonra sunucuya gider; tarayıcıdaki kopya,
 * onu anan yazı da sunucuya ulaşınca silinir. Bağlantı yokken eklenen dosya bekler ve bağlantı gelince yüklenir.
 */

const DAY = 24 * 60 * 60 * 1000;
const RETRY = { first: 2000, most: 60_000 };
/** Bundan uzun süren yükleme ekranda söylenir. */
const SLOW = 1000;

/** Tarayıcıda duran dosya. */
export interface Held {
  key: string;
  who: string;
  space: string;
  /** Ekleyen sekme. */
  tab: string;
  id: string;
  name: string;
  mime: string;
  blob: Blob;
  at: number;
}
export interface FileShelf {
  put(file: Held): Promise<void>;
  all(): Promise<Held[]>;
  drop(keys: string[]): Promise<void>;
  /** Açık sekmeler. */
  tabs(): Promise<ReadonlySet<string>>;
}
export interface FileWire {
  upload(space: string, id: string, name: string, blob: Blob): Promise<unknown>;
  exists(space: string, id: string): Promise<boolean>;
  /** Tarayıcının daha önce gösterdiği dosyadan sakladığı kopya. */
  cached(space: string, id: string): Promise<Blob | undefined>;
}

const keyOf = (who: string, space: string, id: string) => `${who}/${space}/${id}`;
/** Yeniden denemekle geçmeyecek geri çevirmeler. */
const FINAL: ReadonlySet<ErrorKind> = new Set(["accountFull", "serverFull", "invalid", "missing"]);

export class Uploads {
  private who = "";
  private space = "";
  private readonly held = new Map<string, Held>();
  /** Daha yüklenmemiş olanlar. */
  private readonly waiting = new Set<string>();
  /** Sunucunun almadıkları; yalnız bu tarayıcıda dururlar. */
  private readonly refused = new Map<string, ErrorKind>();
  /** Yazısı sunucuya ulaşmış olanlar; yüklenince kopyaya gerek kalmaz. */
  private readonly named = new Set<string>();
  private readonly loaded = new Set<string>();
  private readonly tried = new Set<string>();
  /** Yüklenmemiş dosyanın ekrandaki adresi. Yüklendikten sonra da durur; gösterilen resim yerinde kalır. */
  private readonly addresses = new Map<string, string>();
  private pushing: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failures = 0;
  private resting: Limit | undefined;
  private slow = 0;
  private quiet = false;
  onChange: () => void = () => {};

  constructor(
    private readonly tab: string,
    private readonly wire: FileWire,
    private readonly shelf: FileShelf,
    private readonly now: () => number = Date.now,
  ) {}

  get state(): "uploading" | "filesWaiting" | "filesFull" | "filesRefused" | undefined {
    if (this.refused.size && !this.quiet) return [...this.refused.values()].includes("accountFull") ? "filesFull" : "filesRefused";
    if (this.slow) return "uploading";
    return this.waiting.size && this.failures ? "filesWaiting" : undefined;
  }

  /** Yükleme hakkı dolduysa ne zaman yenileneceği. */
  get limit(): Limit | undefined {
    return this.resting && this.resting.until > this.now() && this.waiting.size ? this.resting : undefined;
  }
  /** Hesap silindi: bekleyenler gönderilmez. */
  abandon() {
    clearTimeout(this.timer);
    for (const each of [this.held, this.waiting, this.refused, this.named, this.loaded]) each.clear();
  }

  /** Notlar okunmadan önce: önceki açılıştan kalanlar alınır. Yüklenmeleri `push` ile başlar. */
  async enter(who: string) {
    this.who = who;
    const [found, tabs] = [await this.shelf.all(), await this.shelf.tabs()];
    for (const file of found) {
      if (file.who !== who || this.held.has(file.key)) continue;
      this.held.set(file.key, file);
      this.waiting.add(file.key);
      if (file.tab === this.tab || !tabs.has(file.tab)) this.loaded.add(file.key);
    }
  }
  /** Açılan alan. */
  start(space: string) {
    this.space = space;
    for (const url of this.addresses.values()) URL.revokeObjectURL(url);
    this.addresses.clear();
    for (const key of this.waiting) this.show(this.held.get(key)!);
  }
  private show({ space, id, blob }: Held) {
    if (space === this.space && !this.addresses.has(id)) this.addresses.set(id, URL.createObjectURL(blob));
  }
  /** Bağlantı yokken tarayıcının sakladığı kopya, bu açılışta sunucudaki yerine gösterilir. */
  lend(id: string, blob: Blob) {
    if (!this.addresses.has(id)) this.addresses.set(id, URL.createObjectURL(blob));
  }
  /** Yüklenmemiş dosyanın adresi. */
  address = (id: string) => this.addresses.get(id);
  blob = (id: string, space = this.space) => this.held.get(keyOf(this.who, space, id))?.blob;
  /** Bu alanda sunucuya daha ulaşmamış dosyalar. */
  unsent = (here = this.space): FileInfo[] => [...this.waiting, ...this.refused.keys()].flatMap((key) => {
    const { space, id, name, mime, blob } = this.held.get(key)!;
    return space === here ? [{ id, name, mime, size: blob.size }] : [];
  });

  /** Sunucuya ulaşmamış dosyası olan alanlar. */
  waitingSpaces = (): string[] => [...new Set([...this.waiting, ...this.refused.keys()].map((key) => this.held.get(key)!.space))];

  /** Dosyayı ekler. Sunucu almazsa hata verir; ulaşılamıyorsa dosya tarayıcıda bekler ve eklenmiş sayılır. */
  async add(file: Blob, name: string): Promise<FileInfo> {
    const { who, space, tab } = this;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const id = await digestOf(bytes);
    const mime = mimeOf(name, bytes.subarray(0, HEAD));
    const key = keyOf(who, space, id);
    const held: Held = { key, who, space, tab, id, name, mime, blob: new Blob([bytes], { type: SHOWN.has(mime) ? mime : PLAIN }), at: this.now() };
    const kept = await this.shelf.put(held).then(() => true, () => false);
    if (kept) this.held.set(key, held);
    // Aynı dosya daha önce eklenmiş ve yazısı gitmiş olabilir; bu seferki yazı daha yolda.
    this.named.delete(key);
    try {
      // Günlük hak dolduysa yüzlerce dosya boşuna denenmez; yenilenince hepsi yüklenir.
      if (this.limit) throw { ...this.limit, message: "" };
      await this.upload(held);
      this.waiting.delete(key);
      this.refused.delete(key);
    } catch (error) {
      if (!kept || FINAL.has(errorKind(error))) {
        if (kept && !this.waiting.has(key) && !this.refused.has(key)) this.forget(key);
        throw error;
      }
      this.waiting.add(key);
      this.show(held);
      this.fail(error);
    }
    this.onChange();
    return { id, name, mime, size: bytes.length };
  }

  private async upload({ space, id, name, blob }: Pick<Held, "space" | "id" | "name" | "blob">) {
    let counted = false;
    const patience = setTimeout(() => ((counted = true), this.slow++, this.onChange()), SLOW);
    try {
      await this.wire.upload(space, id, name, blob);
    } finally {
      clearTimeout(patience);
      if (counted) this.slow--, this.onChange();
    }
  }
  private forget(...keys: string[]) {
    for (const key of keys) for (const each of [this.held, this.waiting, this.refused, this.named, this.loaded]) each.delete(key);
    if (keys.length) this.shelf.drop(keys).catch(() => {});
  }

  /** Bekleyenleri yükler. */
  push(): Promise<void> {
    // Hak dolduysa saat çoktan kurulmuştur.
    if (this.limit) return Promise.resolve();
    clearTimeout(this.timer);
    return (this.pushing ??= this.pour().finally(() => {
      this.pushing = undefined;
      this.onChange();
      // Yükleme sürerken sırasına yeniden girenler, saat kurulmamışsa beklemede unutulmasın.
      if (this.waiting.size && !this.failures && !this.limit) void this.push();
    }));
  }
  private async pour() {
    for (const key of [...this.waiting]) {
      const file = this.held.get(key);
      if (!file || !this.waiting.has(key)) continue;
      try {
        const there = this.loaded.has(key) && (await this.wire.exists(file.space, file.id));
        if (!there) await this.upload(file);
        this.failures = 0;
        this.waiting.delete(key);
        // Yazısı çoktan ulaşmış ya da hiç yazılmamış kopya birikmesin.
        if (this.named.has(key) || (there && this.now() - file.at > DAY)) this.forget(key);
      } catch (error) {
        const kind = errorKind(error);
        if (!FINAL.has(kind)) return this.fail(error);
        this.waiting.delete(key);
        this.refused.set(key, kind);
        this.quiet = false;
      }
    }
  }
  private fail(error: unknown) {
    clearTimeout(this.timer);
    const limit = limitOf(error);
    this.resting = limit && { ...limit, files: true };
    this.timer = setTimeout(() => void this.push(), limit ? waitFor(limit, this.now()) : Math.min(RETRY.most, RETRY.first * 2 ** this.failures++));
  }
  retry() {
    // Reddedileni şimdi yeniden denemek aynı yanıtı alırdı; sonraki açılışta denenir.
    if (this.refused.size) this.quiet = true;
    this.resting = undefined;
    this.onChange();
    void this.push();
  }

  /** Bir kayıt sunucuya ulaştı. `ids` içinde geçen, `lacking` sunucuda bulunmayan dosyalar. */
  delivered(space: string, ids: Iterable<string>, lacking: readonly string[] = []) {
    const missing = new Set(lacking);
    for (const id of new Set(ids)) {
      const key = keyOf(this.who, space, id);
      if (this.waiting.has(key) || this.refused.has(key)) this.named.add(key);
      else if (!missing.has(id)) this.held.has(key) && this.forget(key);
      else if (this.held.has(key)) this.waiting.add(key), this.named.add(key);
      else if (!this.tried.has(key)) {
        // Başka yerde kalıcı silinen sayfa bu yazıyla geri geldi; resmini tarayıcı saklamış olabilir.
        this.tried.add(key);
        void this.rescue(space, id);
      }
    }
    if (this.waiting.size) void this.push();
  }
  private async rescue(space: string, id: string) {
    try {
      const blob = isFileId(id) ? await this.wire.cached(space, id) : undefined;
      if (blob && (await digestOf(await blob.arrayBuffer())) === id) await this.upload({ space, id, name: "", blob });
    } catch (error) {
      console.error("Eksik dosya geri konamadı", (error as Error).name);
    }
  }

  /** Bekleyen hiçbir şey kalmadıysa `true`. */
  async settle(): Promise<boolean> {
    await this.push();
    return !this.waiting.size;
  }
  /** Çıkışta: sunucuya ulaşmış dosyaların kopyaları tarayıcıda kalmaz. */
  async leave() {
    const keys = [...this.held.keys()].filter((key) => !this.waiting.has(key) && !this.refused.has(key));
    await this.shelf.drop(keys).catch(() => {});
  }
  private async left(): Promise<string[]> {
    const tabs = await this.shelf.tabs();
    return (await this.shelf.all()).filter(({ tab }) => tab === this.tab || !tabs.has(tab)).map(({ key }) => key);
  }
  leftovers = async () => (await this.left()).length > 0;
  async discard(): Promise<boolean> {
    await this.shelf.drop(await this.left());
    return !(await this.leftovers());
  }
}
