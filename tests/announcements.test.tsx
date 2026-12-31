import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AnnouncementStrip, current, keepStarted, startedOn } from "../src/announcements/AnnouncementStrip";
import { type Announcement, ANNOUNCEMENTS } from "../src/announcements/list";
import type { Json } from "../src/store/types";
import { abilities } from "../src/shell/abilities";

const one: Announcement = { id: "bir", from: "2027-01-10", until: "2027-01-20", text: { tr: "Koşullar değişiyor.", en: "The terms are changing." }, link: { tr: "https://mindfern.app/tr/kosullar/", en: "https://mindfern.app/terms/" } };
const two: Announcement = { id: "iki", from: "2027-01-15", until: "2027-02-01", text: { tr: "İkinci duyuru.", en: "Second." } };

let box: HTMLElement;
let root: Root;
const show = (list?: readonly Announcement[], language: "tr" | "en" = "tr") => act(async () => root.render(<AnnouncementStrip key={Math.random()} language={language} list={list} />));
const press = () => act(async () => box.querySelector("button")!.click());
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ now: new Date(2027, 0, 16, 12) });
  root = createRoot(document.body.appendChild((box = document.createElement("div"))));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("yayımlanan liste düzgündür: kimlikler tek, günler sıralı, iki dilde metin, https bağlantı", () => {
  expect(new Set(ANNOUNCEMENTS.map(({ id }) => id)).size).toBe(ANNOUNCEMENTS.length);
  for (const { id, from, until, text, link } of ANNOUNCEMENTS) {
    expect(id).toMatch(/^[a-z0-9-]+$/);
    for (const day of [from, until]) expect(new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10)).toBe(day);
    expect(from <= until).toBe(true);
    for (const each of [text.tr, text.en]) expect(each.trim()).not.toBe("");
    for (const each of link ? [link.tr, link.en] : []) expect(each).toMatch(/^https:\/\//);
  }
});

it("boş listede hiçbir şey çizmez; Mac uygulamasında şerit yoktur", async () => {
  await show([]);
  expect(box.innerHTML).toBe("");
  expect(abilities.announcements).toBe(false);
});

it("yalnız ilk ve son gün arasında görünür, ikisi de dahil", () => {
  const at = (month: number, day: number, hour = 12) => current([one], [], new Date(2027, month, day, hour))?.id;
  expect([at(0, 9, 23), at(0, 10, 0), at(0, 20, 23), at(0, 21, 0)]).toEqual([undefined, "bir", "bir", undefined]);
});

it("kapatılan bir daha çıkmaz, sıradaki görünür", async () => {
  await show([one, two]);
  expect(box.querySelector("aside")!.getAttribute("aria-label")).toBe("Duyuru");
  expect(box.querySelector("[role=status]")!.textContent).toContain("Koşullar değişiyor.");
  expect(box.querySelector("a")!.getAttribute("href")).toBe("https://mindfern.app/tr/kosullar/");
  await press();
  expect(box.textContent).toContain("İkinci duyuru.");
  await press();
  expect(box.innerHTML).toBe("");
  await show([one, two]);
  expect(box.innerHTML).toBe("");
});

it("tarayıcı saklayamasa da bu sekmede kapalı kalır; bozuk kayıt sorun çıkarmaz", async () => {
  localStorage.setItem("mindfern-announcements", "{bozuk");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new Error("dolu");
  });
  await show([one], "en");
  expect(box.textContent).toContain("The terms are changing.");
  await press();
  expect(box.innerHTML).toBe("");
});

it("açık duran sekmede süresi geçince kalkar", async () => {
  await show([one]);
  expect(box.textContent).toContain("Koşullar");
  vi.setSystemTime(new Date(2027, 0, 21, 0, 1));
  await act(async () => vi.advanceTimersByTime(10 * 60 * 1000));
  expect(box.innerHTML).toBe("");
});

describe("Mindfern'e yeni başlayan", () => {
  const news: Announcement = { ...one, id: "yenilik", news: true };
  const at = (started?: string, list = [news, two]) => current(list, [], new Date(2027, 0, 16, 12), started)?.id;
  it("başlamadan önce ya da o gün çıkan yeniliği görmez, sıradaki uyarıyı görür", () => {
    expect([at("2027-01-16"), at("2027-01-10")]).toEqual(["iki", "iki"]);
    expect(at("2027-01-16", [news])).toBeUndefined();
  });
  it("sonradan çıkan yeniliği görür; önceki kullanıcıda hiçbir şey değişmez", () => {
    expect([at("2027-01-09"), at(undefined)]).toEqual(["yenilik", "yenilik"]);
  });
  it("uyarı herkese çıkar", () => expect(at("2027-01-16", [one])).toBe("bir"));

  it("başladığı gün bir kez yazılır, hangi alanda olursa olsun bulunur", () => {
    const space = (saved: Record<string, Json> = {}) => ({ setting: (id: string) => saved[id], putSetting: (id: string, value: Json) => void (saved[id] = value) });
    const first = space();
    keepStarted(first, new Date(2027, 0, 5));
    keepStarted(first, new Date(2027, 0, 9));
    expect(startedOn([space(), first])).toBe("2027-01-05");
    expect(startedOn([space(), space({ startedOn: "2027-01-02" }), first])).toBe("2027-01-02");
    expect(startedOn([space({ startedOn: null })])).toBeUndefined();
  });
});
