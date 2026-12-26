// Sayfanın canlı katmanı: yazdıkça açılan yaprak, bölümden bölüme uzayan kök, değişen yapay zekâ ve maskotlar.
// Yazılan söz yalnız bu sayfanın belleğinde durur: hiçbir yere gönderilmez, saklanmaz, adrese yazılmaz.
import { el, mascot } from "./maskot.js";
import { slap, player, LENGTH, STILL } from "./tokat.js";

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
  const tick = (now) => { const u = 1 - Math.exp(-speed * min(.05, (now - last) / 1000)); last = now; let far = 0; for (const k in goal) { const gap = goal[k] - state[k]; state[k] += gap * u; far = max(far, abs(gap) / (abs(goal[k]) + 1)); } if (far < .002) { Object.assign(state, goal); id = 0; } else id = requestAnimationFrame(tick); draw(state); };
  return (next, jump = still.matches) => { goal = { ...goal, ...next }; if (jump) { cancelAnimationFrame(id); id = 0; Object.assign(state, goal); draw(state); } else if (!id) { last = performance.now(); id = requestAnimationFrame(tick); } };
}
/** Aynı yazı hep aynı sayıları verir. */
function seeds(text) { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.codePointAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; }; }
const paint = (paths, d) => paths.forEach((p, i) => p.setAttribute("d", d[i])), leaves = () => ["f-far", "f-near", "f-stem"].map((c) => el("path", { class: c }));

/* 1. Yaz, yaprağın açılsın */
{
  const plant = $(".plant"), input = $("#thought"), tag = $(".thought"), said = $(".said"), roots = ["r-main", "r-side", "r-side"].map((c) => el("path", { class: c, pathLength: 1, "stroke-dasharray": "1 2" })), parts = leaves();
  const svg = el("svg", { viewBox: "0 -14 620 844", "aria-hidden": "true", class: "live" }, ...roots, ...parts); plant.append(svg); plant.append(tag);
  const shape = (text) => {
    const n = [...text].length, first = seeds([...text.toLocaleLowerCase()].slice(0, 3).join("")), r = seeds(text), s = first() < .5 ? -1 : 1, open = min(1, n / 18);
    return { length: n ? 190 + 280 * (1 - Math.exp(-n / 20)) + r() * 26 : 30, tilt: -90 + s * (4 + first() * 20 + r() * 7), droop: s * (12 + r() * 40), coil: 1 - open, width: .74 + r() * .42, lobes: 6 + Math.floor(r() * 3), taper: 1.1 + r() * .9, root: min(1, n / 14), on: n ? 1 : 0 };
  };
  const draw = (p) => {
    const { paths, tip } = fern(310, 520, { ...p, lobes: Math.round(p.lobes) }); paint(parts, paths); svg.style.opacity = tag.style.opacity = min(1, p.on * 1.6);
    const k = plant.clientWidth / 620, half = tag.offsetWidth / 2; tag.style.left = `${max(half, min(plant.clientWidth - half, tip[0] * k))}px`; tag.style.top = `${(tip[1] + 14) * k}px`;
    roots.forEach((q, i) => { const u = max(0, min(1, i ? p.root * 2 - 1 : p.root * 1.4)); q.setAttribute("stroke-dashoffset", 1 - u); q.setAttribute("visibility", u > .01 ? "visible" : "hidden"); });
  };
  // Geniş ekranda kök, yazı satırından çıkıp deftere sarılır; dar ekranda bitkinin dibinden iner.
  const route = () => {
    const a = plant.getBoundingClientRect(), b = input.getBoundingClientRect(), k = 620 / a.width;
    if (wide.matches) { const x = (b.right - a.left) * k + 4, y = (b.bottom - a.top) * k - 14; roots[0].setAttribute("d", `M${f(x)} ${f(y)}C${f(mix(x, 240, .3))} ${f(y + 6)} ${f(mix(x, 240, .45))} ${f(y + 78)} ${f(mix(x, 240, .72))} 706S250 676 300 700S352 742 372 734`); roots[1].setAttribute("d", `M${f(mix(x, 240, .5))} ${f(mix(y, 706, .72))}q40 40 96 36t70 26`); roots[2].setAttribute("d", "M262 690Q300 664 330 676T372 652"); }
    else { roots[0].setAttribute("d", "M308 522C276 566 222 590 226 640S262 726 312 742"); roots[1].setAttribute("d", "M314 522C352 566 398 600 392 660S352 736 326 752"); roots[2].setAttribute("d", "M232 668Q262 676 282 704T318 716"); }
  };
  const go = glide({ ...shape(""), on: 0 }, draw); let told = 0;
  const grow = () => { const text = input.value.trim(); if (text) tag.textContent = text; document.body.classList.toggle("wrote", !!text); route(); go(shape(text)); clearTimeout(told); told = setTimeout(() => { said.textContent = text ? said.dataset.done : ""; }, 900); };
  input.addEventListener("input", grow); addEventListener("resize", () => { if (input.value) { route(); go({}, true); } });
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
  const main = $("main"), svg = el("svg", { class: "root", "aria-hidden": "true" }); main.append(svg); let bits = [];
  const add = (d, cls, y0, y1, w) => { const p = el("path", { d, class: cls, "stroke-width": f(w), pathLength: 1, "stroke-dasharray": "1 2" }); svg.append(p); bits.push([p, y0, y1, -1]); };
  const grow = () => { const line = still.matches ? 1e9 : scrollY + innerHeight * .78 - top; const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4; for (const b of bits) { const u = end ? 1 : max(0, min(1, (line - b[1]) / max(40, b[2] - b[1]))); if (u === b[3]) continue; b[3] = u; b[0].setAttribute("stroke-dashoffset", f((1 - u) * 1000) / 1000); b[0].setAttribute("visibility", u > .004 ? "visible" : "hidden"); } }; let top = 0;
  const lay = () => {
    if (getComputedStyle(svg).position !== "absolute") return;
    const m = main.getBoundingClientRect(), W = m.width, big = wide.matches, r = seeds("kök"), at = (e) => { const q = e.getBoundingClientRect(); return { l: q.left, r: q.right, t: q.top - m.top, b: q.bottom - m.top }; };
    top = m.top + scrollY; svg.replaceChildren(); bits = []; svg.setAttribute("viewBox", `0 0 ${f(W)} ${f(m.height)}`); svg.setAttribute("width", f(W)); svg.setAttribute("height", f(m.height));
    const plant = at($(".plant")), secs = all("[data-root]"); let x = big ? mix(plant.l, plant.r, .5) : 9, y = big ? plant.b - 26 : at($(".hero")).b - 10, w = big ? 9 : 5;
    secs.forEach((s, k) => {
      const q = at(s), box = at($(".wide", s)), pad = parseFloat(getComputedStyle($(".wide", s)).paddingLeft), way = big ? s.dataset.root : "left", mid = way === "mid" && $("[data-mid]", s), g = way === "right" ? min(W - 8, box.r - pad + 26) : mid ? (at(mid).l + at(mid).r) / 2 : max(9, box.l + pad - 26);
      const y0 = mid ? at(mid).t - 6 : q.t + parseFloat(getComputedStyle(s).paddingTop) * .8, goals = all("[data-touch]", s).map((e) => ({ e, ...at(e) })), stop = s.dataset.end !== undefined, y1 = stop ? max(...goals.map((a) => a.t + (+a.e.dataset.touch || .5) * (a.b - a.t))) - 40 : (mid ? at(mid).b : q.b - parseFloat(getComputedStyle(s).paddingBottom) * .8);
      // Bölümler arasındaki boşlukta karşıya geçer, metnin üstüne binmez.
      if (mid) { const c = y0 - 92; add(`M${f(x)} ${f(y)}C${f(x + 9)} ${f(mix(y, c, .3))} ${f(x - 9)} ${f(mix(y, c, .7))} ${f(x)} ${f(c)}`, "r-main", y, c, w); add(`M${f(x)} ${f(c)}C${f(x)} ${f(c + 78)} ${f(g)} ${f(c + 14)} ${f(g)} ${f(y0)}`, "r-main", c, y0 + 40, w); }
      else add(`M${f(x)} ${f(y)}C${f(x)} ${f(mix(y, y0, .75))} ${f(g)} ${f(mix(y, y0, .25))} ${f(g)} ${f(y0)}`, "r-main", y, y0, w);
      const steps = max(1, Math.round((y1 - y0) / 150)), sway = big ? 7 : 2.5; let d = `M${f(g)} ${f(y0)}`, py = y0;
      for (let i = 1; i <= steps; i++) { const ny = mix(y0, y1, i / steps), e = i % 2 ? sway : -sway; d += `C${f(g + e)} ${f(mix(py, ny, .33))} ${f(g + e * .8)} ${f(mix(py, ny, .66))} ${f(g)} ${f(ny)}`; if (big) { const hy = mix(py, ny, .3 + r() * .4), t = way === "right" ? 1 : way === "left" ? -1 : 0, z = 12 + r() * 14; if (t) add(`M${f(g)} ${f(hy)}q${f(t * z * .5)} ${f(z * .2)} ${f(t * z)} ${f(z * 1.5)}`, "r-side", hy, hy + 90, 1.4); } py = ny; }
      if (y1 > y0 + 4) add(d, "r-main", y0, y1, w);
      for (const a of goals) { const ty = min(a.b - 14, a.t + (a.e.dataset.touch ? +a.e.dataset.touch : .5) * (a.b - a.t)), ex = g < a.l ? a.l : g > a.r ? a.r : null; if (ex === null) continue; const sy = max(y0, ty - 46); add(`M${f(g)} ${f(sy)}Q${f(g)} ${f(ty)} ${f(ex)} ${f(ty)}`, "r-main", sy, ty + 30, max(2, w * .5)); }
      x = g; y = y1; w = max(big ? 3 : 2.4, w - (big ? 1 : .4));
    }); grow();
  };
  onScroll(grow); still.addEventListener("change", grow); new ResizeObserver(lay).observe(main);
}

/* 4. Potto ile Ferni: görünür olunca bir kez oynar */
{
  const svg = $("#scene"), button = $(".replay"), narrow = matchMedia("(max-width: 40em)"); let show;
  const build = () => { show?.stop(); show = player(slap(svg, TR ? "tr" : "en", narrow.matches), LENGTH, STILL, (on) => { button.textContent = on ? button.dataset.stop : button.dataset.play; }); };
  build(); narrow.addEventListener("change", build); button.hidden = false; button.textContent = button.dataset.play; button.addEventListener("click", () => show.toggle());
  let seen = false; new IntersectionObserver((e, me) => { for (const { isIntersecting: on } of e) { if (on && !seen && !still.matches) { seen = true; show.play(); } else if (!on && seen) show.stop(); } }, { threshold: .55 }).observe(svg);
  document.addEventListener("visibilitychange", () => document.hidden && show.stop());
}

function onScroll(run) { let id = 0; const go = () => { id ||= requestAnimationFrame(() => { id = 0; run(); }); }; addEventListener("scroll", go, { passive: true }); addEventListener("resize", go); go(); }
