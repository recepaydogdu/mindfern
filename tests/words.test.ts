import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { timeLabel } from "../src/database/values";
import { describe as summary } from "../src/home/describe";
import { understand } from "../src/home/understand";
import { type Language, type MessageKey, translate, type Translate } from "../src/i18n";
import en from "../src/i18n/en.json";
import { fill } from "../src/i18n/fill";
import tr from "../src/i18n/tr.json";
import windows from "../src/i18n/windows.json";

const NOW = new Date(2026, 11, 25, 14, 20);

describe("tekil ve çoğul", () => {
  it("sayı 1 ise tekil, değilse çoğul yazılır; verilmeyen değer olduğu gibi kalır", () => {
    const text = "{count} {count|task|tasks} by {name}";
    expect([fill(text, { count: "1", name: "Ferni" }), fill(text, { count: "0", name: "Ferni" }), fill(text, { count: "21" })]).toEqual(["1 task by Ferni", "0 tasks by Ferni", "21 tasks by {name}"]);
    expect(fill(text)).toBe(text);
  });
  it("İngilizcede hiçbir yazı “1 lines” demez", () => {
    // Hep birden çok olan ya da ayar olarak hiç 1 seçilemeyen yazılar.
    const never = ["sync.clashes", "settings.trash.days", "settings.trash.askBody", "tabs.full", "home.exam", "sheet.deleteRows", "sheet.deleteCols", "sheet.bigPasteHelp", "notices.event.before", "present.seconds", "prompter.speed", "link.ask.days"];
    const wrong = [...Object.entries(en), ...Object.entries(windows.en)].filter(([key, text]) => !never.includes(key) && /(^|[^:\d] |^“)1 (more |waiting )?[a-z]+s\b(?! (of|to)\b)(?<!was|is|stays)/.test(fill(text, Object.fromEntries([...text.matchAll(/\{(count|days|pages|links|inside|words|characters|notes|files|done|all|stuck)\b/g)].map(([, name]) => [name!, "1"])))));
    expect(wrong).toEqual([]);
    expect([translate("en", "history.same", { count: "1" }), translate("en", "history.same", { count: "2" })]).toEqual(["1 line unchanged", "2 lines unchanged"]);
    expect([translate("en", "home.waiting", { count: "1" }), translate("en", "home.waiting", { count: "3" })]).toEqual(["1 task waiting", "3 tasks waiting"]);
  });
  it("Türkçede sayıdan sonra çoğul gelmez; hiçbir yazıda iki biçim yoktur", () => expect(Object.values(tr).filter((text) => /\{\w+\|/.test(text))).toEqual([]));
  it("tekrar: her hafta, iki haftada bir", () => {
    const read = (text: string, language: Language) => {
      const t: Translate = (key: MessageKey, values) => translate(language, key, values);
      const found = understand(text, NOW);
      return summary(found, found.kind, language, t).split(" · ")[1];
    };
    expect(["every week water plants", "every 2 weeks backup", "every day walk", "every 3 months filter", "every weekday standup"].map((text) => read(text, "en"))).toEqual(["every week", "every 2 weeks", "every day", "every 3 months", "every weekday"]);
    expect(["her hafta sula", "iki haftada bir yedek"].map((text) => read(text, "tr"))).toEqual(["her hafta", "2 hafta arayla"]);
  });
});

it("İngilizce saat başta sıfırsız, Türkçe saat iki haneli yazılır", () => {
  const read = (clock: string, language: string) => timeLabel(clock, language).replaceAll("\u202f", " ");
  expect(["13:00", "09:05", "00:30", "12:00"].map((clock) => read(clock, "en"))).toEqual(["1:00 PM", "9:05 AM", "12:30 AM", "12:00 PM"]);
  expect(["13:00", "09:05", "00:30"].map((clock) => read(clock, "tr"))).toEqual(["13:00", "09:05", "00:30"]);
});

describe("görünüm kuralları", () => {
  const css = (file: string) => readFileSync(`src/${file}`, "utf8");
  const rule = (file: string, selector: string) => css(file).split(`\n${selector} {`)[1]?.split("}")[0] ?? "";
  it("menünün katmanı içindeki kutudan kısa kalmaz, iç içe iki kaydırma olmaz", () => {
    const most = (text: string) => /max-height: (.+);/.exec(text)?.[1];
    expect(most(rule("shell/shell.css", ".menu"))).toBe(most(rule("shell/shell.css", ".menu-body")));
    expect(rule("shell/phone.css", ":root:is([data-touch], [data-narrow]) :is(.menu, .menu-body, .cover-picker)")).toContain("max-height: calc(var(--screen)");
  });
  it("parmak için büyüyen “Buraya bağlananlar” düğmesi yanındaki yazılarla aynı hizadadır", () => expect(rule("shell/phone.css", ":root[data-touch] .page-info")).toContain("align-items: center"));
  it("ilk ipucuna hem kenar çubuğunda hem telefonda yer açılır", () => {
    for (const place of [".shell:has(> .space-tip) .sidebar [data-space-button]", ":root[data-narrow] .shell:has(> .space-tip) > .paper .topbar"]) expect(rule("welcome/cards.css", place)).toContain("var(--tip-room");
  });
  it("tarih seçicide imleç seçili günün rengini bozmaz", () => {
    expect(css("database/database.css").match(/\.month-grid button[^{]*:hover/g)).toEqual([".month-grid button:not([data-edge]):hover"]);
  });
  it("başlangıç ve bitiş düğmesindeki uzun tarih kesilmez, alt satıra geçer", () => {
    const rule = css("database/database.css").match(/\.date-picker \.segments span,[^{]*\{[^}]*\}/)![0];
    expect(rule).toContain("white-space: normal");
    expect(rule).not.toContain("overflow: hidden");
  });
  it("saat kutusunun eni sabit değildir; “02:00 PM” sığar", () => {
    for (const file of ["database/database.css", "shell/phone.css"]) expect(css(file).match(/\.date-options input\[type="time"\] \{[^}]*\}/)![0]).not.toMatch(/[^-]width:/);
  });
});
