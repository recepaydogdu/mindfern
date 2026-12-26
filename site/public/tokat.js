// Kurulum sahnesi: Potto uyarıyı görünce uygulamayı çöpe götürür, Ferni tokadı çakıp "Yine de Aç"ı gösterir.
import { el, at, spring, mix, mascot, frond } from "./maskot.js";
const WORDS = { tr: ["“Mindfern” açılmadı", "Gizlilik ve Güvenlik", "Yine de Aç", "Şap!"], en: ["“Mindfern” Not Opened", "Privacy & Security", "Open Anyway", "Smack!"] };
export const LENGTH = 8.6, STILL = 6.15;
export const G = 318, show = (e, on) => e.setAttribute("visibility", on ? "visible" : "hidden"), move = (e, x, y, r = 0, s = 1) => e.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${r.toFixed(1)}) scale(${s.toFixed(3)})`);
const HIT = 3.0;
export const star = (r) => { let d = ""; for (let i = 0; i < 20; i++) { const a = i / 20 * Math.PI * 2, q = i % 2 ? r * .74 : r * (i % 4 ? 1 : 1.14); d += `${i ? "L" : "M"}${(Math.cos(a) * q * 1.45).toFixed(1)} ${(Math.sin(a) * q).toFixed(1)}`; } return d + "Z"; };
export const text = (s, x, y, cls, anchor = "middle") => el("text", { x, y, class: `s-text ${cls}`, "text-anchor": anchor }, s);

export function slap(svg, lang, narrow = false) {
  const [title, place, button, shout] = WORDS[lang], P = mascot("potto"), F = mascot("ferni");
  svg.setAttribute("viewBox", "0 0 700 350"); svg.classList.toggle("dar", narrow);
  // Dar ekranda bütün sahne okunmayacak kadar küçülürdü: görüş daralır ve olayı izler.
  const pan = [[0, 165], [1.1, 165], [2.0, 0], [4.35, 0], [5.0, 255], [9, 255]];
  const warn = el("g", {}, el("path", { class: "s-warn", d: "M0-15L17 14H-17Z" }), el("path", { class: "m-line", d: "M0-5V4M0 9.500V9.600" }), text(title, 0, 38, "s-title"), el("path", { class: "s-soft", d: "M-62 56H62M-44 70H44" }));
  const set = el("g", {}, text(place, 0, -12, "s-title"), el("path", { class: "s-soft", d: "M-72 8H40M-72 24H64" })), press = el("g", {}, el("rect", { x: -58, y: -17, width: 116, height: 34, rx: 8, class: "s-ink" }), text(button, 0, 4.5, "s-on"));
  const win = el("g", {}, el("rect", { x: -100, y: -58, width: 200, height: 148, rx: 12, class: "s-paper" }), el("path", { class: "s-soft", d: "M-85-43h.1M-70-43h.1M-55-43h.1" }), warn, set, press);
  const app = el("g", {}, el("rect", { x: -21, y: -21, width: 42, height: 42, rx: 11, class: "s-app" }), el("path", { class: "s-app-2", d: "M-3 13C-3 3 9 1 9-6C9-14-5-14-5-6C-5-1 3-1 3-6" }));
  const lid = el("g", {}, el("path", { class: "s-bin", d: "M-6-1H62A4 4 0 0 1 62 7H-6A4 4 0 0 1-6-1ZM20-7H36V0H20Z" })), bin = el("g", {}, el("path", { class: "s-bin", d: "M-26-58H26L21-3A4 4 0 0 1 17 0H-17A4 4 0 0 1-21-3Z" }), el("path", { class: "s-bin-2", d: "M-11-46L-9-12M0-46V-12M11-46L9-12" }));
  const leaf = el("g", {}, el("path", { class: "m-leaf" }), el("path", { class: "m-stem" })), trail = el("path", { class: "s-trail" }), burst = el("g", {}, el("path", { class: "s-hit", d: star(33) }), el("text", { class: "s-shout", "text-anchor": "middle", y: 8 }, shout)), stars = el("g", {}, ...[0, 1, 2].map(() => el("path", { class: "s-hit", d: "M0-7L2-2L7 0L2 2L0 7L-2 2L-7 0L-2-2Z" })));
  const sparks = el("g", {}, ...[0, 1, 2, 3, 4].map((i) => el("path", { class: "s-hit", d: "M0-2.500H11V2.500H0Z", transform: `rotate(${-150 + i * 30}) translate(12 0)` })));
  { const [l, s] = frond(0, 0, -90, 74, 0, 0, 1.25); leaf.children[0].setAttribute("d", l); leaf.children[1].setAttribute("d", s); }
  svg.replaceChildren(el("path", { class: "s-ground", d: `M10 ${G}H690` }), win, bin, lid, trail, P.el, F.el, leaf, app, burst, stars, sparks);

  const px = [[0, 330], [.95, 330], [1.15, 336], [2.1, 128, "io"], [HIT, 128], [HIT + .1, 100, "out"], [3.6, 112], [5.7, 112], [6.55, 302, "io"], [7.25, 302], [7.65, 462, "io"], [9, 462]];
  const fx = [[0, 800], [1.7, 800], [2.55, 262, "out"], [2.8, 268], [HIT, 240, "in"], [3.6, 246], [4.3, 246], [5.05, 598, "io"], [9, 598]];
  // Yürüyüş, gidilen yoldan çıkar: ayak kaymaz, hız kesilince adım da kesilir.
  const gait = (keys, t) => { const v = (at(keys, t + .03) - at(keys, t - .03)) / .06; return { x: at(keys, t), step: at(keys, t) / 9.5, walk: Math.min(1, Math.abs(v) / 90), v }; };

  return function draw(t) {
    if (narrow) svg.setAttribute("viewBox", `${at(pan, t).toFixed(1)} 0 445 350`);
    // Pencere: önce uyarı, sonra ayarlar
    const pop = at([[.25, 0], [.6, 1, "back"], [4.55, 1], [4.7, .9, "in"], [4.95, 1, "back"], [7.15, 1], [7.4, 0, "in"]], t), later = t > 4.7; show(win, pop > .02);
    move(win, 440 + spring(t, .55, 5, 40, 7), 82, 0, pop); show(warn, !later); show(set, later); show(press, later); move(press, -30, 58, 0, at([[6.85, 1], [6.95, .9, "in"], [7.15, 1, "back"]], t));

    const p = gait(px, t), q = gait(fx, t), hop = at([[.42, 0], [.56, 26, "out"], [.74, 0, "in"], [6.62, 0], [6.86, 40, "out"], [7.1, 0, "in"], [7.6, 0], [7.78, 16, "out"], [7.98, 0, "in"]], t);
    const dizzy = t > HIT + .05 && t < 5.1, hit = t - HIT;
    // Uygulama: Potto taşır, tokatta havalanır, Ferni yakalar, sonunda pencerenin yanında açılır.
    const carry = at([[.75, 0], [1.05, 1], [HIT, 1], [HIT + .01, 0, "lin"]], t), give = [p.x - 44, G - 92 + Math.sin(p.step * 2) * 3 * p.walk - at([[2.1, 0], [2.45, 26], [9, 26]], t)];
    let ax = 372, ay = G - 22, ar = 0, as = 1;
    if (t < HIT) { ax = mix(372, give[0], carry); ay = mix(G - 22, give[1], carry); ar = -8 * carry; }
    else if (t < 3.95) { const u = hit / .95; ax = mix(give[0], 306, 1 - (1 - u) ** 1.7); ay = mix(give[1], G - 118, u) - 4 * 128 * u * (1 - u); ar = 368 * u - 8; }
    const flying = t >= HIT && t < 3.95, held = t >= 3.95;

    const pLook = t < 1 ? [.9, -.5] : t < HIT ? [-.9, .1] : t < 5.7 ? [.8, -.1] : t < 7.2 ? [.7, -.7] : [.9, 0];
    const pBend = -p.v * .1 + spring(t, .5, -16) + spring(t, HIT, -86, 15, 2.1) + spring(t, 7.05, 16) + Math.sin(t * 2.1) * 2;
    P.pose({ x: p.x, y: G - hop, step: p.step, walk: p.walk, turn: at([[0, .6], [.95, .6], [1.2, -1], [HIT, -1], [HIT + .12, -.2], [5.5, 0], [5.8, .9], [9, .75]], t), bend: pBend,
      rot: at([[1, 0], [1.3, -7], [2.1, -3], [HIT, 0], [HIT + .08, -25, "out"], [3.35, 9], [3.6, -4], [3.8, 0], [5.8, 0], [6.1, 7], [6.6, 0]], t) + (dizzy ? Math.sin(hit * 5) * 3 * Math.min(1, hit) : 0),
      squash: at([[.3, 0], [.42, -.13], [.54, .12], [.74, -.12], [.9, 0], [HIT, 0], [HIT + .06, -.2, "out"], [3.25, .1], [3.45, 0], [6.5, 0], [6.62, -.13], [6.8, .1], [7.1, -.1], [7.3, 0]], t) + spring(t, HIT + .1, .07, 20, 4),
      curl: 1 - at([[.42, 0], [.56, .55, "out"], [1, 0, "back"], [HIT, 0], [HIT + .1, .75, "out"], [3.7, .1], [4, 0]], t),
      open: t > .45 && t < 1.05 ? 1.3 : at([[2.15, 1], [2.22, .1], [2.3, 1], [5.25, 1], [5.32, .1], [5.4, 1]], t), happy: t > 7.2 || (t > 1.5 && t < 2.1) ? 1 : 0, dizzy: dizzy ? 1 + hit * .35 : 0, gaze: pLook,
      tilt: t > 5.1 && t < 5.9 ? -1 : 0, wobble: dizzy && t < 4.2 ? 1 : 0, blush: t > 5 && t < 6 ? 2 : 1,
      mouth: t < .45 ? [6, 5, 0] : t < 1.1 ? [3.5, 2, 3.5] : t < HIT ? [7, 6, 3] : t < 5.1 ? [7, 5, 4] : t < 5.9 ? [5, -3, 0] : t < 6.8 ? [5, 4, 0] : [7, 6, 4],
      l: at([[.42, [-13, 24]], [.56, [-22, -26], "out"], [1, [-13, 22]], [HIT, [-20, 10]], [HIT + .1, [-32, -18], "out"], [3.6, [-14, 22]], [5.1, [-14, 22]], [5.35, [-2, -44]], [5.65, [-2, -44]], [5.95, [-13, 24]], [7.05, [-13, 24]], [7.3, [-24, -20]], [9, [-22, -22]]], t),
      r: at([[.42, [13, 24]], [.56, [22, -26], "out"], [1, [13, 22]], [HIT, [13, 22]], [HIT + .1, [26, -14], "out"], [3.6, [14, 22]], [9, [14, 22]]], t),
      lw: t < HIT ? [ax - 4, ay + 20, carry] : null, le: 1,
      rw: t < HIT ? null : [...at([[6.5, [392, 150]], [7.15, [392, 150]], [7.6, [528, 196]], [9, [528, 196]]], t), at([[6.5, 0], [6.82, 1, "out"], [7, 1], [7.2, 0], [7.5, 0], [7.78, 1, "back"], [9, 1]], t)] });

    // Ferni: geri çekil, savur, tüyünü bile kıpırdatma
    const wind = at([[2.3, 0], [2.78, 1, "out"], [HIT, 1]], t), swing = at([[2.86, 0], [HIT, 1, "in"], [3.12, 1.35, "out"], [3.5, 1.2], [3.75, .3]], t);
    const five = at([[7.4, 0], [7.78, 1, "back"], [9, 1]], t), point = at([[4.75, 0], [5.1, 1, "back"], [7, 1], [7.25, 0]], t);
    F.pose({ x: q.x, y: G - at([[7.6, 0], [7.76, 8, "out"], [7.94, 0, "in"]], t), step: q.step, walk: q.walk, turn: at([[2.5, -1], [4.15, -1], [4.4, .8], [5.0, 0], [5.4, .1], [6.1, -.7], [9, -.7]], t), bend: -q.v * .055 + spring(t, HIT, 20, 14, 3) + spring(t, 5, 12, 13, 4) + Math.sin(t * 1.7 + 1) * 1.6,
      rot: at([[2.5, 0], [2.8, 10], [HIT, -9, "in"], [3.4, -5], [3.8, 0]], t), squash: at([[2.5, 0], [2.8, -.07], [HIT, .07], [3.3, 0], [7.48, 0], [7.6, -.07], [7.76, .06], [7.98, 0]], t),
      open: at([[3.9, 1], [3.98, .1], [4.06, 1], [6.3, 1], [6.38, .1], [6.46, 1]], t), happy: t > 7.5 ? 1 : 0, brow: at([[2.2, 0], [2.5, 1], [3.7, 1], [4.4, 0], [5.15, 0], [5.35, 1], [6.4, 1], [6.7, 0]], t), tilt: t > 2.5 && t < 3.2 ? 1 : 0, gaze: t < 3.3 ? [-.9, .1] : t < 4 ? [.3, -.9] : t < 5.3 ? [.4, -.9] : [-.9, 0],
      mouth: t < 3.2 ? [5, 1, 0] : t < 5 ? [6, 5, 0] : t < 6 ? [6, 6, 3] : [7, 7, t > 7.2 ? 4 : 0], le: -1, re: 1,
      l: at([[2.3, [-13, 24]], [2.8, [10, -62]], [2.86, [10, -62]], [HIT, [-40, -34], "in"], [3.14, [-44, -14], "out"], [3.5, [-34, -8]], [3.8, [-13, 24]], [9, [-13, 24]]], t),
      lw: [...at([[7.3, [518, 214]], [7.7, [528, 196]], [9, [528, 196]]], t), Math.max(point, five)],
      r: at([[3.4, [13, 24]], [3.8, [14, -34]], [4.2, [16, -30]], [9, [16, -26]]], t), rw: null });
    const H = F.pose.hand.l, wrist = at([[2.3, -20], [2.8, 48], [2.86, 48], [HIT, -78, "in"], [3.12, -88, "out"], [3.3, -66], [3.75, -50], [4.6, -30], [5.1, -57, "back"], [9, -57]], t) + point * Math.sin(t * 9) * 2, size = at([[2.45, 0], [2.7, 1, "back"], [3.22, 1], [3.42, 0, "in"], [4.7, 0], [5.0, .92, "back"], [7, .92], [7.2, 0, "in"]], t);
    show(leaf, size > .01); move(leaf, H[0], H[1], wrist, Math.max(.001, size));
    if (held) { [ax, ay] = F.pose.hand.r; ay -= 22; ar = 0; as = at([[3.95, .9], [4.15, 1, "back"], [7.15, 1], [7.45, 1.35, "back"], [9, 1.25]], t); }
    show(app, true); move(app, ax, ay, ar, as);

    show(trail, t > 2.88 && t < 3.12); if (t > 2.88 && t < 3.12) { const c = [q.x - 44, G - 78], u = Math.min(1, (t - 2.88) / .12) ** 3, a0 = mix(-1.0, -1.9, Math.max(0, hit / .12)), a1 = mix(-1.0, -2.95, u), pt = (a, r) => `${(c[0] + Math.cos(a) * r).toFixed(1)} ${(c[1] + Math.sin(a) * r).toFixed(1)}`; trail.setAttribute("d", `M${pt(a0, 100)}A100 100 0 0 0 ${pt(a1, 104)}L${pt(a1, 66)}A78 78 0 0 1 ${pt(a0, 100)}Z`); }
    const b = at([[HIT, 0], [HIT + .12, 1.1, "out"], [HIT + .22, 1], [3.6, 1], [3.75, 0, "in"]], t); show(burst, b > .01); move(burst, 78, 92, -9, Math.max(.001, b));
    show(stars, dizzy && hit > .35); [...stars.children].forEach((s, i) => { const a = hit * 5 + i * 2.1; move(s, p.x + Math.cos(a) * 46, G - 104 + Math.sin(a) * 12, hit * 90, 1.15 + Math.sin(a) * .35); });
    show(sparks, t > 7.76 && t < 8.15); move(sparks, 528, 188, 0, at([[7.76, .5], [8.15, 1.5, "out"]], t));
    move(bin, 52, G); move(lid, 24, G - 66, at([[1.7, 0], [2.1, -62, "back"], [3.3, -62], [3.55, 0, "in"]], t) + spring(t, 3.55, 7, 24, 7));
  };
}

/** Oynatıcı: görünür olunca bir kez, sonra düğmeyle. Bitince ya da durunca hiçbir şey çalışmaz. */
export function player(draw, length, still, onState = () => {}) {
  let t = 0, last = 0, id = 0;
  const tick = (now) => { t += Math.min(.05, (now - last) / 1000); last = now; draw(Math.min(t, length)); if (t < length) id = requestAnimationFrame(tick); else stop(); };
  const stop = () => { cancelAnimationFrame(id); id = 0; onState(false, t >= length); };
  const play = () => { if (id) return; if (t >= length) t = 0; last = performance.now(); id = requestAnimationFrame(tick); onState(true, false); };
  draw(still);
  return { play, stop, toggle: () => (id ? stop() : play()), seek: (v) => { stop(); draw(t = v); } };
}
