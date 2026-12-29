import { describe, expect, it } from "vitest";
import { understand } from "../src/home/understand";

/** 25 Aralık 2026, cuma, 14:20. */
const NOW = new Date(2026, 11, 25, 14, 20);
const read = (text: string) => {
  const { start, end, repeat, amount, currency, kind, title } = understand(text, NOW);
  return [kind, title, start && end ? `${start}/${end.slice(11)}` : start, repeat && `${repeat.every} ${repeat.unit}`, amount && `${amount} ${currency}`].filter((part) => part !== undefined);
};

describe("yazıdan tarih, saat, tekrar ve tutar", () => {
  it.each([
    ["yarın 15:00 toplantı", ["event", "toplantı", "2026-12-26T15:00"]],
    ["yarin 15:00 toplanti", ["event", "toplanti", "2026-12-26T15:00"]],
    ["YARIN 15:00'TE TOPLANTI", ["event", "TOPLANTI", "2026-12-26T15:00"]],
    ["Diş randevusu salı günü saat 3'te", ["event", "Diş randevusu", "2026-12-29T15:00"]],
    ["saat 9 buçukta kahvaltı", ["event", "kahvaltı", "2026-12-26T09:30"]],
    ["akşam 8'de film", ["event", "film", "2026-12-25T20:00"]],
    ["sabah 7 koşu", ["event", "koşu", "2026-12-26T07:00"]],
    ["bu akşam 9'da maç", ["event", "maç", "2026-12-25T21:00"]],
    ["bu akşam süt al", ["task", "süt al", "2026-12-25"]],
    ["13:00 arayacağım", ["event", "arayacağım", "2026-12-26T13:00"]],
    ["pazartesi 10:00-11:30 görüşme", ["event", "görüşme", "2026-12-28T10:00/11:30"]],
    ["yarın 12.30 yemek", ["event", "yemek", "2026-12-26T12:30"]],
    ["2 saat sonra fırını kapat", ["event", "fırını kapat", "2026-12-25T16:20"]],
    ["yarım saat sonra ara", ["event", "ara", "2026-12-25T14:50"]],
  ])("saat: %s", (text, expected) => expect(read(text)).toEqual(expected));

  it.each([
    ["cumaya kadar rapor", ["task", "rapor", "2027-01-01"]],
    ["cumartesi temizlik", ["task", "temizlik", "2026-12-26"]],
    ["haftaya salı kargo", ["task", "kargo", "2026-12-29"]],
    ["gelecek cuma fatura", ["task", "fatura", "2027-01-01"]],
    ["haftaya fatura öde", ["task", "fatura öde", "2027-01-01"]],
    ["öbür gün pazara git", ["task", "pazara git", "2026-12-27"]],
    ["3 gün sonra çiçekleri sula", ["task", "çiçekleri sula", "2026-12-28"]],
    ["iki hafta sonra bakım", ["task", "bakım", "2027-01-08"]],
    ["25 Ocak'ta pasaport al", ["task", "pasaport al", "2027-01-25"]],
    ["31 aralık 2026 kapanış", ["task", "kapanış", "2026-12-31"]],
    ["5.1.2027 vergi", ["task", "vergi", "2027-01-05"]],
    ["30/12 son gün", ["task", "son gün", "2026-12-30"]],
    ["hafta sonu bahçe", ["task", "bahçe", "2026-12-26"]],
    ["ay sonuna kadar kira", ["task", "kira", "2026-12-31"]],
    ["matematik sınavı 8 ocak", ["event", "matematik sınavı", "2027-01-08"]],
    ["bölüm on 15 ocak", ["task", "bölüm on", "2027-01-15"]],
    ["2027-02-03 deneme", ["task", "deneme", "2027-02-03"]],
  ])("gün: %s", (text, expected) => expect(read(text)).toEqual(expected));

  it.each([
    ["her salı çöp çıkar", ["task", "çöp çıkar", "2026-12-29", "1 week"]],
    ["her cuma rapor", ["task", "rapor", "2026-12-25", "1 week"]],
    ["her gün ilaç", ["task", "ilaç", "2026-12-25", "1 day"]],
    ["her sabah 8 ilaç", ["event", "ilaç", "2026-12-26T08:00", "1 day"]],
    ["iki haftada bir çarşaf değiştir", ["task", "çarşaf değiştir", "2026-12-25", "2 week"]],
    ["her ayın 5'inde kira", ["task", "kira", "2027-01-05", "1 month"]],
    ["her yıl 14 şubat çiçek al", ["task", "çiçek al", "2027-02-14", "1 year"]],
  ])("tekrar: %s", (text, expected) => expect(read(text)).toEqual(expected));

  it.each([
    ["market 250 tl", ["budget", "market", "250 try"]],
    ["kira 12.500 TL", ["budget", "kira", "12500 try"]],
    ["kahve ₺85,50", ["budget", "kahve", "85.5 try"]],
    ["dün değil yarın fatura 1.250,75 lira", ["budget", "dün değil fatura", "2026-12-26", "1250.75 try"]],
    ["domain $12.99", ["budget", "domain", "12.99 usd"]],
    ["kitap 20 euro", ["budget", "kitap", "20 eur"]],
  ])("tutar: %s", (text, expected) => expect(read(text)).toEqual(expected));

  it.each([
    ["sadece bir not", ["note", "sadece bir not"]],
    ["fikir: haritaya renk ekle", ["idea", "haritaya renk ekle"]],
    ["yapılacak: süt al", ["task", "süt al"]],
    ["[] süt al", ["task", "süt al"]],
    ["pazarlama planı", ["note", "pazarlama planı"]],
    ["2 ara öğün hazırla", ["note", "2 ara öğün hazırla"]],
    ["sürüm 1.30 çıktı", ["note", "sürüm 1.30 çıktı"]],
    ["127.0.0.1 adresi", ["note", "127.0.0.1 adresi"]],
    ["31 şubat olmaz", ["note", "31 şubat olmaz"]],
    ["saat 45 yanlış", ["note", "saat 45 yanlış"]],
    ["yarın", ["task", "yarın", "2026-12-26"]],
  ])("tuzak: %s", (text, expected) => expect(read(text)).toEqual(expected));

  it.each([
    ["tomorrow at 3pm dentist", ["event", "dentist", "2026-12-26T15:00"]],
    ["call mom on friday", ["event", "call mom", "2027-01-01"]],
    ["every monday water plants", ["task", "water plants", "2026-12-28", "1 week"]],
    ["submit report January 5th", ["task", "submit report", "2027-01-05"]],
    ["in 2 weeks renew pass", ["task", "renew pass", "2027-01-08"]],
  ])("İngilizce: %s", (text, expected) => expect(read(text)).toEqual(expected));

  it.each([
    ["math exam jan 15 at 10:00", ["event", "math exam", "2027-01-15T10:00"]],
    ["math exam 15 jan at 10:00", ["event", "math exam", "2027-01-15T10:00"]],
    ["Math exam Jan. 15th, 2028 at 10:00", ["event", "Math exam", "2028-01-15T10:00"]],
    ["dentist 15 Sept. 2027", ["task", "dentist", "2027-09-15"]],
    ["trip mar 5", ["task", "trip", "2027-03-05"]],
    ["trip 5 mar at 9:30", ["event", "trip", "2027-03-05T09:30"]],
    ["rent dec 31", ["task", "rent", "2026-12-31"]],
    ["submit report by jan 5", ["task", "submit report", "2027-01-05"]],
    ["math exam on jan 15 at 1:00 pm", ["event", "math exam", "2027-01-15T13:00"]],
    ["By January 5 submit report", ["task", "submit report", "2027-01-05"]],
    ["on 15 january pay rent", ["task", "pay rent", "2027-01-15"]],
    ["stand by me jan 5", ["task", "stand by me", "2027-01-05"]],
    ["log on again by may 3", ["task", "log on again", "2027-05-03"]],
  ])("kısa ay adı: %s", (text, expected) => expect(read(text)).toEqual(expected));

  it("kısa ay adı uzunuyla aynı günü verir", () => {
    const long = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
    const same = (short: string, name: string) => {
      const expected = read(`trip ${name} 9 at 10:00`);
      for (const text of [`trip ${short} 9 at 10:00`, `trip ${short}. 9 at 10:00`, `trip 9 ${short} at 10:00`]) if (short !== "may" || !text.includes(".")) expect(read(text), text).toEqual(expected);
    };
    long.forEach((name) => same(name.slice(0, 3), name));
    same("sept", "september");
  });

  it.each([
    "ask jan about the keys",
    "stand by me",
    "lights on",
    "submit by feb 30",
    "jan 2027 plan",
    "may the best win",
    "you may call 3 people",
    "dec to hex",
    "dec 3.25 release",
    "growth apr 5%",
    "feb 30 party",
    "3 mar hazırla",
    "mart 5 kitap",
    "oca 5 kitap",
    "2 ara öğün hazırla",
    "decor 5 rooms",
    "jun2 build",
  ])("kısa ay adı değil: %s", (text) => expect(read(text)).toEqual(["note", text]));

  it("adı Jan olan kişiyi saatten önce ay sanmaz", () => expect(read("call jan 10 am")).toEqual(["event", "call jan", "2026-12-26T10:00"]));

  it("ilk satır ad, kalanı yazı olur", () => {
    expect(understand("yarın 15:00 toplantı\ngündem: bütçe 250 tl\nikinci", NOW)).toEqual({ kind: "event", title: "toplantı", body: "gündem: bütçe 250 tl\nikinci", start: "2026-12-26T15:00" });
  });
});
