import { sqlOf } from "../src/durable";
import { fold } from "../src/sql";
import { Store } from "../src/store";
import type { SentOp } from "../../src/store/sync";

/** Her adımın kaç satır okuyup yazdığını sayar. Örnek yazıyla çalışır, notlara dokunmaz. */
export class Measure {
  constructor(private readonly state: DurableObjectState) {}

  async fetch(): Promise<Response> {
    const count = { read: 0, written: 0 };
    const sql = sqlOf(this.state, count);
    const out: { step: string; read: number; written: number }[] = [];
    let time = Date.now();
    const step = (name: string, work: () => void) => {
      count.read = count.written = 0;
      work();
      out.push({ step: name, ...count });
    };
    let store!: Store;
    step("şema (ilk açılış)", () => void (store = new Store(sql, () => time)));
    step("yeniden açılış denetimi", () => void new Store(sql));
    const WORDS = "Işıklı ığdır yolunda çay içtik, şömine başında öğle güneşini bekledik ve İstanbul'a döndük ".repeat(400).split(" ");
    const body = (words: number, tasks: number, from = 0) => {
      const lines = [];
      for (let i = 0; i < words; i += 12) lines.push(WORDS.slice(from + i, from + Math.min(i + 12, words)).join(" "));
      const text = lines.join("\n");
      return { content: { v: 1, blocks: lines.map((line, i) => ({ id: `b${i}`, type: "text", content: [{ text: line }] })) }, text, links: [] as string[], tasks: Array.from({ length: tasks }, (_, i) => ({ block: `t${i}`, text: `iş ${i}`, done: false })) };
    };
    const save = (id: string, words: number, tasks = 0, links = 0, from = 0) =>
      store.apply([
        { op: "content", id, ...body(words, tasks, from), links: Array.from({ length: links }, (_, i) => `hedef${i}`) },
        // Arayüz her içerik kaydında günün etkinliğini de yazar (src/store/workspace.ts).
        { op: "put", table: "settings", id: "activity", set: { value: { [String(time)]: 1 } } },
      ]);
    step("yeni sayfa", () => store.apply([{ op: "put", table: "pages", id: "a", set: { title: "", position: "a0", created_at: time, edited_at: time } }]));
    step("başlık", () => store.apply([{ op: "put", table: "pages", id: "a", set: { title: "Iğdır gezisi" } }]));
    step("ilk içerik, 20 sözcük", () => save("a", 20));
    step("ikinci kayıt (sürüm de saklar)", () => save("a", 40));
    for (const words of [50, 300, 1000, 3000]) {
      store.apply([{ op: "put", table: "pages", id: `p${words}`, set: { title: `Sayfa ${words}` } }]);
      save(`p${words}`, words);
      save(`p${words}`, words + 1);
      step(`kayıt, ${words} sözcük`, () => save(`p${words}`, words + 5));
    }
    step("kayıt, 300 sözcük + 20 iş + 5 bağlantı (ilk)", () => save("p300", 306, 20, 5));
    step("kayıt, 300 sözcük + 20 iş + 5 bağlantı (yine)", () => save("p300", 307, 20, 5));
    // Uzun süre yazma: 200 kayıtlık ortalama, 20 sn arayla. FTS'in ara sıra yaptığı birleştirme ve sürümler içinde.
    for (const words of [50, 300, 1000, 3000])
      step(`200 kayıt toplamı, ${words} sözcük, 20 sn arayla`, () => {
        for (let i = 0; i < 200; i++) {
          time += 20_000;
          save(`p${words}`, words + i, 0, 0, i);
        }
      });
    // Tarayıcının gerçek yolu: aynı kayıt `receive` ile, sekme ve sürüm bilgisiyle.
    let sent = 0;
    const send = (ops: SentOp[]) => store.receive({ since: null, batches: [{ id: `kayit${sent++}`, tab: "sekme", ops }] }, true).answer;
    const page = (i: number): SentOp[] => [
      { op: "content", id: "p300", ...body(300 + (i % 50), 5, i), base: store.rev() },
      { op: "put", table: "pages", id: "p300", set: { edited_at: time } },
      { op: "put", table: "settings", id: "activity", set: { value: { [String(time)]: i } } },
    ];
    step("gönderim: sayfa kaydı", () => send(page(0)));
    step("gönderim: aynı kayıt yine (yanıtı kaybolmuş)", () => void store.receive({ since: null, batches: [{ id: `kayit${sent - 1}`, tab: "sekme", ops: page(0) }] }, true));
    step("gönderim: kayıt + son açılanlar + açık dallar", () => send([...page(1), { op: "put", table: "settings", id: "recent", set: { value: ["p300", String(time)] } }, { op: "put", table: "settings", id: "expanded", set: { value: ["p300"] } }]));
    step("gönderim: çakışan kayıt (eskisi geçmişe)", () => send([{ op: "content", id: "p300", ...body(290, 5, 9), base: 1 }]));
    step("200 gönderim toplamı, 300 sözcük, 20 sn arayla", () => {
      for (let i = 0; i < 200; i++) {
        time += 20_000;
        send(page(i));
      }
    });
    step("canlı haber: değişenleri okuma", () => void store.changes(store.rev() - 1));
    step("ayar", () => store.apply([{ op: "put", table: "settings", id: "expanded", set: { value: [] } }]));
    step("geçmişe ekle (keep)", () => store.apply([{ op: "keep", id: "p300" }]));
    step("kalıcı sil", () => store.apply([{ op: "erase", table: "pages", ids: ["p1000"] }]));
    step("açılış, sayfa listesi", () => void store.snapshot());

    // Türkçe arama: her örnek, içinde geçmesi gereken yazıyla.
    const samples: [string, string][] = [["t1", "Iğdır'da IŞIK söndü"], ["t2", "İstanbul boğazında çay"], ["t3", "gümüş şömine ÖRTÜSÜ"], ["t4", "Dağın ardı sessiz"], ["t5", "Âdem kâğıdı düşürdü"]];
    for (const [id, text] of samples) store.apply([{ op: "put", table: "pages", id, set: { title: text } }]);
    const find = (query: string) => sql.run("SELECT p.id FROM search s JOIN pages p ON p.n = s.rowid WHERE search MATCH ? AND p.id LIKE 't%'", `"${fold(query)}"`).map((row) => row.id).join(",");
    const asked: [string, string][] = [["ığdır", "t1"], ["IĞDIR", "t1"], ["igdir", "t1"], ["ışık", "t1"], ["istanbul", "t2"], ["İSTANBUL", "t2"], ["boğaz", "t2"], ["çay", "t2"], ["şömine", "t3"], ["örtüsü", "t3"], ["ümüş", "t3"], ["dağın", "t4"], ["DAĞIN", "t4"], ["kağıd", "t5"], ["yoktur", ""]];
    const search = asked.map(([query, want]) => ({ query, found: find(query), ok: find(query) === want }));
    // Sadeleştirme olmadan, trigramın kendisi Türkçe harfleri tutuyor mu?
    sql.run("CREATE VIRTUAL TABLE raw USING fts5 (body, tokenize = 'trigram')");
    sql.run("INSERT INTO raw VALUES ('ığüşöç ĞÜŞİÖÇ')");
    const raw = ["ığü", "şöç", "ĞÜŞ", "ğüş"].map((query) => ({ query, found: sql.run("SELECT 1 FROM raw WHERE raw MATCH ?", `"${query}"`).length > 0 }));
    return Response.json({ foreign_keys: sql.run("PRAGMA foreign_keys"), leftover: sql.run("SELECT count(*) AS n FROM versions WHERE page = 'p1000'"), steps: out, search, raw, size: this.state.storage.sql.databaseSize });
  }
}

export default {
  fetch: (request: Request, env: { MEASURE: DurableObjectNamespace }) =>
    new URL(request.url).hostname === "127.0.0.1" ? env.MEASURE.getByName(crypto.randomUUID()).fetch(request) : new Response(null, { status: 403 }),
};
