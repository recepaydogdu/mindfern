/* Kullanılan kadar Cloudflare türü; ayrı bir tür paketi kurulmadı. */
interface SqlCursor extends Iterable<Record<string, string | number | null>> {
  toArray(): Record<string, string | number | null>[];
  readonly rowsRead: number;
  readonly rowsWritten: number;
}
interface DurableObjectState {
  storage: {
    sql: { exec(sql: string, ...values: (string | number | null)[]): SqlCursor; readonly databaseSize: number };
    transactionSync<T>(work: () => T): T;
    deleteAll(): Promise<void>;
    /** Nesneyi o anda `alarm()` ile uyandırır; yenisi eskisinin yerine geçer. */
    setAlarm(time: number): Promise<void>;
    /** Kurulu saat; `alarm()` çalışırken boştur. */
    getAlarm(): Promise<number | null>;
    deleteAlarm(): Promise<void>;
  };
  /** Uyuyabilen bağlantı: haber beklerken nesne bellekte durmaz. */
  acceptWebSocket(socket: WebSocket, tags: string[]): void;
  getWebSockets(): WebSocket[];
  getTags(socket: WebSocket): string[];
  setWebSocketAutoResponse(pair: WebSocketRequestResponsePair): void;
}
declare class WebSocketRequestResponsePair {
  constructor(request: string, response: string);
}
declare class WebSocketPair {
  0: WebSocket;
  1: WebSocket;
}
/** Uyuyan nesnede bağlantının yanında duran küçük bilgi. */
interface WebSocket {
  serializeAttachment(value: unknown): void;
  deserializeAttachment(): unknown;
}
/** Yalnız belirtilen boyda veri geçirir; R2 boyu bilinmeyen akışı almaz. */
declare class FixedLengthStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(length: number);
}
interface R2Object {
  readonly size: number;
  readonly httpMetadata?: { contentType?: string };
}
interface R2Bucket {
  /** `sha256` tutmazsa saklamaz, hata verir. */
  put(key: string, value: ReadableStream | Uint8Array, options: { sha256: string; httpMetadata: { contentType: string } }): Promise<R2Object>;
  get(key: string, options?: { range: { offset: number; length: number } }): Promise<(R2Object & { readonly body: ReadableStream }) | null>;
  head(key: string): Promise<R2Object | null>;
  delete(keys: string[]): Promise<void>;
}
interface Fetcher {
  fetch(request: Request): Promise<Response>;
}
interface DurableObjectNamespace {
  getByName(name: string): Fetcher;
}
declare module "*.sql" {
  const text: string;
  export default text;
}
