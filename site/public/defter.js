// Defter: yazı satırından gelen ışık varınca açılır ve dolar; dokununca içinden bir sürpriz çıkar. Yazılan yalnız bu sayfada durur.
import { el, mix } from "./maskot.js";
import { smooth, tube, wander } from "./kok.js";
import { surprises, DOODLES } from "./surpriz.js";
const { min, max, sin, cos, exp, PI } = Math, clamp = (v, a = 0, b = 1) => min(b, max(a, v)), ease = (u) => u * u * (3 - 2 * u), back = (u) => 1 + 2.7 * (u - 1) ** 3 + 1.7 * (u - 1) ** 2, n1 = (v) => v.toFixed(2);
const HINGE = 238, LINE = 22, LIFE = 3.4, TR = document.documentElement.lang === "tr";

export function notebook(plant, big, calm) {
  const stop = (o, c, a = 1) => el("stop", { offset: o, "stop-color": c, "stop-opacity": a }), pen = (cls, d) => el("path", { class: cls, d, pathLength: 1, "stroke-dasharray": "1 2", "stroke-dashoffset": 1 }), draw1 = (e, u) => { e.setAttribute("stroke-dashoffset", n1(1 - u)); e.setAttribute("visibility", u > .01 ? "inherit" : "hidden"); };
  const defs = el("defs", {}, el("radialGradient", { id: "d-glow" }, stop(0, "#fff3b8"), stop(.35, "#ffd25e", .75), stop(1, "#ffc940", 0)), el("linearGradient", { id: "d-fold" }, stop(0, "#7a551e", .38), stop(.22, "#7a551e", .08), stop(1, "#7a551e", 0)), el("radialGradient", { id: "d-wash" }, stop(0, "#9fd8a4", .6), stop(.7, "#b9e3b0", .32), stop(1, "#b9e3b0", 0)), el("radialGradient", { id: "d-wash-2" }, stop(0, "#ffd27a", .6), stop(1, "#ffd27a", 0)));
  const glow = el("ellipse", { cx: 312, cy: 690, rx: 290, ry: 146, fill: "url(#d-glow)" });
  const rules = (a, b) => { let d = ""; for (let y = 646; y < 790; y += LINE) d += `M${a} ${y}H${b}`; return el("path", { class: "d-rule", d }); };
  // Sağ sayfa: tarih, söz, altını çizen kalem, küçük bir çizim
  const date = el("text", { class: "d-hand d-date", x: 376, y: 614, "text-anchor": "end" }, new Date().toLocaleDateString(TR ? "tr" : "en", { day: "numeric", month: "long" })), under = pen("d-pen d-under", ""), doodle = pen("d-pen", DOODLES[0]), wash2 = el("ellipse", { cx: 346, cy: 762, rx: 40, ry: 30, fill: "url(#d-wash-2)" });
  const base = el("g", {}, el("rect", { x: 236, y: 592, width: 165, height: 212, rx: 6, class: "d-cover-2" }), el("path", { class: "d-page-2", d: "M238 592H393Q398 592 398 597V797Q398 801 393 801H238Z" }), el("path", { class: "d-page", d: "M238 590H386Q390 590 390 594V793Q390 797 386 797H238Z" }), rules(256, 380), wash2, date, under, el("g", { transform: "translate(346 766) scale(.92)" }, doodle), el("rect", { x: 238, y: 590, width: 90, height: 207, fill: "url(#d-fold)" }));
  const front = el("image", { x: 233, y: 588, width: 154, height: 210 }), inside = el("g", {}, el("rect", { x: HINGE - 2, y: 588, width: 152, height: 210, rx: 6, class: "d-cover" }), el("rect", { x: HINGE, y: 594, width: 144, height: 198, rx: 3, class: "d-lining" })), cover = el("g", {}, front, inside);
  // Sol sayfa: yazdıkça yaprak yaprak büyüyen eğrelti
  const spine = smooth([[306, 780], [312, 736], [322, 690], [316, 646], [300, 616]], 10), sprigs = [], stalk = pen("d-pen d-stalk", `M${spine.map((q) => q.map((v) => v.toFixed(1)).join(" ")).join("L")}`);
  for (let i = 5; i < spine.length - 1; i += 2.6) { const q = spine[Math.floor(i)], z = spine[Math.floor(i) + 1] ?? q, h = Math.atan2(z[1] - q[1], z[0] - q[0]) * 180 / PI, u = i / spine.length, L = 46 * (u < .3 ? .7 + u : 1.12 - u * .98); for (const s of [-1, 1]) { const g = el("g", {}, el("path", { class: `d-leaf d-leaf-${(sprigs.length * 7) % 3}`, d: `M0 0Q${n1(L * .34)} ${n1(-L * .2)} ${n1(L)} 0Q${n1(L * .34)} ${n1(L * .2)} 0 0Z` }), el("path", { class: "d-vein", d: `M2 0H${n1(L * .8)}` })); sprigs.push([g, q, h + s * (62 - 18 * u), u]); } }
  const curl = pen("d-pen d-stalk", "M300 616Q292 602 303 599Q312 599 310 607Q307 612 303 608"), wash = el("ellipse", { cx: 312, cy: 690, rx: 62, ry: 92, fill: "url(#d-wash)" }), blooms = [[262, 640, "s-coral"], [366, 742, "s-coral"], [272, 752, "s-gold"], [356, 624, "s-gold"]].map(([x, y, c]) => [el("path", { class: c, d: [0, 72, 144, 216, 288].map((a) => { const t = a * PI / 180, X = cos(t) * 5, Y = sin(t) * 5; return `M${n1(X + 3.6)} ${n1(Y)}A3.6 3.6 0 1 1 ${n1(X - 3.6)} ${n1(Y)}A3.6 3.6 0 1 1 ${n1(X + 3.6)} ${n1(Y)}Z`; }).join("") }), x, y]);
  // Sol sayfa çevrilince ayna olur; içi ters çizilir ki yazı düz okunsun.
  const art = el("g", { transform: "translate(620 0) scale(-1 1)" }, wash, stalk, curl, ...sprigs.map((q) => q[0]), ...blooms.map((q) => q[0]), el("text", { class: "d-hand d-name", x: 250, y: 788 }, TR ? "yeni filiz" : "a new sprout"));
  const name = art.lastChild, leaf = el("g", {}, el("path", { class: "d-page", d: "M238 591H378Q382 591 382 595V792Q382 796 378 796H238Z" }), art, el("rect", { x: 238, y: 591, width: 90, height: 205, fill: "url(#d-fold)" }));
  const tips = [[[[403, 634], [390, 640], [380, 654], [382, 670], [372, 684]], 8], [[[403, 652], [392, 656], [386, 668]], 4], [[[403, 776], [390, 782], [380, 779]], 4], [[[93, 706], [108, 704], [120, 716], [128, 728]], 8], [[[93, 722], [104, 728], [108, 740]], 4], [[[93, 618], [108, 624], [114, 638]], 6]].map(([p, w], i) => [wander(smooth(p), 2.5, i + 2), w]), grip = el("path", { class: "k-body" });
  const sparks = Array.from({ length: 9 }, (_, i) => el("path", { class: "d-spark", d: "M0-7Q1-1 7 0Q1 1 0 7Q-1 1-7 0Q-1-1 0-7Z", "data-a": -160 + i * 17.5 })), book = el("g", {}, base, leaf, cover, grip);
  const gifts = surprises(TR), gift = el("g", {}), slip = el("path", { class: "d-slip" }), say = el("text", { class: "d-hand d-say", "text-anchor": "middle" }), label = el("g", {}, slip, say), pop = el("g", { visibility: "hidden" }, gift, label);
  const svg = el("svg", { viewBox: "0 -14 620 844", class: "live defter", "aria-hidden": "true", visibility: "hidden" }, defs, glow, book, ...sparks, pop);
  const page = document.createElement("p"), ink = document.createElement("span"), rest = document.createElement("span"); page.className = "written"; page.hidden = true; page.setAttribute("aria-hidden", "true"); rest.className = "later"; page.append(ink, rest);
  const poke = document.createElement("button"); poke.type = "button"; poke.className = "poke"; poke.textContent = TR ? "Deftere dokun" : "Tap the notebook"; plant.append(svg, page, poke);
  let hit = 0, o = 0, open = 0, peek = 0, over = 0, fill = 0, words = "", shown = 0, id = 0, last = 0, turnOf = -1, age = LIFE, from = 0, timer = 0, ready = false;

  const goal = () => (open ? 1 : max(peek, over, age < LIFE - .7 ? .32 : 0)), full = () => (open ? min(1, .4 + [...words].length / 30) : 0);
  const turn = (g, a) => g.setAttribute("transform", `matrix(${n1(cos(a))} ${n1(-sin(a) * .2)} 0 1 ${n1(HINGE - HINGE * cos(a))} ${n1(HINGE * sin(a) * .2)})`);
  function draw() {
    const wide = big.matches, k = plant.clientWidth / 620, e = ease(o), s = mix(1.08, wide ? 1.24 : 1.36, e), cx = 312 + mix(0, wide ? 34 : 46, e), cy = mix(690, wide ? 683 : 672, e), rot = mix(-5, -3, e), popping = age < LIFE, live = ready || o > .5;
    svg.setAttribute("visibility", o > .001 || popping ? "visible" : "hidden"); page.hidden = o < .55 || !words; book.setAttribute("visibility", o > .001 && live ? "inherit" : "hidden");
    book.setAttribute("transform", `translate(${n1(cx)} ${n1(cy)}) rotate(${n1(rot)}) scale(${n1(s)}) translate(-312 -690)`);
    const a = ease(clamp(o / .82)) * PI * .965, b = ease(clamp((o - .3) / .7)) * PI * .95, flat = cos(a) < 0; turn(cover, a); turn(leaf, b); front.setAttribute("visibility", flat ? "hidden" : "inherit"); inside.setAttribute("visibility", flat ? "inherit" : "hidden");
    if (flat !== (leaf.previousSibling === cover)) flat ? cover.after(leaf) : leaf.after(cover);
    glow.setAttribute("opacity", n1(clamp(sin(o * PI) * .95 + o * .42 + hit * .5))); glow.setAttribute("cx", n1(cx - 30 * e));
    const g = clamp((o - .72) / .28); grip.setAttribute("d", g ? tips.map(([l, w], i) => tube(l, w, w * .22, { u: g, tip: 6, seed: i })).join("") : "");
    sparks.forEach((q, i) => { const u = open || o > .4 ? clamp((o - .4) / .6) : 0, t = +q.dataset.a * PI / 180, r = 60 + (150 + (i % 3) * 34) * (1 - (1 - u) ** 2); q.setAttribute("transform", `translate(${n1(cx - 20 + cos(t) * r * 1.15)} ${n1(cy - 40 + sin(t) * r * .8)}) scale(${n1(sin(u * PI) * (1 + (i % 3) * .3) + .001)})`); });
    if (!page.hidden) { const r = rot * PI / 180, X = 319 - 312, Y = 627 - 690, w = 124 * s * k, n = [...words].length; Object.assign(page.style, { left: `${(cx + (X * cos(r) - Y * sin(r)) * s) * k}px`, top: `${(cy + 14 + (X * sin(r) + Y * cos(r)) * s) * k}px`, width: `${w}px`, height: `${LINE * 7.4 * s * k}px`, fontSize: `${LINE * s * k * (n > 52 ? .86 : .98)}px`, lineHeight: `${LINE * s * k}px`, transform: `translateX(-50%) rotate(${rot}deg)`, opacity: clamp((o - .7) / .2) }); }
    // Dolan sayfalar
    const F = fill; draw1(stalk, clamp(F * 1.25)); draw1(curl, clamp((F - .78) / .12)); wash.setAttribute("opacity", n1(ease(clamp(F * 1.4)))); name.setAttribute("opacity", n1(clamp((F - .3) / .15)));
    for (const [q, [x, y], h, u] of sprigs) q.setAttribute("transform", `translate(${n1(x)} ${n1(y)}) rotate(${n1(h)}) scale(${n1(max(.001, back(clamp((F * 1.25 - u) / .16))))})`);
    blooms.forEach(([q, x, y], i) => q.setAttribute("transform", `translate(${x} ${y}) scale(${n1(max(.001, back(clamp((F - .5 - i * .1) / .12))))})`));
    const all = [...words].length, done = all ? clamp((shown - all + 1)) : 0, rows = done ? rowsOf() : 0; date.setAttribute("opacity", n1(clamp((F - .05) / .15)));
    if (rows) under.setAttribute("d", `M258 ${633 + rows * LINE}Q286 ${628 + rows * LINE} 306 ${633 + rows * LINE}T352 ${631 + rows * LINE}`); draw1(under, rows && rows < 6 ? clamp(after / .5) : 0); const roomy = rows && rows < 5; draw1(doodle, roomy ? clamp((after - .4) / 1.1) : 0); wash2.setAttribute("opacity", roomy ? n1(clamp((after - .4) / .8)) : 0);
    // Sürpriz: defterden fırlar, havada durup sözünü söyler, geri girer ya da uçup gider
    pop.setAttribute("visibility", popping ? "visible" : "hidden");
    if (popping) { const G = gifts[turnOf], t = calm.matches ? 1.4 : age, up = back(clamp(t / .5)), off = ease(clamp((t - LIFE + .7) / .65)), hx = cx + (open ? 0 : 26), hy = 566 + sin(t * 3) * 5, x = mix(cx + 10, hx, up) + (G.away ? G.away[0] * off : 0), y = mix(from, hy, up) + (G.away ? G.away[1] * off * off : (from - hy) * off), z = max(.01, clamp(t / .3) * (G.away ? 1 - off * .7 : 1 - off)) * (wide ? .95 : 1.25); gift.setAttribute("transform", `translate(${n1(x)} ${n1(y)}) rotate(${n1((1 - up) * -40 + sin(t * 4) * 4 * exp(-t * .5))}) scale(${n1(z)})`); G.at?.(t);
      const v = back(clamp((t - .55) / .3)) * (1 - clamp((t - LIFE + .75) / .2)); label.setAttribute("transform", `translate(${n1(hx)} ${n1(hy + 88)}) rotate(-3) scale(${n1(max(.001, v) * (wide ? 1 : 1.3))})`); }
  }
  // Yazının kaç satır tuttuğu: her satır bir kutudur.
  const rowsOf = () => { return max(1, min(7, ink.getClientRects().length)); };
  const write = () => { const c = [...words], i = Math.floor(shown); ink.textContent = c.slice(0, i).join(""); rest.textContent = c.slice(i).join(""); };
  let after = 0;
  const tick = (now) => {
    const dt = max(0, min(.05, (now - last) / 1000)), all = [...words].length; last = now; age = min(LIFE, age + dt); const g = goal(), f = o > .8 ? full() : open ? fill : 0; o = g > o ? min(g, o + dt / 1.25) : max(g, o - dt / .7); if (o > .85 && open) shown = min(all, shown + dt * 22);
    fill = f > fill ? min(f, fill + dt * .55) : max(f, fill - dt * 1.6); after = open && all && shown >= all ? min(2, after + dt) : 0; hit = max(0, hit - dt * 2.2); write(); draw();
    id = o !== goal() || hit || age < LIFE || fill !== (o > .8 ? full() : open ? fill : 0) || (open && (shown < all || after < 2)) ? requestAnimationFrame(tick) : 0;
  };
  const run = () => { if (calm.matches) { cancelAnimationFrame(id); id = 0; o = goal(); fill = full(); shown = open ? 1e3 : 0; after = open ? 2 : 0; draw(); write(); draw(); } else if (!id) { last = performance.now(); id = requestAnimationFrame(tick); } };
  const api = {
    /** Kapak resmi ve el yazısı yalnız gerekince iner. */
    load() { const src = plant.querySelector("img").currentSrc.replace("egrelti", "kapak"); if (src && front.getAttribute("href") !== src) { ready = false; front.setAttribute("href", src); const im = new Image(); im.onload = () => { ready = true; run(); }; im.src = src; } document.fonts?.load("500 20px Caveat", "Aığş"); },
    set(on, text) { if (text) { words = text; shown = min(shown, [...text].length); if (!open) doodle.setAttribute("d", DOODLES[[...text].reduce((t, c) => t + c.codePointAt(0), 0) % DOODLES.length]); } if (!on) shown = 0; open = on ? 1 : 0; run(); },
    /** Kök deftere değince kapak hafifçe aralanır. */
    peek(on) { const v = on ? .13 : 0; if (peek !== v) { peek = v; run(); } },
    pulse() { hit = 1; run(); },
    lay: () => draw(),
  };
  const hover = (on) => { api.load(); over = on && !calm.matches ? .07 : 0; run(); };
  poke.addEventListener("pointerenter", (e) => e.pointerType === "mouse" && hover(true)); poke.addEventListener("pointerleave", () => hover(false)); poke.addEventListener("focus", api.load);
  poke.addEventListener("click", () => {
    api.load(); turnOf = (turnOf + 1) % gifts.length; const G = gifts[turnOf]; gift.replaceChildren(G.g); say.textContent = G.say; from = open ? 690 : 640; age = 0; clearTimeout(timer);
    const w = max(90, say.getComputedTextLength() + 34) / 2; slip.setAttribute("d", `M${-w}-20L${w}-22L${w + 3} 13L${-w - 2} 15Z`); if (calm.matches) timer = setTimeout(() => { age = LIFE; run(); }, 3200); run();
  });
  return api;
}
