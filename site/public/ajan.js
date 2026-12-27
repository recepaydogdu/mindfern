// Gizlilik ve koşullar: gözlüklü Potto ile Ferni notların çantasını koruyarak sayfayla birlikte yürür. Yalnız süstür; bir şey saklamaz, dışarıya istek atmaz.
import { at, el, frond, leaf, mascot, mix, REST } from "./maskot.js";
const { min, max, abs, sin, cos, exp, sign, PI } = Math, clamp = (v, a, b) => min(b, max(a, v)), root = document.documentElement, tr = root.lang === "tr";
const text = document.querySelector("main .text"), foot = document.querySelector("body > footer"), still = matchMedia("(prefers-reduced-motion: reduce)");

// Sözler başlığa bağlıdır ve o bölümde yazandan fazlasını söylemez. 0: Potto, 1: Ferni.
const HELLO = tr ? "Seni değil, notlarını koruyoruz." : "Don’t mind us. We’re guarding your notes.", BYE = tr ? "Görev tamam. Okuduğun için sağ ol!" : "Mission complete. Thanks for reading!";
const LINES = tr ? {
  "Ziyaret sayacı": [1, "Yalnız toplamı görürüz, tek tek kimseyi değil."], "Google ile giriş": [0, "Gmail’ini göremeyiz. Gözlüksüz de."], "İndirme ve silme": [1, "Sil dersen sileriz. Ayrıntısı burada."], "Hakların": [0, "Sor, düzelttir, sildir. Hakkın."],
  "Notların senindir": [0, "Çanta bizde, notlar senin."], "Yedeğini al": [1, "Bir kopya da sende dursun."], "Yapma": [0, "Bunları yapma, dost kalalım."],
} : {
  "Visitor counter": [1, "We only see totals, no one in particular."], "Signing in with Google": [0, "We can’t see your Gmail. Not even without the shades."], "Downloading and deleting": [1, "You say delete, we delete. Details here."], "Your rights": [0, "Ask, correct, delete. It’s your right."],
  "Your notes are yours": [0, "We carry the case. The notes are yours."], "Keep a backup": [1, "Keep a copy yourself, too."], "Please do not": [0, "Skip these and we stay friends."],
};

const div = (cls, ...kids) => { const d = document.createElement("div"); d.className = cls; d.append(...kids); return d; };
const button = (cls, label) => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.append(label); return b; };

// Yürüdükleri yol: kaydırma, yolu altlarından geçirir. Aynı parça yan yana üç kez durur.
const TILE = 1500;
const bush = (x, s) => el("g", { transform: `translate(${x} 0) scale(${s})` }, el("path", { class: "m-leaf-2", d: [-150, -118, -90, -62, -30].map((h) => leaf(0, 2, h, 54, 27)).join("") }), el("path", { class: "m-leaf", d: [-165, -134, -104, -76, -46, -15].map((h) => leaf(0, 2, h, 38, 21)).join("") }));
const fern = (x, s) => { let l = "", t = ""; for (const [h, d] of [[-150, -50], [-118, -26], [-62, 26], [-30, 50]]) { const [a, b] = frond(0, 0, h, 66, d, 0, .85); l += a; t += b; } return el("g", { transform: `translate(${x} 0) scale(${s})` }, el("path", { class: "m-leaf-2", d: l }), el("path", { class: "m-stem", d: t })); };
const lamp = (x) => el("g", { transform: `translate(${x} 0)` }, el("circle", { class: "a-glow", cx: 26, cy: -128, r: 24 }), el("path", { class: "a-post", d: "M0 0V-128Q0-148 14-148Q26-148 26-138" }), el("circle", { class: "a-lamp", cx: 26, cy: -128, r: 9 }));
const cap = (x, s) => el("g", { transform: `translate(${x} 0) scale(${s})` }, el("path", { class: "a-stalk", d: "M-5 0Q-3-10-4-18H4Q3-10 5 0Z" }), el("path", { class: "a-cap", d: "M-17-16Q-15-34 0-34T17-16Q0-11-17-16Z" }), el("circle", { class: "a-stalk", cx: -6, cy: -24, r: 2.6 }), el("circle", { class: "a-stalk", cx: 5, cy: -27, r: 2 }));
const tile = (i) => el("g", { transform: `translate(${i * TILE} 0)` }, lamp(120), bush(300, .8), cap(430, .8), fern(600, .75), cap(740, .6), lamp(870), fern(1010, .6), bush(1190, 1), cap(1262, .9), fern(1390, .8), el("path", { class: "a-ground", d: [40, 210, 365, 505, 680, 800, 940, 1090, 1310, 1450].map((x, j) => `M${x} ${8 + j % 3 * 4}h${10 + j % 4 * 9}`).join("") }));
const road = el("g", {}, tile(0), tile(1), tile(2));

const bag = el("g", {}, el("path", { class: "a-grip", d: "M-8 3V-3H8V3" }), el("rect", { class: "a-case", x: -24, y: 3, width: 48, height: 33, rx: 5 }), el("path", { class: "a-case-2", d: "M-24 8A5 5 0 0 1-19 3H19A5 5 0 0 1 24 8V16H-24Z" }), el("rect", { class: "a-lock", x: -6, y: 11, width: 12, height: 11, rx: 2.5 }), el("circle", { class: "a-key", cx: 0, cy: 16.5, r: 2 }));
const note = el("g", { visibility: "hidden" }, el("path", { class: "a-note", d: "M-12-15H7L12-10V15H-12Z" }), el("path", { class: "a-rule", d: "M-7-6H5M-7 0H7M-7 6H2" }));
const sweat = el("path", { class: "s-drop", d: "M0-7C4-1 5 1 5 3A5 5 0 0 1-5 3C-5 1-4-1 0-7Z", visibility: "hidden" });
const make = (kind) => { const m = mascot(kind, { shades: true }), g = el("g", {}, m.el); return { m, g, x: 0, v: 0, step: 0, now: { ...REST, lw: [0, 0, 0], rw: [0, 0, 0] } }; };
const P = make("potto"), F = make("ferni"); P.g.prepend(bag); P.g.append(sweat);
const ground = el("path", { class: "a-ground" }), cast = el("g", {}, F.g, P.g, note), front = bush(0, 1.15), svg = el("svg", {}, road, ground, cast, front);
const board = div("ajan-sign"), world = div("ajan-world", svg, board), say = div("ajan-say"), art = div("ajan-art", world, say); art.setAttribute("aria-hidden", "true");
const hide = button("ajan-hide", el("svg", { viewBox: "0 0 18 18", "aria-hidden": "true" }, el("path", { d: "M3 3L15 15M15 3L3 15" }))), label = document.createElement("span"); label.textContent = tr ? "Ajanları gizle" : "Hide the agents"; hide.append(label);
const stage = div("ajan", art, hide), back = button("ajan-back", tr ? "Ajanları geri çağır" : "Bring the agents back"); back.hidden = true;

let W = 0, H = 0, S = 1, strip = false, seen = false, gone = false, cx = 0, base = 0, far = 1, footTop = 0, heads = [], signs = [], spread = 60;
let goal = 0, w = 0, wv = 0, face = 1, rest = 0, moved = false, act = 0, id = 0, last = 0, nap = 0, slipped = 0, fresh = true;
const PACE = .5; // bir piksel kaydırmada yolun kaç piksel geçtiği

function layout() {
  const box = text.getBoundingClientRect(), high = innerHeight, room = root.clientWidth - 14 - (box.right + 26); strip = room < 190;
  seen = !gone && high >= (strip ? 420 : 500); stage.classList.toggle("on", seen); stage.classList.toggle("strip", strip); root.classList.toggle("has-strip", seen && strip); if (!seen) return;
  far = max(1, root.scrollHeight - high); footTop = foot.getBoundingClientRect().top + scrollY;
  if (strip) { W = root.clientWidth; H = 66; S = .33; cx = 70; base = H - 8; spread = 25; stage.style.left = stage.style.width = ""; stage.style.bottom = "0px"; }
  else { W = min(room, 520); S = clamp(W / 430, .56, .82); H = 200 * S + 120; cx = W / 2; base = H - 44; spread = 62 * S; stage.style.left = `${root.clientWidth - 14 - room + (room - W) / 2}px`; stage.style.width = `${W}px`; stage.style.bottom = innerWidth < 900 ? "84px" : "100px"; }
  stage.style.height = `${H}px`; ground.setAttribute("d", `M0 ${base}H${W}`);
  heads = [...text.querySelectorAll("h1, h2, h3")].map((h) => ({ name: h.textContent.trim(), big: h.tagName !== "H3", top: h.getBoundingClientRect().top + scrollY }));
  // Tabelalar üst üste binmesin: arası dar olan başlık atlanır.
  signs = []; for (const h of heads) { const x = max(0, h.top - high * .4) * PACE; if (h.big && x <= far * PACE && (!signs.length || x - signs.at(-1).x > W * .75)) signs.push({ x, name: h.name }); }
  const wide = clamp(W * .46, 104, 190), tall = 92 * S; board.style.width = `${wide}px`; board.style.height = `${tall}px`; board.style.top = `${base - tall - 14 * S}px`; board.style.setProperty("--post", `${14 * S}px`); board.style.fontSize = `${W < 300 ? 13 : 16}px`; board.half = wide / 2;
  goal = scrollY * PACE; if (fresh) { w = goal; P.x = w - spread; F.x = w + spread; fresh = false; }
}

// Baloncuk
let told = new Set(), quiet = 0, who = 0;
function speak(k, line, ms) { who = k; say.textContent = line; place(); say.classList.add("on"); clearTimeout(quiet); if (ms) quiet = setTimeout(() => say.classList.remove("on"), ms); }
function place() {
  if (strip) { say.style.left = `${cx + 64}px`; say.style.bottom = ""; return; }
  const x = cx + (who ? F : P).x - w, half = say.offsetWidth / 2, left = clamp(x - half, 0, W - 2 * half); say.style.left = `${left}px`; say.style.bottom = `${44 + 196 * S}px`; say.style.setProperty("--tail", `${clamp(x - left, 18, 2 * half - 18)}px`);
}
const ended = () => scrollY >= far - 6 && far > 40;
function talk() {
  const y = scrollY; if (y < 30) { if (!told.has(HELLO)) { told.add(HELLO); speak(0, HELLO, 0); } return; }
  if (ended()) { if (!told.has(BYE)) { told.add(BYE); speak(1, BYE, 6000); } return; }
  const h = heads.findLast((q) => q.top < y + innerHeight * .5), line = h && LINES[h.name]; if (line && h.top > y - 40 && !told.has(h.name)) { told.add(h.name); speak(line[0], line[1], 5200); }
}

/** İkisinin duruşu: o anki hâle göre hedef; aradaki geçişi yay değil yumuşatma yapar. */
function pose(A, k, dt, target) {
  const u = dt ? 1 - exp(-13 * dt) : 1, n = A.now; for (const q in REST) { const t = target[q] ?? (q === "lw" || q === "rw" ? [n[q][0], n[q][1], 0] : REST[q]); n[q] = Array.isArray(t) ? t.map((v, i) => mix(n[q][i], v, u)) : mix(n[q], t, u); }
  // Bırakılan el, son hedefinden kendi yerine döner.
  n.step = A.step; n.glint = target.glint ?? 0; A.m.pose(n); A.g.setAttribute("transform", `translate(${(cx + A.x - w).toFixed(1)} ${(base - (target.hop ?? 0) * S).toFixed(1)}) scale(${S.toFixed(3)})`);
}
const nearSign = () => { let s = null; for (const q of signs) if (!s || abs(q.x - w) < abs(s.x - w)) s = q; return s; };

function draw(dt) {
  const s = nearSign(), hiding = !still.matches && s && abs(s.x - goal) < (strip ? 26 : W * .2), run = clamp((max(abs(P.v), abs(F.v)) - 230) / 160, 0, 1), t = rest;
  const z = strip ? .4 : 1, long = TILE * z; road.setAttribute("transform", `translate(${(-(((w - cx) % long + long) % long)).toFixed(1)} ${base}) scale(${z})`); road.style.display = still.matches ? "none" : "";
  const sx = s ? cx + s.x - w : -999, on = !still.matches && s && abs(sx - W / 2) < W / 2 + 120;
  board.style.visibility = on && !strip ? "visible" : "hidden"; if (on && !strip) { if (board.textContent !== s.name) board.textContent = s.name; board.style.transform = `translateX(${(sx - board.half).toFixed(1)}px)`; }
  front.setAttribute("visibility", on && strip ? "visible" : "hidden"); front.setAttribute("transform", `translate(${sx.toFixed(1)} ${base + 1}) scale(.5)`);

  const T = moved ? t : 9 + t, froze = moved && t > 0 && t < .55, idle = rest > 0 && !froze, end = ended() && idle, solo = idle && !hiding && !end, a = idle ? T - (moved ? .55 : 9) : 0;
  const trick = solo && act % 2 === 1 && !moved; // Çantadan kaçan not
  for (const [k, A] of [[0, P], [1, F]]) {
    const v = A.v, going = abs(v) > 7, d = going ? sign(v) : face, side = k ? 1 : -1, wk = clamp(abs(v) / 34, 0, 1), beat = sin(A.step), fast = clamp((abs(v) - 210) / 150, 0, 1);
    let q;
    if (still.matches) q = side < 0 ? { turn: -.7, rot: 2, rw: [44, -48, 1], mouth: [5, 2, 0], tilt: -.6, l: [-12, 25] } : { turn: .7, rot: -2, mouth: [5, 2, 0], tilt: -.6, l: [-6, 4], r: [2, 2] };
    else if (going || rest === 0) // Parmak ucunda; hızlanınca koşu
      q = { turn: d * .85, rot: d * mix(7, 19, fast) * wk, squash: mix(-.03 + .05 * cos(2 * A.step), .06 * cos(2 * A.step), fast), hop: abs(beat) * mix(3, 9, fast) * wk, walk: mix(1.25, 2.1, fast) * wk, bend: -d * mix(8, 30, fast) * wk + beat * 5, tilt: -1, brow: fast * .8,
        l: k ? [mix(d * 13 - 4, -10 - beat * 16, fast), mix(-1 + beat * 7, 2, fast)] : [-14 - d * fast * 16, mix(23, 5, fast)], r: [mix(d * 13 + 4, 10 + beat * 16, fast), mix(-1 - beat * 7, 2, fast)],
        slip: fast * (k ? .35 : .95), open: 1 + fast * .3, gaze: [d * .8, 0], mouth: fast > .4 ? [5, 3, 8] : [4, 0, 0] };
    else if (froze) // Durduk: bir ayak havada, donup kalırlar
      q = { turn: k ? .15 : -.15, rot: face * 5, squash: -.04, walk: 1.25, brow: 1, l: [-13, k ? -8 : 20], r: [13, -8], mouth: [2.5, 2, 3], slip: slipped * (k ? .3 : .9), open: 1.2, bend: face * 10 };
    else if (end) // Sayfanın sonu: selam
      q = { turn: side * -.12, rot: 0, rw: [k ? 33 : 25, k ? -70 : -61, at([[0, 0], [.25, 1], [2, 1], [2.35, 0]], a - k * .12)], l: [-10, 25], happy: 0, mouth: [6, 6, a > .3 ? 3 : 0], glint: clamp((a - .7 - k * .12) / .6, 0, 1), squash: at([[0, 0], [.12, -.07], [.35, 0]], a) };
    else if (hiding) { // Tabelanın iki yanından bir bakıp saklanırlar
      const b = a - k * .55, out = at([[0, 0], [.35, 0], [.7, 1, "back"], [1.6, 1], [1.8, .25], [2.4, .25], [2.7, 1, "back"]], b);
      q = { x: (sx + side * mix(0, strip ? 30 : board.half + 12, out) - (cx + A.x - w)) / S, rot: side * 17 * out, turn: side * mix(.1, .75, out) * (b > 2.6 ? .1 : 1), bend: side * 12 * out, brow: out, l: [-13, 20], r: [13, 20], mouth: [3.5, 1, 0], glint: clamp((b - 2.9) / .6, 0, 1) };
    } else if (k === 0) { // Sırt sırta: Potto gözlüğünü düzeltir, çanta elinde
      const push = trick ? 0 : at([[0, 0], [.3, 0], [.55, 1], [1.15, 1], [1.45, 0]], a);
      q = { turn: trick ? at([[0, -.7], [.5, -.7], [.75, .8], [2.2, .8], [2.5, -.7]], a) : -.7, rot: 3, l: [-13, 25], rw: [15, -45 + (1 - push) * 5, push], slip: slipped * (1 - clamp((a - .55) / .3, 0, 1)), glint: trick ? 0 : clamp((a - 1) / .55, 0, 1), mouth: trick && a > .6 && a < 1.7 ? [4, 2, 7] : [5, 2.5, 0], tilt: -.7, brow: trick && a > .6 && a < 1.9 ? 1 : 0, bend: sin(a * 2.2) * 4, squash: trick ? 0 : at([[0, 0], [.55, 0], [.7, .04], [.9, 0]], a) };
    } else { // Ferni kulaklığını dinler, çevreyi süzer; not kaçarsa yakalar
      const ear = trick ? 0 : at([[0, 0], [1.1, 0], [1.35, 1], [2.5, 1], [2.8, 0]], a), grab = trick ? at([[0, 0], [.8, 0], [1.1, 1, "out"], [2.05, 1], [2.3, 0]], a) : 0;
      q = { turn: trick ? at([[0, .7], [.7, .7], [.95, -.8], [2.2, -.8], [2.5, .7]], a) : at([[0, .7], [1.5, .7], [1.8, .2], [2.2, .95], [2.8, .7]], a), rot: trick ? -8 * grab - 3 * (1 - grab) : -3, l: [-13, 22], lw: trick ? [(spot[0] - F.x + w - cx) / S, (spot[1] - base) / S, grab] : [-50, -58, ear], r: [13, 22], glint: clamp((a - (trick ? 2.3 : 2.4)) / .55, 0, 1), mouth: [5, 1.5, 0], tilt: -.8, bend: sin(a * 2.2 + 1) * 4 };
    }
    if (trick && k === 0) noteAt(a); pose(A, k, dt, q);
  }
  if (!trick) note.setAttribute("visibility", "hidden");
  // Çanta Potto'nun elinde sallanır; koşarken arkasından uçar.
  const hand = P.m.pose.hand.l, swing = clamp(P.v * .22, -78, 78) + (abs(P.v) > 7 ? sin(P.step * 2) * 6 : 0); bag.setAttribute("transform", `translate(${hand[0].toFixed(1)} ${hand[1].toFixed(1)}) rotate(${(still.matches ? 0 : swing).toFixed(1)}) scale(.92)`);
  const wet = run > .5 || (moved && slipped > .5 && rest > 0 && rest < 1.4); sweat.setAttribute("visibility", wet ? "visible" : "hidden"); sweat.setAttribute("transform", `translate(${-44 * face} ${-92 + (last / 45 % 14)}) rotate(${-face * 20})`);
  if (say.classList.contains("on") && !strip) place();
}
// Not çantadan süzülür, Ferni havada yakalar, çantaya geri koyar.
let spot = [0, 0];
function noteAt(a) {
  const bx = cx + P.x - w - 42 * S, by = base - 30 * S, mx = cx + (P.x + F.x) / 2 - w - 4 * S, my = base - 118 * S, u = at([[0, 0], [.2, 0], [1.05, 1, "out"], [1.35, 1], [2, 0]], a);
  spot = [mix(bx, mx, u), mix(by, my, u) - sin(u * PI) * 34 * S]; note.setAttribute("visibility", a > .15 && a < 2 ? "visible" : "hidden"); note.setAttribute("transform", `translate(${spot[0].toFixed(1)} ${spot[1].toFixed(1)}) rotate(${(sin(a * 7) * 16 * (a < 1.1 ? 1 : .2)).toFixed(1)}) scale(${S.toFixed(3)})`);
}

const LONG = () => (nearSign() && abs(nearSign().x - goal) < W * .2 ? 4.6 : 3.6);
function tick(now) {
  const dt = clamp((now - last) / 1000, .001, .05), old = w; last = now; w = mix(w, goal, 1 - exp(-14 * dt)); wv = (w - old) / dt; if (abs(goal - w) < .3) w = goal;
  if (abs(wv) > 12) face = sign(wv);
  let there = w === goal;
  for (const [k, A] of [[0, P], [1, F]]) {
    const want = w + (k ? spread : -spread), gap = want - A.x, lead = (k === 1) === (face > 0) ? 1 : .82, top = 560 * lead, before = A.x;
    A.x += clamp(gap * 4.6 * lead, -top, top) * dt; if (abs(want - A.x) < .6) A.x = want; const ran = A.x - before;
    // Çok geride kalan, sahnenin kenarında koşmayı sürdürür.
    const room = strip ? [12, 60] : [cx - 165 * S, cx - 165 * S]; A.x = clamp(A.x, want - room[0], want + room[1]);
    A.v = mix(A.v, ran / dt, 1 - exp(-16 * dt)); A.step -= ran / S / 8.4; if (A.x !== want || abs(A.v) > 6) there = false;
  }
  if (max(abs(P.v), abs(F.v)) > 380) slipped = 1;
  if (there) { if (!rest) { rest = .001; talk(); } else rest += dt; } else { if (rest) { rest = 0; moved = true; act = 0; } if (abs(wv) < 330) talk(); }
  draw(dt);
  if (rest > LONG()) { id = 0; moved = false; slipped = 0; if (act < 3) nap = setTimeout(() => { act++; rest = .001; start(); }, 4200); } else id = requestAnimationFrame(tick);
}
function start() { if (id || !seen || still.matches) return; clearTimeout(nap); last = performance.now() - 16; id = requestAnimationFrame(tick); }

function scrolled() {
  if (!seen) return; const lift = max(0, innerHeight - (footTop - scrollY)); stage.style.transform = lift ? `translateY(${-lift}px)` : "";
  if (still.matches) return; const next = clamp(scrollY, 0, far) * PACE; if (abs(next - goal) < .3) return; goal = next; if (scrollY > 60 && say.textContent === HELLO && !quiet) quiet = setTimeout(() => say.classList.remove("on"), 1600);
  if (!id) { clearTimeout(nap); rest = 0; moved = true; act = 0; } start();
}
function settle() {
  layout(); if (!seen) { cancelAnimationFrame(id); id = 0; clearTimeout(nap); return; }
  scrolled(); if (still.matches) { cancelAnimationFrame(id); id = 0; clearTimeout(nap); P.x = -spread * .82; F.x = spread * .82; w = 0; draw(0); speak(0, HELLO, 0); } else start();
}
hide.addEventListener("click", () => { gone = true; back.hidden = false; settle(); });
back.addEventListener("click", () => { gone = false; fresh = true; rest = act = 0; moved = false; told.delete(HELLO); back.hidden = true; settle(); hide.focus({ preventScroll: true }); });
document.body.append(stage); foot.querySelector(".wide").append(back);
addEventListener("scroll", scrolled, { passive: true }); still.addEventListener("change", () => { fresh = true; settle(); });
new ResizeObserver(settle).observe(document.body); addEventListener("resize", settle);
