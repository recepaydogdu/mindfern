import { type Arrow, BOARD, type Box, toStoredBoard } from "../src/board/model";
import type { StarterSet } from "../src/samples/plant";
import { newSheet, putCells, SHEET, toStoredSheets } from "../src/sheet/model";
import type { StoredBlock } from "../src/editor/format";
import { Kit } from "../src/templates/kit";

/** Sınamaların kısa takımı: yazı sayfası, alt sayfa, kartlar, takvimli veritabanı, tahta, hesap tablosu ve aralarında bağlantılar. */
export function trySet(turkish = true, now = new Date()): StarterSet & { at: Record<string, string> } {
  const kit = new Kit(turkish, now);
  const { say, p, h, todo, li, fold, tip } = kit;
  const at: Record<string, string> = {};
  const named = (name: string, block: StoredBlock) => ((at[name] = block.id), block);

  at.lesson = kit.add({ kind: "page", title: say("Ders notu", "Lesson notes"), props: { exam: [kit.day(12), kit.day(0)] } });
  // Veritabanı kendi başına, en üst düzeyde durur.
  const inner = kit.base(at.lesson, {
    name: say("Ödevler", "Assignments"),
    icon: "table",
    color: "blue",
    fields: {
      state: { type: "status", name: say("Durum", "Status"), choices: [[say("Yapılacak", "To do"), "gray"], [say("Bitti", "Done"), "green", true]] },
      day: { type: "date", name: say("Tarih", "Date") },
      note: { type: "text", name: say("Not", "Note") },
    },
    views: [{ type: "table" }, { type: "calendar", by: "day" }, { type: "board", group: "state" }],
    rows: [
      [say("Makale özeti", "Article summary"), { state: say("Yapılacak", "To do"), day: kit.day(1), note: say("iki sayfa", "two pages") }, [p(say("Girişi kısa tut.", "Keep the intro short.")), todo(say("Kaynakları yaz", "List the sources"))]],
      [say("Sunum provası", "Rehearse the talk"), { state: say("Yapılacak", "To do"), day: kit.day(3) }],
      [say("Kitabı geri ver", "Return the book"), { state: say("Bitti", "Done"), day: kit.day(-1) }],
      [say("Grup toplantısı", "Group meeting"), { day: `${kit.day(2)}T14:00` }],
    ],
  });
  at.tasks = inner.props!.page as string;
  kit.pages.find(({ id }) => id === at.tasks)!.parent = null;
  const rows = kit.pages.filter(({ parent }) => parent === at.tasks);
  ["summary", "talk", "book", "meeting"].forEach((name, i) => (at[name] = rows[i]!.id));

  at.sub = kit.add({ kind: "page", title: say("Kavramlar", "Terms"), parent: at.lesson });
  kit.finish(at.sub, [
    named("cards", h(say("Kartlar", "Cards"))),
    named("card1", fold(say("Fırsat maliyeti nedir?", "What is opportunity cost?"), p(say("Vazgeçilen en iyi seçenek.", "The best option given up.")))),
    named("card2", li(say("Enflasyon: fiyatların genel artışı", "Inflation: a general rise in prices"))),
  ]);

  const day = kit.day(5);
  kit.finish(at.lesson, [
    named("topic", h(say("Konu", "Topic"))),
    named("line", p(say("Talep eğrisi **neden** aşağı iner?", "Why does the demand curve **slope** down?"))),
    named("list", li(say("Fiyat artar", "Price rises"), li(say("Miktar azalır", "Quantity falls")))),
    named("tip", tip("📎", "amber", say("Hoca bunu sınavda sorar.", "This will be on the exam."))),
    named("open", todo(say("Grafiği çiz", "Draw the graph"))),
    named("done", todo(say("Slaytı indir", "Download the slides"), true)),
    named("fold", fold(say("Örnekler", "Examples"), p(say("Kahve", "Coffee")), p(say("Bilet", "Tickets")))),
    named("grid", kit.table([[say("Kavram", "Term"), say("Anlam", "Meaning")], [say("Talep", "Demand"), say("İstek", "Wish")]])),
    named("links", { id: "links", type: "text", content: [{ text: say("Bak: ", "See: ") }, { page: at.summary! }, { text: say(" ve ", " and ") }, { text: say("kavramlar", "terms"), link: `mindfern://page/${at.sub}` }, { text: " " }, { date: day }] }),
    named("cols", kit.cols([named("left", p(say("Sol", "Left")))], [p(say("Sağ", "Right"))])),
    named("mine", h(say("Kendi sözlerimle", "In my own words"))),
  ]);

  const box = (id: string, x: number, text: string): Box => ({ id, type: "note", x, y: 0, w: 200, h: 100, text, color: "amber" });
  at.board = kit.add({ kind: BOARD, title: say("Konu haritası", "Topic map") });
  kit.pages.at(-1)!.content = toStoredBoard([
    box("frame", 0, say("Buraya yaz", "Write here")),
    box("one", 300, say("Arz", "Supply")),
    box("two", 600, say("Denge", "Balance")),
    { id: "arrow", type: "arrow", from: { item: "one" }, to: { item: "two" } } satisfies Arrow,
  ]);

  const [money, total] = [{ n: turkish ? "try" : "usd" } as const, say("TOPLA", "SUM")];
  at.sheet = kit.add({ kind: SHEET, title: say("Bütçe", "Budget") });
  kit.pages.at(-1)!.content = toStoredSheets([
    putCells(newSheet(say("Tablo 1", "Sheet 1")), [
      [{ row: 0, col: 0 }, { v: say("Kalem", "Item"), s: { b: true } }],
      [{ row: 0, col: 1 }, { v: say("Tutar", "Amount"), s: { b: true } }],
      [{ row: 1, col: 0 }, { v: say("Kitap", "Books"), e: true }],
      [{ row: 1, col: 1 }, { v: 450, s: money, e: true }],
      [{ row: 2, col: 0 }, { v: say("Ulaşım", "Transport"), e: true }],
      [{ row: 2, col: 1 }, { v: 450, s: money, e: true }],
      [{ row: 3, col: 1 }, { f: `=${total}(B2:B3)`, s: money }],
    ]),
  ]);
  return {
    id: "try",
    at,
    pages: kit.pages,
    stays: [at.lesson, at.tasks, at.sub, at.board, at.sheet, at.topic!, at.mine!, at.cols!, at.cards!, "frame"].concat(columnsOf(kit, at)),
    homes: { task: at.tasks, event: at.tasks },
  };
}
/** Sütunların kendisi yapıdandır, içindekiler örnektir. */
const columnsOf = (kit: Kit, at: Record<string, string>) => {
  const { blocks } = kit.pages.find(({ id }) => id === at.lesson)!.content as unknown as { blocks: StoredBlock[] };
  return blocks.find(({ id }) => id === at.cols)!.children!.map(({ id }) => id);
};
