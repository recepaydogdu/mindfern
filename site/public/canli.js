// Sayfanın canlı katmanı: yazdıkça açılan yaprak, bölümden bölüme uzayan kök, değişen yapay zekâ ve maskotlar.
// Yazılan söz yalnız bu sayfanın belleğinde durur: hiçbir yere gönderilmez, saklanmaz, adrese yazılmaz.
import { el, mascot } from "./maskot.js";
import { slap, player, LENGTH, STILL } from "./tokat.js";
import { notebook } from "./defter.js";
import { trip } from "./yolculuk.js";
import { smooth, tube, wander, rootlets, onBook } from "./kok.js";

const $ = (q, from = document) => from.querySelector(q), all = (q, from = document) => [...from.querySelectorAll(q)];
const { sin, cos, min, max, abs, PI } = Math, RAD = PI / 180, f = (n) => n.toFixed(1), TR = document.documentElement.lang === "tr";
const still = matchMedia("(prefers-reduced-motion: reduce)"), wide = matchMedia("(min-width: 60em)");

/** Eğrelti yaprağı: kıvrık filizden açılır. p: length, tilt, droop, coil (1 kıvrık, 0 açık), width, lobes, taper */
function fern(x, y, p) {
  const n = 46, d = p.length / n, pts = [[x, y, p.tilt]], side = [[], []]; let h = p.tilt;
  for (let i = 1; i <= n; i++) { const u = i / n; h += p.droop / n + (u > .38 ? p.coil * 15 * (u - .38) * 2.6 : 0) * (p.droop < 0 ? -1 : 1); x += cos(h * RAD) * d; y += sin(h * RAD) * d; pts.push([x, y, h]); }
  for (let i = 7; i < n; i += 2.05) {
    const k = Math.floor(i), u = i / n, [a, b, q] = pts[k], open = max(0, 1 - p.coil * 1.15 * (.35 + u));
    const L = p.length * .25 * p.width * (u < .34 ? .62 + .38 * sin((u - .1) / .24 * PI / 2) : max(0, 1 - ((u - .34) / .66) ** p.taper)) * open; if (L < 2) continue;
    for (const s of [-1, 1]) {
      const g = (q + s * (80 - 24 * u)) * RAD, W = L * .1 + 1, c = cos(g), z = sin(g), at = (v, w) => { const r = -s * .2 * v * v * L; return `${f(a + c * v * L - z * (w + r) * 1)} ${f(b + z * v * L + c * (w + r))}`; };
      const m = p.lobes, up = [], down = []; for (let j = 0; j < m; j++) { const e = W * (1 - j / m) ** .6; up.push(`Q${at((j + .5) / m, e * 1.7)} ${at((j + 1) / m, e * .45 * (j < m - 1))}`); down.push(`Q${at((m - j - .5) / m, -W * ((j + 1) / m) ** .6 * 1.7)} ${at((m - j - 1) / m, -W * ((j + 1) / m) ** .6 * .45)}`); }
      side[s < 0 ? 0 : 1].push(`M${at(0, 0)}${up.join("")}${down.join("")}Z`);
    }
  }
  const w = (i) => max(1.3, 6 * (1 - i / n * .75)) / 2, L = pts.map(([a, b, q], i) => `${f(a - sin(q * RAD) * w(i))} ${f(b + cos(q * RAD) * w(i))}`), R = pts.map(([a, b, q], i) => `${f(a + sin(q * RAD) * w(i))} ${f(b - cos(q * RAD) * w(i))}`).reverse();
  return { paths: [side[0].join(""), side[1].join(""), `M${L.join("L")}L${R.join("L")}Z`], tip: pts[Math.round(n * mix(.72, .5, p.coil))] };
}
const mix = (a, b, u) => a + (b - a) * u;
/** Değerleri hedefe yumuşakça götürür; varınca durur, boşta hiçbir şey çalışmaz. */
function glide(state, draw, speed = 7) {
  let goal = { ...state }, last = 0, id = 0;
  const tick = (now) => { const u = 1 - Math.exp(-speed * max(0, min(.05, (now - last) / 1000))); last = now; let far = 0; for (const k in goal) { const gap = goal[k] - state[k]; state[k] += gap * u; far = max(far, abs(gap) / (abs(goal[k]) + 1)); } if (far < .002) { Object.assign(state, goal); id = 0; } else id = requestAnimationFrame(tick); draw(state); };
  return (next, jump = still.matches) => { goal = { ...goal, ...next }; if (jump) { cancelAnimationFrame(id); id = 0; Object.assign(state, goal); draw(state); } else if (!id) { last = performance.now(); id = requestAnimationFrame(tick); } };
}
/** Aynı yazı hep aynı sayıları verir. */
function seeds(text) { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; }; }
const paint = (paths, d) => paths.forEach((p, i) => p.setAttribute("d", d[i])), leaves = () => ["f-far", "f-near", "f-stem"].map((c) => el("path", { class: c }));

/* 1. Yaz, yaprağın açılsın */
{
  const plant = $(".plant"), input = $("#thought"), tag = $(".thought"), said = $(".said"), lights = el("g"), bodyOf = el("path", { class: "k-body" }), vein = el("path", { fill: "url(#k-line)" }), shade = el("linearGradient", { id: "k-line", gradientUnits: "userSpaceOnUse" }, el("stop", { offset: 0, class: "g-ink" }), el("stop", { offset: .45, class: "g-ink" }), el("stop", { offset: .82, class: "g-root" })), parts = leaves();
  const crown = el("g", {}, ...parts), svg = el("svg", { viewBox: "0 -14 620 844", "aria-hidden": "true", class: "live" }, el("radialGradient", { id: "k-glow" }, el("stop", { offset: 0, "stop-color": "#ffd75a" }), el("stop", { offset: .35, "stop-color": "#ffb21f", "stop-opacity": .75 }), el("stop", { offset: 1, "stop-color": "#ff9d0a", "stop-opacity": 0 })), shade, bodyOf, vein, lights, crown); plant.append(svg); const book = notebook(plant, wide, still); plant.append(tag);
  let typed = "", full = false, opened = false;
  const n = (text) => [...text].length, shape = (text) => {
    const n = [...text].length, first = seeds([...text.toLocaleLowerCase()].slice(0, 3).join("")), r = seeds(text), s = first() < .5 ? -1 : 1, open = min(1, n / 18);
    return { length: n ? 190 + 280 * (1 - Math.exp(-n / 20)) + r() * 26 : 30, tilt: -90 + s * (4 + first() * 20 + r() * 7), droop: s * (12 + r() * 40), coil: 1 - open, width: .74 + r() * .42, lobes: 6 + Math.floor(r() * 3), taper: 1.1 + r() * .9, on: n ? 1 : 0 };
  };
  const draw = (p) => {
    const { paths, tip } = fern(310, 520, { ...p, lobes: Math.round(p.lobes) }); paint(parts, paths); crown.style.opacity = tag.style.opacity = min(1, p.on * 1.6);
    const k = plant.clientWidth / 620, half = tag.offsetWidth / 2; tag.style.left = `${max(half, min(plant.clientWidth - half, tip[0] * k))}px`; tag.style.top = `${(tip[1] + 14) * k}px`;
  };
  // Yazı satırının yeşil çizgisi köke dönüşür: satır boyunca kalınlaşır, ucundan çıkıp defterin sırtına girer. Dar ekranda sağ kenardan iner.
  let lines = [];
  const route = () => {
    const a = plant.getBoundingClientRect(), b = input.getBoundingClientRect(), k = 620 / a.width, big = wide.matches, x0 = (b.left - a.left) * k, x = (b.right - a.left) * k, y = (b.bottom - a.top) * k - 15, plug = (big ? [[214, 742], [238, 736], [252, 740]] : [[408, 716], [384, 722], [370, 718]]).map(onBook), [bx, by] = plug[0], at = (u, v) => [mix(x, bx, u), mix(y, by, v)];
    const edge = min(x + 17, (innerWidth - 7 - a.left) * k), lead = big ? [[x, y], at(.2, .2), at(.45, .62), at(.72, .98)] : [[x, y], [mix(x, edge, .55), y + 5], [edge - 2, y + 26], [edge, y + 60], [edge - 3, mix(y, 560, .5)], [edge - 4, 560], [edge - 26, 610], [mix(edge, bx, .5), 668], [mix(edge, bx, .8), 700]];
    const flat = wander([[x0, y], [mix(x0, x, .5), y], [x, y]], 1.6, 3), rest = wander(smooth([...lead, ...plug], 12), big ? 9 : 4, 11), main = [...flat, ...rest.slice(1)], cut = flat.length / main.length;
    for (const [q, v] of [["x1", x0], ["y1", y], ["x2", x], ["y2", y + (x - x0) * .4]]) shade.setAttribute(q, f(v));
    lines = [[main, (u) => (u < cut ? mix(3, 8, (u / cut) ** 1.6) : mix(8, 4.5, (u - cut) / (1 - cut))), 4, 0, 5], ...rootlets(rest, 4, { every: big ? 34 : 46, len: big ? 92 : 40, w: 3.2 }).filter(([p]) => big || p[0][1] > 540).map(([p, w, u]) => [p, w, .5, cut + u * (1 - cut), 14])];
  };
  // Söz, kökün içinden altın bir ışık olarak akar: her yazışta satırdan yeni bir ışık çıkar, defter ilk ışık varınca açılır.
  let ready = 0, beams = [], beamId = 0, beamAt = 0, sent = 0;
  const arrive = () => { if (!typed) return; full = true; if (!opened) { opened = true; book.set(true, typed); } else book.pulse(); };
  const shine = (now) => {
    const dt = max(0, min(.05, (now - beamAt) / 1000)), way = lines[0]?.[0]; beamAt = now;
    beams = beams.filter((b) => {
      b.u += dt / b.time; const reached = b.u >= 1, end = min(1, ready); if (reached || !typed || !way) { b.g.remove(); if (reached && ready >= .99) arrive(); return false; }
      const m = way.length - 1, head = b.u * end * m, tail = max(0, head - m * .24), i = Math.floor(head), q = way[i], z = way[min(m, i + 1)], k = head % 1, x = mix(q[0], z[0], k), y = mix(q[1], z[1], k), part = way.slice(Math.floor(tail), i + 1), fade = min(1, b.u * 8);
      b.trail.setAttribute("d", part.length > 2 ? tube(part, 1, 9 * b.size, { tip: 0, seed: 1, rough: .05 }) : ""); b.halo.setAttribute("transform", `translate(${f(x)} ${f(y)}) scale(${(fade * b.size * (1 + .12 * sin(now / 60))).toFixed(3)})`); b.core.setAttribute("transform", `translate(${f(x)} ${f(y)}) scale(${(fade * b.size).toFixed(3)})`); return true;
    });
    beamId = beams.length ? requestAnimationFrame(shine) : 0;
  };
  const send = (size = 1) => { if (still.matches || !typed) return; sent = performance.now(); const trail = el("path", { class: "k-trail" }), halo = el("circle", { r: 40, fill: "url(#k-glow)" }), core = el("circle", { r: 7.5, class: "k-core" }), g = el("g", {}, halo, trail, core); lights.append(g); beams.push({ u: 0, time: wide.matches ? 1.6 : 1.7, size, g, trail, halo, core }); if (!beamId) { beamAt = sent; beamId = requestAnimationFrame(shine); } };
  // Kök, ışığın önünden uzar.
  const reach = glide({ root: 0 }, (p) => {
    const grown = p.root * 1.3, d = lines.map(([line, w0, w1, from, tip], i) => { const u = max(0, min(1, i ? (grown - from) / .3 : grown)); return u > .02 ? tube(line, w0, w1, { u, tip: u < 1 ? 14 : tip, seed: i + 3 }) : ""; }); vein.setAttribute("d", d[0] ?? ""); bodyOf.setAttribute("d", d.slice(1).join(""));
    ready = grown; if (still.matches && grown >= .99) arrive(); book.peek(grown >= .99);
  }, 3.2);
  const go = glide({ ...shape(""), on: 0 }, draw); let told = 0;
  // Satıra girince çizgi kök olur; boş bırakıp çıkınca yeniden çizgiye döner.
  const root = () => { const on = !!typed || document.activeElement === input; document.body.classList.toggle("rooted", on); reach({ root: on ? 1 : 0 }); };
  const grow = () => { const text = input.value.trim(); if (text) tag.textContent = text; document.body.classList.toggle("wrote", !!text); typed = text; if (text) book.load(); else if (full) { full = opened = false; book.set(false, ""); } route(); go(shape(text)); root(); if (full) book.set(true, text); if (text && performance.now() - sent > 380) send(full ? .75 : 1); clearTimeout(told); told = setTimeout(() => { if (text && !full) send(); said.textContent = text ? said.dataset.done : ""; route(); reach({}, still.matches || ready >= 1); }, 700); };
  input.addEventListener("input", grow); input.addEventListener("focus", () => { book.load(); route(); root(); }); input.addEventListener("blur", () => root()); addEventListener("resize", () => { if (input.value || document.activeElement === input) { route(); go({}, true); reach({}, true); book.lay(); } });
  for (const b of all(".examples button")) b.addEventListener("click", () => { input.value = b.textContent; grow(); });
  // Tarayıcı geri dönünce eski yazıyı geri koymasın.
  input.value = "";
}

/* 2. Aynı defter, değişen yapay zekâ */
{
  const stage = $(".stage"), radios = all('input[name="ai"]'), spots = [[-118, -30, 206], [-90, 22, 214], [-62, 30, 206]], sets = spots.map(leaves);
  const svg = el("svg", { viewBox: "0 0 400 226", "aria-hidden": "true" }, ...sets.map((s, i) => el("g", { "data-i": i }, ...s))); $(".fronds", stage).append(svg); const groups = [...svg.children];
  const dry = (i) => ({ length: 96, tilt: spots[i][0] + (i - 1) * 14, droop: (i < 1 ? -1 : 1) * 96, coil: .16, width: .7 }), fresh = (i) => ({ length: spots[i][2], tilt: spots[i][0], droop: spots[i][1], coil: 0, width: 1 });
  const moves = sets.map((s, i) => glide(dry(i), (p) => paint(s, fern(200, 228, { ...p, lobes: 7, taper: 1.35 }).paths), 5.5));
  const show = (jump) => radios.forEach((r, i) => { groups[i].classList.toggle("on", r.checked); if (r.checked) svg.append(groups[i]); moves[i](r.checked ? fresh(i) : dry(i), jump || still.matches); });
  show(true); let chosen = false;
  radios.forEach((r) => r.addEventListener("change", () => { chosen = true; show(); }));
  // Kaydırdıkça da değişir; kullanıcı bir kez seçince kaydırma artık karışmaz.
  const box = $(".same"); onScroll(() => { if (chosen || still.matches || box.contains(document.activeElement)) return; const r = stage.getBoundingClientRect(), u = (innerHeight * .62 - r.top) / (r.height * .95), i = u < .45 ? 0 : u < .85 ? 1 : 2; if (!radios[i].checked) { radios[i].checked = true; show(); } });
}

/* 3. Kök: hero'daki defterden çıkar, her bölümde anlatılan şeye dokunur */
{
  const main = $("main"), svg = el("svg", { class: "root", "aria-hidden": "true" }); main.append(svg); let bits = [], track = []; const pals = trip(main, TR ? "tr" : "en");
  const add = (line, from, to, y0, y1, tip = 0) => { const p = el("path", { class: "k-body" }); svg.append(p); bits.push({ p, line, from, to, y0, y1, tip, u: -1, seed: bits.length % 97 }); };
  const grow = () => { const line = still.matches ? 1e9 : scrollY + innerHeight * .78 - top; const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4; for (const b of bits) { const u = end ? 1 : max(0, min(1, (line - b.y0) / max(40, b.y1 - b.y0))); if (u === b.u) continue; b.u = u; b.p.setAttribute("d", u > .004 ? tube(b.line, b.from, b.to, { u, tip: u < 1 ? 12 : b.tip, seed: b.seed }) : ""); } pals.move(scrollY + innerHeight * .78 - top, still.matches); }; let top = 0;
  const lay = () => {
    if (getComputedStyle(svg).position !== "absolute") return;
    const m = main.getBoundingClientRect(), W = m.width, big = wide.matches, r = seeds("kök"), at = (e) => { const q = e.getBoundingClientRect(); return { l: q.left, r: q.right, t: q.top - m.top, b: q.bottom - m.top }; };
    top = m.top + scrollY; svg.replaceChildren(); bits = []; track = []; svg.setAttribute("viewBox", `0 0 ${f(W)} ${f(m.height)}`); svg.setAttribute("width", f(W)); svg.setAttribute("height", f(m.height));
    const plant = at($(".plant")), secs = all("[data-root]"); let x = big ? mix(plant.l, plant.r, .5) : 9, y = big ? plant.b - 26 : at($(".hero")).b - 10, w = big ? 8 : 4.2;
    secs.forEach((s, k) => {
      const q = at(s), box = at($(".wide", s)), pad = parseFloat(getComputedStyle($(".wide", s)).paddingLeft), way = big ? s.dataset.root : "left", mid = way === "mid" && $("[data-mid]", s), g = way === "right" ? min(W - 8, box.r - pad + 26) : mid ? (at(mid).l + at(mid).r) / 2 : max(9, box.l + pad - 26);
      const y0 = mid ? at(mid).t - 6 : q.t + parseFloat(getComputedStyle(s).paddingTop) * .8, goals = all("[data-touch]", s).map((e) => ({ e, ...at(e) })), stop = s.dataset.end !== undefined, y1 = stop ? max(...goals.map((a) => a.t + (+a.e.dataset.touch || .5) * (a.b - a.t))) - 40 : (mid ? at(mid).b : q.b - parseFloat(getComputedStyle(s).paddingBottom) * .8);
      // Bölümler arasındaki boşlukta karşıya geçer, metnin üstüne binmez.
      const thin = max(big ? 3 : 2.2, w - (big ? .8 : .4)), sway = big ? 9 : 2.6, span = y1 - y0, line = (pts, amp) => wander(smooth(pts, 14), amp, k * 7 + pts.length, 8, big ? 118 : 90), hair = (l, a0, a1, way) => { for (const [p, z, u] of rootlets(l, k + 2, { every: big ? 74 : 150, len: big ? 48 : 9, w: big ? 2.6 : 1.2, way })) { const t = mix(a0, a1, u); if (big || p.length > 3) add(p.map(([a, b]) => [min(W - 2, max(1, a)), b]), z, .4, t, t + 110, 14); } };
      const c = mid ? y0 - 92 : y0, over = mid ? [[x, y], [x + 6, mix(y, c, .4)], [x - 4, mix(y, c, .8)], [x - 2, c + 14], [mix(x, g, .1), c + 38], [mix(x, g, .5), c + 54], [mix(x, g, .88), c + 68], [g, y0 + 6]] : abs(g - x) < 30 ? [[x, y], [mix(x, g, .5), mix(y, y0, .5)], [g, y0]] : [[x, y], [mix(x, g, .06), mix(y, y0, .24)], [mix(x, g, .3), mix(y, y0, .42)], [mix(x, g, .7), mix(y, y0, .56)], [mix(x, g, .94), mix(y, y0, .76)], [g, y0]];
      const road = line(over, big ? 7 : 2), band = way === "right" ? W - box.r + pad : box.l + pad, room = !big ? .25 : mid ? .42 : min(.6, max(.27, band / 150)), side = mid ? 1 : way === "right" ? 1 : big ? -1 : 1; add(road, w, w, y, y0);
      const cut = mid ? road.findIndex((p) => p[1] > c + 16) : 0; if (cut > 1) track.push({ line: road.slice(0, cut + 1), y0: y, y1: c, talk: -1, dir: 0, side: 1, room: min(.6, max(.27, (W - x) / 75)) });
      track.push({ line: road.slice(max(0, cut)), y0: cut > 1 ? c : y, y1: y0, talk: [0, 1, 2, -1, 3, -1][k] ?? -1, dir: abs(g - x) < 30 ? 0 : g > x ? 1 : -1, side, room });
      if (y1 > y0 + 4) { const l = line([[g, mid ? y0 + 6 : y0], [g, mix(y0, y1, .5)], [g, y1]], sway); add(l, w, thin, y0, y1); track.push({ line: l, y0, y1, talk: -1, dir: 0, side, room }); if (!mid) hair(l, y0, y1, way === "right" ? 1 : -1); }
      for (const a of goals) { const ty = min(a.b - 14, a.t + (+a.e.dataset.touch || .5) * (a.b - a.t)), ex = g < a.l ? a.l : g > a.r ? a.r : null; if (ex === null) continue; const gap = abs(ex - g), sy = max(y0, ty - min(120, 34 + gap * .5)); add(line([[g, sy], [mix(g, ex, .16), mix(sy, ty, .5)], [mix(g, ex, .55), mix(sy, ty, .86)], [ex, ty]], min(5, gap * .06)), max(2.2, w * .55), 1.4, sy, ty + 30); }
      x = g; y = y1; w = thin;
    }); pals.lay({ track, W, big, end: at(secs.at(-1)).t + 40 }); grow();
  };
  onScroll(grow); still.addEventListener("change", grow); new ResizeObserver(lay).observe(main);
}

/* 4. Potto ile Ferni: seçili sistemin sahnesi görünür olunca bir kez oynar, öbürü hiç çalışmaz */
{
  const narrow = matchMedia("(max-width: 40em)"), windows = $("#windows"), scenes = { mac: async () => ({ scene: slap, LENGTH, STILL }), win: () => import("./sahne/kurulum-win.js") };
  for (const kind of ["mac", "win"]) {
    const act = $(`.get .act.for-${kind}`), svg = $("svg", act), button = $(".replay", act), mine = () => windows.checked === (kind === "win"); let show, seen = false, near = false;
    const start = () => { if (show && near && mine() && !seen && !still.matches) { seen = true; show.play(); } };
    const load = async () => {
      const { scene, LENGTH: length, STILL: rest } = await scenes[kind]();
      const build = () => { show?.stop(); show = player(scene(svg, TR ? "tr" : "en", narrow.matches), length, rest, (on) => { button.textContent = on ? button.dataset.stop : button.dataset.play; }); };
      build(); narrow.addEventListener("change", build); button.hidden = false; button.textContent = button.dataset.play; button.addEventListener("click", () => { seen = true; show.toggle(); }); start();
    };
    // Öbür sistemden dönünce hikâye baştan başlar; hareket istenmiyorsa duruk kare kalır.
    for (const r of all('.os input')) r.addEventListener("change", () => { if (!show || still.matches) { show?.stop(); return; } if (mine()) { show.seek(0); seen = false; start(); } else show.stop(); });
    new IntersectionObserver((e, me) => { if (e.at(-1).isIntersecting) { me.disconnect(); load().catch(() => {}); } }, { rootMargin: "900px 0px" }).observe(svg);
    new IntersectionObserver((e) => { near = e.at(-1).isIntersecting; if (near) start(); else if (seen) show?.stop(); }, { threshold: .55 }).observe(svg);
    document.addEventListener("visibilitychange", () => document.hidden && show?.stop());
  }
}

function onScroll(run) { let id = 0; const go = () => { id ||= requestAnimationFrame(() => { id = 0; run(); }); }; addEventListener("scroll", go, { passive: true }); addEventListener("resize", go); go(); }
