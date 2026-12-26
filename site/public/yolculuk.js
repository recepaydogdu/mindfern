// Kök yolculuğu: sayfa kaydıkça Potto uzayan köke tutunup sürüklenir, Ferni yaprak şemsiyesiyle peşinden süzülür. Bölüm aralarında durup konuşurlar.
import { el, frond, mascot, mix } from "./maskot.js";
const { min, max, abs, sin, exp, round } = Math, clamp = (v, a, b) => min(b, max(a, v)), ease = (u) => u * u * (3 - 2 * u);
const SAY = { tr: [["Yuppiii!", "Yürüsek de olurdu."], ["Geldik mi?", "Hayır."], ["Şimdi geldik mi?", "Hayır."], ["Ya şimdi?", "Az kaldı."]], en: [["Wheee!", "We could have walked."], ["Are we there yet?", "No."], ["How about now?", "No."], ["Now?", "Almost."]] };
const REST = 260; // durakta kaç piksellik kaydırma boyunca bekledikleri

/** trip(yol): yol = { track: [{ line, y0, y1, talk, dir, side, room }], W, big, end }. Dönen move(satır, dur) her kaydırmada çağrılır. */
export function trip(main, lang) {
  const P = mascot("potto"), F = mascot("ferni"), shade = el("g", {}, el("path", { class: "m-stem" }), el("path", { class: "m-leaf" }), el("path", { class: "m-leaf-2" }), el("path", { class: "m-line" }));
  { const [a, b] = frond(0, 0, -168, 92, -62, 0, 1.15), [c, d] = frond(0, 0, -12, 92, 62, 0, 1.15), [e, g] = frond(0, 0, -128, 62, -46, 0, .95), [h, i] = frond(0, 0, -52, 62, 46, 0, .95); shade.children[0].setAttribute("d", `${b}${d}${g}${i}M-2 0H2V104H-2Z`); shade.children[1].setAttribute("d", a + c); shade.children[2].setAttribute("d", e + h); }
  const sweat = el("path", { class: "s-drop", d: "M0-7C4-1 5 1 5 3A5 5 0 0 1-5 3C-5 1-4-1 0-7Z" }), gp = el("g", {}, P.el, sweat), gf = el("g", {}, shade, F.el);
  const bubble = () => { const box = el("rect", { rx: 10, class: "s-say" }), tail = el("path", { class: "s-say" }), t = el("text", { class: "s-text s-word", "text-anchor": "middle" }); return { g: el("g", {}, box, tail, el("g", {}, t)), box, tail, t, w: 0 }; };
  const bp = bubble(), bf = bubble(), svg = el("svg", { class: "ekip", "aria-hidden": "true", width: 1, height: 1 }, gf, gp, bf.g, bp.g); main.append(svg);
  let way = null, goal = 0, L = 0, v = 0, id = 0, last = 0, fast = 0, dizzy = 0, fx = 0, fy = 0, fly = 1, fs = .4, spin = 0, still = false, fresh = true;

  const word = (b, s) => { if (b.t.textContent === s) return; b.t.textContent = s; b.w = b.t.getComputedTextLength() + (way.big ? 24 : 18); b.box.setAttribute("x", -b.w / 2); b.box.setAttribute("y", way.big ? -17 : -14); b.box.setAttribute("width", b.w); b.box.setAttribute("height", way.big ? 32 : 27); b.t.setAttribute("y", 5); };
  const put = (b, x, y, k, tx) => { b.g.setAttribute("visibility", k > .02 ? "visible" : "hidden"); x = clamp(x, b.w / 2 + 6, way.W - b.w / 2 - 6); b.g.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) scale(${max(.01, k).toFixed(3)})`); const q = clamp(tx - x, -b.w / 2 + 16, b.w / 2 - 16), s = Math.sign(tx - x) || 1; b.tail.setAttribute("d", abs(tx - x) > b.w / 2 ? `M${s * (b.w / 2 - 1)}-6L${s * (b.w / 2 + 9)} 0L${s * (b.w / 2 - 1)} 6` : `M${q - 6} 14L${q} 24L${q + 6} 14`); };
  // Durakta bekletir: yolun geri kalanında satırı aynen izler.
  const hold = (y) => { for (const t of way.track) if (t.talk >= 0 && y >= t.y0 && y < t.y1 + REST) { const u = (y - t.y0) / (t.y1 + REST - t.y0), m = mix(t.y0, t.y1, .5); return { y: u < .28 ? mix(t.y0, m, ease(u / .28)) : u < .74 ? m : mix(m, t.y1 + REST, ease((u - .74) / .26)), u, t }; } return { y, u: 0, t: null }; };
  const spot = (y) => { const t = way.track.find((q) => y < q.y1) ?? way.track.at(-1), u = clamp((y - t.y0) / (t.y1 - t.y0), 0, 1), i = u * (t.line.length - 1), a = t.line[Math.floor(i)], b = t.line[min(t.line.length - 1, Math.floor(i) + 1)], k = i % 1; return { t, u, x: mix(a[0], b[0], k), y: mix(a[1], b[1], k) }; };

  function draw(dt) {
    const h = hold(L), p = spot(h.y), gap = h.t ? sin(clamp((h.y - h.t.y0) / (h.t.y1 - h.t.y0), 0, 1) * Math.PI) ** .7 : 0, big = way.big, dir = p.t.dir || 1, side = p.t.side || 1;
    const show = clamp((L - way.track[0].y0 - 8) / 40, 0, 1) * clamp((way.end - h.y) / 50, 0, 1), s = mix(p.t.room, big ? .56 : .44, gap) * max(.01, show); svg.setAttribute("visibility", show > .01 ? "visible" : "hidden"); if (show <= .01) return;
    const hang = big ? 1 : 1 - gap, speed = clamp(v / 900, -1, 1), scared = v > 420, climb = v < -60, rise = !big && h.t?.talk === 0 ? -46 : 7, woozy = dizzy > 0, rest = abs(v) < 60, step = h.y / 13, look = p.t.talk >= 0 && gap > .3 ? dir : -side;
    // Potto: aşağı inerken savrulur, yukarı çıkarken tırmanır, durunca sallanıp bakınır.
    const ox = big ? mix(side * 15, 0, gap) : mix(9, 62, gap), px = [ox, 104 - max(0, speed) * 16 + (climb ? sin(step * 2) * 3 : 0)], up = climb ? sin(step) * 13 : 0;
    gp.setAttribute("transform", `translate(${p.x.toFixed(1)} ${(p.y + (big ? 0 : rise * gap)).toFixed(1)}) scale(${s.toFixed(3)})`);
    P.pose({ x: px[0], y: px[1], rot: clamp(-speed * 20 * side * (1 - gap) - speed * 26 * dir * gap, -30, 30) + sin(spin) * 5 * min(1, abs(v) / 200 + (woozy ? .8 : 0)), squash: max(0, speed) * .09, bend: -speed * 34 * dir + (woozy ? sin(spin * 1.7) * 26 : 0), curl: 1 - max(0, speed) * .5, turn: look * .55,
      lw: [-7, 2 + up, big ? 1 : 1], rw: big ? [8, 2 - up, 1] : [mix(8, 90, gap), mix(2 - up, 20, gap), mix(1, 0, gap)], walk: abs(speed) > .08 ? 1.2 : 0, step: climb ? step : spin * 2.4,
      open: scared ? 1.35 : 1, happy: h.t?.talk === 0 && !scared && !woozy ? 1 : 0, dizzy: woozy ? 1 + spin * .08 : 0, wobble: woozy ? 1 : 0, brow: climb ? 1 : 0, tilt: climb ? -1 : 0, gaze: scared ? [0, .8] : climb ? [0, -1] : [look * .8, .1],
      mouth: scared ? [6, 4, 9] : climb ? [5, -2, 0] : h.t?.talk === 0 ? [7, 7, 6] : gap > .5 ? [5, 3, 4] : [6, 5, 1] });
    sweat.setAttribute("visibility", climb || scared ? "visible" : "hidden"); sweat.setAttribute("transform", `translate(${(px[0] - look * 44).toFixed(1)} ${(px[1] - 88 + (step * 9 % 12)).toFixed(1)}) rotate(${-look * 25})`);

    // Ferni: aralarda kökün üstünde yürür, dar yerde şemsiyesiyle süzülür.
    const onRoot = big && h.t && gap > .25 && h.t.dir, back = onRoot ? h.t.line[round((h.t.line.length - 1) * clamp((h.y - h.t.y0) / (h.t.y1 - h.t.y0) - min(.3, 125 / (abs(h.t.line.at(-1)[0] - h.t.line[0][0]) + 1)), .04, 1))] : null, want = back ? [back[0], back[1] - 1] : h.t && !big ? [mix(p.x + 4, way.W - 52, gap), p.y + rise * gap + 50] : [big ? p.x + side * 3 : p.x + 3, p.y - 44], k = fresh || still ? 1 : 1 - exp(-7 * dt), ofx = fx;
    fx = mix(fx, want[0], k); fy = mix(fy, want[1], k); fly = mix(fly, back ? .0 : 1, k); fs = mix(fs, big ? (back ? .5 : p.t.room * .82) : .38 * gap, k); if (fresh) fresh = false;
    const fv = dt ? (fx - ofx) / dt : 0, away = clamp(1 - (Math.hypot(want[0] - fx, want[1] - fy) - 26) / 60, 0, 1), size = fs * show * away, sway = sin(spin * .6) * 5 * fly * min(1, abs(v) / 120); gf.setAttribute("visibility", size > .05 ? "visible" : "hidden");
    gf.setAttribute("transform", `translate(${fx.toFixed(1)} ${fy.toFixed(1)}) rotate(${sway.toFixed(1)}) scale(${max(.01, size).toFixed(3)})`); const faceP = Math.sign(p.x - fx) || 1, hx = 44;
    F.pose({ x: 0, y: 0, turn: back ? dir * .6 : faceP * .4, step: fx / 9, walk: fly < .5 ? min(1, abs(fv) / 60) : 0, bend: clamp(-fv * .05 + speed * 10 * fly, -24, 24), r: [13, 24], rw: [hx, -118, ease(clamp(fly, 0, 1))], l: gap > .4 && h.t?.talk > 0 ? [-16, 10] : [-13, 24], re: 1,
      open: woozy ? 1 : .72, brow: woozy || (gap > .5 && h.t?.talk > 0) ? 1 : 0, gaze: [faceP * .9, big && !back ? .9 : .2], happy: climb && !back ? 1 : 0, mouth: gap > .5 ? [5, 1, 0] : [6, 5, 0] });
    shade.setAttribute("transform", `translate(${hx} ${(-118 - 100 * fly).toFixed(1)}) scale(${max(.01, fly).toFixed(3)})`);

    const T = h.t && h.t.talk; if (T >= 0 && T !== null) { word(bp, SAY[lang][T][0]); word(bf, SAY[lang][T][1]); }
    const on = (a) => (h.t ? ease(clamp((h.u - a) / .06, 0, 1)) * ease(clamp((.76 - h.u) / .05, 0, 1)) : 0);
    if (h.t && big) { put(bp, p.x + dir * (46 + bp.w / 2), p.y + 40, on(.26), p.x + dir * 20); put(bf, fx - dir * (40 + bf.w / 2), fy - 30, on(.4), fx - dir * 20); }
    else if (h.t) { put(bp, p.x + 62 * s + 24 + bp.w / 2, p.y + rise + 4, on(.26), p.x + 30); put(bf, fx - 30 - bf.w / 2, p.y + rise + 36, on(.4), fx - 10); }
    else { put(bp, 0, 0, 0, 0); put(bf, 0, 0, 0, 0); }
  }
  // Yalnız hareket varken çalışır; yerine varınca durur.
  const tick = (now) => {
    const dt = max(0, min(.05, (now - last) / 1000)) || .016, old = L; last = now; L = mix(L, goal, 1 - exp(-11 * dt)); v = mix(v, (L - old) / dt, 1 - exp(-9 * dt)); fast = max(fast * exp(-1.2 * dt), abs(v)); if (fast > 2600 && abs(v) < 260) { dizzy = 1.5; fast = 0; } dizzy = max(0, dizzy - dt); spin += dt * (5 + min(9, abs(v) / 120));
    const ofx = fx, ofy = fy; draw(dt); id = abs(goal - L) < .4 && abs(v) < 4 && !dizzy && abs(fx - ofx) + abs(fy - ofy) < .08 ? 0 : requestAnimationFrame(tick); if (!id) { L = goal; v = 0; draw(0); }
  };
  const start = () => { if (!id) { last = performance.now(); id = requestAnimationFrame(tick); } };
  return {
    lay(next) { way = next; fresh = true; },
    // Az hareket isteyene ikisi ikinci durakta durağan görünür.
    move(line, calm) { if (!way?.track.length) return; still = calm; if (calm) { cancelAnimationFrame(id); id = 0; const t = way.track.find((q) => q.talk === 1); L = goal = t.y0 + (t.y1 + REST - t.y0) * .55; v = dizzy = 0; draw(0); return; } if (fresh) L = line - 60; if (goal === line - 60 && !fresh) return; goal = line - 60; start(); },
  };
}
