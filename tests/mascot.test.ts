import { beforeEach, describe, expect, it, vi } from "vitest";
import { AREA_LINES, farewell, LINES, type Moment, pickTalk, readingTime } from "../src/mascot/lines";
import { AWAY, DOZE, DRESS, FIRST, GAPS, HUSH, IDLE, LITTLE_PAUSE, Moments, MUCH, PAUSE } from "../src/mascot/moments";
import { deviceKeep, hasDressed, type Keep, newcomer, setDressed, type Told } from "../src/mascot/memory";
import { castOf, MASCOT_AREAS, mascotArea, MASCOTS, readMascots } from "../src/mascot/settings";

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
  beforeEach(() => {
    localStorage.clear();
    // Mindfern'i dünden beri kullanıyor.
    localStorage.setItem("mascot-met", '"earlier"');
  });
  const moments = Object.keys(LINES) as (keyof typeof LINES)[];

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

describe("alanın sözleri", () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("mascot-met", '"earlier"');
  });
  const texts = (area: (typeof MASCOT_AREAS)[number]) => new Set(Object.values(AREA_LINES[area]).flatMap((list) => (list as readonly { tr: readonly string[] }[]).flatMap(({ tr }) => tr.map((line) => line.slice(3)))));
  const every = MASCOT_AREAS.flatMap((area) => (Object.keys(AREA_LINES[area]) as (keyof typeof AREA_LINES.work)[]).map((moment) => ({ area, moment, list: AREA_LINES[area][moment] })));

  it("43 atışmadır; iki dilde de önce Potto, sonra Ferni konuşur ve hiçbir söz 60 harfi geçmez", () => {
    expect(every.flatMap(({ list }) => [...list])).toHaveLength(43);
    for (const { list } of every)
      for (const { tr, en } of list)
        for (const lines of [tr, en]) {
          expect(lines.map((line) => line.slice(0, 3))).toEqual(["P: ", "F: "]);
          for (const line of lines) expect(line.slice(3).length, line).toBeLessThanOrEqual(60);
        }
  });

  it("yalnız kendi alanında söylenir, genel sözler orada da sürer", () => {
    for (const area of [undefined, ...MASCOT_AREAS]) {
      localStorage.removeItem("mascot-said");
      const said = new Set<string>();
      for (const moment of [...(Object.keys(LINES) as Moment[]), "dress" as const])
        for (const cast of [MASCOTS, ["potto"], ["ferni"]] as const)
          for (let i = 0; i < 25; i++) for (const { text } of pickTalk(moment, "tr", cast, undefined, area)?.turns ?? []) said.add(text);
      for (const other of MASCOT_AREAS) {
        const theirs = [...texts(other)].filter((text) => said.has(text));
        expect(theirs, `${area} alanında ${other}`).toHaveLength(other === area ? texts(other).size : 0);
      }
      expect(said).toContain("Söyle bakalım istediğini.");
      expect(said).toContain("Sükût altındır.");
    }
  });

  it("alanın söylenmemiş sözü önce gelir", () => {
    const ids = Array.from({ length: 4 }, () => pickTalk("idle", "tr", MASCOTS, undefined, "teach")!.id);
    expect(ids.slice(0, 3).toSorted()).toEqual(["teach idle 0", "teach idle 1", "teach idle 2"]);
    expect(ids[3]).toMatch(/^idle/);
  });

  it("tek maskot seçiliyken yalnız o konuşur; Potto'nun her sözü vardır, Ferni işaretli olanları söyler", () => {
    for (const { area, moment, list } of every)
      for (const who of MASCOTS) {
        localStorage.removeItem("mascot-said");
        const can = list.filter(({ alone }) => who === "potto" || (alone as readonly string[]).includes("F")).map(({ en }) => en[who === "potto" ? 0 : 1].slice(3));
        const said = new Set<string>();
        for (let i = 0; i < 12; i++)
          for (const turn of pickTalk(moment, "en", [who], undefined, area)?.turns ?? []) {
            expect(turn.who).toBe(who);
            said.add(turn.text);
          }
        const own = list.flatMap(({ en }) => en.map((line) => line.slice(3))).filter((text) => said.has(text));
        expect(own.toSorted(), `${area} ${moment} ${who}`).toEqual([...can].toSorted());
      }
  });

  it("dürtülen kendi sözünü söyler; Potto dürtülünce atışırlar", () => {
    for (const area of MASCOT_AREAS) {
      expect(pickTalk("click", "tr", MASCOTS, "ferni", area)!.turns.map(({ who }) => who)).toEqual(["ferni"]);
      expect(pickTalk("click", "tr", MASCOTS, "potto", area)!.turns.map(({ who }) => who)).toEqual(["potto", "ferni"]);
    }
  });

  it("alan türünden kıyafet: Kişisel, boş ve türü olmayan alanda yoktur", () => {
    expect(mascotArea({ kind: "work" })).toBe("work");
    expect(mascotArea({ kind: "study", role: "learn" })).toBe("learn");
    expect(mascotArea({ kind: "study" })).toBe("learn");
    expect(mascotArea({ kind: "study", role: "teach" })).toBe("teach");
    for (const space of [undefined, { kind: "personal" }, { kind: "blank" }]) expect(mascotArea(space)).toBeUndefined();
  });
});

describe("yeni gelen", () => {
  beforeEach(() => localStorage.clear());
  const open = () => Array.from({ length: 30 }, () => pickTalk("open", "tr", MASCOTS)!.turns[0]!.text);

  it("ilk gün onu tanıyormuş gibi konuşmazlar, ertesi gün konuşurlar", () => {
    const known = ["Yine ne unuttun? Söyle de beraber bulalım.", "Geldin mi yine? Yuh sana, daha dün buradaydın!"];
    expect(open().filter((text) => known.includes(text))).toEqual([]);
    // Sırası gelen Ferni'nin o gün açacak sözü yoktur; Potto açar.
    expect(pickTalk("open", "tr", MASCOTS, "ferni")!.turns[0]!.who).toBe("potto");
    localStorage.setItem("mascot-met", JSON.stringify(new Date(Date.now() - 24 * 60 * MINUTE).toDateString()));
    expect(new Set(open().filter((text) => known.includes(text))).size).toBe(2);
  });

  it("önceden kullanan yeni sayılmaz; ilk söz saklanınca da o gün yeni kalır", () => {
    localStorage.setItem("mascot-said", '["idle 1"]');
    expect(newcomer()).toBe(false);
    localStorage.clear();
    deviceKeep.write({ at: NOON, gap: 0 });
    pickTalk("click", "tr", MASCOTS);
    expect(newcomer()).toBe(true);
  });
});

describe("kıyafet giyince", () => {
  it("hemen ve bir kez söylenir; sıradaki sözün arasını beklemez", () => {
    const keep = memory();
    keep.told = { at: NOON - MINUTE, gap: 1 };
    const { moments, said, wait } = play("seldom", NOON, true, keep);
    moments.dress(true, NOON);
    expect(moments.wait(NOON)).toBeLessThanOrEqual(DRESS);
    wait(3 * MINUTE);
    expect(said).toEqual([{ moment: "dress", at: DRESS }]);
    // Ardından her zamanki ara başlar.
    expect(keep.told!.at).toBe(NOON + DRESS);
  });

  it("yazanı bölmez, hiç konuşmayacaklarsa söylenmez, uyarı kalkınca söylenir", () => {
    const busy = play();
    busy.moments.dress(true, NOON);
    busy.type(100);
    busy.wait(PAUSE - 1000);
    expect(busy.names()).toEqual([]);
    busy.wait(2000);
    expect(busy.names()).toEqual(["dress"]);

    const never = play("never");
    never.moments.dress(true, NOON);
    never.wait(MINUTE);
    expect(never.names()).toEqual([]);

    const hushed = play();
    hushed.moments.dress(true, NOON);
    hushed.moments.hush(NOON + 900);
    hushed.wait(1000);
    expect(hushed.names()).toEqual([]);
    hushed.wait(2000);
    expect(hushed.names()).toEqual(["dress"]);
  });

  it("hangi alanda söylendiği cihazda kalır; bozuk kayıt yok sayılır", () => {
    localStorage.clear();
    setDressed("work");
    setDressed("teach");
    setDressed("work");
    expect(JSON.parse(localStorage.getItem("mascot-dressed")!)).toEqual(["teach", "work"]);
    expect([hasDressed("work"), hasDressed("learn")]).toEqual([true, false]);
    localStorage.setItem("mascot-dressed", '{"a":1}');
    expect(hasDressed("work")).toBe(false);
  });
});

it("ayarlar: bozuk ya da eksik değer öntanımlıya döner", () => {
  const plain = { show: true, who: "both", motion: "lively", talk: "seldom", search: true, night: true };
  for (const value of [undefined, null, "x", 3, [], { who: "hepsi", talk: 5, motion: null, yeni: 1 }]) expect(readMascots(value as never)).toEqual(plain);
  const own = { show: false, who: "ferni", motion: "calm", talk: "never", search: false, night: false };
  expect(readMascots(own)).toEqual(own);
  expect(castOf({ who: "ferni" })).toEqual(["ferni"]);
});
