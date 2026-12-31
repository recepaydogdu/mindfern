import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Area } from "../src/scenes/draw";
import { ScenePlayer } from "../src/scenes/ScenePlayer";
import { SCENES } from "../src/scenes/scenes";
import { scenesHtml } from "../src/scenes/site";

let box: HTMLElement;
let root: Root;
let seen: (inside: boolean) => void;
let hidden = false;
const show = (area: Area = "work", language: "tr" | "en" = "tr") => act(async () => root.render(<ScenePlayer area={area} language={language} mode="light" />));
const player = () => box.querySelector(".s-player")!;
const names = () => [...box.querySelectorAll<HTMLElement>(".s-scene-name")];
const current = () => names().findIndex((each) => each.hasAttribute("aria-current"));
const end = (name: string) => act(async () => {
  // jsdom'da `animation` stili yoktur; React o zaman olayın eski adını dinler. İkisinden yalnız biri işler.
  for (const type of ["animationend", "webkitAnimationEnd"]) box.querySelector(".s-progress")!.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { animationName: name }));
});
beforeEach(() => {
  hidden = false;
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.stubGlobal("IntersectionObserver", class {
    constructor(call: (list: object[]) => void) {
      seen = (isIntersecting) => call([{ isIntersecting }]);
    }
    observe() {}
    disconnect() {}
  });
  root = createRoot(document.body.appendChild((box = document.createElement("div"))));
});
afterEach(() => {
  act(() => root.unmount());
  box.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("çizgi dolunca sıradaki sahne gelir, sonda başa döner; başka hareketin bitmesi saymaz", async () => {
  await show();
  expect(current()).toBe(0);
  await end("s-pop");
  expect(current()).toBe(0);
  for (let i = 1; i <= SCENES.work.length; i++) {
    await end("s-progress");
    expect(current()).toBe(i % SCENES.work.length);
  }
});

it("ekranda değilken, sekme gizliyken ve durdurulunca durur", async () => {
  await show();
  expect(player().hasAttribute("data-paused")).toBe(true);
  await act(async () => seen(true));
  expect(player().hasAttribute("data-paused")).toBe(false);
  hidden = true;
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  expect(player().hasAttribute("data-paused")).toBe(true);
  hidden = false;
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  const button = box.querySelector<HTMLElement>(".s-toggle")!;
  expect(button.textContent).toBe("Durdur");
  await act(async () => button.click());
  expect(button.textContent).toBe("Oynat");
  expect(player().hasAttribute("data-paused")).toBe(true);
});

it("ada basınca o sahne baştan başlar, alan değişince ilk sahne gelir", async () => {
  await show("work", "en");
  await act(async () => names()[2]!.click());
  expect(current()).toBe(2);
  const before = box.querySelector(".s-view");
  await act(async () => names()[2]!.click());
  expect(box.querySelector(".s-view")).not.toBe(before);
  await show("personal", "en");
  expect(current()).toBe(0);
  expect(box.querySelector(".s-caption")!.textContent).toBe("Every day has its own page.");
});

it("site betiğinin çıktısı uygulamadaki çizimle birebir aynıdır", () => {
  const folder = mkdtempSync(join(tmpdir(), "sahne-"));
  try {
    execFileSync(process.execPath, [join(import.meta.dirname, "../scripts/site-scenes.mjs"), "--out", folder]);
    const file = (name: string) => readFileSync(join(folder, name), "utf8");
    expect(JSON.parse(file("tr.json"))).toEqual(scenesHtml("tr"));
    expect(JSON.parse(file("en.json"))).toEqual(scenesHtml("en"));
    expect(file("sahne.css")).not.toContain("/*");
  } finally {
    rmSync(folder, { recursive: true });
  }
}, 30_000);
