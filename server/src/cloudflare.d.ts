/* Kullanılan kadar Cloudflare türü; ayrı bir tür paketi kurulmadı. */
interface SqlCursor {
  toArray(): Record<string, string | number | null>[];
  readonly rowsRead: number;
  readonly rowsWritten: number;
}
interface DurableObjectState {
  storage: {
    sql: { exec(sql: string, ...values: (string | number | null)[]): SqlCursor; readonly databaseSize: number };
    transactionSync<T>(work: () => T): T;
    deleteAll(): Promise<void>;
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
