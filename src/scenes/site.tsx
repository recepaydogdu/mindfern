import { renderToStaticMarkup } from "react-dom/server";
import { CoverPattern, type CoverArea } from "./covers";
import { type Area, AREAS, say, type SceneLanguage } from "./draw";
import { SceneArt, SCENES } from "./scenes";

/*
 * Aynı çizimlerin siteye konacak düz HTML'i ve stili. Uygulama bu dosyayı kullanmaz; `scripts/site-scenes.mjs` çağırır.
 * Betiksiz sayfada her alanın ilk sahnesi son karesiyle durur; oynatma `data-play` eklenerek başlar.
 */

/** Bir alanın bütün sahneleri. İlki dışındakiler `hidden` gelir; adı ve açıklaması kutunun üstündedir. */
export const areaHtml = (area: Area, language: SceneLanguage) =>
  renderToStaticMarkup(
    <>
      {SCENES[area].map((scene, i) => (
        <div key={scene.id} className="s-view" data-scene={`${area}.${scene.id}`} data-seconds={scene.seconds} data-name={say(language, scene.name)} data-caption={say(language, scene.caption)} hidden={i > 0}>
          <SceneArt area={area} scene={scene} language={language} />
        </div>
      ))}
    </>,
  );
export const scenesHtml = (language: SceneLanguage) => Object.fromEntries(AREAS.map((area) => [area, areaHtml(area, language)])) as Record<Area, string>;
export const coverHtml = (area: CoverArea) => renderToStaticMarkup(<CoverPattern area={area} id={`s-cover-${area}`} />);

const pairs = (block: string) => [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name!, value!.trim()] as const);
const blockOf = (css: string, start: string) => {
  const from = css.indexOf(start);
  if (from < 0) throw new Error(`theme.css'te bulunamadı: ${start}`);
  return css.slice(css.indexOf("{", from) + 1, css.indexOf("}", from));
};
const small = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ").replace(/ ?([{};]) ?/g, "$1").replace(/([,:]) /g, "$1").replace(/;}/g, "}").trim();

/** Sitenin stili: `scenes.css` ve onun kullandığı renkler. Değerler `theme.css`'ten okunur, elle yazılmaz. */
export function sceneCss(theme: string, scenes: string): string {
  const derived = pairs(blockOf(theme, ":root,\n[data-paper],"));
  const used = new Set([...scenes.matchAll(/var\((--[\w-]+)/g)].map((m) => m[1]!));
  const colors = (paper: string, mode: "light" | "dark") => {
    const own = new Map([...derived, ...pairs(blockOf(theme, `\n[data-mode="${mode}"] {`)), ...pairs(blockOf(theme, `[data-mode="${mode}"][data-paper="${paper}"] {`))]);
    const later = theme.slice(theme.indexOf("/* Sahnelerin imleci"));
    for (const [name, value] of pairs(blockOf(later, ":root {"))) own.set(name, value);
    if (mode === "dark") for (const [name, value] of pairs(blockOf(later, ':root[data-mode="dark"] {'))) own.set(name, value);
    if (!own.has("--on-side")) own.set("--on-side", theme.match(/--on-side: (#\w{6});/)![1]!);
    own.set("--shadow", theme.match(/--shadow: (#\w+);/)![1]!);
    // Bir rengin dayandığı renkler de gerekir; küme dolaşılırken büyür.
    const need = new Set(used);
    for (const name of need) for (const [, inner] of (own.get(name) ?? "").matchAll(/var\((--[\w-]+)/g)) need.add(inner!);
    return [...own].filter(([name]) => need.has(name)).map(([name, value]) => `${name}:${value}`).join(";");
  };
  const papers = ["work", "study", "personal", "fern"];
  const rules = (mode: "light" | "dark", before: string) => papers.map((paper) => `${before}:is(.s-draw-box,.s-cover-box)[data-paper="${paper}"]{${colors(paper, mode)}}`).join("");
  return `${rules("light", "")}${rules("dark", ':root[data-theme="dark"] ')}@media (prefers-color-scheme:dark){${rules("dark", ':root:not([data-theme="light"]) ')}}${small(scenes)}\n`;
}
