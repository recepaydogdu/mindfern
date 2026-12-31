import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AREAS, sheetOf } from "../src/scenes/draw";
import { SCENES } from "../src/scenes/scenes";
import { coverHtml, sceneCss, scenesHtml } from "../src/scenes/site";

const read = (path: string) => readFileSync(join(import.meta.dirname, "..", path), "utf8").replaceAll("\r\n", "\n");
const css = read("src/scenes/scenes.css");
const bare = css.replace(/\/\*[\s\S]*?\*\//g, "");
const theme = read("src/theme/theme.css");
const site = { tr: scenesHtml("tr"), en: scenesHtml("en") };
const covers = (["work", "study", "personal"] as const).map(coverHtml);
const everything = [...Object.values(site.tr), ...Object.values(site.en), ...covers];
const classes = (html: string) => new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap((m) => m[1]!.split(" ")));

describe("sahneler", () => {
  it("satır içi stil ve betik taşımaz; sitenin güvenlik kuralı izin vermez", () => {
    for (const html of everything) expect(html).not.toMatch(/\sstyle=|<style|<script|\son\w+=/);
  });

  // Oynatıcının parçalarını (görüntü, başlık, sahne adları) onu kullanan ekran yerleştirir; kalan sınıflar dışarıda geçmez.
  it("yalnız kendi sınıflarını kullanır, hepsi tanımlıdır", () => {
    const used = new Set(everything.flatMap((html) => [...classes(html)]));
    const plain = new Set(["s-text", "s-thin", "s-row", "s-mid-text", "s-view"]);
    for (const name of used) {
      expect(name).toMatch(/^(s-[a-z0-9-]+|t\d+)$/);
      if (!plain.has(name)) expect(bare, name).toMatch(new RegExp(`\\.${name}(?![\\w-])`));
    }
    const files = (dir: string): string[] => readdirSync(join(import.meta.dirname, "..", dir), { withFileTypes: true }).flatMap((each) => (each.isDirectory() ? files(join(dir, each.name)) : each.name.endsWith(".css") && !dir.endsWith("scenes") ? [join(dir, each.name)] : []));
    for (const file of files("src")) expect(read(file).replaceAll(/\.s-(view|caption|names|toggle|scene-name|progress)(?![\w-])/g, ""), file).not.toMatch(/\.s-[a-z]/);
  });

  it("duran hâl son karedir: hareket yalnız data-play altındadır, gidenler görünmez", () => {
    for (const [, selector, body] of bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/(^|[\s;])animation:/.test(body!)) expect(selector).toMatch(/\[data-play\]/);
    const hidden = bare.match(/\n([^{}\n]*\.s-out[^{}]*)\{ opacity: 0; \}/)![1]!;
    for (const name of ["s-out", "s-away", "s-turn", "s-type", "s-hand", "s-brief", "s-carry", "s-flash", "s-press"]) expect(hidden).toContain(`.${name}`);
  });

  it("yalnız dönüşüm, saydamlık ve çizgi açılması oynar", () => {
    const frames = [...bare.matchAll(/@keyframes [\w-]+ \{((?:[^{}]*\{[^{}]*\})+)\s*\}/g)];
    expect(frames.length).toBeGreaterThan(15);
    for (const [, body] of frames) for (const [, name] of body!.matchAll(/[{;]\s*([\w-]+):/g)) expect(["transform", "opacity", "stroke-dashoffset", "animation-timing-function"]).toContain(name);
  });

  it("az hareket isteyende ve uygulamada hareket kapalıyken oynamaz", () => {
    expect(bare).toMatch(/prefers-reduced-motion: reduce\) \{\s*\[data-play\] \*, \[data-play\] \{ animation: none !important; \}/);
    expect(bare).toContain('[data-motion="off"] [data-play] * { animation: none !important; }');
  });

  it("gecikmelerin ve sürelerin sınıfı vardır, hareket sahne bitmeden biter", () => {
    for (const area of AREAS)
      for (const scene of SCENES[area]) {
        expect(bare).toContain(`.s-d${Math.round(scene.seconds * 10)} {`);
        for (const narrow of [false, true]) for (const name of classes(renderToStaticMarkup(<>{scene.draw(sheetOf(area, "tr", narrow))}</>))) if (/^t\d+$/.test(name)) expect(Number(name.slice(1)) / 10, `${area}.${scene.id} ${name}`).toBeLessThan(scene.seconds - 0.3);
      }
  });

  it("iki dilde aynı sahneler vardır ve hiçbir metin eksik değildir", () => {
    for (const area of AREAS) {
      const ids = (html: string) => [...html.matchAll(/data-scene="([^"]+)"/g)].map((m) => m[1]);
      expect(ids(site.en[area])).toEqual(ids(site.tr[area]));
      expect(ids(site.tr[area])).toHaveLength(SCENES[area].length);
      expect(site.tr[area] + site.en[area]).not.toMatch(/undefined|NaN|\[object/);
      expect(site.en[area]).not.toMatch(/>[^<]*[ğışİĞŞ][^<]*</);
      for (const scene of SCENES[area]) for (const pair of [scene.name, scene.caption]) if (typeof pair !== "string") expect(pair[0]).not.toBe(pair[1]);
    }
  });

  it("sitenin stili renkleri theme.css'ten alır ve eksik bırakmaz", () => {
    const out = sceneCss(theme, css);
    expect(out).toMatch(/\[data-paper="work"\]\{[^}]*--ink:#/);
    for (const paper of ["work", "study", "personal", "fern"])
      for (const mode of ["light", "dark"] as const) {
        const start = `${mode === "dark" ? ':root[data-theme="dark"] ' : ""}:is(.s-draw-box,.s-cover-box)[data-paper="${paper}"]{`;
        const rule = out.slice(out.indexOf(start) + start.length).split("}")[0]!;
        const has = new Set([...rule.matchAll(/(--[\w-]+):/g)].map((m) => m[1]));
        const own = new Set([...bare.matchAll(/(--[\w-]+):/g)].map((m) => m[1]));
        for (const [, name] of `${bare}${rule}`.matchAll(/var\((--[\w-]+)/g)) if (!name!.startsWith("--font-") && !own.has(name)) expect(has, `${paper} ${mode} ${name}`).toContain(name);
      }
  });

  it("kapakların deseni ayrı ad taşır", () => {
    const ids = covers.map((html) => html.match(/<pattern id="([^"]+)"/)![1]!);
    expect(new Set(ids).size).toBe(3);
    covers.forEach((html, i) => expect(html).toContain(`url(#${ids[i]})`));
  });
});
