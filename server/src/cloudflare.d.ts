/* Kullanılan kadar Cloudflare türü; ayrı bir tür paketi kurulmadı. */
interface SqlCursor {
  toArray(): Record<string, string | number | null>[];
  readonly rowsRead: number;
  readonly rowsWritten: number;
}
interface DurableObjectState {
  storage: { sql: { exec(sql: string, ...values: (string | number | null)[]): SqlCursor; readonly databaseSize: number }; transactionSync<T>(work: () => T): T };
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
