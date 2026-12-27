import { MAX_TEXT, MAX_UNPACKED } from "../store/backend";

/** İçinden okunacak dosya: diskten, klasörden ya da bir zip'ten gelir. */
export interface Source {
  /** Seçilen klasöre ya da zip'e göre yeri. */
  path: string;
  size: number;
  read: () => Promise<Uint8Array<ArrayBuffer>>;
  /** Diskteki dosyanın kendisi. */
  blob?: Blob;
  /** Bir aktarmanın bütün zip'leri ve belgeleri aynı hakkı kullanır. */
  budget?: Budget;
}

/** Bozuk, şifreli ya da desteklenmeyen zip. */
export class BadZip extends Error {}
/** Açılınca izin verilenden büyük çıkan parça. */
export class TooBig extends Error {}
/** Zip'lerin açılmış toplamı ya da yazıların toplamı sınırı aştı. */
export class TooMuch extends Error {}

/** Küçük ama açılınca çok büyüyen dosya sekmeyi çökertmesin diye tutulan hak. */
export class Budget {
  constructor(
    private unpacked = MAX_UNPACKED,
    private texts = MAX_TEXT,
  ) {}
  /** Zip'in listesinde yazan toplam. Parça, yazandan büyük açılamaz; o yüzden hiçbir şey açılmadan sayılabilir. */
  unpack(size: number) {
    if (size > this.unpacked) throw new TooMuch();
    this.unpacked -= size;
  }
  /** Bellekte bütünüyle duracak yazı. */
  text(size: number) {
    if (size > this.texts) throw new TooMuch();
    this.texts -= size;
  }
}

/** Zip'in içindeki bir parçanın açılmış en büyük hâli. */
const LARGEST = 256 * 1024 * 1024;
const MOST_ENTRIES = 50_000;
const END = 0x06054b50;
const WIDE_PLACE = 0x07064b50;
const WIDE_END = 0x06064b50;
const FULL16 = 0xffff;
const FULL32 = 0xffffffff;
const ENTRY = 0x02014b50;
const UTF8 = 1 << 11;
const LOCKED = 1;

const view = async (file: Blob, from: number, to: number) => new DataView(await file.slice(Math.max(0, from), to).arrayBuffer());

const big = (from: DataView, at: number) => Number(from.getBigUint64(at, true));
/** Bear, küçük dosyada bile boyları asıl yerine değil, girdinin ek bölümüne 64 bit yazar. Yalnız asıl yeri dolu işaretli olanlar, sırayla oradadır. */
function wideSizes(list: DataView, from: number, to: number, sizes: [open: number, packed: number, local: number]): [open: number, packed: number, local: number] {
  if (!sizes.includes(FULL32)) return sizes;
  for (let at = from; at + 4 <= to; at += 4 + list.getUint16(at + 2, true)) {
    if (list.getUint16(at, true) !== 1) continue;
    const end = Math.min(to, at + 4 + list.getUint16(at + 2, true));
    let next = at + 4;
    return sizes.map((size) => {
      if (size !== FULL32) return size;
      if (next + 8 > end) throw new BadZip();
      next += 8;
      return big(list, next - 8);
    }) as [number, number, number];
  }
  return sizes;
}

/** Zip'in içindekileri listeler. Parçalar ancak istenince açılır; büyük dosya belleğe bütünüyle alınmaz. */
export async function readZip(file: Blob, budget = new Budget()): Promise<Source[]> {
  const tailAt = Math.max(0, file.size - 65_557);
  const tail = await view(file, tailAt, file.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== END) end--;
  if (end < 0) throw new BadZip();
  let count = tail.getUint16(end + 10, true);
  let size = tail.getUint32(end + 12, true);
  let start = tail.getUint32(end + 16, true);
  // Bu sayılara sığmayan zip'in gerçek sayıları, yerini önündeki işaretin gösterdiği ayrı bir kayıttadır.
  if ((count === FULL16 || size === FULL32 || start === FULL32) && end >= 20 && tail.getUint32(end - 20, true) === WIDE_PLACE) {
    const at = big(tail, end - 12);
    const wide = await view(file, at, at + 56);
    if (wide.byteLength < 56 || wide.getUint32(0, true) !== WIDE_END) throw new BadZip();
    [count, size, start] = [big(wide, 32), big(wide, 40), big(wide, 48)];
  }
  if (count > MOST_ENTRIES || start + size > file.size) throw new BadZip();
  const list = await view(file, start, start + size);
  const found: Source[] = [];
  for (let at = 0, i = 0; i < count; i++) {
    if (at + 46 > list.byteLength || list.getUint32(at, true) !== ENTRY) throw new BadZip();
    const flags = list.getUint16(at + 8, true);
    const method = list.getUint16(at + 10, true);
    const nameSize = list.getUint16(at + 28, true);
    const extra = at + 46 + nameSize;
    const next = extra + list.getUint16(at + 30, true) + list.getUint16(at + 32, true);
    if (next > list.byteLength) throw new BadZip();
    const [open, packed, local] = wideSizes(list, extra, extra + list.getUint16(at + 30, true), [list.getUint32(at + 24, true), list.getUint32(at + 20, true), list.getUint32(at + 42, true)]);
    const name = new Uint8Array(list.buffer, at + 46, nameSize);
    at = next;
    const path = readName(name, !!(flags & UTF8));
    if (path.endsWith("/")) continue;
    found.push({ path, size: open, budget, read: () => unpack(file, { local, packed, open, method, locked: !!(flags & LOCKED) }) });
  }
  budget.unpack(found.reduce((sum, part) => sum + part.size, 0));
  return found;
}

/** Eski programlar UTF-8 yazıp bunu belirtmez; UTF-8 değilse Windows Türkçesi sayılır. */
function readName(bytes: Uint8Array<ArrayBuffer>, marked: boolean): string {
  let name: string;
  try {
    name = new TextDecoder("utf-8", { fatal: !marked }).decode(bytes);
  } catch {
    name = new TextDecoder("windows-1254").decode(bytes);
  }
  // `..` ve baştaki `/` yalnız aynı zip'in içinde kalacak biçimde sadeleşir.
  const parts = name.replaceAll("\\", "/").normalize("NFC").split("/");
  const last = parts.at(-1) === "" ? "/" : "";
  return parts.filter((part) => part && part !== "." && part !== "..").join("/") + last;
}

interface Entry {
  local: number;
  packed: number;
  open: number;
  method: number;
  locked: boolean;
}
async function unpack(file: Blob, { local, packed, open, method, locked }: Entry): Promise<Uint8Array<ArrayBuffer>> {
  if (locked || (method !== 0 && method !== 8)) throw new BadZip();
  if (open > LARGEST) throw new TooBig();
  const head = await view(file, local, local + 30);
  if (head.byteLength < 30) throw new BadZip();
  const from = local + 30 + head.getUint16(26, true) + head.getUint16(28, true);
  const body = file.slice(from, from + packed);
  if (method === 0) {
    if (packed !== open) throw new BadZip();
    return new Uint8Array(await body.arrayBuffer());
  }
  const whole = new Uint8Array(open);
  let filled = 0;
  try {
    const bytes = new Uint8Array(await body.arrayBuffer());
    const stream = new ReadableStream<BufferSource>({ start: (to) => (to.enqueue(bytes), to.close()) });
    const reader = stream.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // Başlığında yazandan büyük açılan parça belleği doldurmasın.
      if (filled + value.length > open) throw new BadZip();
      whole.set(value, filled);
      filled += value.length;
    }
  } catch {
    throw new BadZip();
  }
  if (filled !== open) throw new BadZip();
  return whole;
}

/** Yazının kodlamasını işaretinden bulur; yoksa UTF-8, o da değilse Windows Türkçesi sayılır. */
export function decodeText(bytes: Uint8Array): string {
  const [a, b] = bytes;
  if (a === 0xff && b === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1254").decode(bytes);
  }
}
