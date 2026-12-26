/** Tarayıcının kendi yapamadığı zip: Word, Excel ve site dosyaları da böyledir. Sıkıştırılmadan yazılır. */
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
function crc32(bytes: Uint8Array): number {
  let sum = ~0;
  for (const byte of bytes) sum = TABLE[(sum ^ byte) & 255]! ^ (sum >>> 8);
  return ~sum >>> 0;
}

const UTF8_NAMES = 0x800;
/** 1 Ocak 1980: zip'in yazabildiği ilk gün. Aynı notlar hep aynı dosyayı verir. */
const FIRST_DAY = 0x21;

export function zipOf(files: { path: string; bytes: Uint8Array<ArrayBuffer> }[]): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const list: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  for (const { path, bytes } of files) {
    const name = new TextEncoder().encode(path);
    // İki başlığın ortak kısmı: sürüm, bayraklar, yöntem, saat, gün, sağlama, iki boy, ad ve ek uzunluğu.
    const about = new Uint8Array(26);
    const view = new DataView(about.buffer);
    [20, UTF8_NAMES, 0, 0, FIRST_DAY].forEach((value, i) => view.setUint16(i * 2, value, true));
    [crc32(bytes), bytes.length, bytes.length].forEach((value, i) => view.setUint32(10 + i * 4, value, true));
    view.setUint16(22, name.length, true);
    parts.push(Uint8Array.of(0x50, 0x4b, 3, 4), about, name, bytes);
    const place = new Uint8Array(14);
    new DataView(place.buffer).setUint32(10, at, true);
    list.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), about, place, name);
    at += 30 + name.length + bytes.length;
  }
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  end.set([0x50, 0x4b, 5, 6]);
  view.setUint16(8, files.length, true);
  view.setUint16(10, files.length, true);
  view.setUint32(12, list.reduce((sum, { length }) => sum + length, 0), true);
  view.setUint32(16, at, true);
  return new Blob([...parts, ...list, end], { type: "application/zip" });
}
