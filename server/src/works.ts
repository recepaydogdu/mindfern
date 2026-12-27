/*
 * Dışarıdan istenebilen bütün işler. Burada olmayan iş 404 alır; `tests/door.test.ts` bu listedeki
 * her işi girişsiz ve başka hesapla dener. Listeye yeni iş eklenince orada da denemesi yazılır.
 */
export const ACCOUNT_WORKS = ["list", "add", "change", "enter", "delete", "restoreSpace", "erase", "room", "pushState", "pushOn", "pushOff", "pushTest"] as const;
export const NOTEBOOK_WORKS = [
  "open", "look", "apply", "changes", "content", "contents", "fill", "search", "held", "pageStart", "linksTo", "mentionsOf", "graph", "openTasks", "recentNotes", "notes", "versions", "clean",
  "backup", "restore", "backups", "backupDay", "live", "addFile",
] as const;
/** Defter açmayan işler: dosyayı verme ve dışarıdaki bir siteyi okuma. */
export const FILE_WORKS = ["file", "outside"] as const;
/** Oturumun kendisiyle ilgili işler. */
export const SESSION_WORKS = ["me", "signOut", "devices", "leaveDevice", "deleteAccount"] as const;

export type NotebookWork = (typeof NOTEBOOK_WORKS)[number];
export type AccountWork = (typeof ACCOUNT_WORKS)[number];
export type Work = NotebookWork | AccountWork | (typeof FILE_WORKS)[number] | (typeof SESSION_WORKS)[number];

/** Hesaba bağlanmış Mac uygulamasının isteyebildikleri. Tarayıcının öbür işleri uygulamaya kapalıdır. */
export const APP_WORKS = ["me", "signOut", "list", "add", "delete", "room", "apply", "changes", "contents", "fill", "addFile", "file", "live"] as const satisfies readonly Work[];

/**
 * Sahibin kapattığı hesabın isteyebildikleri: notlarının kopyasını indirmek ve hesabını silmek (`door.closed`). Burada
 * olmayan her iş kapalıdır; yeni eklenen iş de kendiliğinden kapalı kalır.
 */
export const CLOSED_WORKS = ["me", "signOut", "list", "backup", "file", "deleteAccount"] as const satisfies readonly Work[];

const has = (list: readonly string[]) => (work: string) => list.includes(work);
export const isAccountWork = has(ACCOUNT_WORKS);
export const isNotebookWork = has(NOTEBOOK_WORKS);
export const isFileWork = has(FILE_WORKS);
export const isSessionWork = has(SESSION_WORKS);
export const isAppWork = has(APP_WORKS);
export const isClosedWork = has(CLOSED_WORKS);
