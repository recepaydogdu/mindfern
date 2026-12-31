import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LanguageContext } from "../src/i18n";
import tr from "../src/i18n/tr.json";
import { Corner } from "../src/mascot/Corner";
import { pickTalk } from "../src/mascot/lines";
import { MASCOT_CHOICES, MASCOTS, type MascotSettings, readMascots } from "../src/mascot/settings";
import { MUCH, PAUSE } from "../src/mascot/moments";
import { SearchDuo } from "../src/mascot/SearchDuo";
import { Mascots } from "../src/settings/Mascots";

let root: Root;
let place: HTMLElement;
let page: HTMLElement;
beforeEach(() => {
  vi.useFakeTimers({ now: new Date(2026, 11, 28, 12) });
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  localStorage.clear();
  localStorage.setItem("mascot-met", '"earlier"');
  // Önceki sınamanın son sözü yinelenmesin diye susulmasın.
  pickTalk("open", "tr", MASCOTS);
  document.body.innerHTML = '<div class="paper"><div contenteditable="true"></div></div>';
  page = document.querySelector("[contenteditable]")!;
  place = document.body.appendChild(document.createElement("div"));
  root = createRoot(place);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.restoreAllMocks();
});
/** Küçük adımlarla: her adımda ekran da yenilenir. */
const pass = (ms: number) => {
  const step = Math.max(100, ms / 400);
  for (let left = ms; left > 0; left -= step) act(() => void vi.advanceTimersByTime(Math.min(step, left)));
};
const bubble = () => document.querySelector(".duo-bubble:not([data-old]) > span")?.textContent;
const write = (count: number) => act(() => void Array.from({ length: count }, () => page.dispatchEvent(new Event("input", { bubbles: true }))));
const poke = (who: string) => act(() => void document.querySelector(`.mascot.${who} .m-poke`)!.dispatchEvent(new MouseEvent("click", { bubbles: true })));

function corner(change: Partial<MascotSettings> = {}, props: Partial<Parameters<typeof Corner>[0]> = {}) {
  const onMute = vi.fn();
  const draw = (more: Partial<Parameters<typeof Corner>[0]> = {}) =>
    act(() =>
      root.render(
        <LanguageContext value="tr">
          <Corner settings={{ ...readMascots(undefined), ...change }} language="tr" moving paused={false} quiet={false} onMute={onMute} {...props} {...more} />
        </LanguageContext>,
      ),
    );
  draw();
  return { onMute, draw };
}

it("yazı durunca laf atar, yazmaya dönülünce hemen susar", () => {
  corner();
  pass(3 * 60_000);
  write(MUCH);
  pass(PAUSE - 2000);
  expect(bubble()).toBeUndefined();
  pass(4000);
  expect(bubble()).toBeTruthy();
  write(1);
  expect(bubble()).toBeUndefined();
});

it("uzun süren pencere ya da sayaç kapanınca geri dönmüş sayılmaz", () => {
  const { draw } = corner();
  pass(3 * 60_000);
  draw({ paused: true });
  pass(24 * 60_000);
  draw({ paused: false });
  act(() => void dispatchEvent(new Event("pointermove")));
  pass(90_000);
  expect(bubble()).toBeUndefined();
});

it("tahtada çizerken laf atmazlar; açık söz de susar", () => {
  corner();
  const board = document.body.appendChild(document.createElement("div"));
  board.className = "whiteboard";
  const press = () => act(() => void board.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true })));
  poke("potto");
  press();
  expect(bubble()).toBeUndefined();
  for (let i = 0; i < 90; i++) {
    press();
    pass(10_000);
    expect(bubble()).toBeUndefined();
  }
  // Bırakıp bakınca seslenirler; demek susturan çizimdi.
  pass(5 * 60_000);
  expect(JSON.parse(localStorage.getItem("mascot-said")!).at(-1)).toMatch(/^idle/);
});

it("bütünüyle süstür: ekran okuyucudan gizli, odak alan bir yeri yok", () => {
  corner();
  poke("ferni");
  expect(bubble()).toBeTruthy();
  const duo = document.querySelector(".duo")!;
  expect(duo.getAttribute("aria-hidden")).toBe("true");
  expect([...duo.querySelectorAll<HTMLElement>("button, [tabindex]")].every((each) => each.tabIndex < 0)).toBe(true);
});

it("tıklanan söze başlar; hiç konuşma seçiliyse yalnız irkilir", () => {
  corner();
  for (const who of ["potto", "ferni", "potto"]) {
    poke(who);
    expect(document.querySelector<HTMLElement>(".duo-bubble")!.dataset.who).toBe(who);
  }
  act(() => root.render(null));
  corner({ talk: "never" });
  poke("potto");
  expect(bubble()).toBeUndefined();
});

it("sus: tek tıkla susar, nereden açılacağını söyler", () => {
  const { onMute } = corner();
  poke("potto");
  act(() => document.querySelector<HTMLElement>(".duo-bubble button")!.click());
  expect(onMute).toHaveBeenCalledOnce();
  expect(document.querySelector(".duo-bubble small")!.textContent).toBe(tr["mascots.muted"]);
  pass(20_000);
  expect(bubble()).toBeUndefined();
});

it("araya pencere ya da uyarı girince susar, üstüne konuşmaz", () => {
  const { draw } = corner();
  poke("potto");
  draw({ quiet: true });
  expect(bubble()).toBeUndefined();
  poke("potto");
  expect(bubble()).toBeUndefined();
  draw({ quiet: false });
  poke("ferni");
  expect(bubble()).toBeTruthy();
  // Kabuğun bilmediği bir pencere de olabilir.
  const dialog = document.body.appendChild(document.createElement("dialog"));
  dialog.setAttribute("open", "");
  pass(500);
  expect(bubble()).toBeUndefined();
  dialog.remove();
  poke("potto");
  draw({ paused: true });
  expect(bubble()).toBeUndefined();
});

it("pencere arkadayken, başında kimse yokken ve hareket azaltılmışken çalışan bir zamanlayıcı kalmaz", () => {
  const { draw } = corner();
  pass(1000);
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  vi.mocked(document.hasFocus).mockReturnValue(false);
  act(() => void dispatchEvent(new Event("blur")));
  expect(vi.getTimerCount()).toBe(0);
  vi.mocked(document.hasFocus).mockReturnValue(true);
  act(() => void dispatchEvent(new Event("focus")));
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  draw({ paused: true });
  expect(vi.getTimerCount()).toBe(0);
  draw({ paused: false });
  pass(8 * 60_000);
  expect(vi.getTimerCount()).toBe(0);
  act(() => void dispatchEvent(new Event("pointermove")));
  expect(vi.getTimerCount()).toBeGreaterThan(0);
  // Durağanken yalnız söz vaktine bakılır; kare çizilmez.
  const frames = vi.spyOn(globalThis, "requestAnimationFrame");
  draw({ moving: false });
  frames.mockClear();
  pass(30_000);
  expect(frames).not.toHaveBeenCalled();
});

it("arama: seçilen açar, bulunamayınca öbürü de gelir; konuşma kapalıysa sessizce ararlar", () => {
  const field = { current: document.body.appendChild(document.createElement("input")) };
  const draw = (state: "open" | "none" | "quiet", search = true, query = "") =>
    act(() =>
      root.render(
        <LanguageContext value="tr">
          <SearchDuo settings={{ ...readMascots(undefined), search }} language="tr" moving lead="ferni" query={query} field={field} state={state} answered={false} onMute={() => {}} />
        </LanguageContext>,
      ),
    );
  const cast = () => [...document.querySelectorAll(".duo .mascot")].map((each) => each.classList[1]);
  field.current.focus();
  draw("open");
  expect(cast()).toEqual(["ferni"]);
  pass(500);
  expect(document.querySelector<HTMLElement>(".duo-bubble")!.dataset.who).toBe("ferni");
  // Yazmaya başlayınca susar; sonuç gelince değil, yazı durunca atışırlar.
  draw("none", true, "zeytin");
  expect(bubble()).toBeUndefined();
  pass(500);
  expect(bubble()).toBeUndefined();
  pass(600);
  expect(bubble()).toBeTruthy();
  expect(cast()).toEqual(["potto", "ferni"]);
  expect(document.activeElement).toBe(field.current);
  draw("quiet", true, "zeytin");
  expect(bubble()).toBeUndefined();

  act(() => root.render(null));
  draw("open", false);
  pass(1000);
  draw("none", false, "zeytin");
  pass(2000);
  expect(bubble()).toBeUndefined();
  expect(cast()).toEqual(["potto", "ferni"]);
});

it("ayarlar: her seçenek yazılır, deneme sahnesi hemen değişir", () => {
  let settings = readMascots(undefined);
  const draw = () =>
    act(() =>
      root.render(
        <LanguageContext value="tr">
          <Mascots settings={settings} language="tr" moving onChange={(change) => ((settings = { ...settings, ...change }), queueMicrotask(draw))} />
        </LanguageContext>,
      ),
    );
  draw();
  const press = async (name: string) => {
    const label = [...document.querySelectorAll<HTMLElement>(".segments label")].find((each) => each.textContent === name)!;
    await act(async () => label.querySelector("input")!.click());
  };
  return (async () => {
    await press(tr["mascots.who.ferni"]);
    expect(settings.who).toBe("ferni");
    expect(document.querySelectorAll(".mascot")).toHaveLength(1);
    await press(tr["mascots.motion.calm"]);
    await press(tr["mascots.talk.often"]);
    expect(settings).toMatchObject({ motion: "calm", talk: "often" });
    expect(bubble()).toBeTruthy();
    await press(tr["mascots.talk.never"]);
    expect(settings.talk).toBe("never");
    // Hiç konuşmayacaklarsa gece sözü sorulmaz.
    expect(document.body.textContent).not.toContain(tr["mascots.night"]);
    await act(async () => document.querySelector<HTMLInputElement>("[role=switch]")!.click());
    expect(settings.show).toBe(false);
    expect(document.querySelector(".mascot")).toBeNull();
    expect(MASCOT_CHOICES.talk).toContain(settings.talk);
  })();
});

it("uyurken pencereden gidilip dönülünce uyanık karşılarlar", () => {
  corner({ motion: "calm", talk: "never" });
  const asleep = () => [...document.querySelectorAll('[data-part="eyeL"]')].every((eye) => eye.getAttribute("visibility") === "hidden");
  pass(8 * 60_000);
  expect(asleep()).toBe(true);
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  act(() => void dispatchEvent(new Event("blur")));
  pass(60_000);
  focus.mockReturnValue(true);
  act(() => void dispatchEvent(new Event("focus")));
  pass(2000);
  expect(asleep()).toBe(false);
  // Dönen kişi yine kalkıp giderse yeniden uyuklarlar.
  pass(8 * 60_000);
  expect(asleep()).toBe(true);
});

it("alanın kıyafeti ilk açılışta bir kez konuşulur; alan değişince sahne yeni kıyafetle sürer", () => {
  const { draw } = corner({}, { area: "work" });
  const said = () => (JSON.parse(localStorage.getItem("mascot-said")!) as string[]).filter((id) => id.includes("dress"));
  pass(1500);
  expect(bubble()).toBeTruthy();
  expect(said()).toHaveLength(1);
  expect(said()[0]).toMatch(/^work dress/);

  draw({ area: "learn" });
  expect(bubble()).toBeUndefined();
  pass(1500);
  expect(said().at(-1)).toMatch(/^learn dress/);
  const place = () => document.querySelector('.ferni [data-part="held"]')!.getAttribute("transform");
  expect(place()).toMatch(/^translate/);
  expect(document.querySelector('.ferni [data-part="glasses"]')!.getAttribute("d")).toMatch(/^M/);

  // Türü olmayan alanda kıyafet de söz de yoktur; geri dönülünce söz yinelenmez.
  draw({ area: undefined });
  pass(5000);
  expect(bubble()).toBeUndefined();
  expect(document.querySelector('[data-part="held"], [data-part="glasses"], clipPath')).toBeNull();
  draw({ area: "work" });
  pass(5000);
  expect(bubble()).toBeUndefined();
  act(() => root.render(null));
  corner({}, { area: "learn" });
  pass(5000);
  expect(bubble()).toBeUndefined();
  expect(said()).toHaveLength(2);
});

it("kıyafet sözü pencerenin kapanmasını bekler; konuşma kapalıysa saklanır", () => {
  const { draw } = corner({}, { area: "teach", paused: true });
  pass(10_000);
  expect(localStorage.getItem("mascot-dressed")).toBeNull();
  draw({ paused: false, quiet: true });
  pass(5000);
  expect(bubble()).toBeUndefined();
  draw({ paused: false });
  pass(2500);
  expect(bubble()).toBeTruthy();
  act(() => root.render(null));
  corner({ talk: "never" }, { area: "work" });
  pass(20_000);
  expect(bubble()).toBeUndefined();
  expect(JSON.parse(localStorage.getItem("mascot-dressed")!)).toEqual(["teach"]);
});

it("aramada ve Ayarlar'da da alanın kıyafetindedirler", () => {
  const field = { current: document.body.appendChild(document.createElement("input")) };
  const draw = (node: React.ReactNode) => act(() => root.render(<LanguageContext value="tr">{node}</LanguageContext>));
  draw(<SearchDuo settings={readMascots(undefined)} area="learn" language="tr" moving lead="ferni" query="" field={field} state="open" answered={false} onMute={() => {}} />);
  expect(document.querySelector('.ferni [data-part="held"]')).toBeTruthy();
  draw(<Mascots settings={readMascots(undefined)} area="teach" language="tr" moving onChange={() => {}} />);
  expect(document.querySelectorAll('[data-part="glasses"], [data-part="held"]')).toHaveLength(2);
  draw(<Mascots settings={readMascots(undefined)} language="tr" moving onChange={() => {}} />);
  expect(document.querySelector('[data-part="glasses"], [data-part="held"]')).toBeNull();
});
