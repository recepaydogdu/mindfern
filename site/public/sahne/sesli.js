// Sesli not: Potto mikrofona bağırır; sesi Ferni'nin yaprağını geriye büker, yaprak kendiliğinden geri tepip çakar.
import { el, at, spring, mix } from "../maskot.js";
import { stage, cast, grow, pop, pane, typed, press, show, move, text, G } from "./ortak.js";
const WORDS = { tr: ["Kaydı başlat", "Yazıya çevir", "Yarın kapı 9’da açılacak."], en: ["Start recording", "Transcribe", "Doors open at 9 tomorrow."] };
export const LENGTH = 8.6, WRONG = 1.7, STILL = 7.0;
const HIT = 3.0, FIVE = 7.9, { sin, cos, min, max } = Math;

export function scene(svg, lang, narrow = false) {
  const S = stage(svg, lang, narrow), { P, F, leaf } = S, [start, write, said] = WORDS[lang];
  const mic = el("g", {}, el("path", { class: "s-bin", d: "M-20 0A20 6 0 0 1 20 0ZM-3-4V-62H3V-4Z" }), el("rect", { x: -11, y: -98, width: 22, height: 40, rx: 11, class: "s-app" }), el("path", { class: "s-app-2", d: "M-5-86H5M-5-78H5" }));
  const shout = [0, 1, 2, 3].map(() => el("path", { class: "s-wave", d: "M0-30Q20 0 0 30" }));
  const button = (w, dot) => el("g", {}, el("rect", { x: dot ? -76 : -60, y: -16, width: dot ? 152 : 120, height: 32, rx: 8, class: "s-ink" }), ...(dot ? [el("circle", { cx: -60, r: 5, class: "s-hit" })] : []), text(w, dot ? 8 : 0, 5, "s-on")), rec = button(start, true), turn = button(write);
  const bars = Array.from({ length: 22 }, (_, i) => el("path", { class: "s-bar" })), line = text("", 0, 32, "s-title");
  const box = pane(262, 126, ...bars, line, rec, turn);
  svg.replaceChildren(S.ground, box, mic, ...shout, P.el, F.el, leaf, S.burst, S.stars, S.sparks);
  const act = cast({ px: [[0, 164], [HIT, 164], [HIT + .12, 130, "out"], [4.2, 134], [4.8, 214, "io"], [LENGTH, 214]], hit: HIT, five: FIVE,
    fx: [[0, 800], [.7, 800], [1.35, 352, "out"], [2.4, 366], [HIT, 330], [3.5, 334], [4.2, 540, "io"], [7.1, 540], [7.5, 494], [LENGTH, 494]] });
  const pan = [[0, 40], [3.5, 40], [4.3, 135], [LENGTH, 130]];

  return function draw(t) {
    S.view(pan, t); const a = act(t), loud = at([[.45, 0], [.65, 1], [2.55, 1], [2.75, 0]], t), shake = loud * sin(t * 46), calm = at([[5.35, 0], [5.5, 1], [6.35, 1], [6.5, 0]], t);
    P.pose({ ...a.P, rot: a.P.rot + loud * 12 + shake, squash: a.P.squash + loud * .05 + shake * .012, mouth: t < .45 ? [5, 4, 0] : loud > .3 ? [8, 7, 8 + shake * 2] : calm ? [4, 3, 1.5 + sin(t * 11) * 1.5] : a.P.mouth, open: loud > .5 ? .1 : a.P.open, curl: a.P.curl - loud * .35, l: loud > .1 ? [-20, -8] : a.P.l,
      r: loud > .1 ? [20, -16] : a.P.r, rw: t > 4.7 && t < 7.4 ? [300, 118, at([[4.85, 0], [5.1, 1], [5.35, 1], [5.6, 0]], t)] : a.P.rw });
    // Bağırdıkça yaprak geriye bükülür; ses kesilince yay gibi geri gelir.
    const strain = at([[1.2, 0], [2.6, 1]], t) * (t < 2.78 ? 1 : 0), angle = t < 2.78 ? -14 + strain * 78 + shake * 3 * strain : at([[2.78, 64], [HIT, -84, "in"], [HIT + .15, -96, "out"], [3.7, -60]], t);
    F.pose({ ...a.F, bend: a.F.bend + strain * 70 + shake * 6, rot: strain * 8 + spring(t, HIT, -7, 12, 4), open: strain > .1 && t < 2.78 ? .5 : a.F.open, brow: at([[1.3, 0], [1.6, 1], [2.7, 1], [HIT, 1.6], [3.6, 1.6], [4, 0]], t), mouth: t < 2.8 ? [5, -1, 0] : t < 3.6 ? [3, 2, 3] : a.F.mouth, l: at([[1.1, [-13, 24]], [1.4, [-26, -26]], [2.6, [4, -34]], [2.78, [6, -34]], [HIT, [-44, -26], "in"], [3.5, [-34, -8]], [3.8, [-13, 24]]], t), gaze: t > 4.4 && t < 7.2 ? [-.8, -.6] : a.F.gaze,
      lw: t < 7 ? [470, 118, at([[6.35, 0], [6.55, 1], [6.8, 1], [7, 0]], t)] : a.F.lw });
    const H = F.pose.hand.l; pop(leaf, H[0], H[1], at([[1.15, 0], [1.4, 1, "back"], [3.4, 1], [3.65, 0, "in"]], t), angle);
    pop(mic, 250, G, at([[3.45, 1], [3.7, 0, "in"]], t), loud * 5 + shake * 2); shout.forEach((e, i) => { const u = (t * 2.4 + i / 4) % 1; show(e, loud > .5); move(e, 268 + u * 90, 226, 0, .4 + u * 1.1); e.setAttribute("opacity", (1 - u).toFixed(2)); });
    pop(box, 350, 118, grow(4.3, t)); pop(rec, 0, 14, at([[4.3, 1], [5.35, 1], [5.5, 0, "in"]], t) * press(5.28, t)); pop(turn, 62, 32, at([[6.3, 0], [6.5, 1, "back"], [6.85, 1], [7, 0, "in"]], t) * press(6.8, t));
    bars.forEach((e, i) => { const on = at([[5.4 + i * .04, 0], [5.55 + i * .04, 1]], t), n = 4 + Math.abs(sin(i * 1.9) * 15 + sin(i * .7) * 7); show(e, on > .01); e.setAttribute("d", `M${-105 + i * 10} ${(-14 - n * on).toFixed(1)}V${(-14 + n * on).toFixed(1)}`); });
    typed(line, said, 6.95, 7.6, t);
    S.smack(t, HIT, 238, 150); S.dizzy(a.dizzy && a.h > .35, a.h, a.p.x); S.five(t, FIVE, a.mid, 228);
  };
}
