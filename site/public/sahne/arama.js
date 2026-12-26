// Arama: Potto defterleri rafa bakmadan fırlatır. İlk tokattan eğilip kurtulur, dönüşte yer. Ferni tek sözcük yazar.
import { el, at, spring, mix } from "../maskot.js";
import { stage, cast, grow, pop, pane, typed, press, show, move, text, G } from "./ortak.js";
const WORDS = { tr: ["çadır", "Kamp listesi", "Çadır, ip, fener"], en: ["tent", "Camping list", "Tent, rope, lamp"] };
export const LENGTH = 8.4, WRONG = 1.75, STILL = 6.5;
const HIT = 3.2, MISS = 2.66, FIVE = 7.7, THROW = [.35, .65, .95, 1.25, 1.55, 1.85], { sin, cos, min, max, PI } = Math;
const LAND = [[232, 4], [300, -5], [262, 6], [340, 3], [286, -4], [384, 5]], TONE = [0, 1, 2, 1, 0, 2];

export function scene(svg, lang, narrow = false) {
  const S = stage(svg, lang, narrow), { P, F, leaf } = S, [word, name, line] = WORDS[lang];
  const books = LAND.map((_, i) => el("g", {}, el("rect", { x: -25, y: -17, width: 50, height: 34, rx: 4, class: `s-note s-note-${TONE[i]}` }), el("path", { class: "s-spine", d: "M-15-17V17M-5-5H15M-5 4H8" })));
  const shelf = el("g", {}, el("path", { class: "s-bin", d: "M36 118H128V126H36ZM36 178H128V186H36Z" }), ...[0, 1, 2, 3, 4].map((i) => el("rect", { x: 44 + i * 16, y: 80 + (i % 3) * 5, width: 13, height: 38 - (i % 3) * 5, rx: 2, class: `s-note s-note-${i % 3}` })));
  const query = text("", -92, -23, "s-title", "start"), glass = el("path", { class: "s-arrow", d: "M-106-35a6 6 0 1 0 .1 0M-101-24l5 5" });
  const hit = el("g", {}, el("rect", { x: -118, y: -24, width: 236, height: 50, rx: 8, class: "s-pick" }), el("rect", { x: -108, y: -13, width: 20, height: 26, rx: 3, class: "s-note s-note-1" }), text(name, -78, -3, "s-title s-head", "start"), text(line, -78, 15, "s-title s-small", "start"));
  const box = pane(262, 132, el("rect", { x: -118, y: -44, width: 236, height: 32, rx: 8, class: "s-field" }), glass, query, hit);
  svg.replaceChildren(S.ground, shelf, box, P.el, ...books, F.el, leaf, S.burst, S.stars, S.sparks);
  const act = cast({ px: [[0, 150], [HIT, 150], [HIT + .12, 122, "out"], [4.1, 130], [4.75, 212], [LENGTH, 214]], hit: HIT, five: FIVE,
    fx: [[0, 800], [1.6, 800], [2.35, 262, "out"], [HIT + .3, 262], [4.2, 540, "io"], [6.9, 540], [7.3, 494], [LENGTH, 494]] });
  const pan = [[0, 10], [3.4, 10], [4.2, 150], [6.5, 140], [LENGTH, 130]];

  return function draw(t) {
    S.view(pan, t); const a = act(t), now = THROW.findIndex((e) => t < e), pull = now < 0 ? 0 : at([[THROW[now] - .26, 0], [THROW[now] - .1, 1], [THROW[now], 0]], t), duck = at([[2.42, 0], [2.56, 1, "out"], [2.86, 1], [3.06, 0, "back"]], t);
    P.pose({ ...a.P, turn: t < 2.1 ? -.8 : a.P.turn, squash: a.P.squash - duck * .42, rot: a.P.rot - duck * 8 + (t < 2.05 ? sin(t * 21) * 3 : 0), gaze: t < 2.1 ? [-.8, -.3] : duck > .5 ? [.6, .7] : a.P.gaze, mouth: t < 2.1 ? [5, 1, 3] : duck > .5 ? [6, 5, 2] : t < HIT ? [6, 6, 3] : a.P.mouth, happy: duck > .5 || a.done ? 1 : 0,
      l: now >= 0 ? [-14 - pull * 22, 20 - pull * 60] : a.P.l, r: now >= 0 ? at([[THROW[now] - .16, [18, 6]], [THROW[now] - .02, [30, -38], "out"], [THROW[now], [18, 6]]], t) : duck ? [10, 12] : a.P.r });
    // İlk savuruş Potto'nun üstünden geçer, ters yönden geri gelir.
    const arm = at([[2.2, [-13, 24]], [2.44, [16, -62], "out"], [MISS, [-54, -46], "in"], [2.84, [-58, -40], "out"], [3.02, [-62, -34]], [HIT, [-30, -14], "in"], [HIT + .14, [6, -30], "out"], [HIT + .6, [-13, 24]]], t), angle = at([[2.2, -10], [2.44, 52], [MISS, -84, "in"], [2.84, -128, "out"], [3.02, -150], [HIT, -62, "in"], [HIT + .14, 20, "out"], [3.9, 0], [4.6, -60]], t);
    F.pose({ ...a.F, l: arm, brow: at([[MISS, 0], [2.8, 1.4], [3.02, 1.4], [HIT, 0]], t), rot: at([[2.2, 0], [2.44, 8], [MISS, -8, "in"], [3.02, -9], [HIT, 5, "in"], [3.7, 0]], t), gaze: t > 4.4 && t < 6.4 ? [-.8, -.7] : a.F.gaze, lw: t < 6.6 ? [456, 128, at([[4.45, 0], [4.7, 1], [6.1, 1], [6.4, 0]], t)] : a.F.lw });
    const H = F.pose.hand.l; pop(leaf, H[0], H[1], at([[2.2, 0], [2.42, 1, "back"], [3.5, 1], [3.7, 0, "in"], [4.45, 0], [4.7, .8, "back"], [6.1, .8], [6.35, 0, "in"]], t), t > 4.4 ? -74 + sin(t * 9) * 3 : angle);
    books.forEach((e, i) => { const T = THROW[i], u = min(1, max(0, (t - T) / .62)), [x, r] = LAND[i], y = G - 17 - (i > 2 ? 22 : 0) - (i > 4 ? 12 : 0), from = P.pose.hand.l, tidy = at([[4.0 + i * .07, 0], [4.35 + i * .07, 1, "in"]], t);
      show(e, t > T - .16 && tidy < .99); if (t < T) move(e, from[0], from[1] - 8, -20, .8); else move(e, mix(mix(182, x, u), 350, tidy), mix(mix(230, y, u) - 4 * 96 * u * (1 - u), 108, tidy), r + (1 - u) * 330 * (i % 2 ? 1 : -1), 1 - tidy * .95); });
    pop(box, 350, 108, grow(4.3, t)); typed(query, word, 4.85, 5.45, t); pop(hit, 0, 30, grow(5.6, t) * press(6.35, t));
    S.smack(t, HIT, 232, 178); S.dizzy(a.dizzy && a.h > .35, a.h, a.p.x); S.five(t, FIVE, a.mid, 228);
  };
}
