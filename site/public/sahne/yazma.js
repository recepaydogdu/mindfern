// Yazma: Potto menü üstüne menü açar, altında kalır. Ferni zıplayıp tepeden vurur, boş satıra tek işaret yazar.
import { el, at, spring, mix } from "../maskot.js";
import { stage, cast, grow, pop, pane, typed, press, show, move, text, G } from "./ortak.js";
const WORDS = { tr: ["Alışveriş", "Başlık", "Yapılacak", "Tablo", "Süt al"], en: ["Shopping", "Heading", "To-do", "Table", "Buy milk"] };
export const LENGTH = 8.4, WRONG = 2.3, STILL = 6.35;
const HIT = 3.1, FIVE = 7.7, OPEN = [.45, .8, 1.15, 1.5, 1.85], { sin, min, max } = Math;

export function scene(svg, lang, narrow = false) {
  const S = stage(svg, lang, narrow), { P, F, leaf } = S, [title, ...names] = WORDS[lang];
  const slash = el("text", { x: -112, y: 14, class: "s-text s-title s-big" }), item = text("", -88, 14, "s-title", "start"), box = el("g", {}, el("rect", { x: -9, y: -9, width: 18, height: 18, rx: 4, class: "s-empty" }));
  const page = pane(250, 158, text(title, -112, -30, "s-title s-head", "start"), el("path", { class: "s-soft", d: "M-109 -13H20" }), slash, item, box);
  const rows = names.slice(0, 3).map((w, i) => el("g", {}, el("rect", { x: -62, y: -14, width: 124, height: 28, rx: 7, class: i === 1 ? "s-ink" : "s-none" }), text(w, -48, 5, i === 1 ? "s-on" : "s-title", "start")));
  const menu = el("g", {}, el("rect", { x: -70, y: -6, width: 140, height: 102, rx: 10, class: "s-paper" }), ...rows); rows.forEach((e, i) => move(e, 0, 14 + i * 31));
  const lists = OPEN.map((_, i) => el("g", {}, el("rect", { x: -56, y: -36, width: 112, height: 72, rx: 9, class: "s-paper" }), el("path", { class: "s-soft", d: `M-42-20H${10 + i * 7}M-42-2H${36 - i * 6}M-42 16H${4 + i * 8}` })));
  svg.replaceChildren(S.ground, page, P.el, F.el, menu, ...lists, leaf, S.burst, S.stars, S.sparks);
  const SPOT = [[262, 96, -6], [330, 74, 5], [222, 150, 7], [296, 158, -4], [196, 200, -9]];
  const act = cast({ px: [[0, 150], [2.0, 150], [HIT, 160], [4.3, 160], [4.8, 206], [7.0, 206], [7.4, 214], [LENGTH, 214]], hit: HIT, five: FIVE,
    fx: [[0, 800], [1.7, 800], [2.35, 500, "out"], [2.6, 500], [HIT, 232, "lin"], [HIT + .2, 232], [3.9, 520, "io"], [7.0, 520], [7.4, 494], [LENGTH, 494]] });
  const pan = [[0, 20], [2.2, 60], [2.6, 60], [3.4, 20], [3.9, 130], [LENGTH, 130]];

  return function draw(t) {
    S.view(pan, t); const a = act(t), jump = at([[2.6, 0], [2.88, 138, "out"], [HIT, 104, "in"], [HIT + .28, 150, "out"], [3.75, 0, "in"]], t), buried = t > 1.9 && t < HIT, now = OPEN.findIndex((e) => t < e), reach = now < 0 ? 0 : at([[OPEN[now] - .28, 0], [OPEN[now], 1]], t);
    pop(page, 352, 122, 1); const tap = at([[2.55, 0], [2.62, -.1], [2.75, .1], [3.6, .05], [3.78, -.12, "in"], [3.98, 0]], t);
    P.pose({ ...a.P, squash: at([[HIT, 0], [HIT + .06, -.42, "out"], [HIT + .3, .12], [HIT + .5, 0]], t) + (now >= 0 ? spring(t, OPEN[max(0, now - 1)], -.06, 24, 7) : 0), rot: a.dizzy ? sin(a.h * 5) * 3 : buried ? sin(t * 22) * 2.5 : 0, turn: a.P.turn * (buried ? 0 : 1), gaze: t < 1.9 ? [.8, -.7] : a.P.gaze,
      mouth: t < 1.9 ? [5, 4, 3] : buried ? [4, -3, 2] : a.P.mouth, r: buried ? [30, -26 + sin(t * 24) * 6] : a.P.r, l: buried ? [-30, -26 + sin(t * 24 + 1) * 6] : a.P.l,
      rw: now >= 0 ? [SPOT[now][0], SPOT[now][1], reach] : t > 5.7 && t < 7 ? [334, 196, at([[5.75, 0], [6.0, 1], [6.35, 1], [6.6, 0]], t)] : a.P.rw });
    F.pose({ ...a.F, y: a.F.y - jump, squash: tap, walk: jump > 1 ? 0 : a.F.walk, l: jump > 1 ? at([[2.6, [-13, 24]], [2.88, [-4, -64], "out"], [HIT, [-34, 18], "in"], [3.7, [-20, 10]]], t) : [-13, 24],
      lw: t < 5.6 ? [452, 142, at([[4.0, 0], [4.25, 1], [5.1, 1], [5.4, 0]], t)] : a.F.lw, gaze: t > 4 && t < 6 ? [-.9, -.6] : a.F.gaze });
    const H = F.pose.hand.l; pop(leaf, H[0], H[1], at([[2.5, 0], [2.7, 1, "back"], [3.35, 1], [3.55, 0, "in"], [4.0, 0], [4.2, .85, "back"], [5.1, .85], [5.35, 0, "in"]], t), at([[2.6, 20], [2.88, 34], [HIT, -118, "in"], [3.5, -100], [3.9, -70], [4.25, -84]], t) + (t > 4.2 && t < 5.2 ? sin(t * 9) * 3 : 0));
    // Menüler açılır, Potto'nun üstüne yığılır, tokatta dağılır.
    lists.forEach((e, i) => { const [x, y, r] = SPOT[i], fall = at([[1.72 + i * .05, 0], [2.05 + i * .05, 1, "in"]], t), out = max(0, a.h), away = min(1, out / .8), side = i % 2 ? 1 : -1;
      pop(e, mix(x, 152 + side * i * 5, fall) + side * out * 260, mix(y, 250 - i * 19, fall) - out * 330 + out * out * 520, grow(OPEN[i], t, .22) * (1 - away ** 3), mix(r, r * 1.6, fall) + side * out * 300); });
    // Doğrusu: "/" yazılır, menü satırın altında açılır, Yapılacak seçilir.
    const picked = t > 6.2; if (slash.textContent !== (t > 4.45 && !picked ? "/" : "")) slash.textContent = t > 4.45 && !picked ? "/" : "";
    pop(menu, 312, 146, at([[4.6, 0], [4.9, 1, "back"], [6.2, 1], [6.35, 0, "in"]], t)); move(rows[1], 0, 45, 0, press(6.12, t)); pop(box, -100, 9, grow(6.2, t)); typed(item, names[3], 6.4, 6.95, t);
    S.smack(t, HIT, 238, 92); S.dizzy(a.dizzy && a.h > .35, a.h, a.p.x); S.five(t, FIVE, a.mid, 228);
  };
}
