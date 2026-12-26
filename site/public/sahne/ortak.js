// Rehber sahnelerinin ortak parçaları: yaprak, "Şap!", dönen yıldızlar, beşlik kıvılcımı, yürüyüş.
import { el, at, spring, mascot, frond } from "../maskot.js";
import { G, show, move, star, text } from "../tokat.js";
export { G, show, move, text };
export const SMACK = { tr: "Şap!", en: "Smack!" };
/** Yürüyüş, gidilen yoldan çıkar: ayak kaymaz, hız kesilince adım da kesilir. */
export const gait = (keys, t) => { const v = (at(keys, t + .03) - at(keys, t - .03)) / .06; return { x: at(keys, t), step: at(keys, t) / 9.5, walk: Math.min(1, Math.abs(v) / 90), v }; };
const { sin, min, max } = Math;
/** Verilen anlarda göz kırpma. */
export const blink = (t, ...when) => (when.some((w) => Math.abs(t - w) < .05) ? .1 : 1);

export function stage(svg, lang, narrow) {
  svg.setAttribute("viewBox", "0 0 700 350"); svg.classList.toggle("dar", narrow);
  const P = mascot("potto"), F = mascot("ferni"), leaf = el("g", {}, el("path", { class: "m-leaf" }), el("path", { class: "m-stem" })), [l, s] = frond(0, 0, -90, 74, 0, 0, 1.25);
  leaf.children[0].setAttribute("d", l); leaf.children[1].setAttribute("d", s);
  const burst = el("g", {}, el("path", { class: "s-hit", d: star(lang === "en" ? 41 : 33) }), el("text", { class: "s-shout", "text-anchor": "middle", y: 8 }, SMACK[lang]));
  const stars = el("g", {}, ...[0, 1, 2].map(() => el("path", { class: "s-hit", d: "M0-7L2-2L7 0L2 2L0 7L-2 2L-7 0L-2-2Z" })));
  const sparks = el("g", {}, ...[0, 1, 2, 3, 4].map((i) => el("path", { class: "s-hit", d: "M0-2.500H11V2.500H0Z", transform: `rotate(${-150 + i * 30}) translate(12 0)` })));
  return {
    P, F, leaf, burst, stars, sparks, ground: el("path", { class: "s-ground", d: `M10 ${G}H690` }),
    /** Dar ekranda görüş daralır ve olayı izler. */
    view: (keys, t) => { if (narrow) svg.setAttribute("viewBox", `${at(keys, t).toFixed(1)} 0 445 350`); },
    smack: (t, hit, x, y) => { const b = at([[hit, 0], [hit + .12, 1.1, "out"], [hit + .22, 1], [hit + .6, 1], [hit + .75, 0, "in"]], t); show(burst, b > .01); move(burst, x, y, -9, Math.max(.001, b)); },
    dizzy: (on, u, x) => { show(stars, on); [...stars.children].forEach((e, i) => { const a = u * 5 + i * 2.1; move(e, x + Math.cos(a) * 46, G - 104 + Math.sin(a) * 12, u * 90, 1.15 + Math.sin(a) * .35); }); },
    five: (t, when, x, y) => { show(sparks, t > when && t < when + .4); move(sparks, x, y, 0, at([[when, .5], [when + .4, 1.5, "out"]], t)); },
  };
}

/** İki oyuncunun ortak oyunu: yürüyüş, tokadın etkisi, sondaki beşlik. Sahne yalnız kendine özgü duruşu ekler.
    px ve fx yürüyüş yollarıdır; Potto solda, Ferni sağda biter ve aralarında beşlik çakarlar. */
export const cast = ({ px, fx, hit, five, push = -1 }) => {
  const mid = (px.at(-1)[1] + fx.at(-1)[1]) / 2;
  return (t) => {
    const p = gait(px, t), q = gait(fx, t), h = t - hit, dizzy = h > .05 && h < 1.4, done = t > five - .25, high = at([[five - .35, 0], [five, 1, "back"], [five + 9, 1]], t);
    const hop = (n) => at([[five - .15, 0], [five, n, "out"], [five + .17, 0, "in"]], t), up = [[five - .35, [0, 0]], [five, [1, 1], "back"]], arm = (a, b) => { const [u] = at(up, t); return [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]; };
    return { p, q, h, dizzy, done, mid,
      P: { x: p.x, y: G - hop(14), step: p.step, walk: p.walk, turn: .75, bend: -p.v * .08 + spring(t, hit, 86 * push, 15, 2.1) + sin(t * 2.1) * 2,
        rot: at([[hit, 0], [hit + .08, 24 * push, "out"], [hit + .35, -9 * push], [hit + .6, 4 * push], [hit + .8, 0]], t) + (dizzy ? sin(h * 5) * 3 * min(1, h) : 0), squash: spring(t, hit, -.16, 20, 5),
        curl: 1 - at([[hit, 0], [hit + .1, .75, "out"], [hit + .75, .1], [hit + 1.05, 0]], t), open: blink(t, 1.1, hit + 2.1), happy: done ? 1 : 0, dizzy: dizzy ? 1 + h * .35 : 0, blush: h > 1.4 && h < 2.4 ? 2 : 1, tilt: h > 1.4 && h < 2.1 ? -1 : 0, wobble: dizzy && h < .75 ? 1 : 0,
        mouth: h < 0 ? [6, 5, 2] : h < 1.4 ? [4, 3, 3] : done ? [7, 6, 4] : [6, 4, 0], gaze: h > 0 && h < 1.4 ? [0, 0] : [.9, -.4],
        l: arm(at([[hit, [-14, 22]], [hit + .1, [-34, -12], "out"], [hit + .7, [-14, 22]]], t), [-23, -21]), r: at([[hit, [14, 22]], [hit + .1, [28, -14], "out"], [hit + .7, [14, 22]]], t), rw: [mid, 236, high] },
      F: { x: q.x, y: G - hop(8), step: q.step, walk: q.walk, turn: -.9, bend: -q.v * .05 + spring(t, hit, 16, 14, 3) + sin(t * 1.7 + 1) * 1.6, open: blink(t, hit + 1.2, five - .6), happy: done ? 1 : 0, brow: at([[hit - .7, 0], [hit - .4, 1], [hit + .7, 1], [hit + 1, 0]], t), gaze: [-.9, .1],
        mouth: h < .3 ? [5, 1, 0] : [6, 6, done ? 4 : 0], l: [-13, 24], r: [13, 24], re: 1, lw: [mid, 236, high] } };
  };
};
/** Tokadın bilek hareketi: geri çekil, savur, bırak. Elin yeri ve yaprağın açısı birlikte döner. */
export const swing = (hit, t) => ({ hand: at([[hit - .7, [-13, 24]], [hit - .2, [10, -62], "out"], [hit - .14, [10, -62]], [hit, [-40, -34], "in"], [hit + .14, [-44, -14], "out"], [hit + .5, [-34, -8]], [hit + .8, [-13, 24]]], t), angle: at([[hit - .7, -20], [hit - .2, 48], [hit - .14, 48], [hit, -78, "in"], [hit + .12, -88, "out"], [hit + .75, -50]], t), size: at([[hit - .55, 0], [hit - .3, 1, "back"], [hit + .25, 1], [hit + .45, 0, "in"]], t) });
export const grow = (from, t, d = .35) => at([[from, 0], [from + d, 1, "back"]], t);
/** Ölçeğiyle birlikte görünür ya da kaybolur. */
export const pop = (e, x, y, s, r = 0) => { show(e, s > .01); move(e, x, y, r, max(.001, s)); };
/** Pencere: köşesinde üç nokta olan kâğıt. Ortası 0,0. */
export const pane = (w, h, ...kids) => el("g", {}, el("rect", { x: -w / 2, y: -h / 2, width: w, height: h, rx: 12, class: "s-paper" }), el("path", { class: "s-soft", d: [0, 1, 2].map((i) => `M${-w / 2 + 15 + i * 13} ${-h / 2 + 14}h.1`).join("") }), ...kids);
/** Yazı harf harf gelir; arkasında imleç durur. */
export const typed = (e, words, from, to, t) => { const s = words.slice(0, Math.round(at([[from, 0], [to, words.length, "lin"]], t))) + (t > from - .3 && t < to + .25 ? "|" : ""); if (e.textContent !== s) e.textContent = s; };
/** Basılan düğme bir an küçülür. */
export const press = (when, t) => at([[when - .08, 1], [when, .9, "in"], [when + .2, 1, "back"]], t);
