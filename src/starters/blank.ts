import type { StoredBlock } from "../editor/format";
import { arrow, box, type Options, type Starter, StarterKit } from "./parts";

/** "Kendim kurarım": her satırı küçük örnekli bir sayfaya giden kısa liste. */
export function buildBlank(options: Options): Starter {
  const kit = new StarterKit(options);
  const { say, day, stateOf, state, date, h, li, p, todo, linked, keep, touch } = kit;

  // Listenin kutuları yapılacak iş değildir.
  const start = kit.page(say("Buradan başla", "Start here"), ["compass", "teal"], { style: { uncounted: true } });

  const note = kit.page(say("İlk notum", "My first note"), ["notebook", "blue"], { parent: start });
  kit.finish(note, [
    h(say("Bir başlık", "A heading")),
    p(touch ? say("Buraya dokun ve yaz. Kaydetmene gerek yok.", "Tap here and write. There's nothing to save.") : say("Buraya tıkla ve yaz. Kaydetmene gerek yok.", "Click here and write. There's nothing to save.")),
    ...(touch
      ? [
          li(say("Alttaki çubukta **+** düğmesine bas, ekleyebileceklerin çıkar.", "Tap **+** in the bar at the bottom to see what you can add.")),
          li(say("Bir sözcüğe basılı tut, alttaki çubuktan **kalın** yap.", "Press and hold a word, then make it **bold** from the bar.")),
          li(say("Çubuktaki yukarı ve aşağı oklarla satırın yerini değiştir.", "Use the up and down arrows in the bar to move a line.")),
        ]
      : [
          li(say("Boş satırda **/** tuşuna bas, ekleyebileceklerin çıkar.", "Press **/** on an empty line to see what you can add.")),
          li(say("Bir sözcüğü seç, **kalın** yap.", "Select a word and make it **bold**.")),
          li(say("Satırın solundaki tutamakla yerini değiştir.", "Drag the handle on the left to move a line.")),
        ]),
    todo(say("Bu kutuyu işaretle", "Tick this box")),
  ]);

  const todos = kit.database(
    {
      name: say("Yapılacaklar", "To-dos"),
      icon: "check",
      color: "green",
      fields: { state: state(), day: date(), tags: kit.tags() },
      views: [{ type: "board", by: "state" }, { type: "table" }, { type: "calendar", by: "day" }],
      rows: [
        [say("Bu kartı Bitti'ye sürükle", "Drag this card to Done"), { state: stateOf("todo"), day: day(0) }],
        [say("Kargoyu teslim al", "Pick up the parcel"), { state: stateOf("doing"), day: day(0) }],
        [say("Kitabı geri ver", "Return the book"), { state: stateOf("todo"), day: day(2) }],
      ],
    },
    start,
  );

  const diary = kit.page(say("Bir günüm", "A day of mine"), ["sun", "orange"], { parent: start });
  kit.finish(diary, [
    p(say("Sabah erken kalktım, çay demledim.", "Got up early and made tea.")),
    p(say("Öğlen dışarıda biraz yürüdüm.", "Went for a short walk at lunch.")),
    p(say("Bunun gibi birkaç satır yeter. Her günün kendi sayfası olsun istersen Daha fazlası'ndan Bugün'e bas.", "A few lines like these are enough. If you want a page for each day, open More and choose Today.")),
  ]);

  const items: [string, number][] = options.turkish ? [["Market", 1200], ["Ulaşım", 300], ["Kahve", 250]] : [["Groceries", 60], ["Transport", 15], ["Coffee", 12]];
  const [number, head] = [{ n: "group" } as const, { b: true, fill: "green" } as const];
  const budget = kit.sheet(
    say("Küçük bütçe", "Small budget"),
    "wallet",
    [
      [{ v: say("Kalem", "Item"), s: head }, { v: say("Tutar", "Amount"), s: { ...head, a: "right" } }],
      ...items.map(([name, amount], i) => [{ v: name }, { v: amount, s: number, e: true as const }, null, i ? null : { v: say("Bir sayıyı değiştir, toplam da değişir.", "Change a number and the total changes too."), s: { i: true as const }, e: true as const }]),
      [{ v: say("Toplam", "Total"), s: { b: true } }, { f: `=${say("TOPLA", "SUM")}(B2:B4)`, s: { ...number, b: true } }],
    ],
    { 0: 150 },
    start,
  );

  const ideas = kit.board(
    say("Hafta sonu fikirleri", "Weekend ideas"),
    "purple",
    [
      box("day", "oval", [0, 0, 180, 100], say("Cumartesi", "Saturday"), "purple"),
      box("market", "note", [-290, -5, 200, 110], say("Pazara uğra", "Stop by the market"), "amber"),
      box("call", "note", [270, -5, 200, 110], say("Can'ı ara", "Call Leo"), "blue"),
      box("drag", "note", [-10, 190, 200, 110], say("Bu notu sürükle", "Drag this note"), "pink"),
      arrow("day", "market"),
      arrow("day", "call"),
    ],
    start,
  );

  const capitals = kit.page(say("Başkentler", "Capitals"), ["globe", "teal"], { parent: start });
  kit.finish(capitals, [
    // İki nokta sözle yazılır; işareti konsaydı bu satır da kart olurdu.
    keep(p(say("Arasında iki nokta olan her satır bir karttır. Çalışmak için sayfanın ⋯ menüsünden önce Sunum ve çalışma'yı, sonra Kartlarla çalış'ı seç.", "Every line with a colon in the middle is a card. To study them, open the page's ⋯ menu, then Present and study, then Study cards."))),
    li(say("Japonya: Tokyo", "Japan: Tokyo")),
    li(say("Kanada: Ottawa", "Canada: Ottawa")),
    li(say("Avustralya: Canberra", "Australia: Canberra")),
    li(say("Brezilya: Brasília", "Brazil: Brasília")),
  ]);

  const go = (page: string, tr: string, en: string): StoredBlock => keep(linked(todo(""), { page }, { text: `: ${say(tr, en)}` }));
  kit.finish(start, [
    p(say("Altı küçük örnek. Merak ettiğine bas, içini değiştir. Denediğini işaretle.", "Six small examples. Open the one you're curious about and change it. Tick what you've tried.")),
    go(note, "bir şey yaz", "write something"),
    go(todos.id, "işlerini topla", "gather your tasks"),
    go(diary, "güne birkaç satır yaz", "write a few lines about a day"),
    go(budget, "harcadığını hesapla", "work out what you spent"),
    go(ideas, "aklındakini çiz", "sketch what's on your mind"),
    go(capitals, "notunu kartla çalış", "study a note with cards"),
    keep(p(say("Bu sayfaya gerek kalmayınca silebilirsin. Silersen içindeki sayfalar da çöp kutusuna gider; kullandığını önce dışarı taşı.", "Delete this page when you no longer need it. The pages inside go to the trash with it, so move out the ones you use first."))),
  ]);
  return kit.done("blank", { task: todos.id });
}
