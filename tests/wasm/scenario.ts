import * as find from "../../server/src/search";
import type { Sql } from "../../server/src/sql";
import { Store } from "../../server/src/store";

/* Uydurma bir defter: yazılır, okunur, aranır. Aynı iş Node’da (`tests/sample-sql.test.ts`) ve tarayıcıda (`page/`) koşar; yanıtlar aynı olmalıdır. */

const START = 1_800_000_000_000;
const PIECES = ["Çiğdem ağacının gölgesinde ıslak yapraklar", "İstanbul'da berber randevusu, saat 20.00", "Şöförün üzümlü keki güzel olmuş", "Kütüphaneden ödünç alınan üç kitap", "Bütçe: kira, market, ulaşım"];
const page = (id: string, title: string, more = {}) => ({ op: "put", table: "pages", id, set: { title, created_at: START, edited_at: START, ...more } });
const content = (id: string, lines: string[], links: string[] = [], tasks: { block: string; text: string; done: boolean }[] = []) => ({
  op: "content", id, links, tasks, text: lines.join("\n"),
  content: { v: 1, blocks: lines.map((text, i) => ({ id: `${id}-${i}`, type: "text", content: [{ text }] })) },
});

export function scenario(sql: Sql, many = 0) {
  let now = START;
  const store = new Store(sql, () => now);
  store.apply([
    page("ev", "Ana sayfa", { pinned: true }), page("gezi", "Eskişehir gezisi", { parent: "ev" }), page("liste", "Yapılacaklar"), page("tahta", "Işık çizimi", { kind: "board" }), page("cop", "Silinecek sayfa"),
    content("ev", ["Hoş geldin", "Eskişehir gezisi için hazırlık"], ["gezi", "liste"]),
    content("gezi", [PIECES[0]!, PIECES[1]!]),
    content("liste", [PIECES[2]!, PIECES[4]!], ["ev"], [{ block: "liste-0", text: "Berberi ara", done: false }, { block: "liste-1", text: "Kirayı öde", done: true }]),
    content("cop", ["Bu sayfa kalıcı silinir"], ["ev"], [{ block: "cop-0", text: "gitmeli", done: false }]),
    { op: "put", table: "comments", id: "not", set: { page: "gezi", text: "Müze pazartesi kapalı", created_at: START } },
    { op: "put", table: "settings", id: "homes", set: { value: { page: "ev" } } },
  ]);
  for (let i = 0; i < many; i++) store.apply([page(`p${i}`, `Sayfa ${i} ${PIECES[i % 5]!.split(" ")[0]}`), content(`p${i}`, Array.from({ length: 20 }, (_, n) => PIECES[(i + n) % 5]!), [`p${(i * 7) % many}`], [{ block: `p${i}-0`, text: `İş ${i}`, done: i % 3 === 0 }])]);
  now += 11 * 60_000;
  store.apply([content("gezi", [PIECES[0]!, PIECES[1]!, "Tren 08.15'te"], ["liste"])]);
  store.apply([{ op: "erase", table: "pages", ids: ["cop"] }]);
  const refused = [[{ op: "put", table: "pages", id: "ev", set: { parent: "gezi" } }], [page("yarim", "Yarım"), { op: "yok" }], [content("olmayan", ["x"])]].map((ops) => {
    try {
      return store.apply(ops);
    } catch (error) {
      return (error as Error).message;
    }
  });
  const search = (words: string) => find.search(sql, words).map(({ id, lines }) => [id, lines]);
  return {
    refused,
    snapshot: store.snapshot(),
    contents: ["ev", "gezi", "liste", "cop"].map((id) => store.content(id)),
    search: Object.fromEntries(["çiğdem", "CIGDEM", "istanbul", "İSTANBUL", "ışık", "şöför", "üz", "ş", "berber saat", "eskişehir", "kalıcı", "\"tırnak"].map((words) => [words, search(words)])),
    tasks: find.openTasks(sql).slice(0, 50),
    links: [find.linksTo(sql, "ev"), find.linksTo(sql, "liste"), find.graph(sql).slice(0, 50)],
    mentions: find.mentionsOf(sql, "gezi"),
    notes: [find.recentNotes(sql).length, store.ofPage("comments", "gezi").map(({ text }) => text!)],
    versions: store.ofPage("versions", "gezi").map(({ title, content, created_at }) => ({ title: title!, content: content!, created_at: created_at! })),
    left: ["contents", "links", "tasks", "search"].map((table) => sql.run(`SELECT count(*) AS n FROM ${table}`)[0]!.n!),
    each: [...sql.each("SELECT id FROM pages ORDER BY id LIMIT 5")].map(({ id }) => id!),
  };
}
