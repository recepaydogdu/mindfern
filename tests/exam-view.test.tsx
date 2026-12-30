import { act, useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Commands } from "../src/commands";
import { type Language, LanguageContext } from "../src/i18n";
import type { StoredBlock } from "../src/editor/format";
import type { Json } from "../src/store/types";
import { Workspace } from "../src/store/workspace";
import { isWaiting, studyOf } from "../src/study/cards";
import { duePages, readExam } from "../src/study/exam";
import { StudyView } from "../src/study/StudyView";
import { seedOf } from "../src/templates/seed";
import type { ToastMessage } from "../src/ui/Toast";

let root: Root;
let place: HTMLElement;
beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-02T10:00:00") });
  place = document.body.appendChild(document.createElement("div"));
  root = createRoot(place);
});
afterEach(() => {
  act(() => root.unmount());
  place.remove();
  vi.useRealTimers();
});

const block = (id: string): StoredBlock => ({ id, type: "text", content: [{ text: `Terim ${id}: anlam ${id}` }] });
/** Ders sayfası ve iki alt sayfası; blok kimlikleri kopya sayfadaki gibi aynıdır. */
function course(counts: [number, number, number] = [10, 25, 25]) {
  const contents: Record<string, Json> = {};
  const space = new Workspace({ pages: [], settings: {} }, { apply: async () => {}, content: async (id) => (contents[id] === "bozuk" ? Promise.reject(new Error("okunamadı")) : (contents[id] ?? null)) });
  const commands = new Commands(space);
  const main = commands.createPage({ title: "Tarih" });
  const ids = [main, commands.createPage({ title: "İlk Çağ", parent: main }), commands.createPage({ title: "Orta Çağ", parent: main })] as const;
  ids.forEach((id, i) => (contents[id] = { v: 1, blocks: Array.from({ length: counts[i]! }, (_, k) => block(`k${k}`)) } as unknown as Json));
  return { space, commands, contents, main, first: ids[1], second: ids[2] };
}
type Course = ReturnType<typeof course>;

let said: ToastMessage | undefined;
let onClose = () => {};
const opened: string[] = [];
const wait = () => act(async () => void (await new Promise((done) => setTimeout(done, 5))));
async function show({ space, commands }: Course, id: string, language: Language = "tr") {
  function Host() {
    useSyncExternalStore(space.subscribe, () => space.version);
    return <StudyView space={space} commands={commands} page={space.page(id)!} language={language} say={(message) => (said = message)} onStudy={(page) => opened.push(page)} onAdd={async () => {}} onClose={() => onClose()} />;
  }
  act(() => root.render(<LanguageContext value={language}><Host key={id} /></LanguageContext>));
  await wait();
}
const hide = () => act(() => root.render(null));
const text = () => document.body.querySelector(".study main")!.textContent!;
const button = (name: string) => [...document.body.querySelectorAll<HTMLButtonElement>(".study button")].find((one) => one.textContent!.trim() === name);
const click = async (name: string) => {
  await act(async () => button(name)!.click());
  await wait();
};
const pickDay = async (day: string) => {
  await act(async () => document.querySelector<HTMLElement>(`[data-day="${day}"]`)!.click());
  await wait();
};
const press = (key: string, target: Element = document.activeElement ?? document.body) => act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const goTo = async (day: string) => {
  vi.setSystemTime(new Date(`${day}T10:00:00`));
  act(() => void dispatchEvent(new Event("focus")));
  await wait();
};
async function setExam(made: Course, id: string, day: string) {
  await show(made, id);
  await click("Sınav günü ekle");
  await pickDay(day);
  await click("Günlere dağıt");
}
/** Sıradaki bütün kartları yanıtlar; kaç kart olduğunu verir. */
async function work(key = "3") {
  let count = 0;
  for (; document.querySelector(".study-card") && count < 200; count++) {
    await press(" ", document.body);
    await press(key, document.body);
  }
  return count;
}

describe("sınav günü ekranı", () => {
  it("sınavı olmayan sayfada yalnız kendi kartları sorulur, hiçbir şey yazılmaz", async () => {
    const made = course();
    await show(made, made.main);
    expect(text()).toBe("10 kartBugün 10 kart sorulacak%0 öğrenildiÇalışmaya başlaSınav olSınav günü ekle");
    expect(made.space.setting("study")).toBeUndefined();
    await click("Çalışmaya başla");
    expect(text()).not.toContain("Kaynak");
    await press(" ", document.body);
    await press("3", document.body);
    expect(Object.values(studyOf(made.space)[made.main]!)).toEqual([[1, "2027-01-03"]]);
  });

  it("gün seçilir, yük kaydetmeden önce yazılır, kartlar günlere dağılır; kapatıp açınca biten kart gelmez", async () => {
    const made = course();
    await show(made, made.main);
    await click("Sınav günü ekle");
    await pickDay("2027-01-02");
    expect(document.querySelector(".study-pick [role=status]")!.textContent).toBe("En erken yarını seçebilirsin.");
    expect(button("Günlere dağıt")!.disabled).toBe(true);
    await pickDay("2027-01-12");
    expect(document.querySelector(".study-pick [role=status]")!.textContent).toMatch(/^3 sayfada 60 kart, 10 gün\. Her gün yaklaşık 10 yeni kart, en yoğun günde yaklaşık \d\d kart\. Bilemediklerin bunu artırır\.$/);
    expect([made.space.page(made.main)!.props, made.space.setting("study")]).toEqual([null, undefined]);
    await click("Günlere dağıt");
    expect(text()).toContain("60 kartBugün 10 kart sorulacak");
    expect(text()).toContain("Sınava 10 gün");
    expect(made.space.page(made.main)!.props).toEqual({ exam: ["2027-01-12", "2027-01-02"] });
    await click("Çalışmaya başla");
    expect(text()).toMatch(/^Kaynak: (Tarih|İlk Çağ|Orta Çağ)Terim/);
    expect(await work()).toBe(10);
    expect(text()).toContain("Bugünkü kartlar bitti. Sıradaki: Yarın.");
    hide();
    expect(duePages(made.space, "2027-01-02")).toEqual([]);
    await show(made, made.main);
    expect(text()).toContain("Bugünkü kartlar bitti. Sıradaki: Yarın.");
    await goTo("2027-01-03");
    expect(text()).toContain(`Bugün ${duePages(made.space, "2027-01-03")[0]!.count} kart sorulacak`);
  });

  it("takvimin okları çalışma ekranına gitmez; Vazgeç hiçbir şey yazmaz", async () => {
    const made = course();
    await show(made, made.main);
    await click("Sınav günü ekle");
    expect((document.activeElement as HTMLElement).dataset.day).toBe("2027-01-02");
    await press("ArrowRight");
    expect((document.querySelector(".month-grid [tabindex='0']") as HTMLElement).dataset.day).toBe("2027-01-03");
    expect(document.querySelector(".study-pick")).not.toBeNull();
    await click("Vazgeç");
    expect([text().includes("10 kart"), made.space.setting("study"), made.space.page(made.main)!.props]).toEqual([true, undefined, null]);
  });

  it("kendi kartı olmayan ders sayfasında da, altında kart varsa düğme görünür", async () => {
    const made = course([0, 3, 0]);
    await show(made, made.main);
    expect([text().includes("Bu sayfada kart yok"), !!button("Sınav günü ekle")]).toEqual([true, true]);
    await show(made, made.second);
    expect([text().includes("Bu sayfada kart yok"), !!button("Sınav günü ekle")]).toEqual([true, false]);
  });

  it("alt sayfa yalnız kendi kartlarını sorar; bütün sınava geçilir ya da ayrı gün verilir", async () => {
    const made = course();
    await setExam(made, made.main, "2027-01-12");
    await show(made, made.first);
    expect(text()).toContain("25 kart");
    expect(text()).toContain("“Tarih” sınavına 10 gün");
    expect(button("Kaldır")).toBeUndefined();
    await click("Bütün sınavı çalış");
    expect(opened.at(-1)).toBe(made.main);
    await click("Bu sayfaya ayrı gün ver");
    await pickDay("2027-01-06");
    expect(text()).toContain("1 sayfada 25 kart, 4 gün.");
    await click("Günlere dağıt");
    expect(text()).toContain("Sınava 4 gün");
    expect(duePages(made.space, "2027-01-02").map(({ page }) => page)).toEqual([made.first, made.main]);
  });

  it("tarih değişir, kalkar; geri alınınca sınav ve kartların günleri birlikte döner", async () => {
    const made = course();
    await setExam(made, made.main, "2027-01-12");
    await click("Çalışmaya başla");
    await work();
    hide();
    await show(made, made.main);
    await click("Tarihi değiştir");
    expect(document.querySelector("[data-edge]")!.getAttribute("data-day")).toBe("2027-01-12");
    await pickDay("2027-01-22");
    await click("Günlere dağıt");
    expect(text()).toContain("Sınava 20 gün");
    const [exam, study] = [made.space.page(made.main)!.props, made.space.setting("study")];
    await click("Kaldır");
    expect(said!.text).toBe("Sınav günü kaldırıldı. Öğrendiklerin duruyor.");
    expect(made.space.page(made.main)!.props).toBeNull();
    const kept = Object.values(studyOf(made.space)).flatMap(Object.values);
    expect([kept.length, kept.some(isWaiting)]).toEqual([10, false]);
    act(() => said!.action!.run());
    await wait();
    expect([made.space.page(made.main)!.props, made.space.setting("study")]).toEqual([exam, study]);
    act(() => void made.commands.undo());
    await wait();
    expect(made.space.page(made.main)!.props).toEqual({ exam: ["2027-01-12", "2027-01-02"] });
    act(() => void made.commands.undo());
    await wait();
    expect([made.space.page(made.main)!.props, text().includes("Sınav günü ekle")]).toEqual([null, true]);
    act(() => void made.commands.redo());
    expect(made.space.page(made.main)!.props).toEqual({ exam: ["2027-01-12", "2027-01-02"] });
  });

  it("son bakış, yarın, bugün ve geçti; gece yarısı açık kalan ekran da ilerler", async () => {
    const made = course();
    await setExam(made, made.main, "2027-01-12");
    await goTo("2027-01-10");
    expect(text()).toContain("Sınava 2 günSon bakış: her kart bir kez daha soruluyor.");
    await goTo("2027-01-11");
    expect(text()).toContain("Sınavın yarın");
    await goTo("2027-01-12");
    expect(text()).toContain("Sınavın bugün. Kolay gelsin.");
    await goTo("2027-01-13");
    expect(text()).toContain("Sınav günü geçti. Kartların normal düzende sürüyor.");
    expect(text()).toContain("10 kart");
  });

  it("çalışırken sınav günü geçerse yanıt kartın kendi sayfasına yazılır", async () => {
    const made = course([0, 2, 0]);
    await setExam(made, made.main, "2027-01-03");
    await click("Çalışmaya başla");
    await goTo("2027-01-04");
    expect(await work()).toBe(2);
    expect(Object.keys(studyOf(made.space))).toEqual([made.first]);
    expect(Object.values(studyOf(made.space)[made.first]!).map(([level]) => level)).toEqual([1, 1]);
  });

  it("okunamayan sayfa söylenir, öbürleri sorulur; kilitli sayfada da çalışır", async () => {
    const made = course([2, 3, 3]);
    made.contents[made.second] = "bozuk";
    made.commands.setLocked(made.main, true);
    await setExam(made, made.main, "2027-01-04");
    expect(text()).toContain("5 kart");
    expect(text()).toContain("1 sayfa okunamadı; kartları bu sefer sorulmayacak.");
    expect(made.space.page(made.main)!.locked).toBe(true);
  });

  it("“Sınav ol” bütün sayfalardan sorar; yanlış yanıt kartı bugüne alır", async () => {
    const made = course([0, 6, 0]);
    await setExam(made, made.main, "2027-01-12");
    await click("Sınav ol");
    expect(text()).toContain("Kaynak: İlk Çağ");
    const name = document.querySelector(".study-card p")!.textContent!.replace("Terim ", "");
    await act(async () => [...document.querySelectorAll<HTMLButtonElement>(".study-options button")].find((one) => !one.textContent!.endsWith(`anlam ${name}`))!.click());
    expect(studyOf(made.space)[made.first]![name]).toEqual([0, "2027-01-02", "2027-01-02"]);
  });

  it("İngilizcede tekil ve çoğul doğrudur", async () => {
    const made = course([1, 0, 0]);
    await show(made, made.main, "en");
    await click("Add exam date");
    await pickDay("2027-01-03");
    expect(text()).toContain("1 card on 1 page over 1 day. About 1 new card a day, about 1 on the busiest day.");
  });
});

describe("sınavın sayfada kalması", () => {
  it("kopyaya, şablona, satır şablonundan açılan satıra geçmez", async () => {
    const { space, commands, main, first } = course();
    commands.setExam(main, "2027-01-02", "2027-01-12");
    commands.setExam(first, "2027-01-02", "2027-01-06");
    const copy = await commands.duplicatePage(main, (title) => title);
    for (const page of [copy, ...space.below(copy).map(({ id }) => id)]) expect(readExam(space.page(page))).toBeUndefined();
    expect((await seedOf(space, main)).pages.map(({ props }) => props)).toEqual([null, null, null]);
    const base = commands.createDatabase({ title: "Konular", fields: [{ id: "no", name: "No", type: "serial" }], views: [] });
    const row = commands.addRow(base, { title: "Satır" });
    commands.setExam(row, "2027-01-02", "2027-01-12");
    expect(space.page(await commands.duplicatePage(row, (title) => title))!.props).toEqual({ no: 2 });
    expect(space.page(commands.addRow(base, { template: row }))!.props).toEqual({ no: 3 });
    expect(space.page(row)!.props).toEqual({ no: 1, exam: ["2027-01-12", "2027-01-02"] });
  });
  it("alt sayfanın ayrı günü geri alınınca üstteki sınavın günleri döner", () => {
    const { space, commands, main, first } = course();
    const cards = { [main]: [], [first]: Array.from({ length: 12 }, (_, i) => ({ id: `k${i}`, front: "s", back: "c" })) };
    commands.setExam(main, "2027-01-02", "2027-01-12", cards);
    const before = space.setting("study");
    commands.setExam(first, "2027-01-02", "2027-01-04", cards);
    expect(space.setting("study")).not.toEqual(before);
    commands.undo();
    expect([space.setting("study"), space.page(first)!.props]).toEqual([before, null]);
  });
});
