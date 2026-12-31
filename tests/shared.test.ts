// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { collectPart, restore } from "../server/src/backup";
import * as find from "../server/src/search";
import { sharedOf, Spaces } from "../server/src/spaces";
import { StoreError } from "../server/src/sql";
import { Store } from "../server/src/store";
import type { Json } from "../src/store/types";
import answers from "./fixtures/shared/answers.json";
import cases from "./fixtures/shared/cases.json";
import { sqlOf } from "./sqlite";

/* Mac uygulamasının deposuyla aynı örnekler; öbür yarısı `src-tauri/tests/shared.rs`. */

type Step = { apply?: unknown; wait?: number; restore?: unknown; backup?: true; ask?: string; with?: string; narrow?: unknown };

/** Çalışınca değişen zaman ve kimlikler aynı sözcükle değişir. */
function steady(value: unknown, start: number): unknown {
  if (typeof value === "number" && Number.isInteger(value) && value >= start) return "şimdi";
  if (typeof value === "string" && /^[0-9a-f]{32}$/i.test(value)) return "yeni";
  if (Array.isArray(value)) return value.map((one) => steady(one, start));
  if (typeof value === "object" && value !== null) return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, steady(one, start)]));
  return value;
}
const said = (work: () => unknown) => {
  try {
    return work() ?? null;
  } catch (error) {
    if (!(error instanceof StoreError)) throw error;
    // Sunucu "sayfa yok"u ayrıca söyler: sekme, başka yerde silinmiş sayfayı bununla tanır.
    return { error: error.kind === "missing" ? "invalid" : error.kind };
  }
};

function runNotes(steps: Step[]) {
  const start = Date.now();
  let now = start;
  const sql = sqlOf(new DatabaseSync(":memory:"));
  const store = new Store(sql, () => now);
  const rows = (query: string) => sql.run(query).map((row) => Object.values(row));
  const all = () => {
    const { pages, settings, rev } = store.snapshot();
    return {
      pages,
      settings,
      contents: Object.fromEntries(pages.map(({ id }) => [id, store.content(id)]).filter(([, content]) => content !== null)),
      links: rows("SELECT source, target FROM links ORDER BY source, target"),
      tasks: rows("SELECT page, block, text, done FROM tasks ORDER BY page, block"),
      search: rows("SELECT p.id, s.title, s.body FROM search s JOIN pages p ON p.n = s.rowid ORDER BY p.id"),
      comments: rows("SELECT id, page, parent, text FROM comments ORDER BY id"),
      versions: rows("SELECT page, title, count(*) FROM versions GROUP BY page, title ORDER BY page, title"),
      chats: store.records("chats"),
      // Öbür bilinen fark: sunucu, silinen sayfanın yazısı ve notları için de iz bırakır; Mac eksik geri gelen sayfayı bununla tanır.
      erased: rows("SELECT kind, id FROM erased WHERE kind <> 'contents' AND NOT (kind = 'comments' AND rev IN (SELECT rev FROM erased WHERE kind = 'contents')) ORDER BY kind, id"),
      rev,
    };
  };
  const ask = (what: string, id: string, narrow?: unknown): unknown => {
    if (what === "all") return all();
    if (what === "content") return store.content(id);
    if (what === "notes") return store.ofPage("comments", id);
    if (what === "versions") return store.ofPage("versions", id);
    if (what === "search") return find.search(sql, id, find.readNarrow(narrow));
    if (what === "held") return find.held(sql);
    if (what === "pageStart" || what === "linksTo" || what === "mentionsOf") return find[what](sql, id);
    if (what === "graph" || what === "openTasks" || what === "recentNotes") return find[what](sql);
    throw new Error(`bilinmeyen soru: ${what}`);
  };
  return steps.map((step) => {
    const answer = said(() => {
      if (step.apply) return void store.apply(step.apply);
      if (step.wait) return void (now += step.wait);
      if (step.restore) return restore(store, step.restore);
      if (step.backup) return collectPart(store, null, now);
      return ask(step.ask!, step.with ?? "", step.narrow);
    });
    return steady(answer, start);
  });
}

/** Bilinen iki farktan biri: Mac hiç olmamış kaydın silinmesine de iz yazar. Sunucu yazmaz; orada her satır günlük haktan gider. */
const NEVER = "yok";
const withoutNever = (answer: unknown): unknown => {
  const { erased } = (answer ?? {}) as { erased?: string[][] };
  return Array.isArray(erased) ? { ...(answer as object), erased: erased.filter(([, id]) => id !== NEVER) } : answer;
};

/** Aynı anda yazılanların ve yedekteki listelerin sırası önemli değildir. */
const sorted = (answer: unknown, step: Step): unknown => {
  const by = (list: unknown, key: (one: Record<string, unknown>) => unknown) => (list as Record<string, unknown>[]).toSorted((a, b) => (JSON.stringify(key(a)) < JSON.stringify(key(b)) ? -1 : 1));
  if (step.ask === "versions" || step.ask === "notes") return by(answer, ({ title, content, text }) => [title, content, text]);
  if (step.backup) return { ...(answer as object), contents: by((answer as { contents: unknown }).contents, ({ page }) => page), pages: by((answer as { pages: unknown }).pages, ({ id }) => id) };
  return answer;
};

describe("Mac uygulamasıyla aynı sonuç", () => {
  it.each(cases.notes.map(({ name, steps }) => [name, steps as Step[]] as const))("%s", (name, steps) => {
    const known = (answers.notes as Record<string, unknown[]>)[name]!;
    expect(known).toHaveLength(steps.length);
    runNotes(steps).forEach((answer, i) => expect(sorted(answer, steps[i]!), `${i + 1}. adım: ${JSON.stringify(steps[i]).slice(0, 200)}`).toEqual(sorted(withoutNever(known[i]), steps[i]!)));
  });

  it("çalışma alanları", () => {
    const start = Date.now();
    const spaces = new Spaces(sqlOf(new DatabaseSync(":memory:")));
    cases.spaces.forEach(([work, id, name, icon], i) => {
      const done = said(() => {
        if (work === "add") return void spaces.add(id, name, icon);
        if (work === "change") return void spaces.change(id, { name, icon });
        return void spaces[work as "open" | "delete" | "restore" | "erase"](id);
      });
      expect(steady([done, spaces.list()], start), `${i + 1}. adım: ${work} ${id as string}`).toEqual(answers.spaces[i]);
    });
  });

  it("bütün alanlarda aynı olan ayarlar", () => {
    const shared = sharedOf(Object.fromEntries(cases.shared.map((id) => [id, true as Json])));
    expect(cases.shared.map((id) => id in shared)).toEqual(answers.shared);
  });
});

/** Yedeğin türü yalnız kişinin hiç dokunmadığı alana gelir. İki depo da `answers.json` ile aynıdır; beklenen burada ayrıca yazar. */
it.each(cases.notes.filter(({ name }) => name.startsWith("yedekle gelen tür: ")).map(({ name, steps }) => [name, steps as Step[]] as const))("%s", (name, steps) => {
  const { settings } = runNotes(steps).at(-1) as { settings: Record<string, Json> };
  const untouched = /dokunulmamış|yeniden yazılmış/.test(name);
  expect(settings).toEqual(
    untouched
      ? { spaceKind: { v: 1, kind: "personal" }, spaceLook: { paper: "lake" }, spaceSidebar: ["map"], homeHidden: ["week"] }
      : { spaceKind: { v: 1, kind: "study", role: "learn" } },
  );
});
