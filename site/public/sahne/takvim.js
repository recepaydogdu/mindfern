// Takvim: Potto dişçiyi eline yazar, çiçeği sularken yazı akar. Ferni ıslak yaprakla vurur, aynı satırı ana sayfaya yazar.
import { el, at, spring, mix } from "../maskot.js";
import { stage, cast, swing, grow, pop, pane, typed, press, show, move, text, G } from "./ortak.js";
const WORDS = { tr: ["yarın 15.00 dişçi", "Dişçi", "Yarın", "15.00"], en: ["dentist tomorrow 3pm", "Dentist", "Tomorrow", "3 pm"] };
export const LENGTH = 8.6, WRONG = 2.0, STILL = 6.7;
const HIT = 3.3, FIVE = 7.9, { sin, cos, min, max, PI } = Math;

export function scene(svg, lang, narrow = false) {
  const S = stage(svg, lang, narrow), { P, F, leaf } = S, [line, what, when, hour] = WORDS[lang];
  const flower = el("g", {}, el("path", { class: "m-stem", d: "M-3 0C-8-24 2-34-2-62H3C6-34-3-24 3 0Z" }), el("path", { class: "m-leaf", d: "M0-26C14-44 30-36 34-24C22-16 10-18 0-26ZM0-14C-14-32-30-24-34-12C-22-4-10-6 0-14Z" }), ...[0, 1, 2, 3, 4].map((i) => el("circle", { cx: cos(i * 1.257) * 11, cy: -68 + sin(i * 1.257) * 11, r: 8.5, class: "s-note s-note-2" })), el("circle", { cy: -68, r: 6.5, class: "s-hit" }));
  const can = el("g", {}, el("path", { class: "s-bin", d: "M-16-14H16L19 16H-19ZM16-2L38-18L42-12L18 10Z" }), el("path", { class: "s-can", d: "M-15-8C-34-14-34 12-17 10" })), drops = Array.from({ length: 9 }, () => el("path", { class: "s-drop", d: "M0-6C4 0 4 5 0 5S-4 0 0-6Z" })), splash = Array.from({ length: 9 }, () => el("path", { class: "s-drop", d: "M0-7C5 0 5 6 0 6S-5 0 0-7Z" }));
  // Eline yazdığı saat, okunsun diye büyütülmüş bir balonda durur; su gelince silinir.
  const ink = text(hour, 0, 6, "s-title s-head"), note = el("g", {}, el("path", { class: "s-paper", d: "M-38-20H38A8 8 0 0 1 46-12V12A8 8 0 0 1 38 20H8L-6 34L-6 20H-38A8 8 0 0 1-46 12V-12A8 8 0 0 1-38-20Z" }), ink, ...[0, 1, 2].map((i) => el("path", { class: "s-run", d: `M${-18 + i * 17} 6v1` })));
  const query = text("", -112, 5, "s-title", "start"), entry = el("g", {}, el("rect", { x: -126, y: -19, width: 252, height: 38, rx: 9, class: "s-field" }), query);
  const day = pane(176, 116, text(when, -72, -14, "s-title s-head", "start"), el("path", { class: "s-soft", d: "M-70 6H70M-70 46H40" })), chip = el("g", {}, el("rect", { x: -74, y: -13, width: 148, height: 26, rx: 6, class: "s-ink" }), text(`${hour}  ${what}`, -62, 5, "s-on", "start")); day.append(chip);
  svg.replaceChildren(S.ground, flower, day, entry, P.el, F.el, can, ...drops, note, leaf, ...splash, S.burst, S.stars, S.sparks);
  const act = cast({ px: [[0, 150], [HIT, 150], [HIT + .12, 120, "out"], [4.3, 126], [4.95, 206], [LENGTH, 214]], hit: HIT, five: FIVE,
    fx: [[0, 800], [2.1, 800], [2.85, 290, "out"], [HIT - .15, 290], [HIT, 262, "in"], [3.8, 266], [4.5, 540, "io"], [7.0, 540], [7.4, 494], [LENGTH, 494]] });
  const pan = [[0, 20], [3.6, 20], [4.5, 140], [LENGTH, 130]];

  return function draw(t) {
    S.view(pan, t); const a = act(t), w = swing(HIT, t), pour = at([[1.15, 0], [1.4, 1], [2.75, 1], [2.95, 0]], t), wash = at([[1.55, 0], [2.4, 1]], t), sad = t > 2.35 && t < HIT;
    P.pose({ ...a.P, gaze: t < .9 ? [.2, .9] : sad ? [-.6, -.9] : [.9, .2], rot: a.P.rot + pour * 5, turn: t < .9 ? .2 : sad ? -.2 : a.P.turn, mouth: t < .9 ? [4, 2, 0] : sad ? [4, 0, 4] : a.P.mouth, happy: a.done || (t > 1.3 && t < 2.2) ? 1 : 0,
      l: t < HIT ? at([[0, [22, -8]], [.9, [22, -8]], [1.15, [-26, -26], "back"]], t) : a.P.l, r: t < .9 ? [-16 + sin(t * 26) * 4, -2 + cos(t * 26) * 3] : t < HIT ? at([[.9, [-10, 0]], [1.2, [30, -8]]], t) : a.P.r });
    F.pose({ ...a.F, l: w.hand, rot: at([[HIT - .5, 0], [HIT - .2, 9], [HIT, -9, "in"], [HIT + .8, 0]], t), gaze: t > 4.6 && t < 7 ? [-.8, -.8] : a.F.gaze, lw: t < 7 ? [476, 62, at([[4.7, 0], [4.95, 1], [5.9, 1], [6.2, 0]], t)] : a.F.lw });
    const H = F.pose.hand.l, R = P.pose.hand.r, L = P.pose.hand.l, pointing = t > 4.4; pop(leaf, H[0], H[1], pointing ? at([[4.75, 0], [5, .8, "back"], [5.9, .8], [6.15, 0, "in"]], t) : w.size, pointing ? -74 + sin(t * 9) * 3 : w.angle);
    move(flower, 262, G, spring(t, 1.5, 6, 9, 1.4)); const drop = max(0, t - HIT); if (drop) move(can, 178 + 60 * min(1, drop / .5), min(G - 16, 235 - 160 * drop + 620 * drop * drop)); else move(can, R[0] + 8, R[1] + 4, pour * 26); show(can, t > .92 && t < 4.6);
    drops.forEach((e, i) => { const u = (t * 2.1 + i / 9) % 1; show(e, pour > .8); move(e, R[0] + 46 + u * 14 + (i % 3) * 5, R[1] + 10 + u * u * 56, -10, .8); });
    splash.forEach((e, i) => { const u = a.h, v = 150 + (i % 3) * 60, n = (-160 + i * 17) * PI / 180; show(e, u > 0 && u < .7); move(e, 178 + cos(n) * v * u, 236 + sin(n) * v * u + 330 * u * u, i * 40, 1.1); });
    pop(note, L[0] - 4, L[1] - 40, at([[.3, 0], [.6, 1, "back"], [HIT, 1], [HIT + .12, 0, "in"]], t)); ink.setAttribute("opacity", (at([[.3, .2], [.9, 1]], t) * (1 - wash)).toFixed(2)); [...note.children].slice(2).forEach((e, i) => { e.setAttribute("opacity", (wash * (1 - wash) * 4).toFixed(2)); e.setAttribute("d", `M${-18 + i * 17} 4v${(1 + wash * (26 - i * 5)).toFixed(1)}`); });
    pop(entry, 350, 60, grow(4.55, t)); typed(query, line, 5.0, 5.85, t); const enter = grow(6.0, t, .4); pop(day, 350, 150, enter); pop(chip, 0, 26, at([[6.3, 0], [6.6, 1, "back"]], t));
    S.smack(t, HIT, 218, 118); S.dizzy(a.dizzy && a.h > .35, a.h, a.p.x); S.five(t, FIVE, a.mid, 228);
  };
}
