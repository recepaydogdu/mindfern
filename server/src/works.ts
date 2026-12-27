/*
 * Dışarıdan istenebilen bütün işler. Burada olmayan iş 404 alır; `tests/door.test.ts` bu listedeki
 * her işi girişsiz ve başka hesapla dener. Listeye yeni iş eklenince orada da denemesi yazılır.
 */
export const ACCOUNT_WORKS = ["list", "add", "change", "enter", "delete", "restoreSpace", "erase"] as const;
export const NOTEBOOK_WORKS = [
  "open", "look", "apply", "changes", "content", "search", "pageStart", "linksTo", "mentionsOf", "graph", "openTasks", "recentNotes", "notes", "versions", "clean",
  "backup", "restore", "live", "addFile",
] as const;
/** Defter açmayan işler: dosyayı verme ve dışarıdaki bir siteyi okuma. */
export const FILE_WORKS = ["file", "outside"] as const;
/** Oturumun kendisiyle ilgili işler. */
export const SESSION_WORKS = ["me", "signOut"] as const;

export type NotebookWork = (typeof NOTEBOOK_WORKS)[number];
export type AccountWork = (typeof ACCOUNT_WORKS)[number];
export type Work = NotebookWork | AccountWork | (typeof FILE_WORKS)[number] | (typeof SESSION_WORKS)[number];

const has = (list: readonly string[]) => (work: string) => list.includes(work);
export const isAccountWork = has(ACCOUNT_WORKS);
export const isNotebookWork = has(NOTEBOOK_WORKS);
export const isFileWork = has(FILE_WORKS);
export const isSessionWork = has(SESSION_WORKS);
