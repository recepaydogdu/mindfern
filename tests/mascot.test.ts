import { beforeEach, describe, expect, it, vi } from "vitest";
import { farewell, LINES, type Moment, pickTalk, readingTime } from "../src/mascot/lines";
import { AWAY, DOZE, FIRST, GAPS, HUSH, IDLE, LITTLE_PAUSE, Moments, MUCH, PAUSE } from "../src/mascot/moments";
import { deviceKeep, type Keep, type Told } from "../src/mascot/memory";
import { castOf, MASCOTS, readMascots } from "../src/mascot/settings";

const MINUTE = 60_000;
/** Gündüz bir saat. */
const NOON = new Date(2026, 11, 28, 12).getTime();

/** Cihazda saklananın yerine geçer; iki sekme ya da yenilenen sayfa aynısını alır. */
function memory(): Keep & { told?: Told } {
  const keep: Keep & { told?: Told } = { read: () => keep.told, write: (told) => void (keep.told = told) };
  return keep;
}
/** Sahte saat: olaylar arasında ilerler, her saniye sorar ve ne dendiğini tutar. */
function play(talk: "seldom" | "often" | "never" = "seldom", start = NOON, night = true, keep = memory()) {
  const moments = new Moments({ talk, night }, start, keep, () => 0);
  let now = start;
  const said: { moment: Moment; at: number }[] = [];
  const wait = (ms: number, stir = true) => {
    for (const end = now + ms; now < end; ) {
      now += 1000;
      if (stir) moments.stirred(now);
      const moment = moments.due(now);
      if (moment) {
        moments.told(moment, now);
        said.push({ moment, at: now - start });
      }
    }
  };
  const type = (count: number, inPage = true) => {
    for (let i = 0; i < count; i++) {
      now += 200;
      expect(moments.due(now), "yazarken").toBeUndefined();
      moments.stirred(now);
      moments.typed(now, inPage);
    }
  };
  return { moments, said, wait, type, skip: (ms: number) => (now += ms), now: () => now, names: () => said.map(({ moment }) => moment) };
}

describe("ne zaman konuşurlar", () => {
  it("çok yazınca, ancak yazı durunca bir kez", () => {
    const { said, type, wait } = play();
    type(MUCH + 200);
    wait(PAUSE - 2000);
    expect(said).toEqual([]);
    wait(MINUTE);
    expect(said.map(({ moment }) => moment)).toEqual(["much"]);
  });

  it("az yazıp bırakınca; düzeltme ya da orta boy yazı sayılmaz", () => {
    for (const [count, expected] of [[3, []], [30, ["little"]], [200, []]] as const) {
      const { names, type, wait } = play();
      wait(FIRST.seldom);
      type(count);
      wait(LITTLE_PAUSE + 30_000);
      expect(names(), `${count} harf`).toEqual(expected);
    }
  });

  it("çok yazdıktan sonraki birkaç harfe az denmez", () => {
    const { names, type, wait } = play("often");
    wait(FIRST.often);
    type(MUCH);
    wait(MINUTE);
    for (let i = 0; i < 4; i++) {
      type(20);
      wait(100_000);
    }
    expect(names()).toEqual(["much"]);
  });

  it("aramaya ya da başlığa yazılan sayılmaz", () => {
    const { names, type, wait } = play();
    type(MUCH * 2, false);
    wait(2 * MINUTE);
    expect(names()).toEqual([]);
  });

  it("uzun süre yazmayınca bir kez; yeniden yazılana kadar susarlar", () => {
    const { said, wait, type } = play();
    wait(60 * MINUTE);
    expect(said).toEqual([{ moment: "idle", at: IDLE }]);
    type(100);
    wait(IDLE + MINUTE);
    expect(said).toHaveLength(2);
  });

  it("iki söz arasında seyrekte en az 10, sıkta en az 3 dakika olur", () => {
    for (const talk of ["seldom", "often"] as const) {
      const { said, type, wait } = play(talk);
      for (let i = 0; i < 60; i++) {
        type(MUCH);
        wait(50_000);
      }
      expect(said.length).toBeGreaterThan(3);
      const gaps = said.slice(1).map(({ at }, i) => at - said[i]!.at);
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(GAPS[talk][0]);
      expect(said[0]!.at).toBeGreaterThanOrEqual(FIRST[talk]);
    }
  });

  it("geri dönünce; kısa ayrılık sayılmaz", () => {
    for (const [away, expected] of [[AWAY - MINUTE, []], [AWAY + MINUTE, ["back"]]] as const) {
      const { moments, names, wait, skip, now } = play();
      wait(FIRST.seldom);
      moments.left(now());
      expect(moments.due(now())).toBeUndefined();
      skip(away);
      moments.came(now());
      wait(30_000);
      expect(names()).toEqual(expected);
    }
    // Pencere önde kalmış, başından kalkılmış.
    const { names, wait, skip } = play();
    skip(20 * MINUTE);
    wait(30_000);
    expect(names()).toEqual(["back"]);
  });

  it("gece bir kez yat derler; ayar kapalıysa demezler", () => {
    const late = new Date(2026, 11, 29, 1).getTime();
    const on = play("often", late);
    on.type(100);
    on.wait(MINUTE);
    on.type(100);
    on.wait(5 * MINUTE - 20_000);
    on.type(100);
    on.wait(MINUTE);
    expect(on.names().filter((moment) => moment === "night")).toHaveLength(1);
    const off = play("often", late, false);
    off.type(100);
    off.wait(MINUTE);
    expect(off.names()).toEqual([]);
    // Saat beşten sonra sabahtır.
    const dawn = play("often", new Date(2026, 11, 29, 5).getTime());
    dawn.type(100);
    dawn.wait(MINUTE);
    expect(dawn.names()).toEqual([]);
  });

  it("hiç seçiliyse, uyarının ardından ve başında kimse yokken susarlar", () => {
    const never = play("never");
    never.type(MUCH);
    never.wait(20 * MINUTE);
    expect(never.names()).toEqual([]);

    const hushed = play();
    hushed.wait(IDLE - 5000);
    hushed.moments.hush(hushed.now());
    hushed.wait(HUSH - 1000);
    expect(hushed.names()).toEqual([]);
    hushed.wait(5000);
    expect(hushed.names()).toEqual(["idle"]);

    const gone = play();
    gone.skip(DOZE + 1000);
    gone.wait(3 * MINUTE, false);
    expect(gone.names()).toEqual([]);
  });

  it("bir sonraki bakış, söz vaktini en çok bir iki saniye kaçırır; boşuna sık bakılmaz", () => {
    const moments = new Moments({ talk: "seldom", night: true }, NOON, memory(), () => 0);
    let [now, looks] = [NOON, 0];
    let told: number | undefined;
    while (now < NOON + 10 * MINUTE && told === undefined) {
      now += moments.wait(now);
      moments.stirred(now);
      looks++;
      if (moments.due(now)) told = now - NOON;
    }
    expect(told).toBeLessThanOrEqual(IDLE + 2000);
    expect(looks).toBeLessThan(30);
  });
});

describe("arada kalanlar", () => {
  it("odak sayacı ya da pencere kapanınca uzakta sayılmaz; o sırada gerçekten giden sayılır", () => {
    const { moments, names, type, wait, skip, now } = play();
    wait(FIRST.seldom);
    skip(24 * MINUTE);
    moments.resumed(now());
    wait(MINUTE);
    // Sayaç sürerken yazdıkları görülmedi; devamındaki iki sözcük az sayılmaz.
    type(20);
    wait(2 * MINUTE);
    expect(names()).toEqual([]);

    const gone = play();
    gone.wait(FIRST.seldom);
    gone.moments.left(gone.now());
    gone.skip(24 * MINUTE);
    gone.moments.came(gone.now());
    gone.moments.resumed(gone.now());
    gone.wait(MINUTE);
    expect(gone.names()).toEqual(["back"]);
  });

  it("yenileyince, kenar çubuğu açılınca ve ikinci sekmede ara baştan başlamaz", () => {
    const keep = memory();
    const first = play("seldom", NOON, true, keep);
    first.wait(FIRST.seldom);
    first.type(MUCH);
    first.wait(MINUTE);
    expect(first.names()).toEqual(["much"]);
    const told = keep.told!.at;
    let from = first.now();
    let early = 0;
    for (; from + 4 * MINUTE < told + GAPS.seldom[0]; early++) {
      const again = play("seldom", from, true, keep);
      again.wait(FIRST.seldom);
      again.type(MUCH);
      again.wait(50_000);
      expect(again.names()).toEqual([]);
      from = again.now();
    }
    expect(early).toBeGreaterThan(0);
    const late = play("seldom", told + GAPS.seldom[0], true, keep);
    late.type(MUCH);
    late.wait(FIRST.seldom);
    expect(late.names()).toEqual(["much"]);
  });

  it("saat geriye alınınca en çok bir ara kadar susarlar", () => {
    const keep = memory();
    keep.told = { at: NOON + 30 * 24 * 60 * MINUTE, gap: 1 };
    const reopened = play("seldom", NOON, true, keep);
    for (let i = 0; i < 12; i++) {
      reopened.type(MUCH);
      reopened.wait(MINUTE);
    }
    expect(reopened.said[0]!.at).toBeLessThanOrEqual(GAPS.seldom[1] + 3 * MINUTE);

    // Uygulama açıkken geriye alınan saat.
    const open = play();
    open.type(MUCH);
    open.wait(3 * MINUTE);
    const before = open.said.length;
    open.skip(-26 * 60 * MINUTE);
    for (let i = 0; i < 12; i++) {
      open.type(MUCH);
      open.wait(MINUTE);
    }
    expect(open.said.length).toBeGreaterThan(before);
  });

  it("gece sözü yenileyince aynı gece yinelenmez, ertesi gece yine söylenir", () => {
    const keep = memory();
    const night = (start: number) => {
      const each = play("often", start, true, keep);
      each.wait(FIRST.often);
      each.type(100);
      each.wait(MINUTE);
      return each.names();
    };
    const one = new Date(2026, 11, 29, 1).getTime();
    expect(night(one)).toEqual(["night"]);
    expect(night(one + 30 * MINUTE)).toEqual([]);
    expect(night(one + 24 * 60 * MINUTE)).toEqual(["night"]);
  });

  it("çizerken susarlar, çizmeyi bırakıp dalınca seslenirler", () => {
    const { moments, names, wait, type, now } = play();
    type(20);
    for (let i = 0; i < 180; i++) {
      wait(5000);
      moments.worked(now());
    }
    expect(names()).toEqual([]);
    wait(IDLE + 2000);
    expect(names()).toEqual(["idle"]);
  });

  it("cihazda yalnız zaman durur; bozuk kayıt yok sayılır", () => {
    localStorage.clear();
    new Moments({ talk: "seldom", night: true }, NOON, deviceKeep, () => 0.5).told("night", NOON);
    expect(JSON.parse(localStorage.getItem("mascot-told")!)).toEqual({ at: NOON, gap: 0.5, night: new Date(NOON).toDateString() });
    for (const bad of ["{", "3", "null", '{"at":"dün"}', "[]"]) {
      localStorage.setItem("mascot-told", bad);
      expect(deviceKeep.read()).toBeUndefined();
    }
  });
});

describe("sözler", () => {
  beforeEach(() => localStorage.clear());
  const moments = Object.keys(LINES) as Moment[];

  it("iki dilde de aynı kişi aynı sırayla konuşur ve baloncuğa sığar", () => {
    for (const moment of moments)
      for (const { tr, en } of LINES[moment]) {
        const who = (lines: readonly string[]) => lines.map((line) => line.match(/^([PF]): \S/)?.[1]);
        expect(who(tr)).toEqual(who(en));
        expect(who(tr)).not.toContain(undefined);
        for (const line of [...tr, ...en]) expect(line.length, line).toBeLessThan(80);
      }
  });

  it("biri seçiliyse yalnız o konuşur ve her yerde söyleyecek sözü vardır", () => {
    const silent: string[] = [];
    for (const moment of moments)
      for (const who of MASCOTS)
        for (let i = 0; i < 6; i++) {
          const talk = pickTalk(moment, "tr", [who]);
          if (talk) expect(talk.turns.map((turn) => turn.who)).toEqual([who]);
          else if (!i) silent.push(`${moment} ${who}`);
        }
    expect(silent).toEqual([]);
    // Vedasını az önce ettiyse yalnız not söylenir.
    expect(farewell("tr", ["ferni"], "not")).toEqual([{ id: "mute", turns: [{ who: "ferni", text: "not" }] }, ""]);
    expect(farewell("tr", MASCOTS, "not")[0].turns).toHaveLength(2);
  });

  it("yalnız biri seçiliyken söylenen söz, ikisi birlikteyken çıkmaz", () => {
    for (const moment of ["back", "mute"] as const) {
      const solo = LINES[moment].flatMap((entry) => ("solo" in entry ? [entry.tr[0].slice(3)] : []));
      expect(solo).toHaveLength(1);
      expect(pickTalk(moment, "tr", ["ferni"])?.turns.map(({ text }) => text)).toEqual(solo);
      for (let i = 0; i < 6; i++) expect(pickTalk(moment, "tr", MASCOTS)?.turns.map(({ text }) => text) ?? []).not.toContain(solo[0]);
    }
  });

  it("söylenecek tek söz az önce söylendiyse susulur", () => {
    expect(pickTalk("click", "tr", MASCOTS, "potto")).toBeDefined();
    expect(pickTalk("click", "tr", MASCOTS, "potto")).toBeUndefined();
    expect(pickTalk("click", "tr", MASCOTS, "ferni")).toBeDefined();
    expect(pickTalk("click", "tr", MASCOTS, "potto")).toBeDefined();
  });

  it("aynı söz art arda gelmez, hepsi bitmeden yinelenmez", () => {
    for (const lead of [undefined, ...MASCOTS]) {
      const ids = Array.from({ length: 40 }, () => pickTalk("open", "tr", MASCOTS, lead)!.id);
      ids.slice(1).forEach((id, i) => expect(id).not.toBe(ids[i]));
      if (lead) expect(pickTalk("open", "tr", MASCOTS, lead)!.turns[0]!.who).toBe(lead);
    }
  });

  it("öbür sekmede söylenen de az önce söylenmiş sayılır", () => {
    pickTalk("click", "tr", MASCOTS, "potto");
    localStorage.setItem("mascot-said", JSON.stringify(["click 0", "click 1"]));
    expect(pickTalk("click", "tr", MASCOTS, "ferni")).toBeUndefined();
    expect(pickTalk("click", "tr", MASCOTS, "potto")).toBeDefined();
  });

  it("saklama kapalıyken de söylerler; saklanan yalnız sözün numarasıdır", () => {
    pickTalk("none", "tr", MASCOTS);
    expect(JSON.parse(localStorage.getItem("mascot-said")!).every((id: string) => /^[a-z]+ \d+( potto| ferni)?$/.test(id))).toBe(true);
    const broken = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("kapalı");
    });
    expect(pickTalk("none", "en", MASCOTS)).toBeDefined();
    broken.mockRestore();
  });

  it("okuma süresi uzunluğa göre, sınırlar içinde", () => {
    expect(readingTime("Hişt!")).toBe(2600);
    expect(readingTime("a".repeat(50))).toBeGreaterThan(4000);
    expect(readingTime("a".repeat(500))).toBe(6500);
  });
});

it("ayarlar: bozuk ya da eksik değer öntanımlıya döner", () => {
  const plain = { show: true, who: "both", motion: "lively", talk: "seldom", search: true, night: true };
  for (const value of [undefined, null, "x", 3, [], { who: "hepsi", talk: 5, motion: null, yeni: 1 }]) expect(readMascots(value as never)).toEqual(plain);
  const own = { show: false, who: "ferni", motion: "calm", talk: "never", search: false, night: false };
  expect(readMascots(own)).toEqual(own);
  expect(castOf({ who: "ferni" })).toEqual(["ferni"]);
});
