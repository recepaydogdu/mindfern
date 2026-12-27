// Rehber: her konuda önce Potto ile Ferni oynar, bitince ekran videosu başlar. Sayfada aynı anda tek şey hareket eder.
import { mascot } from "./maskot.js";
import { player } from "./tokat.js";
const lang = document.documentElement.lang === "tr" ? "tr" : "en", media = (q) => matchMedia(q), still = media("(prefers-reduced-motion: reduce)"), narrow = media("(max-width: 40em)"), slim = media("(max-width: 59.99em), (max-height: 34em)");
const REST = 1600, topics = [], top = document.querySelector(".top"), style = getComputedStyle(top);
// Üstte sabit duran satırın örttüğü pay: altında kalan şey görünüyor sayılmaz.
const bar = style.position === "sticky" ? Math.round(top.offsetHeight + parseFloat(style.top)) : 0, sees = { threshold: Array.from({ length: 21 }, (_, i) => i / 20), rootMargin: `-${bar}px 0px 0px` };

// Sıra: ekranın ortasındaki konu; onda görünen bir şey yoksa oynamakta olan, o da yoksa görünen ilk konu.
let now = null, asked = null, askedAt = null, focus = null;
const next = () => {
  if (document.hidden) return null;
  if (asked) { if (asked.part > .2 && askedAt === focus) return asked; asked = null; }
  if (still.matches) return null;
  const t = [focus, now?.topic, ...topics].find((t) => t && (t.scene.seen || t.film?.seen));
  if (!t || t.held) return null;
  if (t.scene.seen && !t.scene.done) return t.scene.ready ? t.scene : null;
  return t.film?.seen && !t.film.held ? t.film : null;
};
const turn = () => { const to = next(); if (to === now) return; const was = now; now = to; was?.stop(); now?.play(); };
// Ziyaretçinin düğmesi: durdurduğu şey kendiliğinden yeniden başlamaz.
const press = (item) => {
  const { topic } = item;
  if (now === item) { asked = null; item.held = true; if (item === topic.scene) topic.held = true; }
  else { topic.held = item.held = false; topic.scene.done = item !== topic.scene; asked = item; askedAt = focus; item.part = Math.max(item.part, .21); }
  turn();
};
const label = (item, on) => { const b = item.button; b.textContent = on ? b.dataset.stop : b.dataset.play; if (b.dataset.name) b.setAttribute("aria-label", `${b.textContent}: ${b.dataset.name}`); };
// Görünen pay: öğe ekrandan büyükse ekranın ne kadarını doldurduğu.
const share = (e) => (e.isIntersecting ? e.intersectionRect.height / Math.min(e.boundingClientRect.height, e.rootBounds.height) : 0);

async function load(scene, act) {
  let file; try { file = await import(`./sahne/${act.dataset.scene}.js`); } catch { scene.done = true; return turn(); }
  const { scene: draw, LENGTH, STILL, WRONG } = file, { svg } = scene; let show;
  // Az hareket istenmişse yanlış ve doğru, iki duruk kare olarak yan yana durur.
  const wrong = svg.cloneNode(false); wrong.classList.add("wrong"); wrong.setAttribute("aria-hidden", "true"); wrong.removeAttribute("role"); wrong.removeAttribute("aria-label"); svg.before(wrong);
  const build = () => {
    show?.stop(); act.classList.toggle("calm", still.matches); if (still.matches) draw(wrong, lang, narrow.matches)(WRONG); else wrong.replaceChildren();
    show = player(draw(svg, lang, narrow.matches), LENGTH, STILL, (on, over) => {
      label(scene, on); if (!over || now !== scene) return;
      const { film } = scene.topic; scene.done = true; now = null; asked = asked && !still.matches && film?.seen && !film.held ? film : null; turn();
    }); label(scene, false); if (now === scene) show.play();
  };
  scene.play = () => show.play(); scene.stop = () => show.stop(); build(); scene.ready = true; scene.button.hidden = false;
  narrow.addEventListener("change", build); still.addEventListener("change", build); turn();
}

function filmOf(topic, real) {
  const box = real.querySelector(".film"), all = [...real.querySelectorAll("video")], list = topic.section.querySelector(".steps"), steps = [...list.children], notes = [...real.querySelectorAll(".now p")];
  const film = { topic, seen: false, held: false, part: 0, button: real.querySelector(".replay") }, on = () => all.find((v) => getComputedStyle(v).display !== "none"); let video = on(), rest = 0, near = false, listPart = 0;
  for (const v of all) v.controls = false; // JavaScript yokken tarayıcının kendi çubuğu kalır.
  // Geniş ekranda yanan adım videonun yanındadır; o ekrandan çıktıysa video da durur.
  const lost = () => { const li = !slim.matches && asked !== film && steps.find((s) => s.hasAttribute("aria-current")); if (!li) return false; const r = li.getBoundingClientRect(), y = (r.top + r.bottom) / 2; return y < bar + 12 || y > innerHeight - 24; };
  // Oynayan karenin adımı işaretlenir; son karede beklerken son adım yanık kalır.
  const mark = () => {
    const i = steps.findLastIndex((li) => +li.dataset.t <= video.currentTime + .05);
    steps.forEach((li, n) => (n === i ? li.setAttribute("aria-current", "step") : li.removeAttribute("aria-current"))); notes.forEach((p, n) => p.classList.toggle("on", n === i));
    if (now === film && lost()) { film.seen = false; turn(); }
  };
  const roll = () => { const v = video; v.play().catch((e) => { if (e.name === "NotAllowedError" && now === film && v === video) { film.held = true; asked = null; turn(); } }); };
  film.play = () => { label(film, true); roll(); };
  film.stop = () => { clearTimeout(rest); video.pause(); label(film, false); };
  for (const v of all) {
    v.addEventListener("timeupdate", () => v === video && now === film && mark());
    v.addEventListener("ended", () => { if (v !== video || now !== film) return; if (still.matches) { asked = null; turn(); } else rest = setTimeout(roll, REST); });
  }
  const fetchIt = () => { if (near && !still.matches && video.preload === "none") { video.preload = "auto"; video.load(); } };
  film.dress = () => { const to = on(); if (to === video) return; const at = video.currentTime; clearTimeout(rest); video.pause(); video = to; fetchIt(); if (at) video.currentTime = at; if (now === film) roll(); };
  const look = () => { const both = slim.matches ? film.part : Math.min(film.part, listPart); film.seen = film.part >= .55 && (film.seen ? !lost() : both >= .9); turn(); };
  new IntersectionObserver((l) => { film.part = share(l.at(-1)); look(); }, sees).observe(box);
  new IntersectionObserver((l) => { listPart = share(l.at(-1)); look(); }, sees).observe(list);
  new IntersectionObserver((l, o) => { if (l.at(-1).isIntersecting) { near = true; o.disconnect(); fetchIt(); } }, { rootMargin: "500px 0px" }).observe(box);
  still.addEventListener("change", fetchIt); label(film, false); film.button.hidden = false; film.button.addEventListener("click", () => press(film));
  return film;
}

const middle = new IntersectionObserver((l) => { for (const e of l) { const t = topics.find((t) => t.section === e.target); if (e.isIntersecting) focus = t; else if (focus === t) focus = null; } turn(); }, { rootMargin: "-50% 0px -49%" });
for (const section of document.querySelectorAll(".topic:has(.act)")) {
  const real = section.querySelector(".real"), topic = { section, held: false }, scenes = [];
  for (const act of section.querySelectorAll(".act")) {
    const scene = { topic, act, svg: act.querySelector("svg"), button: act.querySelector(".replay"), seen: false, done: false, ready: false, part: 0 }; scenes.push(scene);
    scene.button.addEventListener("click", () => press(scene));
    new IntersectionObserver((l) => { scene.part = share(l.at(-1)); scene.seen = scene.part >= .55; turn(); }, sees).observe(scene.svg);
    new IntersectionObserver((l, o) => { if (l.at(-1).isIntersecting) { o.disconnect(); load(scene, act); } }, { rootMargin: "500px 0px" }).observe(act);
  }
  // Kurulumda iki sahne var: yalnız seçili sisteminki sıraya girer.
  const choose = () => { topic.scene = scenes.find((s) => getComputedStyle(s.act.parentElement).display !== "none") ?? scenes[0]; };
  choose(); for (const r of section.querySelectorAll(".os input")) r.addEventListener("change", () => { choose(); topic.held = false; asked = null; turn(); });
  topics.push(topic); if (real) topic.film = filmOf(topic, real);
  middle.observe(section);
}
document.addEventListener("visibilitychange", turn); still.addEventListener("change", turn);
const dress = () => topics.forEach((t) => t.film?.dress());
new MutationObserver(dress).observe(document.documentElement, { attributeFilter: ["data-theme"] }); media("(prefers-color-scheme: dark)").addEventListener("change", dress);

// Girişte ikisi duruk durur: Potto el sallar, Ferni onu göz ucuyla izler.
{
  const P = mascot("potto"), F = mascot("ferni"), duo = document.querySelector(".duo"); duo.append(P.el, F.el);
  P.pose({ x: 110, y: 187, turn: .25, mouth: [7, 6, 4], l: [-24, -36], r: [13, 24], rot: -4, bend: 6 }); F.pose({ x: 275, y: 187, turn: -.6, gaze: [-.9, .1], brow: 1, mouth: [6, 4, 0], l: [-13, 24], r: [2, 26] });
}

// İçindekilerde okunan konu işaretlenir.
const links = new Map([...document.querySelectorAll(".topics a")].map((a) => [a.hash.slice(1), a]));
const spy = new IntersectionObserver((list) => { for (const { isIntersecting, target } of list) if (isIntersecting) { for (const a of links.values()) a.removeAttribute("aria-current"); links.get(target.id).setAttribute("aria-current", "true"); } }, { rootMargin: "-35% 0px -60%" });
for (const id of links.keys()) spy.observe(document.getElementById(id));
