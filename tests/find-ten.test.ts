// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "vitest";
import * as find from "../server/src/search";
import { Store } from "../server/src/store";
import { spanOf, type When } from "../src/search/when";
import type { Narrow, What } from "../src/store/types";
import { sqlOf } from "./sqlite";

/*
 * "Şunu bul" ölçüsü: 30 uydurma sayfada 10 görev. Kişinin aklında kalan sözcük, zaman ve tür verilir;
 * eski arama yalnız sözcüğe bakar, yenisi iki soruyu da kullanır. Aranan ilk beşte çıktı mı?
 */
const NOW = new Date(2026, 11, 27, 21);
const day = (month: number, date: number, year = 2026) => new Date(year, month - 1, date, 10).getTime();
type Row = [id: string, kind: string, title: string, text: string, made: number, edited: number, holds?: string];
const PAGES: Row[] = [
  ["p1", "page", "Alışveriş", "süt, ekmek, peynir", day(12, 27), day(12, 27)],
  ["p2", "page", "Toplantı 21 Aralık", "bütçe konuşuldu, Selin sunum yapacak", day(12, 21), day(12, 21)],
  ["p3", "page", "Toplantı 14 Aralık", "bütçe ertelendi", day(12, 14), day(12, 14)],
  ["p4", "page", "Toplantı 7 Aralık", "yeni ofis, bütçe", day(12, 7), day(12, 7)],
  ["p5", "page", "Toplantı 30 Kasım", "bütçe taslağı ve kira", day(11, 30), day(11, 30)],
  ["p6", "page", "Toplantı 16 Kasım", "bütçe için üç teklif", day(11, 16), day(11, 16)],
  ["p7", "page", "Toplantı 12 Ekim", "bütçe kalemleri", day(10, 12), day(10, 12)],
  ["p8", "page", "Toplantı 5 Ekim", "bütçe, işe alım", day(10, 5), day(10, 5)],
  ["p9", "database", "Nakliye teklifleri", "", day(11, 9), day(11, 11)],
  ["p10", "database", "Kitaplar", "", day(3, 2), day(12, 26)],
  ["p11", "database", "Tatil işleri", "", day(6, 4), day(7, 1), "pano"],
  ["p12", "board", "Mutfak yerleşimi", "ocak dolap pencere", day(11, 20), day(11, 22)],
  ["p13", "board", "Adsız çizim", "salon koltuk", day(12, 23), day(12, 23)],
  ["p14", "sheet", "Ev bütçesi", "kira market fatura", day(9, 1), day(12, 24)],
  ["p15", "sheet", "Yakıt", "litre kilometre", day(8, 3), day(8, 30)],
  ["p16", "page", "Usta görüşmesi", "", day(12, 22), day(12, 22), "audio"],
  ["p17", "page", "Ders kaydı", "biyoloji", day(10, 20), day(10, 20), "audio"],
  ["p18", "page", "Boya renkleri", "salon için kirli beyaz", day(11, 3), day(11, 3)],
  ["p19", "page", "Doktor", "tahlil sonuçları, kontrol ocakta", day(5, 11), day(5, 11)],
  ["p20", "page", "Karşılaştırma", "üç telefonun fiyatı", day(11, 25), day(11, 25), "table"],
  ["p21", "page", "Tarifler", "mercimek köftesi", day(2, 8), day(12, 20)],
  ["p22", "page", "Doğum günü", "hediye fikirleri", day(12, 26), day(12, 26)],
  ["p23", "page", "Fidan notları", "domates, biber", day(4, 14), day(4, 20)],
  ["p24", "page", "Şifreli kelimeler", "bulmaca", day(12, 25), day(12, 25)],
  ["p25", "page", "Günlük", "bugün yağmur yağdı", day(1, 1), day(12, 27)],
  ["p26", "page", "İzlenecekler", "film ve dizi", day(7, 19), day(12, 25)],
  ["p27", "page", "Araba bakımı", "yağ değişimi, lastik", day(8, 14), day(8, 14)],
  ["p28", "ink", "Karalama", "", day(12, 1), day(12, 1)],
  ["p29", "page", "Kira sözleşmesi", "ev sahibi, madde yedi", day(9, 9, 2025), day(9, 9, 2025)],
  ["p30", "page", "Okul", "veli toplantısı saat beşte", day(12, 24), day(12, 24)],
];
type Task = [name: string, wanted: string, word: string, when?: When, what?: What];
const TASKS: Task[] = [
  ["geçen ay yazdığım tablo", "p9", "", "last", "table"],
  ["geçen ayki bütçe toplantısı, ayın ortasında", "p6", "bütçe", "last", "page"],
  ["ustayla konuşurken aldığım ses, bu hafta", "p16", "tesisatçı", "week", "voice"],
  ["mutfak için çizdiğim tahta", "p12", "", "last", "board"],
  ["yazın yaptığım pano, adı aklımda değil", "p11", "gezi", "older", "cards"],
  ["telefon fiyatlarını yazdığım tablo", "p20", "cep telefonu", "last", "table"],
  ["yakıt hesabı, benzin diye arıyorum", "p15", "benzin", "older", "sheet"],
  ["bu ay elle çizdiğim karalama", "p28", "", "month", "ink"],
  // Eskiden de bulunanlar bozulmasın:
  ["mercimek köftesi tarifi", "p21", "mercimek"],
  ["doktorun tahlil notu", "p19", "tahlil", "older"],
];

function notebook() {
  const sql = sqlOf(new DatabaseSync(":memory:"));
  const store = new Store(sql, () => NOW.getTime());
  for (const [id, kind, title, text, created_at, edited_at, holds] of PAGES) {
    const views = kind === "database" ? [{ id: "v", type: holds === "pano" ? "board" : "table", name: "" }] : null;
    store.apply([{ op: "put", table: "pages", id, set: { kind, title, created_at, views } }]);
    const blocks = [{ id: `${id}a`, type: "text", content: [{ text }] }, ...(holds && kind === "page" ? [{ id: `${id}b`, type: holds }] : [])];
    store.apply([{ op: "content", id, content: { v: 1, blocks }, text, links: [], tasks: [] }]);
    store.apply([{ op: "put", table: "pages", id, set: { edited_at } }]);
  }
  return sql;
}

it("on görevin kaçı ilk beşte: eski arama ve iki soruyla", () => {
  const sql = notebook();
  const recent = PAGES.toSorted((a, b) => b[5] - a[5]).map(([id]) => id);
  const rows = TASKS.map(([name, wanted, word, when, what]) => {
    // Eskiden sözcük yoksa son sayfalar duruyordu.
    const old = word ? find.search(sql, word).map(({ id }) => id) : recent;
    const narrow: Narrow | undefined = when || what ? { ...(when && spanOf(when, NOW, "tr")), what } : undefined;
    const exact = find.search(sql, word, narrow).map(({ id }) => id);
    const now = exact.length || !narrow ? exact : find.search(sql, "", narrow).map(({ id }) => id);
    return { name, old: old.indexOf(wanted) + 1, now: now.indexOf(wanted) + 1 };
  });
  const within = (key: "old" | "now") => rows.filter((row) => row[key] > 0 && row[key] <= 5).length;
  console.info(rows.map((row) => `${row.old || "-"} → ${row.now || "-"}  ${row.name}`).join("\n"), `\nilk beşte: ${within("old")} → ${within("now")}`);
  expect(PAGES).toHaveLength(30);
  expect(within("old")).toBe(2);
  expect(within("now")).toBe(10);
});
