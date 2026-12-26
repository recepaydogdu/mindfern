// Kartlar: Potto notu alnına yapıştırıp uyur. Ferni savurur, Potto uykuda yana devrilir, yaprak dönüp Ferni'ye çarpar.
import { el, at, spring, mix } from "../maskot.js";
import { stage, cast, grow, pop, pane, typed, press, show, move, text, G } from "./ortak.js";
const WORDS = { tr: ["Fotosentez", "Bitkinin ışıkla besin yapması"], en: ["Photosynthesis", "How plants make food from light"] };
export const LENGTH = 8.8, WRONG = 1.7, STILL = 7.1;
const MISS = 2.75, HIT = 3.15, FIVE = 8.1, { sin, cos, min, max, PI } = Math;
/** Kartın içine sığsın diye iki satıra bölünür. */
const halves = (s) => { const w = s.split(" "), n = Math.ceil(w.length / 2); return [w.slice(0, n).join(" "), w.slice(n).join(" ")]; };

export function scene(svg, lang, narrow = false) {
  const S = stage(svg, lang, narrow), { P, F, leaf } = S, [term, mean] = WORDS[lang], [one, two] = halves(mean);
  const slip = el("g", {}, el("path", { class: "s-note s-note-0", d: "M-27-17H27V11L19 19H-27Z" }), el("path", { class: "s-spine", d: "M-18-7H16M-18 1H18M-18 9H6" })), snore = ["z", "z", "Z"].map((z) => el("text", { class: "s-text s-title s-head" }, z));
  const wide = lang === "en" ? 400 : 330, row = text("", 14 - wide / 2, 5, "s-title", "start"), entry = el("g", {}, el("rect", { x: -wide / 2, y: -19, width: wide, height: 38, rx: 9, class: "s-field" }), row);
  const front = el("g", {}, text(`${term}?`, 0, 6, "s-title s-head")), back = el("g", {}, text(one, 0, -5, "s-title"), text(two, 0, 15, "s-title")), card = el("g", {}, el("rect", { x: -104, y: -48, width: 208, height: 96, rx: 12, class: "s-paper" }), front, back);
  svg.replaceChildren(S.ground, card, entry, P.el, F.el, slip, ...snore, leaf, S.burst, S.stars, S.sparks);
  const act = cast({ px: [[0, 168], [4.1, 168], [4.7, 210], [LENGTH, 210]], hit: 99, five: FIVE, fx: [[0, 800], [1.5, 800], [2.25, 300, "out"], [HIT, 300], [HIT + .12, 330, "out"], [4.4, 330], [5.0, 540, "io"], [7.3, 540], [7.7, 490], [LENGTH, 490]] });
  const pan = [[0, 20], [4.3, 40], [5.0, 128], [LENGTH, 128]];

  return function draw(t) {
    S.view(pan, t); const a = act(t), h = t - HIT, asleep = t > .75 && t < HIT + .1, tip = at([[2.5, 0], [2.68, 1, "io"], [3.2, 1], [3.45, 0, "back"]], t), woke = t >= HIT + .1, dizzy = h > .05 && h < 1.15, breath = asleep ? sin(t * 3.2) : 0;
    P.pose({ ...a.P, rot: -tip * 38 + breath * 1.5, squash: breath * .025 + spring(t, HIT + .1, .12, 20, 5), y: a.P.y - at([[HIT + .1, 0], [HIT + .28, 26, "out"], [HIT + .46, 0, "in"]], t), open: asleep ? .1 : t < .75 ? 1 : h < .9 ? 1.25 : a.P.open, turn: woke ? .75 : .2, gaze: woke ? [.9, -.1] : [0, 0], mouth: asleep ? [3, 2, 1.5 + breath] : t < .75 ? [6, 5, 0] : h < 1 ? [3.5, 2, 3.5] : a.done ? [7, 6, 4] : [6, 5, 1], brow: h > .1 && h < 1.2 ? 1 : 0, tilt: h > .1 && h < 1.3 ? -1 : 0, blush: h > 1 && h < 2 ? 2 : 1, happy: a.done ? 1 : 0, dizzy: 0,
      l: tip > .1 ? [-20, 8] : a.P.l, r: at([[.1, [14, 22]], [.4, [-12, -4]], [.7, [14, 22]]], t), rw: t > 5.6 && t < 7.6 ? [306, 172, at([[6.2, 0], [6.45, 1], [6.7, 1], [6.95, 0]], t)] : a.P.rw });
    // Yaprak bir tam tur atıp Ferni'nin kendi yüzüne iner.
    const l = at([[2.1, [-13, 24]], [2.5, [12, -58], "out"], [MISS, [-48, -26], "in"], [2.92, [-34, 14], "lin"], [HIT, [10, -4], "lin"], [HIT + .4, [4, 4]], [4.2, [-13, 24]]], t), angle = at([[2.1, -10], [2.5, 46], [MISS, -96, "in"], [2.92, -190, "lin"], [HIT, -322, "lin"], [HIT + .5, -330], [3.9, -340]], t);
    F.pose({ ...a.F, l, rot: at([[2.2, 0], [2.5, 9], [MISS, -9, "in"], [HIT, 0], [HIT + .08, 17, "out"], [HIT + .4, -6], [HIT + .7, 0]], t) + (dizzy ? sin(h * 5) * 3 : 0), squash: spring(t, HIT, -.15, 20, 5), bend: a.F.bend + spring(t, HIT, 70, 15, 2.2), dizzy: dizzy ? 1 + h * .35 : 0, brow: at([[2, 0], [2.3, 1], [MISS, 1], [2.85, 0]], t), blush: h > 1.1 && h < 2.3 ? 2.4 : 1, gaze: t > 5 && t < 7.4 ? [-.8, -.8] : h > 1.1 && h < 1.8 ? [.6, .5] : a.F.gaze, mouth: t < MISS ? [5, 1, 0] : t < HIT ? [3, 1, 3] : dizzy ? [4, 3, 3] : a.F.mouth,
      lw: t < 7.4 ? [508, 64, at([[5.1, 0], [5.35, 1], [5.6, 1], [5.9, 0]], t)] : a.F.lw });
    const H = F.pose.hand.l, late = t > 4.6; pop(leaf, H[0], H[1], at([[2.1, 0], [2.35, 1, "back"], [3.6, 1], [3.85, 0, "in"], [5.1, 0], [5.35, .75, "back"], [5.6, .75], [5.85, 0, "in"]], t), late ? -76 + sin(t * 9) * 3 : angle);
    // Kâğıt önce elinde, sonra alnında; uyanınca düşer.
    const R = P.pose.hand.r, stuck = at([[.38, 0], [.42, 1]], t), r = -tip * 38 * PI / 180, fall = max(0, h - .3), hx = a.p.x + sin(-r) * -68 + 4, hy = G - 20 - cos(r) * 52,  fallen = hx + sin(fall * 7) * 22, fy = min(G - 14, hy + fall * 130);
    move(slip, fall ? fallen : mix(R[0], hx, stuck), fall ? fy : mix(R[1], hy - 9, stuck), fall ? sin(fall * 7) * 18 : -tip * 38 - 4); show(slip, t < 4.9);
    snore.forEach((e, i) => { const u = (t * .55 + i / 3) % 1; show(e, asleep && t > .95 && t < MISS); move(e, a.p.x + 40 + u * 26 + sin(u * 7) * 6, 222 - u * 78, 0, .7 + u * .8); e.setAttribute("opacity", min(1, (1 - u) * 2).toFixed(2)); });
    pop(entry, 350, 60, grow(4.95, t)); typed(row, `${term}: ${mean}`, 5.25, 6.05, t); const flip = at([[6.62, 0], [6.95, 1, "io"]], t), c = cos(flip * PI), s = grow(6.12, t); show(card, s > .01); card.setAttribute("transform", `translate(350 146) scale(${max(.001, s * max(.03, Math.abs(c))).toFixed(3)} ${s.toFixed(3)})`); show(front, s > .01 && c > 0); show(back, s > .01 && c <= 0);
    S.smack(t, HIT, 396, 150); S.dizzy(dizzy && h > .3, h, a.q.x); S.five(t, FIVE, a.mid, 228);
  };
}
