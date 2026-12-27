// Windows'ta kurulum: mavi pencerede yalnız "Çalıştırma" görünür, Potto ne yapacağını bilemez. Ferni "Ek bilgi"yi gösterir, asıl düğme çıkar.
import { el, at, spring } from "../maskot.js";
import { G, show, move, text, stage, gait, blink, grow, pop, pane, press } from "./ortak.js";
const WORDS = {
  tr: { warn: ["Windows kişisel", "bilgisayarınızı korudu"], more: "Ek bilgi", stop: "Çalıştırma", run: "Yine de çalıştır", busy: "Kuruluyor", done: "Kuruldu" },
  en: { warn: ["Windows protected", "your PC"], more: "More info", stop: "Don’t run", run: "Run anyway", busy: "Installing", done: "Installed" },
};
export const LENGTH = 9.4, STILL = 4.85, WRONG = 1.95;
const TAP = 4.15, PRESS = 5.85, READY = 7.25, FIVE = 8.2, { sin, min, max } = Math;

export function scene(svg, lang, narrow) {
  const w = WORDS[lang], S = stage(svg, lang, narrow), { P, F } = S;
  const button = (label, width) => el("g", {}, el("rect", { x: -width / 2, y: -15, width, height: 30, rx: 2, class: "w-button" }), text(label, 0, 5, "w-dark"));
  const more = el("g", {}, text(w.more, 0, 0, "w-light", "start")), under = el("path", { class: "w-line" }), stop = button(w.stop, 98), run = button(w.run, 132), ring = el("rect", { class: "w-ring", rx: 9 }); more.append(under);
  const warn = el("g", {}, el("rect", { x: -150, y: -80, width: 300, height: 160, rx: 3, class: "w-pane" }), el("path", { class: "w-line", d: "M130-66L138-58M138-66L130-58" }), text(w.warn[0], -132, -50, "w-light w-title", "start"), text(w.warn[1], -132, -30, "w-light w-title", "start"), el("path", { class: "w-soft", d: "M-129-13H96" }), ring, more, stop, run);
  const bar = el("rect", { x: -80, y: 14, width: 1, height: 12, rx: 6, class: "s-ink" }), busy = text(w.busy, 0, -10, "s-title s-head"), tick = el("path", { class: "s-arrow", d: "M-9 38L-2 45L11 31" });
  const setup = pane(240, 150, busy, el("rect", { x: -80, y: 14, width: 160, height: 12, rx: 6, class: "s-pick" }), bar, tick);
  const icon = () => [el("rect", { x: -21, y: -21, width: 42, height: 42, rx: 11, class: "s-app" }), el("path", { class: "s-app-2", d: "M-3 13C-3 3 9 1 9-6C9-14-5-14-5-6C-5-1 3-1 3-6" })];
  const home = pane(210, 152, el("g", { transform: "translate(-66 -22)" }, ...icon()), text("Mindfern", -34, -17, "s-title s-head", "start"), el("path", { class: "s-soft", d: "M-84 22H74M-84 42H40" }));
  // Kurulum dosyası: içinden Mindfern çıkacak kutu
  const file = el("g", {}, el("path", { class: "w-box", d: "M-25-34H25V0H-25Z" }), el("path", { class: "w-box-2", d: "M-29-44H29V-32H-29Z" }), el("g", { transform: "translate(0 -15) scale(.52)" }, ...icon()));
  const drops = el("g", {}, ...[0, 1, 2].map(() => el("path", { class: "s-drop", d: "M0-7C4-1 5 1 5 3A5 5 0 0 1-5 3C-5 1-4-1 0-7Z" })));
  svg.replaceChildren(S.ground, warn, setup, home, file, P.el, F.el, S.leaf, drops, S.sparks);

  // Beklerken düğmelerin önünde durmaz; dar ekranda görüşten çıkmasın diye biraz daha yakındır.
  const X = 390, Y = 98, rest = narrow ? 526 : 566, px = [[0, 316], [1.05, 316], [1.5, 452], [1.95, 332], [2.4, 456], [2.85, 350], [3.4, rest, "out"], [4.9, rest], [5.45, 446], [6.6, 446], [7.5, 378], [9, 378]], fx = [[0, -130], [2.2, -130], [3.45, 166, "out"], [6.9, 166], [7.7, 242], [9, 242]];
  const pan = [[0, 170], [2.4, 170], [3.4, 114], [7, 114], [7.8, 164], [9, 164]];

  return function draw(t) {
    S.view(pan, t);
    const p = gait(px, t), q = gait(fx, t), panic = t > .75 && t < 3.3, done = t > FIVE - .3, high = at([[FIVE - .35, 0], [FIVE, 1, "back"], [9.4, 1]], t);
    // Kutuya dokununca mavi pencere çıkar.
    pop(file, 372, G, at([[.5, 1], [.62, .86, "in"], [.8, 1, "back"], [5.95, 1], [6.15, 0, "in"]], t));
    pop(warn, X + spring(t, .8, 5, 40, 7), Y, at([[.62, 0], [.95, 1, "back"], [PRESS + .1, 1], [PRESS + .3, 0, "in"]], t));
    move(stop, 88, 54, 0, 1 + (panic ? .07 * max(0, sin((t - 1) * 9)) : 0)); pop(run, -33, 54, grow(TAP + .1, t) * press(PRESS, t));
    // "Ek bilgi" soluk durur; Ferni gösterince parlar, dokununca işi biter.
    const width = more.children[0].getComputedTextLength?.() || 52, lit = at([[3.55, 0], [3.8, 1, "back"], [TAP + .9, 1], [TAP + 1.2, 0]], t);
    under.setAttribute("d", `M0 4H${width.toFixed(1)}`); more.setAttribute("opacity", at([[3.5, .62], [3.8, 1], [TAP + 1, 1], [TAP + 1.3, 0]], t).toFixed(2)); move(more, -132, 17, 0, press(TAP, t));
    show(ring, lit > .02); for (const [k, v] of Object.entries({ x: -141, y: 0, width: width + 18, height: 26, opacity: min(1, max(0, lit)).toFixed(2) })) ring.setAttribute(k, v);

    const fill = at([[6.45, 0], [READY - .1, 1, "io"]], t); pop(setup, X, Y, at([[6.1, 0], [6.4, 1, "back"], [7.5, 1], [7.7, 0, "in"]], t)); bar.setAttribute("width", max(12, 160 * fill).toFixed(1)); show(bar, t > 6.45 && t < 7.7);
    const said = t > READY ? w.done : w.busy; if (busy.textContent !== said) busy.textContent = said; pop(tick, 0, 0, t < 7.7 ? grow(READY, t, .25) : 0);
    pop(home, narrow ? 502 : 540, 96 + sin(t * 2) * 1.5, grow(7.6, t, .4));

    const hop = at([[.8, 0], [.94, 24, "out"], [1.08, 0, "in"], [TAP + .15, 0], [TAP + .3, 14, "out"], [TAP + .46, 0, "in"], [PRESS - .28, 0], [PRESS, 40, "out"], [PRESS + .26, 0, "in"], [FIVE - .18, 0], [FIVE, 15, "out"], [FIVE + .2, 0, "in"]], t);
    const wave = sin(t * 17) * 6, up = panic ? at([[.75, 0], [1, 1], [3.05, 1], [3.3, 0]], t) : 0, arm = (s) => [s * (13 + 11 * up), 24 - 54 * up + wave * up * s];
    P.pose({ x: p.x, y: G - hop, step: p.step, walk: p.walk, turn: at([[0, .6], [1.1, .6], [1.2, .9], [1.5, .9], [1.65, -.9], [1.95, -.9], [2.1, .9], [2.4, .9], [2.55, -.9], [2.85, -.9], [3, .7], [3.3, -.6], [9, -.6]], t),
      bend: -p.v * .06 + spring(t, .8, 18) + spring(t, PRESS + .2, 14) + sin(t * 2.1) * 2 + at([[3.1, 0], [3.5, narrow ? 12 : 4], [5.2, narrow ? 12 : 4], [5.5, 14], [6.2, 14], [6.6, 0]], t), rot: (panic ? sin(t * 14) * 3 * up : 0) + at([[5.4, 0], [5.7, -7], [6.2, 0]], t),
      squash: at([[.7, 0], [.8, -.12], [.92, .11], [1.08, -.1], [1.25, 0], [PRESS - .4, 0], [PRESS - .28, -.13], [PRESS - .1, .1], [PRESS + .26, -.1], [PRESS + .45, 0]], t), curl: 1 - at([[.8, 0], [.95, .5, "out"], [3.1, .3], [3.6, 0], [TAP + .15, 0], [TAP + .3, .4, "out"], [TAP + .8, 0]], t),
      open: panic ? 1.3 : blink(t, 3.75, 6.9), happy: done ? 1 : 0, brow: t > 3.5 && t < 5.2 ? 1 : 0, tilt: panic ? -1 : 0, gaze: t < .8 ? [.6, .8] : panic ? [0, -.6] : t < 6 ? [-.9, -.7] : t < 7.6 ? [-.5, -.9] : [-.7, -.1], wobble: t > 1.05 && t < 3.2 ? 1 : 0, blush: t > 4.4 && t < 5.6 ? 2 : 1,
      mouth: t < .8 ? [6, 5, 0] : t < 1.1 ? [3.5, 2, 3.5] : t < TAP + .15 ? [4, -2, 0] : t < 5.4 ? [5, 3, 4] : [7, 6, done ? 4 : 1],
      l: arm(-1), lw: t < 7 ? [X - 14, Y + 67, at([[PRESS - .35, 0], [PRESS - .03, 1, "out"], [PRESS + .1, 1], [PRESS + .35, 0]], t)] : [316, 198, high], le: -1,
      r: t > 7 ? at([[FIVE - .3, [13, 24]], [FIVE, [22, -24], "back"]], t) : arm(1), rw: [372, G - 34, at([[.2, 0], [.5, 1], [.66, 1], [.8, 0]], t)] });

    // Ferni: telaşa bakmaz, yaprağını yazıya uzatır.
    const point = at([[3.35, 0], [3.7, 1, "back"], [5.35, 1], [5.65, 0]], t), tap = at([[TAP - .12, 0], [TAP, 1, "in"], [TAP + .16, 0, "out"]], t);
    F.pose({ x: q.x, y: G - at([[FIVE - .16, 0], [FIVE, 9, "out"], [FIVE + .18, 0, "in"]], t), step: q.step, walk: q.walk, turn: at([[0, .9], [3.4, .9], [3.6, .5], [9, .7]], t), bend: -q.v * .05 + spring(t, 3.5, 9, 13, 4) + sin(t * 1.7 + 1) * 1.6, open: blink(t, 3.1, 6.6), happy: done ? 1 : 0,
      brow: at([[2.6, 0], [2.9, 1], [3.5, 1], [4.4, 0], [4.7, 1], [5.4, 0]], t), gaze: t < 3.4 ? [.9, .1] : t < 4.6 ? [.5, -.9] : t < 6 ? [.9, 0] : t < 7.6 ? [.8, -.7] : [.8, 0], mouth: t < 3.4 ? [5, 1, 0] : [6, 6, done ? 4 : 0],
      l: at([[FIVE - .3, [-13, 24]], [FIVE, [-20, -22], "back"]], t), r: [13, 24], re: 1, rw: t < 7 ? [222 + tap * 3, 190 - tap * 5, point] : [316, 198, high] });
    const H = F.pose.hand.r; pop(S.leaf, H[0], H[1], at([[3.4, 0], [3.7, .9, "back"], [5.3, .9], [5.5, 0, "in"]], t), 30 + sin(t * 7) * 2 * (1 - tap));

    show(drops, panic && t > 1.1); [...drops.children].forEach((e, i) => { const u = (t * 1.9 + i / 3) % 1, s = i % 2 ? 1 : -1; move(e, p.x + s * (34 + 30 * u), G - 92 - 34 * u + 60 * u * u, s * 40, 1 - u * .5); });
    if (t < 7) S.five(t, TAP + .15, X - 33, Y + 40); else S.five(t, FIVE, 316, 190);
  };
}
