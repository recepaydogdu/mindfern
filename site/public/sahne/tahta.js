// Tahta: Potto notları gelişigüzel yapıştırır, düşerler. Ferni uzaktan yaprağını fırlatır, notları okla bağlar.
import { el, at, spring, mix } from "../maskot.js";
import { stage, gait, blink, show, move, text, G } from "./ortak.js";
const WORDS = { tr: ["Yol bul", "Çadır al", "Kampa git"], en: ["Find a route", "Buy a tent", "Go camping"] };
export const LENGTH = 9, WRONG = 2.62, STILL = 7.05;
const HIT = 3.55, { sin, cos, min, max, PI } = Math;
// Her not: Potto'nun koyduğu yer, düştüğü yer, doğru yeri.
const MESS = [[250, 116, -15], [336, 84, 12], [318, 176, -24]], FLOOR = [[232, G - 13, 6], [350, G - 12, -7], [434, G - 13, 9]], NEAT = [[258, 96], [350, 168], [442, 96]];
const PUT = [.62, 1.08, 1.54], FALL = [2.16, 2.34, 2.0], RISE = [4.95, 5.12, 5.29];
const LINES = [[[258, 123], [258, 156], [270, 168], [299, 168]], [[401, 168], [430, 168], [442, 156], [442, 127]]];
const along = ([a, b, c, d], u) => [0, 1].map((i) => a[i] * (1 - u) ** 3 + 3 * b[i] * u * (1 - u) ** 2 + 3 * c[i] * u * u * (1 - u) + d[i] * u ** 3);

export function scene(svg, lang, narrow = false) {
  const S = stage(svg, lang, narrow), { P, F, leaf } = S;
  const board = el("g", {}, el("rect", { x: 196, y: 44, width: 308, height: 172, rx: 12, class: "s-paper" }), el("path", { class: "s-dots", d: Array.from({ length: 11 * 6 }, (_, i) => `M${222 + (i % 11) * 26} ${64 + Math.floor(i / 11) * 26}h.1`).join("") }));
  const notes = WORDS[lang].map((w, i) => el("g", {}, el("path", { class: `s-note s-note-${i}`, d: "M-48-26H38L48-16V26H-48Z" }), text(w, 0, 5, "s-note-text")));
  const arrows = LINES.map(([a, b, c, d]) => el("g", {}, el("path", { class: "s-arrow", d: `M${a}C${b} ${c} ${d}`, pathLength: 1, "stroke-dasharray": "1 2" }), el("path", { class: "s-arrow" })));
  arrows[0].children[1].setAttribute("d", "M290 160L299 168L290 176"); arrows[1].children[1].setAttribute("d", "M434 136L442 127L450 136");
  svg.replaceChildren(S.ground, board, ...arrows, P.el, F.el, ...notes, leaf, S.burst, S.stars, S.sparks);

  const px = [[0, 118], [.2, 118], [.6, 150], [1.05, 168], [1.5, 172], [1.85, 140], [HIT, 140], [HIT + .12, 108, "out"], [4.1, 118], [5.6, 118], [6.05, 152], [7.35, 152], [7.75, 212], [LENGTH, 212]];
  const fx = [[0, 800], [2.3, 800], [2.95, 606, "out"], [4.45, 606], [5.0, 566], [7.35, 566], [7.75, 492], [LENGTH, 492]], pan = [[0, 20], [2.4, 20], [3.0, 245], [3.3, 245], [3.6, 20], [4.2, 20], [4.8, 140], [5.95, 140], [6.25, 70], [7.2, 70], [7.75, 122], [LENGTH, 122]];

  return function draw(t) {
    S.view(pan, t);
    const p = gait(px, t), q = gait(fx, t), hit = t - HIT, dizzy = hit > .05 && t < 5, covered = t > 2.6 && t < HIT;
    const draws = [at([[6.2, 0], [6.85, 1]], t), at([[5.6, 0], [6.1, 1]], t)];

    const hop = at([[.5, 0], [.62, 12, "out"], [.76, 0, "in"], [.96, 0], [1.08, 22, "out"], [1.22, 0, "in"], [7.8, 0], [7.95, 14, "out"], [8.12, 0, "in"]], t), pile = [p.x - 60, G - 56];
    // Sıradaki notu alır, duvara vurur.
    const now = PUT.findIndex((e) => t < e + .12), busy = now < 0 ? 0 : at([[PUT[now] - .3, 0], [PUT[now] - .02, 1], [PUT[now] + .05, 1], [PUT[now] + .12, .6]], t);
    const reach = now < 0 ? null : [MESS[now][0] - 8, MESS[now][1] + 12, busy], pen = along(LINES[0], draws[0]);
    P.pose({ x: p.x, y: G - hop, step: p.step, walk: p.walk, bend: -p.v * .08 + spring(t, HIT, -86, 15, 2.1) + spring(t, 6.9, 14) + sin(t * 2.1) * 2,
      turn: at([[0, .6], [1.6, .7], [1.85, 0], [2.6, 0], [HIT, 0], [HIT + .12, -.5], [4.9, .2], [5.2, .8], [LENGTH, .8]], t),
      rot: at([[1.7, 0], [1.95, -5], [2.55, -3], [HIT, 0], [HIT + .08, -24, "out"], [3.9, 9], [4.15, -4], [4.35, 0], [6.1, 0], [6.3, 6], [6.95, 0]], t) + (dizzy ? sin(hit * 5) * 3 * min(1, hit) : 0) + (covered ? sin(t * 24) * 3 : 0),
      squash: PUT.reduce((a, e) => a + spring(t, e, .06, 24, 7), 0) + spring(t, 2.62, -.09, 22, 6) + spring(t, HIT, -.16, 20, 5), curl: 1 - at([[2.6, 0], [2.7, .4, "out"], [3.2, .1], [HIT, .1], [HIT + .1, .75, "out"], [4.3, .1], [4.6, 0]], t),
      open: blink(t, 1.98, 5.4, 7.2), happy: (t > 1.8 && t < 2.35) || t > 7.75 ? 1 : 0, dizzy: dizzy ? 1 + hit * .35 : 0, gaze: t < 1.7 ? [.8, -.7] : t < 5 ? [0, 0] : [.9, -.6], tilt: t > 5 && t < 5.8 ? -1 : 0, blush: t > 5 && t < 6 ? 2 : 1, wobble: dizzy && t < 4.3 ? 1 : 0,
      mouth: t < 1.7 ? [6, 5, 2] : t < 2.5 ? [7, 7, 4] : t < 5 ? [4, 3, 3] : t < 5.8 ? [4, 2, 3] : t < 7 ? [5, 4, 0] : [7, 6, 4],
      l: at([[1.7, [-14, 8]], [1.95, [-13, 24]], [2.6, [-13, 24]], [2.75, [-30, -26], "out"], [HIT, [-30, -30]], [HIT + .1, [-34, -10], "out"], [4.2, [-14, 22]], [7.7, [-14, 22]], [7.95, [-24, -20]], [LENGTH, [-22, -22]]], t).map((n, i) => n + (covered ? sin(t * 26 + i) * 6 : 0)),
      r: at([[1.7, [13, 24]], [2.6, [13, 24]], [2.75, [30, -26], "out"], [HIT, [30, -30]], [HIT + .1, [28, -14], "out"], [4.2, [14, 22]], [LENGTH, [14, 22]]], t).map((n, i) => n + (covered ? sin(t * 26 + i + 2) * 6 : 0)),
      rw: t < 1.8 ? reach : t > 6 && t < 7.2 ? [...pen, at([[6.02, 0], [6.2, 1], [6.87, 1], [7.1, 0]], t)] : [352, 236, at([[7.6, 0], [7.95, 1, "back"], [LENGTH, 1]], t)] });

    // Ferni: yaprağı bumerang gibi atar, sonra notları kaldırıp ilk oku çeker.
    const throwing = at([[2.95, 0], [3.2, 1, "out"], [3.3, 1]], t), tip = along(LINES[1], draws[1]);
    const conduct = at([[4.6, [-24, 0]], [4.85, [-34, 16]], [5.3, [-40, -52], "out"], [5.5, [-36, -44]]], t);
    F.pose({ x: q.x, y: G - at([[7.8, 0], [7.95, 8, "out"], [8.12, 0, "in"]], t), step: q.step, walk: q.walk, turn: -.9, bend: -q.v * .05 + spring(t, 3.32, 18, 14, 3) + sin(t * 1.7 + 1) * 1.6, rot: at([[2.95, 0], [3.2, 9], [3.32, -9, "in"], [3.7, -3], [4, 0]], t), squash: at([[2.95, 0], [3.2, -.06], [3.32, .06], [3.6, 0]], t),
      open: blink(t, 4.5, 7.3), happy: t > 7.8 ? 1 : 0, brow: at([[2.7, 0], [2.95, 1], [4, 1], [4.4, 0], [6.15, 0], [6.35, 1], [7, 0]], t), gaze: t < 4.6 ? [-.9, .1] : t < 6.2 ? [-.8, -.7] : [-.9, 0], mouth: t < 3.3 ? [5, 1, 0] : t < 4.6 ? [6, 5, 0] : [6, 6, t > 7.6 ? 4 : 1],
      l: t < 4.5 ? at([[2.95, [-13, 24]], [3.2, [22, -58]], [3.32, [-46, -26], "in"], [3.6, [-40, -20]], [4.3, [-30, -30]], [4.5, [-24, 0]]], t) : t < 5.6 ? conduct : [-13, 24], r: [13, 24], re: 1,
      lw: t < 5.4 ? null : t < 7.2 ? [...tip, at([[5.4, 0], [5.58, 1], [6.15, 1], [6.4, 0]], t)] : [352, 236, at([[7.6, 0], [7.95, 1, "back"], [LENGTH, 1]], t)] });

    // Yaprak: elde, havada, yine elde.
    const H = F.pose.hand.l, face = [p.x + 26, G - 56]; let lx = H[0], ly = H[1], lr = at([[2.95, -20], [3.2, 46], [3.32, -70, "in"], [4.25, -40], [4.85, -70], [5.3, -10, "out"]], t);
    if (t > 3.32 && t < HIT) { const u = (t - 3.32) / (HIT - .0 - 3.32); lx = mix(H[0], face[0], u); ly = mix(H[1], face[1], u) - sin(u * PI) * 16; lr = -70 - u * 380; }
    else if (t >= HIT && t < 4.25) { const u = hit / .7, v = 1 - (1 - u) ** 1.6; lx = mix(166, H[0], v); ly = mix(G - 56, H[1], v) - sin(u * PI) * 128; lr = -90 + u * 770; }
    const size = at([[2.9, 0], [3.1, 1, "back"], [5.35, 1], [5.55, 0, "in"]], t); show(leaf, size > .01); move(leaf, lx, ly, lr, max(.001, size));
    S.smack(t, HIT, 214, 196); S.dizzy(dizzy && hit > .35, hit, p.x); S.five(t, 7.95, 352, 228);

    notes.forEach((e, i) => {
      let [x, y, r] = MESS[i], s = 1;
      if (t < PUT[i]) { const u = i === now ? busy : 0, d = PUT[i] - .3; if (t < d) { [x, y] = pile; x += i * 3; y -= i * 4; r = -8 + i * 7; s = .72; } else { const H = P.pose.hand.r; x = mix(pile[0], H[0] + 8, u); y = mix(pile[1], H[1] - 12, u); r *= u; s = mix(.72, 1, u); } }
      else if (t < FALL[i]) r += spring(t, PUT[i], 5, 26, 5) + max(0, t - FALL[i] + .3) * 40 * (i % 2 ? 1 : -1);
      else if (t < RISE[i]) {
        const [fx2, fy, fr] = FLOOR[i], T = i ? .75 : .5, u = min(1, (t - FALL[i]) / T);
        if (!i && t < HIT + .02) { const v = u * u * (3 - 2 * u); x = mix(x, p.x + 1, v); y = mix(y, G - 48, v); r = mix(r, 4, v) + (covered ? sin(t * 24) * 4 : sin(u * PI * 2) * 16); }
        else if (!i) { const w = min(1, hit / .8); x = mix(141, fx2, w); y = mix(G - 48, fy, w) - 4 * 74 * w * (1 - w); r = 4 + w * (fr + 356); }
        else { x = mix(x, fx2, u) + sin(u * PI * 3) * 20 * (1 - u); y = mix(y, fy, u ** 1.5); r = mix(r, fr, u) + sin(u * PI * 3) * 20 * (1 - u); }
      } else { const u = at([[RISE[i], 0], [RISE[i] + .42, 1, "back"]], t); x = mix(FLOOR[i][0], NEAT[i][0], u); y = mix(FLOOR[i][1], NEAT[i][1], u); r = FLOOR[i][2] * (1 - u); }
      const lying = t >= FALL[i] && t < RISE[i] + .1 && y > G - 40 ? 1 : 0, flat = lying ? mix(1, .5, min(1, (y - G + 40) / 27)) : 1;
      e.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${r.toFixed(1)}) scale(${s.toFixed(3)} ${(s * flat).toFixed(3)})`);
    });
    arrows.forEach((e, i) => { show(e, draws[i] > .01); e.children[0].setAttribute("stroke-dashoffset", (1 - draws[i]).toFixed(3)); show(e.children[1], draws[i] > .97); });
  };
}
