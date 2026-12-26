// Yedek: Potto sayfayı çöpe atar, sonra dört dönüp koşar ve Ferni'nin tuttuğu yaprağa çarpar. Sayfa çöpten geri gelir.
import { el, at, spring, mix } from "../maskot.js";
import { stage, cast, grow, pop, pane, press, show, move, text, G } from "./ortak.js";
const WORDS = { tr: ["Tarifler", "Çöp", "Geri yükle"], en: ["Recipes", "Trash", "Restore"] };
export const LENGTH = 8.4, WRONG = 2.3, STILL = 6.1;
const HIT = 3.35, FIVE = 7.7, { sin, min, max, PI } = Math;

export function scene(svg, lang, narrow = false) {
  const S = stage(svg, lang, narrow), { P, F, leaf } = S, [name, trash, back] = WORDS[lang];
  const sheet = el("g", {}, el("path", { class: "s-note s-note-0", d: "M-36-46H24L36-34V46H-36Z" }), text(name, 0, -20, "s-note-text"), el("path", { class: "s-spine", d: "M-24-4H22M-24 10H16M-24 24H22" })), ball = el("path", { class: "s-note s-note-0", d: "M-15-4L-8-14L4-15L14-7L15 5L7 14L-6 15L-14 8Z" });
  const lid = el("path", { class: "s-bin", d: "M-6-1H62A4 4 0 0 1 62 7H-6A4 4 0 0 1-6-1ZM20-7H36V0H20Z" }), bin = el("g", {}, el("path", { class: "s-bin", d: "M-26-58H26L21-3A4 4 0 0 1 17 0H-17A4 4 0 0 1-21-3Z" }), el("path", { class: "s-bin-2", d: "M-11-46L-9-12M0-46V-12M11-46L9-12" }));
  const row = el("g", {}, el("rect", { x: -112, y: -10, width: 18, height: 22, rx: 3, class: "s-note s-note-0" }), text(name, -84, 6, "s-title", "start")), button = el("g", {}, el("rect", { x: -47, y: -15, width: 94, height: 30, rx: 8, class: "s-ink" }), text(back, 0, 5, "s-on")), box = pane(250, 112, text(trash, -110, -10, "s-title s-head", "start"), row, button);
  const sweat = [0, 1, 2].map(() => el("path", { class: "s-drop", d: "M0-6C4 0 4 5 0 5S-4 0 0-6Z" }));
  svg.replaceChildren(S.ground, bin, box, P.el, F.el, ball, sheet, lid, ...sweat, leaf, S.burst, S.stars, S.sparks);
  const act = cast({ px: [[0, 196], [1.15, 196], [1.6, 306, "io"], [2.05, 160, "io"], [2.5, 296, "io"], [2.9, 168, "io"], [HIT, 300, "in"], [HIT + .14, 252, "out"], [4.3, 244], [5.2, 214], [LENGTH, 214]], hit: HIT, five: FIVE, fx: [[0, 800], [2.0, 800], [2.7, 432, "out"], [3.8, 432], [4.4, 540, "io"], [7.0, 540], [7.4, 494], [LENGTH, 494]] });
  const pan = [[0, 20], [2.5, 60], [3.8, 110], [LENGTH, 130]];

  return function draw(t) {
    S.view(pan, t); const a = act(t), panic = t > 1.0 && t < HIT, toss = min(1, max(0, (t - .55) / .5)), way = a.p.v >= 0 ? 1 : -1;
    P.pose({ ...a.P, turn: t < 1.0 ? -.7 : panic ? .8 * way : a.P.turn, rot: panic ? 7 * way : a.P.rot, y: a.P.y - (panic ? Math.abs(sin(t * 17)) * 7 : 0), gaze: t < 1 ? [-.8, .1] : panic ? [way, -.2] : a.P.gaze, open: panic ? 1.25 : a.P.open, tilt: panic ? -1 : a.P.tilt, mouth: t < 1 ? [6, 5, 0] : panic ? [5, -2, 5] : a.P.mouth,
      l: t < 1.0 ? at([[0, [-16, 4]], [.4, [4, -30]], [.55, [-34, -26], "in"], [1, [-14, 22]]], t) : panic ? [-22, -40 + sin(t * 30) * 9] : a.P.l, r: panic ? [22, -40 + sin(t * 30 + 2) * 9] : a.P.r, rw: t > 5.2 && t < 7.2 ? [404, 136, at([[5.25, 0], [5.5, 1], [5.85, 1], [6.15, 0]], t)] : a.P.rw });
    // Ferni savurmaz: yaprağı uzatır, Potto kendisi gelir.
    F.pose({ ...a.F, l: at([[2.6, [-13, 24]], [2.9, [-44, -22], "back"], [3.7, [-44, -22]], [4, [-13, 24]]], t), rot: spring(t, HIT, 6, 15, 4), happy: a.done || (t > 2.95 && t < HIT + .3) ? 1 : 0, mouth: t < HIT + .3 ? [5, 4, 0] : a.F.mouth, gaze: t > 4.4 && t < 7 ? [-.8, -.7] : a.F.gaze, lw: t < 7 ? [470, 92, at([[4.6, 0], [4.85, 1], [5.3, 1], [5.6, 0]], t)] : a.F.lw });
    const H = F.pose.hand.l; pop(leaf, H[0], H[1], at([[2.65, 0], [2.95, 1, "back"], [3.65, 1], [3.9, 0, "in"], [4.65, 0], [4.9, .75, "back"], [5.3, .75], [5.55, 0, "in"]], t), t > 4.4 ? -74 + sin(t * 9) * 3 : -68 + spring(t, HIT, 34, 16, 3));
    const L = P.pose.hand.l; show(ball, t < 1.06); move(ball, t < .55 ? L[0] : mix(L[0], 70, toss), t < .55 ? L[1] - 10 : mix(236, G - 46, toss) - 4 * 70 * toss * (1 - toss), toss * 400);
    const open = at([[.4, 0], [.65, -64, "back"], [1.05, -64], [1.2, 0, "in"], [5.85, 0], [6.05, -70, "back"], [6.7, -70], [6.9, 0, "in"]], t); move(bin, 70, G, spring(t, 1.1, 5, 24, 7)); move(lid, 42, G - 66, open + spring(t, 1.2, 7, 24, 7));
    sweat.forEach((e, i) => { const u = (t * 2.6 + i / 3) % 1; show(e, panic && t > 1.3); move(e, a.p.x - way * (28 + u * 30), 206 - sin(u * PI) * 26 + i * 6, -way * 40, 1); });
    pop(box, 350, 112, at([[4.3, 0], [4.6, 1, "back"], [6.0, 1], [6.15, 0, "in"]], t)); move(row, 0, 26); pop(button, 66, 28, press(5.78, t));
    // Geri gelen sayfa kovadan süzülüp yerine açılır.
    const u = at([[6.0, 0], [6.6, 1, "io"]], t); show(sheet, t > 6.02); move(sheet, mix(70, 353, u), mix(G - 60, 118, u) - sin(u * PI) * 60, (1 - u) * -200 + spring(t, 6.6, 6, 14, 4), mix(.3, 1.35, u));
    S.smack(t, HIT, 372, 150); S.dizzy(a.dizzy && a.h > .35, a.h, a.p.x); S.five(t, FIVE, a.mid, 228);
  };
}
