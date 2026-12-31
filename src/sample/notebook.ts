import type { Commands } from "../commands";
import { type Arrow, BOARD, type Box, toStoredBoard } from "../board/model";
import { starter } from "../database/DatabaseView";
import { DATABASE, newId, type Value } from "../database/model";
import { addDays, dayId } from "../editor/dates";
import type { StoredBlock, StoredInline } from "../editor/format";
import { ACTIVITY } from "../home/activity";
import { HOMES } from "../home/capture";
import { type Language, translate } from "../i18n";
import { onTouch } from "../shell/device";
import { type Cell, type CellStyle, newSheet, putCells, SHEET, toStoredSheets } from "../sheet/model";
import type { Spot } from "../sheet/ref";
import type { TagColor } from "../store/look";
import type { Json } from "../store/types";
import type { Workspace } from "../store/workspace";
import { Kit } from "../templates/kit";
import { generateNKeysBetween } from "fractional-indexing";
import type { Mode } from "../theme/mode";

/*
 * SİLİNECEK: dolu defterler (`books/`) yazılınca bu dosya ve `tests/sample-notebook.test.ts`teki sınamaları kalkar. Artık hiçbir
 * alanda açılmaz; gösterdikleri kaybolmasın diye duruyor: sürüklenecek kart, kapaklı sayfa ve alt sayfaları, zihin haritası,
 * satır içi tarih, açılır satır, alıntı, numaralı adım, `[[` bağlantısı, bugün sorulacak kartlar, formüllü tablo, oklu tahta,
 * aranacak bir sözcük ve otuz günlük etkinlik.
 *
 * Örnek defterin yazıları: balkonunda bitki yetiştiren uydurma birinin bir ayı. Her sayfa tek bir şeyi gösterir ve
 * "Bunu dene" ile biter. Türkçesi ve İngilizcesi ayrı yazıldı; tarihler bugüne göre kurulur.
 */

const DAY = 86_400_000;

export interface Extra {
  /** Sitede seçilmiş tema. */
  mode?: Mode;
  now?: Date;
  touch?: boolean;
}

export function writeNotebook(space: Workspace, commands: Commands, language: Language, { mode, now = new Date(), touch = onTouch() }: Extra = {}) {
  const kit = new Kit(language === "tr", now);
  const { say, p, h, todo, li, step, quote, fold, day } = kit;
  const seen = (ago: number) => ({ created_at: now.getTime() - (ago + 9) * DAY, edited_at: now.getTime() - ago * DAY });
  const tryIt = (...lines: string[]) => [h(say("Bunu dene", "Try this"), 3), ...lines.map((line) => p(line))];
  /** Başında sayfa bağlantısı olan madde. */
  const see = (page: string, text: string): StoredBlock => ({ id: newId(), type: "bullet", content: [{ page }, { text }] });
  const line = (...content: StoredInline[]): StoredBlock => ({ id: newId(), type: "text", content });
  const write = (id: string, blocks: StoredBlock[]) => void kit.finish(id, blocks);

  const start = kit.add({ kind: "page", title: say("Buradan başla", "Start here"), icon: { name: "compass", color: "green" }, style: { uncounted: true }, pinned: true, ...seen(0) });
  const todos = addTodos();
  const plants = kit.add({ kind: "page", title: say("Bitkilerim", "My plants"), icon: { name: "plant", color: "green" }, cover: { seed: 7, first: "green", second: "teal" }, ...seen(2) });
  const [mint, fern, geranium, soil] = [say("Nane", "Mint"), say("Eğrelti", "Fern"), say("Sardunya", "Geranium"), say("Toprak ve su", "Soil and water")].map((title, i) =>
    kit.add({ kind: "page", title, parent: plants, position: `a${i}`, ...seen(3 + i * 4) }),
  ) as [string, string, string, string];
  const workshop = kit.add({ kind: "page", title: say("Atölye notları", "Workshop notes"), icon: { name: "notebook", color: "amber" }, ...seen(1) });
  const cards = kit.add({ kind: "page", title: say("Bitki sözlüğü", "Plant words"), icon: { name: "book", color: "purple" }, ...seen(4) });
  const budget = addBudget();
  const plan = addPlan();

  write(start, [
    p(say("Burası dolu bir örnek defter: balkonunda bitki yetiştiren birinin bir ayı. **Her şeyi değiştirebilirsin.** Yazdıkların bu örnekte kalır, kapatınca silinir.", "This is a sample notebook, already filled in: one month of someone growing plants on a balcony. **Change anything you like.** What you type stays in this sample and is erased when you close it.")),
    h(say("Neler var", "What's inside")),
    see(todos, say(": aynı işler pano, tablo ve takvimde", ": the same tasks as a board, a table and a calendar")),
    see(workshop, say(": başka sayfalara bağlanan bir not", ": a note that links to other pages")),
    see(plants, say(": iç içe sayfalar ve zihin haritası", ": pages inside pages, and the mind map")),
    see(cards, say(": sayfadan çıkan çalışma kartları", ": study cards made from a page")),
    see(budget, say(": toplamını kendi hesaplayan tablo", ": a sheet that adds itself up")),
    see(plan, say(": oklarla bağlı notlar", ": notes joined by arrows")),
    ...tryIt(),
    todo(touch ? say("Bir satıra dokun, alttaki çubukta **+** düğmesine bas ve listeden bir şey seç", "Tap a line, press **+** in the bar at the bottom and pick something from the list") : say("En alttaki boş satıra tıkla, **/** yaz ve listeden bir şey seç", "Click the empty line at the bottom, type **/** and pick something from the list")),
    todo(say("Ana sayfadaki kutuya “yarın 20.00 berber” yaz; Yapılacaklar'a tarihiyle eklenir", "Type “barber tomorrow 8pm” in the box on the home page; it joins your to-dos with its date")),
    todo(say("Ara'ya “rizom” yaz; sözcüğün geçtiği sayfalar çıkar", "Search for “rhizome” to find every page that mentions it")),
    p(),
  ]);

  write(plants, [
    p(say("Balkondaki saksıların notları. Her bitkinin kendi sayfası var.", "Notes on the pots on the balcony. Each plant has its own page.")),
    see(mint, say(": en hızlı büyüyen", ": the fastest grower")),
    see(fern, say(": gölge ister", ": wants shade")),
    see(geranium, say(": kışın içeri girer", ": comes inside for winter")),
    see(soil, say(": hepsi için ortak notlar", ": notes that go for all of them")),
    ...tryIt(say("Kenar çubuğunda Zihin haritası'nı aç. Bu sayfalar orada bir dalın yaprakları gibi durur; birini tutup başka bir dala taşıyabilirsin.", "Open Mind map in the sidebar. These pages hang there like leaves on a branch, and you can drag one to another branch.")),
  ]);
  write(mint, [
    p(say("Kökü yandan yayılır, küçük saksıya sığmaz. Tepesinden kestikçe dallanır.", "Its roots spread sideways and outgrow a small pot. Cutting the tips makes it branch.")),
    li(say("Güneş: sabah", "Sun: morning")),
    li(say("Su: toprağın üstü kuruyunca", "Water: when the top of the soil is dry")),
    line({ text: say("Rizomla çoğalır, tıpkı şunun gibi: ", "It spreads by rhizome, just like the ") }, { page: fern }),
  ]);
  write(fern, [
    p(say("Yeni yaprakları kıvrık çıkar ve yavaşça açılır. Doğrudan güneşte kenarları kurur.", "New leaves come up curled and open slowly. Direct sun dries out the edges.")),
    li(say("Güneş: yok, aydınlık gölge", "Sun: none, bright shade")),
    li(say("Su: sık ve az", "Water: little and often")),
    line({ text: say("Karışımı burada yazıyor: ", "The mix is written down in ") }, { page: soil }),
  ]);
  write(geranium, [
    p(say("Kuruyan çiçeği koparınca yenisi gelir. Soğuktan önce içeri alınacak.", "Pick off dry flowers and new ones follow. Bring it inside before the cold.")),
    li(say("Güneş: bütün gün", "Sun: all day")),
    li(say("Su: haftada iki", "Water: twice a week")),
  ]);
  write(soil, [
    kit.table([
      [say("Bitki", "Plant"), say("Toprak", "Soil"), say("Su", "Water")],
      [say("Nane", "Mint"), say("Bahçe toprağı", "Garden soil"), say("Üstü kuruyunca", "When the top is dry")],
      [say("Eğrelti", "Fern"), say("Yaprak çürüntüsü", "Leaf mould"), say("Sık ve az", "Little and often")],
      [say("Sardunya", "Geranium"), say("Kumlu", "Sandy"), say("Haftada iki", "Twice a week")],
    ]),
  ]);

  write(workshop, [
    line({ text: say("Bitki kurutma atölyesi, ", "Plant pressing workshop, ") }, { date: day(2) }, { text: say(", saat 14.00. Defne de geliyor.", ", 2 pm. Defne is coming too.") }),
    h(say("Götüreceklerim", "What to bring")),
    todo(say("İki eski gazete", "Two old newspapers"), true),
    todo(say("Kalın bir kitap", "A heavy book"), true),
    todo(say("Birkaç eğrelti yaprağı", "A few fern leaves")),
    h(say("Nasıl kurutulur", "How to press a plant")),
    step(say("Yaprağı sabah, çiy kuruyunca kes.", "Cut the leaf in the morning, once the dew has dried.")),
    step(say("Gazetenin arasına düz yatır, üstüne ağırlık koy.", "Lay it flat between sheets of newspaper and put a weight on top.")),
    step(say("Kâğıdı her gün değiştir. Bir haftada hazır olur.", "Change the paper every day. It's ready in a week.")),
    fold(say("Etikete ne yazılır?", "What goes on the label?"), li(say("Bitkinin adı", "Name of the plant")), li(say("Toplandığı yer ve gün", "Where and when it was picked"))),
    quote(say("Rizom kök değildir, toprağın altında yürüyen gövdedir.", "A rhizome isn't a root. It's a stem that walks underground.")),
    line({ text: say("Bunu şurada gördüm: ", "I saw this on the ") }, { page: mint }, { text: say(" ve ", " and the ") }, { page: fern }),
    ...tryIt(
      touch
        ? say("Yeni bir satıra **[[** yaz ve bir sayfa seç; iki not birbirine bağlanır.", "Type **[[** on a new line and pick a page to link two notes together.")
        : say("Yeni bir satıra **[[** yaz ve bir sayfa seç; iki not birbirine bağlanır. Bir satırı solundaki tutamaktan sürükleyip taşıyabilirsin.", "Type **[[** on a new line and pick a page to link two notes together. Drag a line by the handle on its left to move it."),
    ),
    p(),
  ]);

  const words = [
    li(say("Rizom: toprağın altında yatay büyüyen gövde", "Rhizome: a stem that grows sideways underground")),
    li(say("Spor: eğreltinin tohum yerine saçtığı toz", "Spore: the dust a fern sheds instead of seeds")),
    li(say("Klorofil: yaprağa yeşil rengini veren madde", "Chlorophyll: what makes a leaf green")),
    li(say("Çelik: kökü çıksın diye kesilip dikilen dal", "Cutting: a piece of stem planted so it grows roots")),
    li(say("Herbaryum: kurutulmuş bitkilerin saklandığı koleksiyon", "Herbarium: a collection of dried plants")),
  ];
  write(cards, [
    p(say("Atölyede geçen sözcükler. Her satır bir karttır, iki noktanın solu soru, sağı cevap olur.", "Words from the workshop. Each line is a card, with the question before the colon and the answer after it.")),
    ...words,
    ...tryIt(say("Sayfanın **⋯** menüsünde **Sunum ve çalışma**'ya, sonra **Kartlarla çalış**'a bas. Bildiğin kart günler sonra, bilemediğin aynı gün yeniden sorulur.", "In the page's **⋯** menu press **Present and study**, then **Study cards**. Cards you know come back days later, the ones you miss come back the same day.")),
  ]);

  const { ids } = commands.bring(kit.pages);
  const now_ = (id: string) => ids.get(id)!;
  const put = (settings: Record<string, NonNullable<Json>>) => Object.entries(settings).forEach(([name, value]) => space.putSetting(name, value));
  // Son otuz günde yazılmış gibi: ana sayfadaki eğrelti ve haftalık özet boş görünmesin.
  const busy = [workshop, plants, mint, cards, fern];
  const days = Array.from({ length: 30 }, (_, ago) => ago).filter((ago) => ago > 0 && ago % 4 !== 3);
  put({
    welcomed: true,
    look: { intro: false },
    ...(mode && { mode }),
    // Örnek "Buradan başla" ile açılır.
    opening: "last",
    recent: [start].map(now_),
    [HOMES]: { task: now_(todos), event: now_(todos) },
    study: { [now_(cards)]: Object.fromEntries(words.map(({ id }, i) => [id, i < 3 ? [i + 1, day(0)] : [3, day(i)]])) },
    [ACTIVITY]: Object.fromEntries(days.map((ago) => [dayId(addDays(now, -ago)), { done: ago % 3, pages: { [now_(busy[ago % busy.length]!)]: 1 + (ago % 4) } }])),
  });

  function addTodos() {
    const { fields, views } = starter((key, values) => translate(language, key, values), "board");
    const [status, date, tags] = fields as [(typeof fields)[0], (typeof fields)[0], (typeof fields)[0]];
    const tag = (id: string, name: string, color: TagColor) => ({ id, name, color });
    tags.options = [tag("balcony", say("Balkon", "Balcony"), "green"), tag("workshop", say("Atölye", "Workshop"), "amber"), tag("home", say("Ev", "Home"), "blue")];
    const root = kit.add({ kind: DATABASE, title: say("Yapılacaklar", "To-dos"), icon: { name: "check", color: "green" }, fields: fields as unknown as Json, views: views as unknown as Json, ...seen(0) });
    const rows: [title: string, state: 0 | 1 | 2, when: string | undefined, tag: string][] = [
      [touch ? say("Bunu dene: karta basılı tut, başka sütuna taşı", "Try this: press and hold this card, then move it to another column") : say("Bunu dene: bu kartı başka bir sütuna sürükle", "Try this: drag this card to another column"), 0, undefined, "home"],
      [say("Defne'ye atölyenin yerini sor", "Ask Defne where the workshop is"), 0, day(0), "workshop"],
      [say("Bitki kurutma atölyesi", "Plant pressing workshop"), 0, day(2, "14:00"), "workshop"],
      [say("Eğreltiyi gölgeye taşı", "Move the fern into the shade"), 0, day(4), "balcony"],
      [say("Sardunyaları içeri al", "Bring the geraniums inside"), 0, day(9), "balcony"],
      [say("Naneyi büyük saksıya al", "Move the mint to a bigger pot"), 1, day(1), "balcony"],
      [say("Su faturasını öde", "Pay the water bill"), 1, day(3), "home"],
      [say("Atölyeye yazıl", "Sign up for the workshop"), 2, day(-3), "workshop"],
      [say("Saksı altlığı al", "Buy saucers for the pots"), 2, day(-6), "balcony"],
    ];
    const places = generateNKeysBetween(null, null, rows.length);
    rows.forEach(([title, state, when, tag], i) =>
      kit.add({
        kind: "page",
        title,
        parent: root,
        position: places[i]!,
        props: { [status.id]: status.options![state]!.id, ...(when && { [date.id]: { start: when } }), [tags.id]: [tag] } satisfies Record<string, Value> as Json,
        ...seen(i),
      }),
    );
    return root;
  }

  function addBudget() {
    const money: CellStyle = { n: language === "tr" ? "try" : "usd" };
    const head: CellStyle = { b: true, fill: "green" };
    const items: [string, number, number][] =
      language === "tr"
        ? [["Saksı", 900, 760], ["Toprak", 450, 450], ["Fide", 600, 380], ["Atölye", 1200, 1200], ["Alet", 500, 210]]
        : [["Pots", 60, 48], ["Soil", 25, 25], ["Seedlings", 35, 22], ["Workshop", 70, 70], ["Tools", 30, 12]];
    const sum = say("TOPLA", "SUM");
    const last = items.length + 1;
    const lines: Cell[][] = [
      [say("Kalem", "Item"), say("Bütçe", "Budget"), say("Harcanan", "Spent"), say("Kalan", "Left")].map((v, i) => ({ v, s: { ...head, ...(i > 0 && { a: "right" as const }) } })),
      ...items.map(([name, planned, spent], i): Cell[] => [{ v: name }, { v: planned, s: money }, { v: spent, s: money }, { f: `=B${i + 2}-C${i + 2}`, s: money }]),
      [{ v: say("Toplam", "Total"), s: { b: true } }, ...["B", "C"].map((col): Cell => ({ f: `=${sum}(${col}2:${col}${last})`, s: { ...money, b: true } })), { f: `=B${last + 1}-C${last + 1}`, s: { ...money, b: true } }],
      [],
      [{ v: say("Bunu dene: bir tutarı değiştir, toplam kendiliğinden yenilenir.", "Try this: change an amount and the total follows."), s: { i: true } }],
    ];
    const cells = lines.flatMap((cells, row) => cells.map((cell, col): [Spot, Cell] => [{ row, col }, cell]));
    return kit.add({ kind: SHEET, title: say("Balkon bütçesi", "Balcony budget"), icon: { name: "sheet", color: "teal" }, content: toStoredSheets([{ ...putCells(newSheet(`${translate(language, "sheet.tab")} 1`), cells), widths: { 0: 150 } }]), ...seen(5) });
  }

  function addPlan() {
    const box = (id: string, type: Box["type"], x: number, y: number, w: number, h: number, text: string, color?: TagColor): Box => ({ id, type, x, y, w, h, text, ...(color && { color }) });
    const arrow = (from: string, to: string): Arrow => ({ id: `${from}-${to}`, type: "arrow", from: { item: from }, to: { item: to } });
    return kit.add({
      kind: BOARD,
      title: say("Balkon planı", "Balcony plan"),
      icon: { name: "board", color: "orange" },
      content: toStoredBoard([
        box("balcony", "oval", 0, 0, 190, 110, say("Balkon", "Balcony"), "green"),
        box("sunny", "note", 300, -150, 210, 110, say("Korkuluk, bütün gün güneş. Sardunya.", "Railing, sun all day. Geranium."), "amber"),
        box("shade", "note", 300, 0, 210, 110, say("Kapının yanı, gölge. Eğrelti.", "By the door, shade. Fern."), "teal"),
        box("shelf", "note", 300, 150, 210, 110, say("Duvardaki raf. Fideler ve aletler.", "Shelf on the wall. Seedlings and tools."), "blue"),
        arrow("balcony", "sunny"),
        arrow("balcony", "shade"),
        arrow("balcony", "shelf"),
        box("try", "text", -40, -170, 280, 130, touch ? say("Bunu dene: bir notu sürükle, oku peşinden gelir. Boş yere iki kez dokun ve yaz.", "Try this: drag a note and its arrow follows. Double-tap an empty spot and type.") : say("Bunu dene: bir notu sürükle, oku peşinden gelir. Boş yere çift tıkla ve yaz.", "Try this: drag a note and its arrow follows. Double-click an empty spot and type.")),
      ]),
      ...seen(6),
    });
  }
}
