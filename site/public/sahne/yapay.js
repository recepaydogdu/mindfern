// Yapay zekâ: Potto bütün defteri fırlatır, Ferni raket gibi karşılar. Doğrusu: tek alana izin, her değişiklikte onay.
import { el, at, spring, mix } from "../maskot.js";
import { stage, cast, grow, pop, pane, press, show, move, text, G } from "./ortak.js";
const WORDS = { tr: ["Bağlı uygulama", "Okul", "Kişisel", "Sayfa eklesin mi?", "Onayla"], en: ["Connected app", "School", "Personal", "Add this page?", "Approve"] };
export const LENGTH = 8.8, WRONG = 1.75, STILL = 6.95;
const BACK = 2.45, HIT = 2.95, FIVE = 8.1, { sin, cos, min, max, PI } = Math;

export function scene(svg, lang, narrow = false) {
  const S = stage(svg, lang, narrow), { P, F, leaf } = S, [app, open, own, ask, yes] = WORDS[lang];
  const book = el("g", {}, el("rect", { x: -40, y: -29, width: 80, height: 58, rx: 6, class: "s-note s-note-1" }), el("path", { class: "s-spine", d: "M-26-29V29M-12-10H24M-12 2H24M-12 14H10" })), fresh = el("g", {}, el("path", { class: "s-note s-note-1", d: "M-32-40H22L32-30V40H-32Z" }), el("path", { class: "s-spine", d: "M-20-20H12M-20-4H20M-20 12H8" })), sheets = [0, 1, 2, 3].map((i) => el("path", { class: `s-note s-note-${i % 3}`, d: "M-12-15H12V15H-12Z" }));
  const spark = el("path", { class: "s-hit", d: "M0-15C2-4 4-2 15 0C4 2 2 4 0 15C-2 4-4 2-15 0C-4-2-2-4 0-15Z" }), bot = pane(136, 104, spark, text(app, 0, 38, "s-title"));
  const line = (w) => { const knob = el("circle", { cx: 0, cy: 0, r: 7, class: "s-knob" }), bed = el("rect", { x: 56, y: -10, width: 36, height: 20, rx: 10, class: "s-bed" }); return [el("g", {}, text(w, -92, 5, "s-title s-head", "start"), bed, knob), bed, knob]; };
  const [first, bed, knob] = line(open), [second, , still] = line(own), rights = pane(220, 116, first, second); move(first, 0, -8); move(second, 0, 28); still.setAttribute("cx", 66);
  const ok = el("g", {}, el("rect", { x: -46, y: -15, width: 92, height: 30, rx: 8, class: "s-ink" }), text(yes, 0, 5, "s-on")), card = pane(196, 104, text(ask, 0, -8, "s-title s-head"), ok);
  svg.replaceChildren(S.ground, bot, rights, card, fresh, P.el, F.el, book, ...sheets, leaf, S.burst, S.stars, S.sparks);
  const act = cast({ px: [[0, 134], [HIT, 134], [HIT + .12, 120, "out"], [4.2, 126], [4.85, 204], [LENGTH, 206]], hit: HIT, five: FIVE, fx: [[0, 800], [1.4, 800], [2.05, 330, "out"], [3.4, 330], [4.1, 540, "io"], [7.3, 540], [7.7, 486], [LENGTH, 486]] });
  const pan = [[0, 20], [3.3, 20], [4.1, 130], [LENGTH, 124]];

  return function draw(t) {
    S.view(pan, t); const a = act(t), lift = at([[.2, 0], [.75, 1, "out"], [1.45, 1], [1.62, .2, "in"], [2, 0]], t), shaky = lift * sin(t * 19);
    P.pose({ ...a.P, rot: a.h < 0 ? at([[.75, 0], [1.35, -14], [1.62, 14, "in"], [2.1, 0]], t) + shaky * 1.5 : a.P.rot * .35, squash: at([[0, 0], [.2, -.1], [.6, .06], [HIT, 0], [HIT + .06, -.36, "out"], [HIT + .3, .1], [HIT + .5, 0]], t), mouth: t < 1.5 ? [6, 5, 1] : t < BACK ? [7, 6, 4] : t < HIT ? [3, 1, 4] : a.P.mouth, gaze: t < 1.5 ? [.4, -.9] : a.P.gaze, happy: a.done || (t > 1.6 && t < 2.3) ? 1 : 0,
      l: t < HIT ? [mix(-14, -20, lift), mix(22, -50, lift)] : a.P.l, r: t < HIT ? [mix(14, 20, lift), mix(22, -50, lift)] : a.P.r, rw: t > 6.4 && t < 7.7 ? [272, 130, at([[6.55, 0], [6.8, 1], [7.05, 1], [7.3, 0]], t)] : a.P.rw });
    const l = at([[1.7, [-13, 24]], [2.2, [16, -58], "out"], [BACK, [-46, -44], "in"], [2.62, [-52, -30], "out"], [3.2, [-13, 24]]], t);
    F.pose({ ...a.F, l, rot: at([[1.9, 0], [2.2, 10], [BACK, -10, "in"], [3, 0]], t), gaze: t > 4.3 && t < 7.3 ? [-.8, -.7] : t < BACK ? [-.8, -.6] : a.F.gaze, lw: t < 7.3 ? [446, 98, at([[4.6, 0], [4.85, 1], [5.35, 1], [5.6, 0]], t)] : a.F.lw });
    const H = F.pose.hand.l; pop(leaf, H[0], H[1], at([[1.75, 0], [2, 1, "back"], [2.8, 1], [3.05, 0, "in"]], t), at([[1.8, -10], [2.2, 50], [BACK, -64, "in"], [2.62, -92, "out"]], t));
    // Defter: elde, havada, raketten geri, Potto'nun başında açılıp yere.
    const over = [a.p.x + 2, G - 20 - (64 + lift * 66)], u = min(1, max(0, (t - 1.6) / (BACK - 1.6))), v = min(1, max(0, (t - BACK) / (HIT - BACK))), w = min(1, max(0, (a.h - .15) / .6)); let x, y, r;
    if (t < 1.6) { [x, y] = lift > 0 ? over : [a.p.x + 62, G - 30]; x = mix(a.p.x + 62, over[0], min(1, lift * 1.2)); y = mix(G - 30, over[1], lift); r = shaky * 4; } else if (t < BACK) { x = mix(136, 264, u); y = mix(170, 178, u) - 4 * 62 * u * (1 - u); r = u * 300; } else if (t < HIT) { x = mix(264, a.p.x, v); y = mix(178, G - 118, v) - 4 * 66 * v * (1 - v); r = 300 - v * 480; } else { x = mix(a.p.x, 62, w); y = mix(G - 108, G - 16, w * w); r = -180 - w * 12; }
    move(book, x, y, r); show(book, t < 4.5); sheets.forEach((e, i) => { const T = 1.85 + i * .16, k = min(1, max(0, (t - T) / 1.1)); show(e, t > T && t < 4.5 && T < HIT); move(e, 200 + i * 34 + sin(k * 9 + i) * 16 * (1 - k), mix(130, G - 8, k * k), sin(k * 8 + i) * 40 * (1 - k) + 84 * k, 1); });
    // Pencereler: uygulama yalnız izinli alanı görür, eklemeden önce sorar.
    const wide = at([[4.1, 0], [4.45, 1, "back"], [5.9, 1], [6.05, 0, "in"]], t), on = at([[4.95, 0], [5.15, 1]], t); pop(bot, 388, 78, at([[.3, 0], [.6, 1, "back"], [3.2, 1], [3.45, 0, "in"], [5.95, 0], [6.2, 1, "back"]], t)); if (t > 5.8) move(bot, 432, 86, 0, max(.001, grow(5.95, t))); spark.setAttribute("transform", `translate(0 -4) rotate(${(sin(t * 2) * 12).toFixed(1)}) scale(${(1.15 + sin(t * 4) * .08).toFixed(3)})`);
    pop(rights, 340, 104, wide); knob.setAttribute("cx", (66 + on * 16).toFixed(1)); bed.setAttribute("class", on > .5 ? "s-bed s-bed-on" : "s-bed"); pop(card, 262, 98, grow(6.25, t) * at([[7.15, 1], [7.35, 0, "in"]], t)); pop(ok, 0, 24, press(6.95, t));
    pop(fresh, 268, 98, grow(7.35, t));
    S.smack(t, HIT, 218, 126); S.dizzy(a.dizzy && a.h > .3, a.h, a.p.x); S.five(t, FIVE, a.mid, 228);
  };
}
