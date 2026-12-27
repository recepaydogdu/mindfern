import { deflateRawSync } from "node:zlib";
import type { Source } from "../src/import/zip";

export const bytes = (text: string | Uint8Array) => (typeof text === "string" ? new TextEncoder().encode(text) : new Uint8Array(text));
export const source = (path: string, content: string | Uint8Array = ""): Source => ({ path, size: bytes(content).length, read: async () => bytes(content) });
/** Gerçek düzende küçük bir zip. */
export function zip(files: Record<string, string | Uint8Array>, flags = 1 << 11): Uint8Array {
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
    list.push(entry, name);
    at += 30 + name.length + packed.length;
  }
  const names = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(names.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, names, end]));
}
