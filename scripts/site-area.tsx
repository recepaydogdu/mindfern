import { renderToStaticMarkup } from "react-dom/server";
import { Duo } from "../src/mascot/Duo";
import { AREA_LINES, LINES } from "../src/mascot/lines";
import { REST, rig } from "../src/mascot/rig";
import { MASCOTS, type MascotArea } from "../src/mascot/settings";
import { type CoverArea, CoverPattern } from "../src/scenes/covers";
import { type Area, PAPER_OF, say, type SceneLanguage, sheetOf, WIDE } from "../src/scenes/draw";
import { SCENES } from "../src/scenes/scenes";

/*
 * Sitenin ilk ekranı: "Mindfern sende nasıl görünür?". Sözler burada, çizimler ve renkler uygulamanın kendi kaynağındadır.
 * `scripts/site-scenes.mjs` çağırır; çıkan HTML iki ana sayfada işaretli yere yazılır. Yerleşim `alan.css`, davranış `alan.js`.
 */
type Text = readonly [tr: string, en: string];
interface Book {
  area: Exclude<Area, "blank">;
  cover: CoverArea;
  name: Text;
  gist: Text;
  /** Kişisel'in sekmesinde açıklaması başkadır. */
  tab?: Text;
  promise: Text;
  /** Kapağa basılı sahne. */
  print: string;
  /** Örnek defterin adresindeki ad. */
  query: Text;
}
const BOOKS: readonly Book[] = [
  { area: "work", cover: "work", name: ["İş", "Work"], gist: ["İşlerin, toplantıların, takvimin", "Tasks, meetings, calendar"], promise: ["Toplantıda yazdığın iş, sabah ana sayfanda.", "The task you wrote in a meeting is on your home page in the morning."], print: "tasks", query: ["is", "work"] },
  { area: "learn", cover: "study", name: ["Eğitim", "Education"], gist: ["Ders notların, kartların, sınavların", "Notes, cards, exams"], promise: ["Ders notun karta döner, sınavına kaç gün kaldığını görürsün.", "Your notes turn into cards, and you can see how many days are left."], print: "exam", query: ["egitim", "study"] },
  { area: "personal", cover: "personal", name: ["Kişisel", "Personal"], gist: ["Günlüğün, planların, bütçen", "Journal, plans, budget"], tab: ["Notların, günlüğün, planların", "Notes, journal, plans"], promise: ["Günlüğün, planların ve bütçen tek defterde.", "Your journal, plans and budget in one notebook."], print: "diary", query: ["kisisel", "personal"] },
];
const TEACH = { gist: ["Ders planın, sınıfın, soruların", "Lesson plans, your class, questions"] as Text, query: ["egitim-ogretmen", "teach"] as Text };
const WORDS = {
  question: ["Mindfern sende nasıl görünür?", "What would Mindfern look like for you?"],
  about: ["Mac, Windows ve web’de ücretsiz not defteri.", "A free notebook for Mac, Windows and the web."],
  all: ["Hepsi", "All three"],
  allGist: ["Üçünü yan yana gör", "See all three side by side"],
  shelf: ["Üç ayrı defter", "Three separate notebooks"],
  line: ["Biriyle başla. Ötekileri çalışma alanı menüsünden ekle. Her alan ayrı durur.", "Start with one. Add the others from the workspace menu. Each one stays separate."],
  role: ["Eğitimde ne yapıyorsun?", "What do you do?"],
  learn: ["Öğreniyorum", "I’m learning"],
  teach: ["Öğretiyorum", "I’m teaching"],
  open: ["Bu defteri aç", "Open this notebook"],
  openAll: ["Örnek defteri aç", "Open the sample notebook"],
  get: ["Ücretsiz indir", "Download for free"],
  note: ["Örnek bir defter. Hesap gerekmez.", "A sample notebook. No account needed."],
  scenes: ["Sahneler", "Scenes"],
  play: ["Oynat", "Play"],
  pause: ["Durdur", "Pause"],
} satisfies Record<string, Text>;

const FILES = "https://github.com/recepaydogdu/mindfern/releases/latest/download/";
const link = (language: SceneLanguage, query?: Text) => (language === "tr" ? `/ornek/${query ? `?alan=${query[0]}` : ""}` : `/try/${query ? `?space=${query[1]}` : ""}`);

/** Bir sahnenin son karesi; yalnız istenen boyu. Kapaktaki pencere dardır: yazısı okunsun diye büyütülmüş durur, içeriği o ene göre dizilir. */
function printOf(area: Area, id: string, language: SceneLanguage, narrow: boolean) {
  const scene = SCENES[area].find((each) => each.id === id);
  if (!scene) throw new Error(`Sahne yok: ${area}.${id}`);
  return scene.draw(sheetOf(area, language, narrow));
}
const COVER_WIDE = 700;
function coverPrintOf(area: Area, id: string, language: SceneLanguage) {
  const full = WIDE.w;
  WIDE.w = COVER_WIDE;
  try {
    // Çizim, boyu eski hâline dönmeden HTML'e çevrilmelidir.
    return <div className="book-print" dangerouslySetInnerHTML={{ __html: renderToStaticMarkup(printOf(area, id, language, false)) }} />;
  } finally {
    WIDE.w = full;
  }
}

/*
 * Sitenin güvenlik kuralı satır içi stili engeller; kıyafetin renkleri sınıfa, çizgi değerleri özniteliğe çevrilir.
 */
const plain = (html: string) =>
  html.replace(/ style="([^"]*)"/g, (_, style: string) => {
    const names: string[] = [];
    let rest = "";
    for (const pair of style.split(";").filter(Boolean)) {
      const [name, value] = pair.split(/:(.*)/) as [string, string];
      const color = /^var\(--wear-([\w-]+)\)$/.exec(value)?.[1];
      if (name === "--turn") continue;
      if (color && (name === "fill" || name === "stroke")) names.push(`w-${name}-${color}`);
      else rest += ` ${name}="${value}"`;
    }
    return `${names.length ? ` class="${names.join(" ")}"` : ""}${rest}`;
  });

/** Potto ile Ferni, duruşlarıyla. `id` aynı sayfadaki iki çizimin kesme yollarını ayırır. */
export function duoHtml(area: MascotArea | undefined, id: string): string {
  const box = document.createElement("div");
  box.innerHTML = plain(renderToStaticMarkup(<Duo cast={MASCOTS} area={area} motion="calm" moving onPoke={() => {}} />));
  for (const kind of MASCOTS) rig(kind, box.querySelector<SVGSVGElement>(`svg.${kind}`)!)(REST);
  let n = 0;
  const names = new Map<string, string>();
  for (const each of box.querySelectorAll("clipPath")) {
    names.set(each.id, `${id}-${n++}`);
    each.id = names.get(each.id)!;
  }
  for (const each of box.querySelectorAll("[clip-path]")) each.setAttribute("clip-path", `url(#${names.get(/#(.+)\)/.exec(each.getAttribute("clip-path")!)![1]!)})`);
  return box.querySelector(".duo-cast")!.outerHTML;
}

/** Seçilince ve dürtülünce söylenenler. Kıyafeti olmayan Kişisel, uygulamanın genel sözlerini kullanır. */
export function linesOf(language: SceneLanguage) {
  const pick = (list: readonly { tr: readonly string[]; en: readonly string[]; again?: true; solo?: true }[] = []) => list.filter((each) => !each.again && !each.solo).map((each) => each[language]);
  const own = AREA_LINES as Record<MascotArea, { dress?: Parameters<typeof pick>[0]; click?: Parameters<typeof pick>[0] }>;
  return {
    ...Object.fromEntries((["work", "learn", "teach"] as const).map((area) => [area, { dress: pick(own[area].dress), click: pick(own[area].click) }])),
    personal: { dress: [], click: pick(LINES.click) },
  };
}

/** Desen sitede büyütülmez, her kapakta aynı sıklıkta kalır; sırt ile kurdele kapağın enine göre çizilir. */
const coverHtml = (area: CoverArea) =>
  renderToStaticMarkup(<CoverPattern area={area} id={`cover-${area}`} label={false} />)
    .replace(/ viewBox="0 0 300 420" preserveAspectRatio="[^"]*"/, "")
    .replaceAll('width="300" height="420"', 'width="100%" height="100%"')
    .replace(/(class="s-cover-spine") width="(\d+)" height="420"/, (_, name: string, wide: string) => `${name} width="${((Number(wide) / 300) * 100).toFixed(1)}%" height="100%"`)
    .replace(/<path class="s-cover-ribbon"[^>]*><\/path>/, '<svg viewBox="0 0 300 420" preserveAspectRatio="xMinYMin">$&</svg>');

const Arrow = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true">
    <path d="M6 3l5 5-5 5" />
  </svg>
);

export function pickHtml(language: SceneLanguage): string {
  const t = (text: Text | string) => say(language, text);
  const first = SCENES.learn[0]!;
  const Get = () => (
    <>
      <a className="pick-get get-app for-mac" href={`${FILES}Mindfern.dmg`} data-phone-to={language === "tr" ? "#indir" : "#download"}>
        {t(WORDS.get)}
      </a>
      <a className="pick-get get-app for-win" href={`${FILES}Mindfern-setup.exe`} data-phone-to={language === "tr" ? "#indir" : "#download"}>
        {t(WORDS.get)}
      </a>
    </>
  );
  const Tab = ({ value, paper, name, gist, alt, href }: { value: string; paper: string; name: Text; gist: Text; alt?: Text; href: string }) => (
    <label className="pick-tab s-cover-box" data-paper={paper}>
      <input type="radio" name="area" value={value} autoComplete="off" defaultChecked={value === "all"} data-href={href} />
      <b>{t(name)}</b>
      <small data-learn={alt && t(gist)} data-teach={alt && t(alt)}>
        {t(gist)}
      </small>
    </label>
  );
  const Role = ({ value, name, query }: { value: string; name: Text; query: Text }) => (
    <label>
      <input type="radio" name="role" value={value} autoComplete="off" defaultChecked={value === "learn"} data-href={link(language, query)} />
      <span>{t(name)}</span>
    </label>
  );
  const html = renderToStaticMarkup(
    <section className="pick" data-area="all" aria-labelledby="pick-q" data-play-word={t(WORDS.play)} data-pause-word={t(WORDS.pause)}>
      <div className="wide">
        <div className="pick-ask">
          <h1 id="pick-q">{t(WORDS.question)}</h1>
          <p>{t(WORDS.about)}</p>
        </div>
        <div className="pick-top">
          <div className="pick-tabs" role="radiogroup" aria-labelledby="pick-q">
            <Tab value="all" paper="fern" name={WORDS.all} gist={WORDS.allGist} href={link(language)} />
            {BOOKS.map(({ area, name, gist, tab, query }) => (
              <Tab key={area} value={area} paper={PAPER_OF[area]} name={name} gist={tab ?? gist} alt={area === "learn" ? TEACH.gist : undefined} href={link(language, query)} />
            ))}
          </div>
          <div className="pick-perch duo" data-many="" aria-hidden="true">
            <i data-duo="none:perch" />
          </div>
        </div>
        <div className="pick-all">
          <div className="shelf" role="group" aria-label={t(WORDS.shelf)}>
            {BOOKS.map(({ area, cover, name, gist, promise, print, query }) => (
              <article key={area} className="book s-cover-box" data-area={area} data-paper={PAPER_OF[area]}>
                <button type="button" className="book-hit" aria-expanded="false" aria-label={`${t(name)}. ${t(promise)}`} />
                <div className="book-block">
                  <div className="book-live" aria-hidden="true" />
                </div>
                <div className="book-lid">
                  <div className="book-front" aria-hidden="true">
                    <i data-cover={cover} />
                    <div className="book-label">
                      <b>{t(name)}</b>
                      <p>{t(gist)}</p>
                    </div>
                    <div className="book-plate">
                      <i data-duo={`${area === "personal" ? "none" : area}:book`} />
                      {coverPrintOf(area, print, language)}
                    </div>
                  </div>
                  <div className="book-back">
                    <h2>{t(name)}</h2>
                    <p>{t(promise)}</p>
                    <p className="pick-caption">{t(SCENES[area][0]!.caption)}</p>
                    <div className="s-names" role="group" aria-label={t(WORDS.scenes)} />
                    <a className="book-open" href={link(language, query)}>
                      {t(WORDS.open)}
                      <Arrow />
                    </a>
                  </div>
                </div>
              </article>
            ))}
          </div>
          {/* Telefonda kitap aşağıda açılır; ilk hâli Eğitim'dir. */}
          <div className="spread s-cover-box" data-paper={PAPER_OF.learn}>
            <p className="pick-caption">{t(first.caption)}</p>
            <div className="spread-live" aria-hidden="true">
              <div className="s-view">
                {printOf("learn", first.id, language, false)}
                {printOf("learn", first.id, language, true)}
              </div>
            </div>
            <div className="spread-foot">
              <div className="s-names" role="group" aria-label={t(WORDS.scenes)} />
              <a className="book-open" href={link(language, BOOKS[1]!.query)}>
                {t(WORDS.open)}
                <Arrow />
              </a>
            </div>
          </div>
          <p className="pick-line">{t(WORDS.line)}</p>
          <noscript>
            <p className="pick-links">
              {t(WORDS.openAll)}:{" "}
              {BOOKS.map(({ area, name, query }, i) => (
                <span key={area}>
                  {i > 0 && "· "}
                  <a href={link(language, query)}>{t(name)}</a>
                </span>
              ))}
            </p>
          </noscript>
          <div className="pick-bar">
            <Get />
            <a className="pick-open" href={link(language)}>
              {t(WORDS.openAll)}
            </a>
          </div>
        </div>
        <div className="pick-one s-cover-box" data-paper={PAPER_OF.work} hidden>
          <div className="pick-roles" role="radiogroup" aria-label={t(WORDS.role)} hidden>
            <Role value="learn" name={WORDS.learn} query={BOOKS[1]!.query} />
            <Role value="teach" name={WORDS.teach} query={TEACH.query} />
          </div>
          <p className="pick-caption" />
          <div className="pick-bar">
            <Get />
            <a className="pick-open" href={link(language)}>
              {t(WORDS.open)}
            </a>
          </div>
          <p className="pick-note">{t(WORDS.note)}</p>
          <div className="s-names" role="group" aria-label={t(WORDS.scenes)} />
          <div className="pick-window" role="img" />
        </div>
      </div>
    </section>,
  );
  return html
    .replace(/<i data-cover="(\w+)"><\/i>/g, (_, area: CoverArea) => coverHtml(area))
    .replace(/<i data-duo="(\w+):(\w+)"><\/i>/g, (_, area: string, place: string) => duoHtml(area === "none" ? undefined : (area as MascotArea), `${place}-${area}`))
    .replace(/(<\/(?:section|article|label|h1|h2|p|button|noscript|a)>)/g, "$1\n");
}
