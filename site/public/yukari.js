// Başa dönme düğmesi: saksıda Potto'nun kıvrık filizi. Sayfada indikçe halka dolar, filiz uzar, çevresinde Ferni'ninki gibi eğrelti dalları açar.
import { el, frond, leaf, mix, ribbon, stalk } from "./maskot.js";
const root = document.documentElement, tr = root.lang === "tr", foot = document.querySelector("body > footer"), TOP = -78;
const grown = (u, from, over) => { const k = Math.min(1, Math.max(0, (u - from) / over)); return 1 - (1 - k) ** 2; };
const path = (cls, d = "") => el("path", { class: cls, d });

const back = path("up-far"), backStem = path("up-stem"), side = path("up-near"), sideStem = path("up-stem"), pair = path("up-far"), shoot = path("up-stem");
const ring = el("circle", { class: "up-ring", cx: 32, cy: 32, r: 29, pathLength: 1, transform: "rotate(90 32 32)" });
// Saksı ve filiz maskotların ölçüsüyle çizilir, düğmeye küçültülür.
const plant = el("g", { class: "up-plant" }, back, backStem, side, sideStem, pair, shoot);
const pot = el("g", {}, path("up-clay", "M-35-74H35L28.500-27A9 9 0 0 1 19.500-19H-19.500A9 9 0 0 1-28.500-27Z"), path("up-rim", "M-37-84H37A5 5 0 0 1 42-79V-74A5 5 0 0 1 37-69H-37A5 5 0 0 1-42-74V-79A5 5 0 0 1-37-84Z"), path("up-arrow", "M-12-38L0-51L12-38"));
const b = el("svg", { viewBox: "0 0 64 64", "aria-hidden": "true" }, el("circle", { class: "up-track", cx: 32, cy: 32, r: 29 }), ring, el("g", { transform: "translate(32 61.5) scale(.29)" }, plant, pot));
const button = document.createElement("button");
button.type = "button"; button.className = "up"; button.title = tr ? "Başa dön" : "Back to top"; button.setAttribute("aria-label", button.title); button.append(b);

/** Dallar: [saksıdaki yeri, yönü, boyu, sarkması, yaprak boyu, ne zaman çıktığı]. */
const SIDE = [[-13, -128, 66, -40, .9, .2], [13, -52, 66, 40, .9, .3], [-20, -146, 74, -62, 1, .5], [20, -34, 74, 62, 1, .58]], BACK = [[-9, -114, 108, -34, 1.05, .66], [9, -66, 108, 34, 1.05, .72]];
function draw(u) {
  const put = (list, leaves, stems) => { let l = "", s = ""; for (const [x, h, len, droop, z, from] of list) { const k = grown(u, from, .28); if (k < .03) continue; const [q, w] = frond(x, TOP, h, len * k, droop * k, 0, z * k); l += q; s += w; } leaves.setAttribute("d", l); stems.setAttribute("d", s); };
  put(BACK, back, backStem); put(SIDE, side, sideStem);
  const s = stalk(0, TOP, -84, mix(84, 196, u), 34, (q) => (q < .3 ? 60 : -(150 + 1080 * (q - .3))), 0), z = mix(23, 36, u);
  shoot.setAttribute("d", ribbon(s, mix(7.5, 9, u), mix(5.5, 6.5, u)));
  pair.setAttribute("d", [[5, -62], [9, 58]].map(([i, t]) => leaf(s[i][0], s[i][1], s[i][2] + t, z, z * .66 * Math.sign(t))).join(""));
}

let waiting = false, last = -1;
function look() {
  waiting = false; const far = root.scrollHeight - innerHeight, shown = scrollY > innerHeight * .8, u = far > 0 ? Math.min(1, Math.round(scrollY / far * 200) / 200) : 0;
  button.classList.toggle("shown", shown); if (!shown) button.classList.remove("go");
  if (u !== last) { last = u; ring.style.strokeDashoffset = 1 - u; draw(u); }
  // Sayfa altındaki bağlantıların üstüne gelmesin: o bölüm görününce düğme kenarına oturur.
  button.style.setProperty("--lift", `${Math.max(0, Math.round(innerHeight - foot.getBoundingClientRect().top))}px`);
}
const soon = () => { if (!waiting) { waiting = true; requestAnimationFrame(look); } };
button.addEventListener("click", (e) => {
  button.classList.add("go"); scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  if (!e.detail) document.querySelector(".brand")?.focus({ preventScroll: true }); // Klavyeyle basılınca odak da başa gelir.
});
for (const stop of ["wheel", "touchstart"]) addEventListener(stop, () => button.classList.remove("go"), { passive: true });
addEventListener("scroll", soon, { passive: true }); addEventListener("resize", soon);
document.body.append(button); look();
