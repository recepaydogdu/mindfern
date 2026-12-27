import { deflateRawSync } from "node:zlib";
import type { Source } from "../src/import/zip";

export const bytes = (text: string | Uint8Array) => (typeof text === "string" ? new TextEncoder().encode(text) : new Uint8Array(text));
export const source = (path: string, content: string | Uint8Array = ""): Source => ({ path, size: bytes(content).length, read: async () => bytes(content) });
/** Gerçek düzende küçük bir zip. `wide`: boylar ek bölümde 64 bit durur (Bear'ın yedeği gibi); `"end"` ile sondaki sayılar da. */
export function zip(files: Record<string, string | Uint8Array>, flags = 1 << 11, wide?: true | "end"): Uint8Array {
  const parts: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [path, content] of Object.entries(files)) {
    const [name, raw] = [Buffer.from(path), Buffer.from(bytes(content))];
    const packed = deflateRawSync(raw);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(name.length, 26);
    parts.push(head, name, packed);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(flags, 8);
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(packed.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE(at, 42);
    const extra = Buffer.alloc(wide ? 20 : 0);
    if (wide) {
      entry.writeUInt32LE(0xffffffff, 20);
      entry.writeUInt32LE(0xffffffff, 24);
      entry.writeUInt16LE(extra.length, 30);
      extra.writeUInt16LE(1, 0);
      extra.writeUInt16LE(16, 2);
      extra.writeBigUInt64LE(BigInt(raw.length), 4);
      extra.writeBigUInt64LE(BigInt(packed.length), 12);
    }
    list.push(entry, name, extra);
    at += 30 + name.length + packed.length;
  }
  const names = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(names.length, 12);
  end.writeUInt32LE(at, 16);
  if (wide !== "end") return new Uint8Array(Buffer.concat([...parts, names, end]));
  const [record, locator] = [Buffer.alloc(56), Buffer.alloc(20)];
  record.writeUInt32LE(0x06064b50, 0);
  record.writeBigUInt64LE(BigInt(Object.keys(files).length), 32);
  record.writeBigUInt64LE(BigInt(names.length), 40);
  record.writeBigUInt64LE(BigInt(at), 48);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(at + names.length), 8);
  end.writeUInt16LE(0xffff, 10);
  end.writeUInt32LE(0xffffffff, 12);
  end.writeUInt32LE(0xffffffff, 16);
  return new Uint8Array(Buffer.concat([...parts, names, record, locator, end]));
}
